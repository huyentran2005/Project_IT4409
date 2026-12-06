"""Interactive TaskFlow tools. Each turn is validated against the current project."""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import require_project_permission
from app.api.project_content import ProjectAccess, cancel_meeting, create_meeting, list_meetings
from app.api.project_invitations import invite_member
from app.api.project_permissions import list_project_members
from app.models.project_role import ProjectRole
from app.schemas.project_content import MeetingCreate
from app.schemas.project_member import InviteMemberRequest
from app.schemas.task import CreateTaskRequest, TaskResponse
from app.schemas.user import UserSummary
from app.services.evaluation_service import has_project_permission
from app.services.task_service import (
    check_task_manage_permission, create_task, delete_task, list_all_user_tasks, list_project_tasks,
)


class Choice(BaseModel):
    value: str
    label: str
    detail: str = ""
    task_id: str | None = None
    member: UserSummary | None = None


class ToolInvocation(BaseModel):
    command: str = Field(max_length=32)
    argument: str = Field(default="", max_length=300)
    answers: dict[str, str | list[str]] = Field(default_factory=dict, max_length=12)
    confirmed: bool = False


class ToolReply(BaseModel):
    kind: Literal["ask", "confirm", "result"] = "result"
    message: str
    field: str | None = None
    input_type: Literal["text", "date", "time", "single", "multi"] = "text"
    default: str | None = None
    options: list[Choice] = Field(default_factory=list)
    details: list[Choice] = Field(default_factory=list)
    error: str | None = None
    stats: dict[str, int] | None = None
    changed: Literal["task", "meeting"] | None = None


@dataclass(frozen=True)
class Step:
    field: str
    label: str
    input_type: Literal["text", "date", "time", "single", "multi"] = "text"
    choices: tuple[tuple[str, str], ...] = ()
    default: str | None = None
    max_length: int = 5000


TASK_STATUSES = (("backlog", "Cần làm"), ("in-progress", "Đang làm"), ("review", "Đang duyệt"), ("done", "Hoàn thành"))
TASK_TYPES = (("task", "Task"), ("story", "Story"), ("bug", "Bug"), ("epic", "Epic"))
TASK_PRIORITIES = (("low", "Thấp"), ("medium", "Trung bình"), ("high", "Cao"), ("urgent", "Khẩn cấp"))
INVITATION_ROLES = (("member", "Thành viên"), ("manager", "Quản lý"), ("viewer", "Chỉ xem"))
_check_invitation_permission = require_project_permission("member.manage")

CATALOG = (
    ("/chat", "Hỏi tài liệu dự án"),
    ("/create-task", "Tạo công việc"),
    ("/delete-task", "Xóa công việc"),
    ("/create-meeting", "Tạo cuộc họp"),
    ("/delete-meeting", "Hủy cuộc họp"),
    ("/my-task", "Công việc của tôi"),
    ("/my-task all", "Công việc của tôi trên tất cả dự án"),
    ("/members", "Thành viên dự án"),
    ("/add-member", "Mời thành viên"),
    ("/help", "Danh sách lệnh"),
    ("/cancel", "Hủy thao tác"),
)

STATUS_LABELS = dict(TASK_STATUSES)


def _ask(step: Step, options: list[Choice], error: str | None = None) -> ToolReply:
    return ToolReply(
        kind="ask", message=step.label, field=step.field, input_type=step.input_type,
        default=step.default, options=options, error=error,
    )


def _member_options(db: Session, access: ProjectAccess) -> list[Choice]:
    return [
        Choice(value=member.id, label=member.name, detail=member.email, member=UserSummary.model_validate(member.model_dump()))
        for member in list_project_members(db, access.project_id)
    ]


def _task_steps(today: date) -> tuple[Step, ...]:
    return (
        Step("title", "Tên công việc là gì?", max_length=300),
        Step("description", "Bạn mô tả công việc này thế nào?"),
        Step("assigneeIds", "Bạn muốn giao cho ai?", "multi"),
        Step("startDate", "Công việc bắt đầu ngày nào?", "date", default=today.isoformat()),
        Step("endDate", "Hạn hoàn thành là ngày nào?", "date", default=(today + timedelta(days=7)).isoformat()),
        Step("type", "Chọn loại công việc", "single", TASK_TYPES, "task"),
        Step("priority", "Chọn độ ưu tiên", "single", TASK_PRIORITIES, "medium"),
        Step("status", "Chọn trạng thái", "single", TASK_STATUSES, "backlog"),
    )


def _meeting_steps(today: date) -> tuple[Step, ...]:
    return (
        Step("title", "Tên cuộc họp là gì?", max_length=200),
        Step("date", "Cuộc họp diễn ra ngày nào?", "date", default=today.isoformat()),
        Step("startTime", "Cuộc họp bắt đầu lúc mấy giờ?", "time"),
        Step("endTime", "Cuộc họp kết thúc lúc mấy giờ?", "time"),
        Step("location", "Cuộc họp diễn ra ở đâu?", choices=(("Google Meet", "Google Meet"), ("Microsoft Teams", "Microsoft Teams")), max_length=255),
        Step("meetingUrl", "Link tham gia cuộc họp là gì?", max_length=2000),
        Step("description", "Nội dung cuộc họp là gì?", default=""),
    )


