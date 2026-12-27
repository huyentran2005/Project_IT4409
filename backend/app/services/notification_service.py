import logging
import uuid
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import and_, exists, or_, select
from sqlalchemy.orm import Session, attributes, joinedload

from app.core.config import settings
from app.models.notification import Notification, NotificationSettings
from app.models.project import Project, Status
from app.models.project_content import Meeting, MeetingAttendee
from app.models.project_member import ProjectMember
from app.models.project_role import Permission, ProjectRole, ProjectRolePermission
from app.models.task import Task, TaskAssignee
from app.models.user import User
from app.services.email_service import (
    EmailDeliveryError,
    send_task_deadline_email,
    smtp_is_configured,
)
from app.services.realtime import commit_events, inbox_event

logger = logging.getLogger(__name__)


def viewable_projects(user_id):
    return select(ProjectMember.project_id).join(
        ProjectRole, and_(ProjectRole.id == ProjectMember.role_id, ProjectRole.project_id == ProjectMember.project_id)
    ).join(ProjectRolePermission, ProjectRolePermission.role_id == ProjectRole.id).join(
        Permission, Permission.id == ProjectRolePermission.permission_id
    ).join(Project, Project.id == ProjectMember.project_id).where(
        ProjectMember.user_id == user_id, Permission.code == "project.view", Project.deleted_at.is_(None)
    )


def visible_notifications(db: Session, user_id: uuid.UUID):
    # Kiểm tra lại quyền hiện tại, không để lộ dữ liệu dự án sau khi bị thu hồi quyền.
    return db.query(Notification).filter(
        Notification.user_id == user_id,
        or_(Notification.project_id.is_(None), Notification.project_id.in_(viewable_projects(user_id))),
    )


def notify_task(db: Session, task: Task, actor: User, event: str, changes: dict | None = None,
                skip_user_ids: set | None = None):
    """Thêm thông báo vào giao dịch của thao tác task; không commit riêng.

    skip_user_ids: người đã nhận thông báo riêng (vd. được @nhắc tên) nên không gửi thêm lần nữa.
    """
    changes = changes or {}
    recipients = {task.reporter_id, task.reviewer_id, *(link.user_id for link in task.assignee_links)} - {None, actor.id}
    for field in ("assigneeIds", "reviewerId"):
        previous = changes.get(field, {}).get("old")
        for value in previous if isinstance(previous, list) else [previous]:
            if value:
                recipients.add(uuid.UUID(str(value)))
    recipients.discard(actor.id)
    recipients -= set(skip_user_ids or ())
    if not recipients:
        return []
    users = db.query(User).filter(
        User.id.in_(recipients), User.is_active.is_(True), User.deleted_at.is_(None),
        exists(viewable_projects(User.id).where(ProjectMember.project_id == task.project_id)),
        ~exists(select(NotificationSettings.user_id).where(
            NotificationSettings.user_id == User.id, NotificationSettings.in_app_enabled.is_(False)
        )),
    ).all()
    current_assignees = {str(link.user_id) for link in task.assignee_links}
    old_assignees = set(changes.get("assigneeIds", {}).get("old") or [])
    assigned = current_assignees - old_assignees if event == "task_created" or "assigneeIds" in changes else set()
    reviewer_changed = "reviewerId" in changes
    messages = {
        "task_created": "đã tạo công việc", "task_updated": "đã cập nhật công việc",
        "task_status_changed": "đã đổi trạng thái công việc", "task_deleted": "đã xóa công việc",
        "task_comment": "đã thêm bình luận", "task_time_logged": "đã ghi giờ làm việc",
    }
    key = f"{task.project.key.upper()}-{task.number}"
    for user in users:
        kind, message = event, messages[event]
        if str(user.id) in assigned:
            kind, message = "task_assigned", "đã giao công việc cho bạn"
        elif reviewer_changed and user.id == task.reviewer_id:
            kind, message = "task_review_requested", "đã chọn bạn làm người duyệt"
        elif "assigneeIds" in changes and str(user.id) in old_assignees - current_assignees:
            message = "đã bỏ phân công của bạn khỏi công việc"
        elif reviewer_changed and str(user.id) == changes["reviewerId"].get("old"):
            message = "đã thay đổi người duyệt công việc"
        db.add(Notification(
            user_id=user.id, project_id=task.project_id, actor_id=actor.id, type=kind,
            title=f"{actor.full_name} {message} · {key}"[:200],
            payload={"taskId": str(task.id), "taskKey": key, "taskTitle": task.title,
                     "projectName": task.project.name, "taskDeleted": event == "task_deleted"},
        ))
    return [inbox_event(user.id) for user in users]
