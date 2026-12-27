from datetime import datetime

from pydantic import BaseModel


class NotificationResponse(BaseModel):
    id: str
    userId: str
    actorId: str | None = None
    projectId: str | None
    taskId: str | None
    taskKey: str | None
    taskTitle: str | None
    projectName: str | None
    meetingId: str | None = None
    meetingDate: str | None = None
    taskDeleted: bool
    type: str
    title: str
    readAt: datetime | None
    createdAt: datetime


class NotificationPage(BaseModel):
    items: list[NotificationResponse]
    unreadCount: int
    hasMore: bool
