"""Timesheet (time_entries) và bình luận (comments) của công việc.

Quyền:
  - Xem timesheet / bình luận, viết bình luận : là thành viên dự án
  - Ghi nhận giờ làm                           : có quyền task.manage
  - Xóa bản ghi giờ / bình luận                : tác giả/ chủ dự án
"""
import uuid
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app.models.collaboration import Comment, TimeEntry
from app.models.project import Project
from app.models.project_member import ProjectMember
from app.models.task import ActivityLog, Task
from app.models.user import User
from app.schemas.collaboration import (
    CommentCreate,
    TimesheetCreate,
    TimesheetListResponse,
    TimesheetSummaryResponse,
)
from app.schemas.task import TaskCommentSchema, TimesheetEntrySchema
from app.schemas.user import user_to_summary
from app.services.auth_service import sanitize_ip
from app.services.notification_service import notify_mentions, notify_task
from app.services.task_stats import minutes_expr
from app.services.realtime import commit_events, project_change, project_event
from app.services.task_service import TaskServiceError, check_task_manage_permission
from app.services.project_service import PROJECT_CLOSED, lock_project

LOCAL_TZ = ZoneInfo("Asia/Ho_Chi_Minh")
DEFAULT_START_HOUR = 8  # form "ngày + số giờ" quy ước bắt đầu lúc 08:00


# helpers
def _minutes(entry: TimeEntry) -> int:
    return int((entry.ended_at - entry.started_at).total_seconds() // 60)


def _fmt(minutes: int) -> str:
    return f"{minutes // 60}h {minutes % 60}m"


def _local_date(dt: datetime) -> date:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(LOCAL_TZ).date()


def _day_bounds(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=LOCAL_TZ)


def _get_task(db: Session, task_id: uuid.UUID) -> Task:
    task = db.query(Task).filter(Task.id == task_id, Task.deleted_at.is_(None)).first()
    if not task:
        raise TaskServiceError("not_found", "Không tìm thấy công việc.")
    return task


def _ensure_member(db: Session, project_id: uuid.UUID, user: User, *, write: bool = False) -> Project:
    project = lock_project(db, project_id) if write else db.get(Project, project_id)
    if not project or project.deleted_at is not None:
        raise TaskServiceError("not_found", "Không tìm thấy dự án.")
    member = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == user.id)
        .first()
    )
    if not member:
        raise TaskServiceError("forbidden", "Bạn không phải là thành viên của dự án này.")
    if write and project.is_archived:
        raise TaskServiceError("bad_request", PROJECT_CLOSED)
    return project


def _entry_schema(entry: TimeEntry, user: User, task: Task | None = None, project: Project | None = None) -> TimesheetEntrySchema:
    return TimesheetEntrySchema(
        id=str(entry.id),
        user=user_to_summary(user),
        startTime=entry.started_at.isoformat(),
        endTime=entry.ended_at.isoformat(),
        minutes=_minutes(entry),
        note=entry.note or "",
        isOvertime=bool(entry.is_overtime),
        date=_local_date(entry.started_at).isoformat(),
        taskId=str(entry.task_id),
        taskKey=f"{project.key.upper()}-{task.number}" if task and project else None,
        taskTitle=task.title if task else None,
        projectId=str(entry.project_id),
        projectName=project.name if project else None,
    )


def _comment_schema(comment: Comment, author: User) -> TaskCommentSchema:
    return TaskCommentSchema(
        id=str(comment.id),
        author=user_to_summary(author),
        body=comment.body,
        createdAt=comment.created_at.isoformat() if comment.created_at else datetime.now(timezone.utc).isoformat(),
        parentId=str(comment.parent_id) if comment.parent_id else None,
    )