def _invalid_answer(step: Step, value: str | list[str], options: list[Choice]) -> str | None:
    if step.input_type == "multi":
        valid_ids = {option.value for option in options}
        return None if isinstance(value, list) and set(value) <= valid_ids else "Hãy chọn thành viên trong dự án."
    if not isinstance(value, str) or len(value) > step.max_length or (not value and step.default != ""):
        return "Hãy nhập giá trị hợp lệ."
    if step.input_type == "single" and value not in {option.value for option in options}:
        return "Hãy chọn một mục trong danh sách."
    try:
        if step.input_type == "date":
            date.fromisoformat(value)
        if step.input_type == "time" and time.fromisoformat(value).tzinfo is not None:
            return "Hãy nhập giờ theo múi giờ của dự án."
    except ValueError:
        return "Ngày hoặc giờ không hợp lệ."
    return None


def _create_reply(db: Session, access: ProjectAccess, call: ToolInvocation, client_ip: str | None) -> ToolReply:
    today = datetime.now(ZoneInfo(access.timezone)).date()
    task = call.command == "/create-task"
    steps = _task_steps(today) if task else _meeting_steps(today)
    answers = {name: value.strip() if isinstance(value, str) else value for name, value in call.answers.items()}
    if call.argument.strip():
        answers.setdefault("title", call.argument.strip())
    details = []
    step_options = {}
    for step in steps:
        options = _member_options(db, access) if step.input_type == "multi" else [
            Choice(value=value, label=label) for value, label in step.choices
        ]
        step_options[step.field] = options
        if step.field not in answers:
            return _ask(step, options)
        answer = answers[step.field]
        error = _invalid_answer(step, answer, options)
        if error:
            return _ask(step, options, error)
        labels = {option.value: option.label for option in options}
        display = ", ".join(labels[member] for member in answer) if isinstance(answer, list) else labels.get(answer, answer)
        details.append(Choice(value=step.field, label=step.label, detail=display or ("Chưa giao" if step.input_type == "multi" else "Bỏ qua")))

    try:
        payload = (CreateTaskRequest if task else MeetingCreate).model_validate(answers)
    except ValidationError as exc:
        issue = exc.errors(include_input=False, include_url=False)[0]
        field = next(iter(issue["loc"]), "endDate" if task else "endTime")
        step = next((item for item in steps if item.field == field), steps[-1])
        return _ask(step, step_options[step.field], issue["msg"].removeprefix("Value error, "))

    if not call.confirmed:
        if not task:
            members = _member_options(db, access)
            details.append(Choice(value="attendees", label="Người tham gia", detail=", ".join(member.label for member in members)))
        return ToolReply(
            kind="confirm", message="Xác nhận tạo công việc?" if task else "Xác nhận tạo cuộc họp?",
            details=details,
        )

    if isinstance(payload, CreateTaskRequest):
        result = create_task(
            db, project_id=access.project_id, current_user=access.user, payload=payload, client_ip=client_ip,
        )
        return ToolReply(message="Đã tạo công việc.", changed="task", options=[_task_option(result)])
    meeting = create_meeting(payload, access, db)
    return ToolReply(message="Đã tạo cuộc họp.", changed="meeting", details=[
        Choice(value=meeting.id, label=meeting.title, detail=f"{meeting.date} · {meeting.startTime}–{meeting.endTime}"),
    ])


def _task_option(task: TaskResponse) -> Choice:
    return Choice(
        value=task.id, label=f"{task.key} · {task.title}", task_id=task.id,
        detail=" · ".join(part for part in (task.projectName, STATUS_LABELS.get(task.status, task.status), task.endDate) if part),
    )


def _project_tasks(db: Session, access: ProjectAccess) -> list[TaskResponse]:
    return list_project_tasks(db, project_id_or_alias=str(access.project_id), current_user=access.user)


def _delete_reply(db: Session, access: ProjectAccess, call: ToolInvocation, client_ip: str | None) -> ToolReply:
    task = call.command == "/delete-task"
    if task:
        options = [_task_option(item) for item in _project_tasks(db, access)]
    else:
        options = [
            Choice(value=item.id, label=item.title, detail=f"{item.date} · {item.startTime}–{item.endTime}")
            for item in list_meetings(access, db)
        ]
    query = call.argument.strip().casefold()
    if query:
        options = [item for item in options if query in f"{item.label} {item.detail}".casefold()]
    field = Step("target", "Chọn công việc cần xóa" if task else "Chọn cuộc họp cần hủy", "single")
    selected = next((item for item in options if item.value == call.answers.get("target")), None)
    if not selected:
        return _ask(field, options) if options else ToolReply(message="Không tìm thấy mục phù hợp trong dự án.")
    if not call.confirmed:
        return ToolReply(
            kind="confirm", message="Xác nhận xóa công việc?" if task else "Xác nhận hủy cuộc họp?",
            details=[Choice(value="target", label=selected.label, detail=selected.detail)],
        )
    if task:
        delete_task(db, task_id=UUID(selected.value), current_user=access.user, client_ip=client_ip)
    else:
        cancel_meeting(UUID(selected.value), access, db)
    return ToolReply(
        message="Đã xóa công việc." if task else "Đã hủy cuộc họp.",
        changed="task" if task else "meeting",
        details=[Choice(value=selected.value, label=selected.label, detail=selected.detail)],
    )


