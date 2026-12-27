import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.api.deps import get_current_user
from app.db.session import get_db
from app.models.project_member import ProjectMember
from app.models.user import User
from app.schemas.project import CreateProjectRequest, ProjectArchiveState, ProjectSummary
from app.services.realtime import commit_events
from app.services.project_service import (
    ProjectKeyExists,
    create_project,
    list_user_projects,
    lock_project,
)

router = APIRouter(prefix="/projects", tags=["projects"])


@router.patch("/{project_id}/archive", response_model=ProjectArchiveState)
def set_project_archive(
    project_id: uuid.UUID,
    payload: ProjectArchiveState,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    project = lock_project(db, project_id, exclusive=True)
    if project is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Không tìm thấy dự án.")
    if project.owner_id != current_user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Chỉ trưởng nhóm có thể đóng hoặc mở lại dự án.")

    if project.is_archived != payload.isArchived:
        # Keep deleted_at NULL so the project remains visible and its key stays reserved.
        project.is_archived = payload.isArchived
        event = {"type": "project.archive", "projectId": str(project_id), "isArchived": payload.isArchived}
        members = db.query(ProjectMember.user_id).filter(ProjectMember.project_id == project_id)
        commit_events(db, *((f"taskflow:inbox:{uid}", event) for (uid,) in members))
    return payload


@router.get("", response_model=list[ProjectSummary])
def list_projects_endpoint(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Lấy danh sách tất cả các dự án (chưa xóa) mà người dùng hiện tại là thành viên.

    Input (Đầu vào):
        - Authorization Header: Bearer <access_token>.

    Output (Đầu ra):
        - 200 OK: Danh sách list[ProjectSummary] (gồm id, key, name, description, color, progress, members).
        - 401 Unauthorized: Chưa đăng nhập hoặc token hết hạn.
    """
    return list_user_projects(db, current_user)


@router.post("", response_model=ProjectSummary, status_code=status.HTTP_201_CREATED)
def create_project_endpoint(
    payload: CreateProjectRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Tạo dự án mới; người tạo trở thành owner.

    Input: Header Authorization Bearer; JSON {name, key (1-8 chữ/số), description, color (#RRGGBB)}.
    Output: 201 ProjectSummary; 409 nếu người tạo đã dùng mã; 422 nếu dữ liệu sai; 401 nếu chưa đăng nhập.
    Ghi vào: projects, project_roles (4 vai trò), project_role_permissions, project_members, statuses (4 cột).
    """
    try:
        return create_project(db, current_user, payload)
    except ProjectKeyExists:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Bạn đã có dự án dùng mã '{payload.key}'. Hãy chọn mã khác.",
        )
