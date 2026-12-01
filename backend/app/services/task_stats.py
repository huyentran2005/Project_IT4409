"""Số liệu tổng hợp (số bình luận, giờ đã log) cho nhiều task bằng ĐÚNG 2 truy vấn GROUP BY.

Trước đây mỗi task nạp toàn bộ bình luận + timesheet (lazy="selectin") nên Board/“Công việc của tôi”
chậm dần khi dữ liệu lên hàng nghìn bản ghi. Giờ danh sách chỉ nhận con số; nội dung chi tiết
(bình luận, bản ghi giờ) chỉ tải khi mở TaskDrawer: GET /tasks/{id}/comments, /timesheets.
"""
import uuid
from dataclasses import dataclass, field

from sqlalchemy import Integer, cast, func
from sqlalchemy.orm import Session

from app.models.collaboration import Comment, TimeEntry


def minutes_expr(db: Session):
    """Số phút của một TimeEntry, tính trong SQL (PostgreSQL; SQLite chỉ dùng cho unit test)."""
    if db.get_bind().dialect.name == "sqlite":
        return cast(
            func.round((func.julianday(TimeEntry.ended_at) - func.julianday(TimeEntry.started_at)) * 1440 - 0.4999),
            Integer,
        )
    return func.floor(func.extract("epoch", TimeEntry.ended_at - TimeEntry.started_at) / 60)


@dataclass
class TaskStats:
    comment_count: dict[uuid.UUID, int] = field(default_factory=dict)
    # task_id -> {user_id(str) -> phút}
    logged: dict[uuid.UUID, dict[str, int]] = field(default_factory=dict)

    def comments_of(self, task_id: uuid.UUID) -> int:
        return self.comment_count.get(task_id, 0)

    def logged_by_user(self, task_id: uuid.UUID) -> dict[str, int]:
        return self.logged.get(task_id, {})

    def logged_total(self, task_id: uuid.UUID) -> int:
        return sum(self.logged_by_user(task_id).values())


def load_task_stats(db: Session, task_ids: list[uuid.UUID]) -> TaskStats:
    stats = TaskStats()
    if not task_ids:
        return stats
    for task_id, count in (
        db.query(Comment.task_id, func.count(Comment.id))
        .filter(Comment.task_id.in_(task_ids), Comment.deleted_at.is_(None))
        .group_by(Comment.task_id)
        .all()
    ):
        stats.comment_count[task_id] = int(count)
    for task_id, user_id, minutes in (
        db.query(TimeEntry.task_id, TimeEntry.user_id, func.sum(minutes_expr(db)))
        .filter(TimeEntry.task_id.in_(task_ids))
        .group_by(TimeEntry.task_id, TimeEntry.user_id)
        .all()
    ):
        stats.logged.setdefault(task_id, {})[str(user_id)] = int(minutes or 0)
    return stats