def _my_tasks(db: Session, access: ProjectAccess, all_projects: bool) -> ToolReply:
    today = datetime.now(ZoneInfo(access.user.timezone if all_projects else access.timezone)).date()
    tasks = list_all_user_tasks(db, current_user=access.user) if all_projects else _project_tasks(db, access)
    mine = [
        task for task in tasks
        if task.status != "done" and any(member.id == str(access.user.id) for member in task.assignees)
    ]
    if all_projects:
        projects = {
            project_id for project_id in {task.projectId for task in mine}
            if has_project_permission(db, UUID(project_id), access.user.id, "project.view")
        }
        mine = [task for task in mine if task.projectId in projects]
    mine.sort(key=lambda item: (item.endDate, item.key))
    due_dates = [date.fromisoformat(task.endDate) for task in mine]
    return ToolReply(
        message="Công việc còn lại của bạn" if mine else "Bạn không còn công việc nào.",
        options=[_task_option(item) for item in mine],
        stats={
            "open": len(mine),
            "overdue": sum(due < today for due in due_dates),
            "dueSoon": sum(today <= due <= today + timedelta(days=7) for due in due_dates),
        },
    )


def _invitation_reply(db: Session, access: ProjectAccess, call: ToolInvocation) -> ToolReply:
    actor = _check_invitation_permission(access.project_id, access.user, db)
    email_step = Step("email", "Email người nhận", max_length=320)
    email = call.answers.get("email", call.argument.strip())
    if not email and "email" not in call.answers:
        return _ask(email_step, [])
    try:
        email = InviteMemberRequest.model_validate({"email": email}).email
    except ValidationError:
        return _ask(email_step, [], "Email không hợp lệ")

    project_roles = set(db.scalars(select(ProjectRole.code).where(ProjectRole.project_id == access.project_id)))
    role_options = [Choice(value=code, label=label) for code, label in INVITATION_ROLES if code in project_roles]
    if not role_options:
        return ToolReply(message="Dự án chưa có vai trò để mời thành viên.")
    roles = {option.value: option.label for option in role_options}
    role_step = Step("roleCode", "Chọn vai trò thành viên", "single", default="member" if "member" in roles else None)
    if "roleCode" not in call.answers:
        return _ask(role_step, role_options)
    role_code = call.answers["roleCode"]
    if not isinstance(role_code, str) or role_code not in roles:
        return _ask(role_step, role_options, "Hãy chọn một mục trong danh sách.")

    details = [
        Choice(value="email", label=email_step.label, detail=email),
        Choice(value="roleCode", label="Vai trò", detail=roles[role_code]),
    ]
    if not call.confirmed:
        return ToolReply(kind="confirm", message="Xác nhận gửi lời mời?", details=details)

    invitation = invite_member(
        access.project_id, InviteMemberRequest.model_validate({"email": email, "roleCode": role_code}), actor, db,
    )
    return ToolReply(message="Đã gửi lời mời", details=details + [
        Choice(value=invitation.id, label="Trạng thái", detail="Chờ chấp nhận"),
    ])


def run_tool(db: Session, access: ProjectAccess, call: ToolInvocation, client_ip: str | None) -> ToolReply:
    if call.command == "/help":
        return ToolReply(
            message="Danh sách lệnh",
            options=[Choice(value=command, label=command, detail=description) for command, description in CATALOG],
        )
    if call.command == "/my-task":
        if call.argument.strip().lower() not in {"", "all"}:
            raise HTTPException(400, "Dùng /my-task hoặc /my-task all.")
        return _my_tasks(db, access, call.argument.strip().lower() == "all")
    if call.command == "/members":
        query = call.argument.strip().casefold()
        members = list_project_members(db, access.project_id)
        return ToolReply(message="Thành viên dự án", details=[
            Choice(value=member.id, label=member.name, detail=f"{member.email} · {member.role.name}")
            for member in members if query in f"{member.name} {member.email}".casefold()
        ])
    if call.command == "/add-member":
        return _invitation_reply(db, access, call)
    if call.command in {"/create-task", "/create-meeting", "/delete-task", "/delete-meeting"}:
        check_task_manage_permission(db, access.project_id, access.user.id)
        if call.command.startswith("/create-"):
            return _create_reply(db, access, call, client_ip)
        return _delete_reply(db, access, call, client_ip)
    raise HTTPException(400, "Lệnh chưa được hỗ trợ. Gõ /help để xem danh sách lệnh.")
