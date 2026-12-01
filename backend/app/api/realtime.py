import asyncio
import time
from uuid import UUID

import anyio
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field, ValidationError
from redis.asyncio import Redis
from redis.exceptions import RedisError
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.core.security import decode_access_token
from app.db.session import SessionLocal
from app.models.project_member import ProjectMember
from app.models.user import User
from app.services.notification_service import viewable_projects

router = APIRouter()


class Subscription(BaseModel):
    token: str = Field(max_length=8192)
    projectId: UUID | None = None


def can_receive(user_id, project_id=None):
    with SessionLocal() as db:
        query = db.query(User.id).filter(User.id == user_id, User.is_active.is_(True), User.deleted_at.is_(None))
        if project_id:
            query = query.filter(viewable_projects(user_id).where(ProjectMember.project_id == project_id).exists())
        return query.first() is not None


async def forward_events(socket, user_id, project_id):
    inbox = f"taskflow:inbox:{user_id}"
    channels = [inbox]
    if project_id and await run_in_threadpool(can_receive, user_id, project_id):
        channels.append(f"taskflow:project:{project_id}")
    async with Redis.from_url(settings.CELERY_BROKER_URL, decode_responses=True) as redis:
        async with redis.pubsub() as subscription:
            await subscription.subscribe(*channels)
            async for message in subscription.listen():
                if message["type"] == "subscribe" and message["data"] == len(channels):
                    # Reload snapshots only once Redis has confirmed all subscriptions.
                    await socket.send_json({"type": "ready"})
                elif message["type"] == "message":
                    scope = None if message["channel"] == inbox else project_id
                    if await run_in_threadpool(can_receive, user_id, scope):
                        await socket.send_text(message["data"])


@router.websocket("/ws")
async def realtime(socket: WebSocket):
    await socket.accept()
    try:
        async with asyncio.timeout(10):
            request = Subscription.model_validate(await socket.receive_json())
        claims = decode_access_token(request.token)
        if not claims or claims.get("type") != "access":
            await socket.close(code=4401)
            return
        user_id = UUID(claims["sub"])
        expires = float(claims["exp"])
        if not await run_in_threadpool(can_receive, user_id):
            await socket.close(code=4401)
            return
        with anyio.move_on_after(max(0, expires - time.time())) as lifetime:
            async with anyio.create_task_group() as group:
                async def stream():
                    try:
                        await forward_events(socket, user_id, request.projectId)
                    except RedisError:
                        await socket.close(code=1013)
                    except WebSocketDisconnect:
                        pass
                    finally:
                        group.cancel_scope.cancel()

                group.start_soon(stream)
                # Observe disconnects even when no changes are being published.
                if (await socket.receive())["type"] != "websocket.disconnect":
                    await socket.close(code=1008)
                group.cancel_scope.cancel()
        if lifetime.cancel_called:
            await socket.close(code=4401)
    except WebSocketDisconnect:
        pass
    except (TimeoutError, ValidationError, ValueError, KeyError, TypeError):
        await socket.close(code=4401)