def notify_mentions(db: Session, task: Task, actor: User, user_ids) -> set[uuid.UUID]:
    """Thông báo cho những người được @nhắc tên trong bình luận.

    Chỉ gửi cho thành viên đang hoạt động có quyền xem dự án (id lạ/người ngoài dự án bị bỏ qua)
    và không bật tắt thông báo trong ứng dụng. Trả về tập user_id đã được thông báo.
    """
    ids = set(user_ids) - {actor.id}
    if not ids:
        return set()
    users = db.query(User).filter(
        User.id.in_(ids), User.is_active.is_(True), User.deleted_at.is_(None),
        exists(viewable_projects(User.id).where(ProjectMember.project_id == task.project_id)),
        ~exists(select(NotificationSettings.user_id).where(
            NotificationSettings.user_id == User.id, NotificationSettings.in_app_enabled.is_(False)
        )),
    ).all()
    key = f"{task.project.key.upper()}-{task.number}"
    for user in users:
        db.add(Notification(
            user_id=user.id, project_id=task.project_id, actor_id=actor.id, type="task_mention",
            title=f"{actor.full_name} đã nhắc đến bạn trong bình luận · {key}"[:200],
            payload={"taskId": str(task.id), "taskKey": key, "taskTitle": task.title,
                     "projectName": task.project.name, "taskDeleted": False},
        ))
    return {user.id for user in users}


def notify_meeting(db: Session, meeting: Meeting, actor: User, kind: str, message: str,
                   project_name: str, meeting_date: str) -> list:
    """Thông báo cho người tham dự meeting (trừ người thao tác); không commit riêng.

    kind: "meeting_updated" | "meeting_cancelled". Chỉ gửi cho thành viên đang hoạt động,
    còn quyền xem dự án và không tắt thông báo trong ứng dụng. Trả về các sự kiện realtime.
    """
    attendee_ids = select(MeetingAttendee.user_id).where(MeetingAttendee.meeting_id == meeting.id)
    users = db.query(User).filter(
        User.id.in_(attendee_ids), User.id != actor.id, User.is_active.is_(True), User.deleted_at.is_(None),
        exists(viewable_projects(User.id).where(ProjectMember.project_id == meeting.project_id)),
        ~exists(select(NotificationSettings.user_id).where(
            NotificationSettings.user_id == User.id, NotificationSettings.in_app_enabled.is_(False)
        )),
    ).all()
    for user in users:
        db.add(Notification(
            user_id=user.id, project_id=meeting.project_id, actor_id=actor.id, type=kind,
            title=f"{actor.full_name} {message}"[:200],
            payload={"meetingId": str(meeting.id), "meetingTitle": meeting.title,
                     "meetingDate": meeting_date, "projectName": project_name},
        ))
    return [inbox_event(user.id) for user in users]


def _set_reminder_state(setting: NotificationSettings, task_id: str, state: dict, cutoff_iso: str) -> None:
    prefs = dict(setting.preferences or {})
    raw_reminders = prefs.get("deadlineReminders")
    reminders = {
        tid: dict(val)
        for tid, val in (raw_reminders.items() if isinstance(raw_reminders, dict) else [])
        if isinstance(val, dict) and str(val.get("endDate", "")) >= cutoff_iso
    }
    reminders[task_id] = dict(state)
    prefs["deadlineReminders"] = reminders
    setting.preferences = prefs
    attributes.flag_modified(setting, "preferences")


