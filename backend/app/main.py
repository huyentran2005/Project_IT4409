import asyncio
from contextlib import asynccontextmanager, suppress

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.services.notification_service import run_deadline_reminder_check
from app.api.account import router as account_router
from app.api.deps import guard_project_writes
from app.api.activity_logs import router as activity_logs_router
from app.api.member_evaluation import router as member_evaluation_router
from app.api.projects import router as projects_router
from app.api.auth import router as auth_router
from app.api.project_content import router as project_content_router
from app.api.collaboration import router as collaboration_router
from app.api.tasks import router as tasks_router
from app.api.task_actions import router as task_actions_router
from app.api.notifications import router as notifications_router
from app.api.realtime import router as realtime_router
from app.api.chatbot import project_router as project_chatbot_router
from app.api.chatbot import router as chatbot_router
from app.api.project_invitations import (
    invitation_router,
    router as project_invitation_router,
)
from app.api.project_permissions import router as project_permission_router

async def _deadline_reminder_loop() -> None:
    await asyncio.sleep(5)
    while True:
        await run_in_threadpool(run_deadline_reminder_check)
        await asyncio.sleep(60)


@asynccontextmanager
async def lifespan(_: FastAPI):
    task = asyncio.create_task(_deadline_reminder_loop())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


app = FastAPI(title=settings.PROJECT_NAME, lifespan=lifespan)

# Cấu hình CORS để Frontend (React/Vite) có thể gọi API
origins = [
    settings.FRONTEND_URL,
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Đăng ký các router
app.include_router(account_router, prefix="/api")
app.include_router(activity_logs_router, prefix="/api")
app.include_router(member_evaluation_router, prefix="/api")
app.include_router(projects_router, prefix="/api")
app.include_router(auth_router, prefix="/api")
for project_router in (
    project_permission_router, project_invitation_router, project_content_router, project_chatbot_router,
):
    app.include_router(project_router, prefix="/api", dependencies=[Depends(guard_project_writes)])
app.include_router(invitation_router, prefix="/api")
app.include_router(collaboration_router, prefix="/api")
app.include_router(task_actions_router, prefix="/api")
app.include_router(tasks_router, prefix="/api")
app.include_router(notifications_router, prefix="/api")
app.include_router(realtime_router, prefix="/api")
app.include_router(chatbot_router, prefix="/api")


@app.get("/health")
def health_check():
    return {"status": "ok"}
