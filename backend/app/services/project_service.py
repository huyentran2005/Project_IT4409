import uuid
from sqlalchemy import bindparam, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload
from app.models.project import Project, Status
from app.models.project_member import ProjectMember
from app.models.project_role import ProjectRole
from app.models.task import Task
from app.models.user import User
from app.schemas.project import CreateProjectRequest, ProjectSummary
from app.schemas.user import user_to_summary

ALL_PERMS = ["project.manage", "member.manage", "task.manage", "document.manage", "project.view"]

# code, tên, mô tả, quyền mặc định (có thể chỉnh theo yêu cầu nhóm)
DEFAULT_ROLES = [
    ("owner", "Chủ dự án", "Toàn quyền với dự án", ALL_PERMS),
    ("manager", "Quản lý", "Quản lý thành viên, công việc và tài liệu",
     ["member.manage", "task.manage", "document.manage", "project.view"]),
    ("member", "Thành viên", "Tạo và cập nhật công việc, tài liệu",
     ["task.manage", "document.manage", "project.view"]),
    ("viewer", "Người xem", "Chỉ xem dự án", ["project.view"]),
]

# code, tên cột, category, màu, WIP limit (khớp board mặc định của frontend)
DEFAULT_STATUSES = [
    ("backlog", "Cần làm", "todo", "#64748b", None),
    ("in-progress", "Đang làm", "in_progress", "#2563eb", None),
    ("review", "Đang duyệt", "in_progress", "#d97706", None),
    ("done", "Hoàn thành", "done", "#0f9f8f", None),
]


class ProjectKeyExists(Exception):
    pass


PROJECT_CLOSED = "Dự án đã đóng. Chỉ trưởng nhóm có thể mở lại dự án."


def lock_project(db: Session, project_id: uuid.UUID, *, exclusive: bool = False) -> Project | None:
    # FOR KEY SHARE allows concurrent writes, including task_sequence updates,
    # but waits for the FOR UPDATE lock used to close or reopen the project.
    query = db.query(Project).filter(Project.id == project_id, Project.deleted_at.is_(None))
    return query.populate_existing().with_for_update(
        read=not exclusive, key_share=not exclusive
    ).first()


def can_manage_project_tasks(project: Project, member: ProjectMember | None) -> bool:
    if project.is_archived or member is None:
        return False
    if member.user_id == project.owner_id:
        return True

    role = member.role
    if role is None:
        return False
    if role.code == "owner":
        return True
    if role.permissions:
        return any(permission.code == "task.manage" for permission in role.permissions)
    # Older roles without configured permissions use the default role rules.
    return role.code in ("manager", "member")


def list_user_projects(db: Session, user: User) -> list[ProjectSummary]:
    """
    Lấy danh sách tất cả các dự án chưa xóa mà người dùng là thành viên.

    Input (Đầu vào):
        - db (Session): Phiên kết nối cơ sở dữ liệu.
        - user (User): Người dùng hiện tại.

    Output (Đầu ra):
        - list[ProjectSummary]: Danh sách thông tin tóm tắt của các dự án (kèm tiến độ % và thành viên).
    """
    projects = (
        db.query(Project, ProjectMember)
        .join(ProjectMember, ProjectMember.project_id == Project.id)
        .options(joinedload(ProjectMember.role).selectinload(ProjectRole.permissions))
        .filter(
            ProjectMember.user_id == user.id,
            Project.deleted_at.is_(None),
        )
        .order_by(Project.created_at.asc())
        .all()
    )
    results: list[ProjectSummary] = []
    for project, membership in projects:
        member_users = (
            db.query(User)
            .join(
                ProjectMember,
                (ProjectMember.user_id == User.id)
                & (ProjectMember.project_id == project.id),
            )
            .filter(User.deleted_at.is_(None))
            .order_by(ProjectMember.joined_at.asc())
            .all()
        )
        tasks = (
            db.query(Task.status_id)
            .filter(Task.project_id == project.id, Task.deleted_at.is_(None))
            .all()
        )
        done_status_ids = {
            row[0]
            for row in db.query(Status.id)
            .filter(Status.project_id == project.id, Status.category == "done")
            .all()
        }
        total_tasks = len(tasks)
        done_count = sum(1 for (sid,) in tasks if sid in done_status_ids)
        progress = round((done_count / total_tasks) * 100) if total_tasks > 0 else 0

        results.append(
            ProjectSummary(
                id=str(project.id),
                isArchived=project.is_archived,
                isOwner=project.owner_id == user.id,
                canManageTasks=can_manage_project_tasks(project, membership),
                timezone=project.timezone,
                key=project.key.upper(),
                name=project.name,
                description=project.description,
                color=project.color,
                progress=progress,
                totalTasks=total_tasks,
                doneTasks=done_count,
                members=[user_to_summary(u) for u in member_users],
            )
        )
    return results


def create_project(db: Session, owner: User, data: CreateProjectRequest) -> ProjectSummary:
    taken = db.execute(
        text(
            "SELECT 1 FROM projects "
            "WHERE owner_id = :owner AND upper(key) = :key AND deleted_at IS NULL"
        ),
        {"owner": owner.id, "key": data.key},
    ).first()
    if taken:
        raise ProjectKeyExists()

    try:
        project_id, project_timezone = db.execute(
            text(
                "INSERT INTO projects (owner_id, name, key, description, color) "
                "VALUES (:owner, :name, :key, :description, :color) RETURNING id, timezone"
            ),
            {"owner": owner.id, "name": data.name, "key": data.key,
             "description": data.description, "color": data.color},
        ).one()

        owner_role_id = None
        grant = text(
            "INSERT INTO project_role_permissions (role_id, permission_id) "
            "SELECT :rid, id FROM permissions WHERE code IN :codes"
        ).bindparams(bindparam("codes", expanding=True))
        for position, (code, name, desc, perm_codes) in enumerate(DEFAULT_ROLES):
            role_id = db.execute(
                text(
                    "INSERT INTO project_roles (project_id, code, name, description, is_system, position) "
                    "VALUES (:pid, :code, :name, :desc, true, :pos) RETURNING id"
                ),
                {"pid": project_id, "code": code, "name": name, "desc": desc, "pos": position},
            ).scalar_one()
            if code == "owner":
                owner_role_id = role_id
            db.execute(grant, {"rid": role_id, "codes": perm_codes})

        db.execute(
            text("INSERT INTO project_members (project_id, user_id, role_id) VALUES (:pid, :uid, :rid)"),
            {"pid": project_id, "uid": owner.id, "rid": owner_role_id},
        )

        for i, (code, name, category, color, wip) in enumerate(DEFAULT_STATUSES, start=1):
            db.execute(
                text(
                    "INSERT INTO statuses (project_id, code, name, category, color, position, wip_limit) "
                    "VALUES (:pid, :code, :name, :cat, :color, :pos, :wip)"
                ),
                {"pid": project_id, "code": code, "name": name, "cat": category,
                 "color": color, "pos": i * 1000, "wip": wip},
            )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        diagnostic = getattr(exc.orig, "diag", None)
        if getattr(diagnostic, "constraint_name", None) == "uq_projects_owner_key_active":
            raise ProjectKeyExists() from exc
        raise

    return ProjectSummary(
        isArchived=False, isOwner=True, canManageTasks=True, timezone=project_timezone,
        id=str(project_id), key=data.key, name=data.name, description=data.description,
        color=data.color, progress=0, members=[user_to_summary(owner)],
    )