def process_upcoming_deadline_notifications(
    db: Session,
    *,
    now: datetime | None = None,
) -> int:
    """Quét các công việc chưa hoàn thành còn trong khoảng 1 giờ trước hạn (22:59–23:59)
    để gửi thông báo trên thanh chuông và email cho thành viên được giao."""
    now_utc = (
        now.astimezone(timezone.utc)
        if now and now.tzinfo
        else now.replace(tzinfo=timezone.utc)
        if now
        else datetime.now(timezone.utc)
    )
    min_date = now_utc.date() - timedelta(days=1)
    max_date = now_utc.date() + timedelta(days=1)

    tasks = (
        db.query(Task)
        .join(Project, Project.id == Task.project_id)
        .join(Status, Status.id == Task.status_id)
        .options(
            joinedload(Task.project),
            joinedload(Task.status),
            joinedload(Task.assignee_links).joinedload(TaskAssignee.user),
        )
        .filter(
            Task.deleted_at.is_(None),
            Task.completed_at.is_(None),
            Project.deleted_at.is_(None),
            Project.is_archived.is_(False),
            Status.category != "done",
            Task.end_date >= min_date,
            Task.end_date <= max_date,
        )
        .all()
    )
    if not tasks:
        return 0

    events: list = []
    pending_emails: list[tuple[User, NotificationSettings, Task, str, str, str]] = []
    reminded_pairs: set[tuple[uuid.UUID, uuid.UUID]] = set()
    settings_cache: dict[uuid.UUID, NotificationSettings] = {}

    for task in tasks:
        project = task.project
        if project is None:
            continue
        zone = ZoneInfo(project.timezone or "Asia/Ho_Chi_Minh")
        now_local = now_utc.astimezone(zone)
        deadline_at = datetime.combine(task.end_date, time(23, 59, 0), tzinfo=zone)
        remind_from = deadline_at - timedelta(hours=1)
        end_of_day = datetime.combine(task.end_date, time(23, 59, 59, 999999), tzinfo=zone)
        if not (remind_from <= now_local <= end_of_day):
            continue

        assignee_ids = {link.user_id for link in task.assignee_links if link.user_id}
        if not assignee_ids:
            continue

        users = (
            db.query(User)
            .filter(
                User.id.in_(assignee_ids),
                User.is_active.is_(True),
                User.deleted_at.is_(None),
                exists(viewable_projects(User.id).where(ProjectMember.project_id == task.project_id)),
            )
            .all()
        )
        if not users:
            continue

        missing_setting_ids = [u.id for u in users if u.id not in settings_cache]
        if missing_setting_ids:
            existing_settings = (
                db.query(NotificationSettings)
                .filter(NotificationSettings.user_id.in_(missing_setting_ids))
                .all()
            )
            for item in existing_settings:
                settings_cache[item.user_id] = item

        key = f"{project.key.upper()}-{task.number}"
        end_iso = task.end_date.isoformat()
        cutoff_iso = (now_local.date() - timedelta(days=7)).isoformat()
        task_id_str = str(task.id)

        for user in users:
            setting = settings_cache.get(user.id)
            if setting is None:
                setting = NotificationSettings(
                    user_id=user.id,
                    in_app_enabled=True,
                    email_enabled=True,
                    preferences={},
                )
                db.add(setting)
                settings_cache[user.id] = setting

            raw_reminders = (setting.preferences or {}).get("deadlineReminders") or {}
            prev_state = raw_reminders.get(task_id_str) if isinstance(raw_reminders, dict) else None
            if isinstance(prev_state, dict) and prev_state.get("endDate") == end_iso:
                state = {
                    "endDate": end_iso,
                    "inApp": bool(prev_state.get("inApp", False)),
                    "email": bool(prev_state.get("email", False)),
                }
            else:
                state = {"endDate": end_iso, "inApp": False, "email": False}

            if setting.in_app_enabled and not state["inApp"]:
                db.add(
                    Notification(
                        user_id=user.id,
                        project_id=task.project_id,
                        actor_id=None,
                        type="task_deadline_soon",
                        title=f"Sắp hết hạn lúc 23:59 · {key}"[:200],
                        payload={
                            "taskId": task_id_str,
                            "taskKey": key,
                            "taskTitle": task.title,
                            "projectName": project.name,
                            "taskDeleted": False,
                            "endDate": end_iso,
                        },
                    )
                )
                events.append(inbox_event(user.id))
                state["inApp"] = True
                _set_reminder_state(setting, task_id_str, state, cutoff_iso)
                reminded_pairs.add((task.id, user.id))

            if setting.email_enabled and not state["email"]:
                pending_emails.append((user, setting, task, key, end_iso, cutoff_iso))

    if events or reminded_pairs:
        commit_events(db, *events)

    if pending_emails and smtp_is_configured():
        frontend_base = settings.FRONTEND_URL.rstrip("/")
        for user, setting, task, key, end_iso, cutoff_iso in pending_emails:
            task_id_str = str(task.id)
            deadline_display = f"23:59 ngày {task.end_date.strftime('%d/%m/%Y')}"
            task_url = f"{frontend_base}/projects/{task.project_id}?taskId={task.id}"
            try:
                send_task_deadline_email(
                    recipient=user.email,
                    recipient_name=user.full_name,
                    project_name=task.project.name,
                    task_key=key,
                    task_title=task.title,
                    deadline_display=deadline_display,
                    task_url=task_url,
                )
            except EmailDeliveryError:
                logger.warning(
                    "Không gửi được email nhắc hạn cho %s (%s)", user.email, key, exc_info=True
                )
                continue

            raw_reminders = (setting.preferences or {}).get("deadlineReminders") or {}
            curr = raw_reminders.get(task_id_str) if isinstance(raw_reminders, dict) else None
            state = {
                "endDate": end_iso,
                "inApp": bool(curr.get("inApp", False)) if isinstance(curr, dict) else False,
                "email": True,
            }
            _set_reminder_state(setting, task_id_str, state, cutoff_iso)
            reminded_pairs.add((task.id, user.id))
            db.commit()

    return len(reminded_pairs)


def run_deadline_reminder_check() -> int:
    from redis.exceptions import RedisError
    from app.db.session import SessionLocal
    from app.services.realtime import publisher

    try:
        acquired = publisher.set("taskflow:lock:deadline_reminders", "1", nx=True, ex=50)
        if not acquired:
            return 0
    except RedisError:
        pass

    with SessionLocal() as db:
        try:
            return process_upcoming_deadline_notifications(db)
        except Exception:
            db.rollback()
            logger.exception("Lỗi khi quét thông báo sắp đến hạn công việc")
            return 0