def _resolve_times(payload: TimesheetCreate) -> tuple[datetime, datetime]:
    if payload.startTime is not None and payload.endTime is not None:
        start, end = payload.startTime, payload.endTime
        if start.tzinfo is None:
            start = start.replace(tzinfo=LOCAL_TZ)
        if end.tzinfo is None:
            end = end.replace(tzinfo=LOCAL_TZ)
    else:
        assert payload.date is not None and payload.hours is not None
        start = datetime.combine(payload.date, time(DEFAULT_START_HOUR, 0), tzinfo=LOCAL_TZ)
        end = start + timedelta(minutes=round(payload.hours * 60))
    minutes = int((end - start).total_seconds() // 60)
    if minutes < 1:
        raise TaskServiceError("bad_request", "Thời gian làm việc phải từ 1 phút trở lên.")
    if minutes > 24 * 60:
        raise TaskServiceError("bad_request", "Một bản ghi không được vượt quá 24 giờ.")
    return start, end


def _log(db: Session, *, project_id, actor, entity_type, entity_id, action, description, changes, ip) -> None:
    db.add(
        ActivityLog(
            project_id=project_id,
            actor_id=actor.id,
            entity_type=entity_type,
            entity_id=entity_id,
            action=action,
            description=description,
            changes=changes,
            ip_address=sanitize_ip(ip),
        )
    )


# nạp chi tiết cho MỘT task (mở TaskDrawer). Giới hạn số dòng để task có hàng nghìn bản ghi vẫn nhanh.
DEFAULT_DETAIL_LIMIT = 200


def _load_task_timesheets(db: Session, task: Task, project: Project, limit: int) -> list[TimesheetEntrySchema]:
    rows = (
        db.query(TimeEntry, User)
        .join(User, User.id == TimeEntry.user_id)
        .filter(TimeEntry.task_id == task.id)
        .order_by(TimeEntry.started_at.desc())
        .limit(limit)
        .all()
    )
    return [_entry_schema(entry, user, task, project) for entry, user in rows]


def _load_task_comments(db: Session, task: Task, limit: int) -> list[TaskCommentSchema]:
    # lấy `limit` bình luận MỚI NHẤT rồi đảo lại theo thứ tự thời gian tăng dần để hiển thị
    rows = (
        db.query(Comment, User)
        .join(User, User.id == Comment.author_id)
        .filter(Comment.task_id == task.id, Comment.deleted_at.is_(None))
        .order_by(Comment.created_at.desc())
        .limit(limit)
        .all()
    )
    return [_comment_schema(comment, author) for comment, author in reversed(rows)]


# ---------------------------------------------------------------------- timesheet
def list_task_time_entries(
    db: Session, *, task_id: uuid.UUID, user: User, limit: int = DEFAULT_DETAIL_LIMIT
) -> list[TimesheetEntrySchema]:
    task = _get_task(db, task_id)
    project = _ensure_member(db, task.project_id, user)
    return _load_task_timesheets(db, task, project, limit)


def create_time_entry(
    db: Session, *, task_id: uuid.UUID, user: User, payload: TimesheetCreate, client_ip: str | None = None
) -> TimesheetEntrySchema:
    task = _get_task(db, task_id)
    project = check_task_manage_permission(db, task.project_id, user.id)
    start, end = _resolve_times(payload)

    entry = TimeEntry(
        task_id=task.id,
        project_id=task.project_id,
        user_id=user.id,
        started_at=start,
        ended_at=end,
        note=payload.note or None,
        is_overtime=payload.isOvertime,
    )
    db.add(entry)
    db.flush()
    minutes = _minutes(entry)
    key = f"{project.key.upper()}-{task.number}"
    _log(
        db,
        project_id=task.project_id,
        actor=user,
        entity_type="timesheet",
        entity_id=entry.id,
        action="logged_time",
        description=f"Đã ghi nhận {_fmt(minutes)}{' (OT)' if payload.isOvertime else ''} vào {key}",
        changes={"taskKey": key, "minutes": minutes, "isOvertime": payload.isOvertime},
        ip=client_ip,
    )
    inboxes = notify_task(db, task, user, "task_time_logged")
    commit_events(db, project_event(task, "timesheet.changed"), *inboxes)
    db.refresh(entry)
    return _entry_schema(entry, user, task, project)


def update_time_entry(
    db: Session, *, entry_id: uuid.UUID, user: User, payload: TimesheetCreate, client_ip: str | None = None
) -> TimesheetEntrySchema:
    entry = db.get(TimeEntry, entry_id)
    if not entry:
        raise TaskServiceError("not_found", "Không tìm thấy bản ghi timesheet.")
    project = check_task_manage_permission(db, entry.project_id, user.id)
    if entry.user_id != user.id:
        raise TaskServiceError("forbidden", "Chỉ người ghi mới được sửa bản ghi này.")

    # Serialize edits and deletes of the same entry after checking project permissions.
    entry = db.query(TimeEntry).filter(TimeEntry.id == entry_id).populate_existing().with_for_update().first()
    if not entry:
        raise TaskServiceError("not_found", "Không tìm thấy bản ghi timesheet.")
    task = _get_task(db, entry.task_id)
    start, end = _resolve_times(payload)
    entry.started_at = start
    entry.ended_at = end
    entry.note = payload.note or None
    entry.is_overtime = payload.isOvertime
    minutes = _minutes(entry)
    _log(
        db, project_id=project.id, actor=user, entity_type="timesheet", entity_id=entry.id,
        action="updated", description=f"Đã cập nhật bản ghi timesheet thành {_fmt(minutes)}",
        changes={"minutes": minutes, "isOvertime": payload.isOvertime}, ip=client_ip,
    )
    commit_events(db, project_event(task, "timesheet.changed"))
    db.refresh(entry)
    return _entry_schema(entry, user, task, project)


def delete_time_entry(db: Session, *, entry_id: uuid.UUID, user: User, client_ip: str | None = None) -> None:
    entry = db.query(TimeEntry).filter(TimeEntry.id == entry_id).first()
    if not entry:
        raise TaskServiceError("not_found", "Không tìm thấy bản ghi timesheet.")
    project = _ensure_member(db, entry.project_id, user, write=True)
    if entry.user_id != user.id and project.owner_id != user.id:
        raise TaskServiceError("forbidden", "Chỉ người ghi hoặc chủ dự án mới được xóa bản ghi này.")
    minutes = _minutes(entry)
    _log(
        db,
        project_id=entry.project_id,
        actor=user,
        entity_type="timesheet",
        entity_id=entry.id,
        action="deleted",
        description=f"Đã xóa bản ghi timesheet {_fmt(minutes)}",
        changes={"minutes": minutes},
        ip=client_ip,
    )
    db.delete(entry)
    commit_events(db, project_change(entry.project_id, "timesheet.changed", taskId=str(entry.task_id)))


def list_my_time_entries(
    db: Session,
    *,
    user: User,
    date_from: date | None = None,
    date_to: date | None = None,
    overtime_only: bool = False,
    project_id: uuid.UUID | None = None,
    limit: int = 200,
    offset: int = 0,
) -> TimesheetListResponse:
    """Nhật ký giờ làm của tôi, phân trang. Tổng giờ/OT/số dòng tính bằng SQL trên TOÀN BỘ kết quả lọc."""
    filters = [
        TimeEntry.user_id == user.id,
        Task.deleted_at.is_(None),
        Project.deleted_at.is_(None),
    ]
    if date_from:
        filters.append(TimeEntry.started_at >= _day_bounds(date_from))
    if date_to:
        filters.append(TimeEntry.started_at < _day_bounds(date_to + timedelta(days=1)))
    if overtime_only:
        filters.append(TimeEntry.is_overtime.is_(True))
    if project_id:
        filters.append(TimeEntry.project_id == project_id)

    minutes = minutes_expr(db)
    total_entries, total_minutes, overtime_minutes = (
        db.query(
            func.count(TimeEntry.id),
            func.coalesce(func.sum(minutes), 0),
            func.coalesce(func.sum(case((TimeEntry.is_overtime.is_(True), minutes), else_=0)), 0),
        )
        .join(Task, Task.id == TimeEntry.task_id)
        .join(Project, Project.id == TimeEntry.project_id)
        .filter(*filters)
        .one()
    )

    rows = (
        db.query(TimeEntry, Task, Project)
        .join(Task, Task.id == TimeEntry.task_id)
        .join(Project, Project.id == TimeEntry.project_id)
        .filter(*filters)
        .order_by(TimeEntry.started_at.desc(), TimeEntry.id)
        .offset(offset)
        .limit(limit)
        .all()
    )
    return TimesheetListResponse(
        entries=[_entry_schema(e, user, t, p) for e, t, p in rows],
        totalMinutes=int(total_minutes),
        overtimeMinutes=int(overtime_minutes),
        totalEntries=int(total_entries),
        hasMore=offset + len(rows) < int(total_entries),
    )


def my_time_summary(db: Session, *, user: User, today: date | None = None) -> TimesheetSummaryResponse:
    """Số liệu cho Dashboard: giờ log hôm nay / tuần này và số ngày làm việc còn thiếu log."""
    today = today or datetime.now(LOCAL_TZ).date()
    monday = today - timedelta(days=today.weekday())
    rows = (
        db.query(TimeEntry)
        .filter(
            TimeEntry.user_id == user.id,
            TimeEntry.started_at >= _day_bounds(monday),
            TimeEntry.started_at < _day_bounds(monday + timedelta(days=7)),
        )
        .all()
    )
    logged_days = {_local_date(e.started_at) for e in rows}
    week_minutes = sum(_minutes(e) for e in rows)
    ot_minutes = sum(_minutes(e) for e in rows if e.is_overtime)
    today_minutes = sum(_minutes(e) for e in rows if _local_date(e.started_at) == today)

    missing: list[str] = []
    day = monday
    while day < today:  # chỉ tính các ngày đã qua, không tính hôm nay
        if day.weekday() < 5 and day not in logged_days:
            missing.append(day.isoformat())
        day += timedelta(days=1)
    return TimesheetSummaryResponse(
        todayMinutes=today_minutes,
        weekMinutes=week_minutes,
        weekOvertimeMinutes=ot_minutes,
        missingDays=len(missing),
        missingDates=missing,
    )


# ------------------------------------------------------------------- bình luận
def list_comments(
    db: Session, *, task_id: uuid.UUID, user: User, limit: int = DEFAULT_DETAIL_LIMIT
) -> list[TaskCommentSchema]:
    task = _get_task(db, task_id)
    _ensure_member(db, task.project_id, user)
    return _load_task_comments(db, task, limit)


def create_comment(db: Session, *, task_id: uuid.UUID, user: User, payload: CommentCreate) -> TaskCommentSchema:
    task = _get_task(db, task_id)
    project = _ensure_member(db, task.project_id, user, write=True)
    if payload.parentId:
        parent = (
            db.query(Comment)
            .filter(Comment.id == payload.parentId, Comment.task_id == task.id, Comment.deleted_at.is_(None))
            .first()
        )
        if not parent:
            raise TaskServiceError("bad_request", "Bình luận được trả lời không tồn tại.")
    comment = Comment(
        task_id=task.id, author_id=user.id, parent_id=payload.parentId, body=payload.body,
        created_at=datetime.now(timezone.utc),
    )
    db.add(comment)
    db.flush()
    _log(
        db,
        project_id=task.project_id,
        actor=user,
        entity_type="task",
        entity_id=task.id,
        action="updated",
        description=f"Đã thêm bình luận vào {project.key.upper()}-{task.number}",
        changes={"comment": {"old": None, "new": {"id": str(comment.id), "body": comment.body}}},
        ip=None,
    )
    # @nhắc tên: người được nhắc nhận thông báo riêng (và không nhận thêm thông báo "bình luận" chung)
    mentioned = notify_mentions(db, task, user, payload.mentionIds)
    inboxes = notify_task(db, task, user, "task_comment", skip_user_ids=mentioned)
    commit_events(db, project_event(task, "comment.added", comment=_comment_schema(comment, user).model_dump()), *inboxes)
    db.refresh(comment)
    result = _comment_schema(comment, user)
    db.commit()
    return result


def delete_comment(db: Session, *, comment_id: uuid.UUID, user: User) -> None:
    comment = db.query(Comment).filter(Comment.id == comment_id, Comment.deleted_at.is_(None)).first()
    if not comment:
        raise TaskServiceError("not_found", "Không tìm thấy bình luận.")
    task = _get_task(db, comment.task_id)
    project = _ensure_member(db, task.project_id, user, write=True)
    if comment.author_id != user.id and project.owner_id != user.id:
        raise TaskServiceError("forbidden", "Chỉ tác giả hoặc chủ dự án mới được xóa bình luận.")
    comment.deleted_at = datetime.now(timezone.utc)
    commit_events(db, project_event(task, "comment.deleted", commentId=str(comment.id)))
