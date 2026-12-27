"""Publish committed changes to all API workers via the existing Redis service."""
import json
import logging

from redis import Redis
from redis.exceptions import RedisError
from sqlalchemy.orm import Session

from app.core.config import settings

logger = logging.getLogger(__name__)
publisher = Redis.from_url(settings.CELERY_BROKER_URL, socket_connect_timeout=1, socket_timeout=1)


def inbox_event(user_id):
    return f"taskflow:inbox:{user_id}", {"type": "notifications.changed"}


def project_change(project_id, kind, **fields):
    return f"taskflow:project:{project_id}", {"type": kind, "projectId": str(project_id), **fields}


def project_access_event(user_id, project_id, kind="project.access.changed"):
    return f"taskflow:inbox:{user_id}", {"type": kind, "projectId": str(project_id)}


def project_event(task, kind="board.changed", **fields):
    return project_change(task.project_id, kind, taskId=str(task.id), **fields)


def commit_events(db: Session, *events):
    db.commit()
    if not events:
        return
    try:
        with publisher.pipeline(transaction=False) as pipeline:
            for channel, data in events:
                pipeline.publish(channel, json.dumps(data, ensure_ascii=False))
            pipeline.execute()
    except RedisError:
        # The mutation has already committed. Clients reload snapshots on reconnect.
        logger.exception("Could not broadcast committed changes")
