"""Meeting và tài liệu dự án (file lưu trên MinIO).

Quyền (theo project_members -> project_role_permissions -> permissions):
  - xem danh sách / tải file : project.view
  - tạo / sửa / hủy meeting  : task.manage   (chưa có mã quyền riêng cho meeting)
  - tải lên / xóa tài liệu   : document.manage
"""
import logging
import mimetypes
import os
import re
import uuid
from dataclasses import dataclass
from datetime import date as dt_date, datetime, time as dt_time, timezone
from urllib.parse import quote
from zoneinfo import ZoneInfo

from agent.store import project_collection_name, store as vector_store
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.config import settings
from app.db.session import get_db
from app.models.project import Project
from app.models.project_content import Meeting, MeetingAttendee, ProjectDocument
from app.models.project_member import ProjectMember
from app.models.task import ActivityLog
from app.models.user import User
from app.schemas.project_content import DocumentOut, MeetingCreate, MeetingOut, MeetingUpdate, validate_meeting_destination
from app.services import storage
from app.services.notification_service import notify_meeting
from app.services.realtime import commit_events, project_change
from app.services.document_jobs import enqueue_document_processing

router = APIRouter(prefix="/projects/{project_id}", tags=["meetings & documents"])
logger = logging.getLogger(__name__)

# Chỉ cho phép định dạng văn phòng/ảnh phổ biến. KHÔNG cho html/svg/js để tránh XSS khi tải về.
ALLOWED_EXTENSIONS = {
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx",
    "txt", "md", "csv", "png", "jpg", "jpeg", "gif", "webp", "zip",
}


@dataclass
class ProjectAccess:
    project_id: uuid.UUID
    user: User
    timezone: str


def project_permission(code: str):
    """Dependency: user phải là thành viên dự án và vai trò có quyền `code`."""

    def dependency(
        project_id: uuid.UUID,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ) -> ProjectAccess:
        member = db.execute(
            text(
                "SELECT p.timezone FROM project_members pm "
                "JOIN projects p ON p.id = pm.project_id AND p.deleted_at IS NULL "
                "WHERE pm.project_id = :pid AND pm.user_id = :uid"
            ),
            {"pid": project_id, "uid": user.id},
        ).first()
        if not member:
            # Không tiết lộ dự án có tồn tại hay không
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Không tìm thấy dự án")

        allowed = db.execute(
            text(
                "SELECT 1 FROM project_members pm "
                "JOIN project_role_permissions rp ON rp.role_id = pm.role_id "
                "JOIN permissions pe ON pe.id = rp.permission_id "
                "WHERE pm.project_id = :pid AND pm.user_id = :uid AND pe.code = :code"
            ),
            {"pid": project_id, "uid": user.id, "code": code},
        ).first()
        if not allowed:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Bạn không có quyền thực hiện thao tác này")
        return ProjectAccess(project_id=project_id, user=user, timezone=member[0])

    return dependency


def _log_activity(db: Session, access: ProjectAccess, entity_type: str, entity_id: uuid.UUID,
                  action: str, description: str, changes: dict | None = None) -> None:
    db.add(ActivityLog(
        project_id=access.project_id, actor_id=access.user.id,
        entity_type=entity_type, entity_id=entity_id, action=action,
        description=description, changes=changes or {},
    ))


# --------------------------------------------------------------------------- Meetings
def _meeting_out(m: Meeting, tz: str) -> MeetingOut:
    zone = ZoneInfo(tz)
    # SQLite drops tzinfo; stored timestamps still represent UTC. Never infer
    # their timezone from the API host's local clock.
    start = m.starts_at if m.starts_at.tzinfo else m.starts_at.replace(tzinfo=timezone.utc)
    end = m.ends_at if m.ends_at.tzinfo else m.ends_at.replace(tzinfo=timezone.utc)
    start, end = start.astimezone(zone), end.astimezone(zone)
    return MeetingOut(
        id=str(m.id), projectId=str(m.project_id), title=m.title,
        date=start.date().isoformat(), startTime=start.strftime("%H:%M"), endTime=end.strftime("%H:%M"),
        location=m.location, meetingUrl=m.meeting_url, description=m.description or "",
    )


@router.post("/meetings", response_model=MeetingOut, status_code=status.HTTP_201_CREATED)
def create_meeting(
    body: MeetingCreate,
    access: ProjectAccess = Depends(project_permission("task.manage")),
    db: Session = Depends(get_db),
):
    """
    Tạo meeting cho dự án.

    Input: JSON {title, date (YYYY-MM-DD), startTime (HH:MM), endTime (HH:MM), location, meetingUrl, description?}.
    Giờ được hiểu theo múi giờ của dự án (projects.timezone).
    Hiệu ứng: ghi `meetings`, thêm toàn bộ thành viên hiện tại vào `meeting_attendees`, ghi `activity_logs`.
    Output: 201 MeetingOut; 403 không có quyền; 404 không phải thành viên; 422 dữ liệu sai.
    """
    zone = ZoneInfo(access.timezone)
    meeting = Meeting(
        project_id=access.project_id,
        created_by=access.user.id,
        title=body.title,
        description=body.description,
        location=body.location,
        starts_at=datetime.combine(body.date, body.startTime, tzinfo=zone).astimezone(timezone.utc),
        ends_at=datetime.combine(body.date, body.endTime, tzinfo=zone).astimezone(timezone.utc),
        meeting_url=body.meetingUrl,
    )
    db.add(meeting)
    db.flush()

    member_ids = db.scalars(
        select(ProjectMember.user_id).where(ProjectMember.project_id == access.project_id)
    ).all()
    db.add_all(MeetingAttendee(meeting_id=meeting.id, user_id=uid) for uid in member_ids)

    _log_activity(db, access, "meeting", meeting.id, "meeting_created", f"đã tạo meeting · {meeting.title}")
    commit_events(db, project_change(access.project_id, "meetings.changed"))
    db.refresh(meeting)
    return _meeting_out(meeting, access.timezone)


MEETING_CHANGE_FIELDS = {
    # trường API -> khóa trong nhật ký (khớp FIELD_LABELS ở activity_log_service)
    "title": "title", "date": "meetingDate", "startTime": "meetingStart", "endTime": "meetingEnd",
    "location": "location", "meetingUrl": "meetingUrl", "description": "description",
}


def compute_meeting_update(current: MeetingOut, body: MeetingUpdate) -> tuple[dict, dict]:
    """
    Gộp giá trị hiện tại với các trường được gửi lên (hàm thuần, dễ test).
    Trả về (giá trị mới đầy đủ, changes) — changes chỉ chứa trường thật sự khác, dạng {khóa: {old, new}}.
    """
    sent = body.model_dump(exclude_unset=True, exclude_none=True)
    merged = current.model_dump()
    for field, value in sent.items():
        merged[field] = value.isoformat() if field == "date" else value.strftime("%H:%M") if field in ("startTime", "endTime") else value
    if merged["endTime"] <= merged["startTime"]:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Giờ kết thúc phải sau giờ bắt đầu")
    if "location" in sent or "meetingUrl" in sent:
        try:
            validate_meeting_destination(merged["location"], merged["meetingUrl"])
        except ValueError as error:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(error)) from error
    changes = {
        MEETING_CHANGE_FIELDS[f]: {"old": getattr(current, f) or None, "new": merged[f] or None}
        for f in MEETING_CHANGE_FIELDS if f in sent and merged[f] != getattr(current, f)
    }
    return merged, changes


def _project_name(db: Session, meeting: Meeting) -> str:
    project = db.get(Project, meeting.project_id)
    return project.name if project else ""


def describe_meeting_notification(changes: dict, merged: dict) -> str | None:
    """Nội dung thông báo khi sửa meeting; None nếu chỉ đổi tiêu đề/nội dung (không cần báo)."""
    title = f"“{merged['title']}”"
    parts = []
    if {"meetingDate", "meetingStart", "meetingEnd"} & set(changes):
        day = dt_date.fromisoformat(merged["date"]).strftime("%d/%m/%Y")
        parts.append(f"đã đổi lịch meeting {title} → {merged['startTime']}–{merged['endTime']}, {day}")
    if "meetingUrl" in changes:
        destination = "địa điểm hoặc link" if merged["location"] == "Phòng họp" else "link tham gia"
        parts.append(f"đã đổi {destination} meeting {title}")
    if "location" in changes:
        parts.append(f"đã đổi địa điểm meeting {title} → {merged['location']}")
    if not parts:
        return None
    return parts[0] if len(parts) == 1 else f"đã cập nhật meeting {title} (lịch/link/địa điểm)"


@router.patch("/meetings/{meeting_id}", response_model=MeetingOut)
def update_meeting(
    meeting_id: uuid.UUID,
    body: MeetingUpdate,
    access: ProjectAccess = Depends(project_permission("task.manage")),
    db: Session = Depends(get_db),
):
    """
    Sửa meeting (đổi lịch, link, địa điểm, tiêu đề, nội dung).

    Input: JSON chỉ gồm trường cần đổi: {title?, date?, startTime?, endTime?, location?, meetingUrl?, description?}.
    Giờ hiểu theo múi giờ của dự án. Gửi description rỗng để xóa nội dung.
    Hiệu ứng: cập nhật `meetings`; nếu có thay đổi thật thì ghi `activity_logs` (action "updated").
    Output: 200 MeetingOut; 403 không có quyền; 404 không thấy meeting (hoặc đã hủy / thuộc dự án khác); 422 dữ liệu sai.
    """
    meeting = (
        db.query(Meeting)
        .filter(Meeting.id == meeting_id, Meeting.project_id == access.project_id, Meeting.cancelled_at.is_(None))
        .first()
    )
    if not meeting:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Không tìm thấy meeting")

    current = _meeting_out(meeting, access.timezone)
    merged, changes = compute_meeting_update(current, body)
    if not changes:
        return current  # không có gì thay đổi: không ghi DB, không ghi nhật ký

    zone = ZoneInfo(access.timezone)
    day = dt_date.fromisoformat(merged["date"])
    meeting.title = merged["title"]
    meeting.location = merged["location"]
    meeting.meeting_url = merged["meetingUrl"]
    meeting.description = merged["description"] or None
    if "meetingDate" in changes or "meetingStart" in changes:
        meeting.starts_at = datetime.combine(
            day, dt_time.fromisoformat(merged["startTime"]), tzinfo=zone,
        ).astimezone(timezone.utc)
    if "meetingDate" in changes or "meetingEnd" in changes:
        meeting.ends_at = datetime.combine(
            day, dt_time.fromisoformat(merged["endTime"]), tzinfo=zone,
        ).astimezone(timezone.utc)

    _log_activity(db, access, "meeting", meeting.id, "updated", f"đã cập nhật meeting · {meeting.title}", changes)
    events = []
    message = describe_meeting_notification(changes, merged)
    if message:  # chỉ báo khi đổi lịch / link / địa điểm
        events = notify_meeting(db, meeting, access.user, "meeting_updated", message, _project_name(db, meeting), merged["date"])
    commit_events(db, project_change(access.project_id, "meetings.changed"), *events)
    db.refresh(meeting)
    return _meeting_out(meeting, access.timezone)


@router.delete("/meetings/{meeting_id}", status_code=status.HTTP_204_NO_CONTENT)
def cancel_meeting(
    meeting_id: uuid.UUID,
    access: ProjectAccess = Depends(project_permission("task.manage")),
    db: Session = Depends(get_db),
):
    """
    Hủy meeting (xóa mềm: đặt `cancelled_at`, meeting biến mất khỏi danh sách/lịch nhưng dữ liệu còn trong DB).

    Hiệu ứng: ghi `activity_logs` (action "deleted") và thông báo cho người tham dự.
    Output: 204 (kể cả đã hủy); 403 không có quyền; 404 không thấy meeting hoặc thuộc dự án khác.
    """
    meeting = (
        db.query(Meeting)
        .filter(Meeting.id == meeting_id, Meeting.project_id == access.project_id)
        .populate_existing()
        .with_for_update()
        .first()
    )
    if not meeting:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Không tìm thấy meeting")
    if meeting.cancelled_at is not None:
        db.commit()
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    meeting.cancelled_at = datetime.now(timezone.utc)
    _log_activity(db, access, "meeting", meeting.id, "deleted", f"đã hủy meeting · {meeting.title}")
    events = notify_meeting(db, meeting, access.user, "meeting_cancelled",
                            f"đã hủy meeting “{meeting.title}”", _project_name(db, meeting),
                            _meeting_out(meeting, access.timezone).date)
    commit_events(db, project_change(access.project_id, "meetings.changed"), *events)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/meetings", response_model=list[MeetingOut])
def list_meetings(
    access: ProjectAccess = Depends(project_permission("project.view")),
    db: Session = Depends(get_db),
):
    """Danh sách meeting chưa hủy của dự án, theo thời gian bắt đầu."""
    rows = (
        db.query(Meeting)
        .filter(Meeting.project_id == access.project_id, Meeting.cancelled_at.is_(None))
        .order_by(Meeting.starts_at)
        .all()
    )
    return [_meeting_out(m, access.timezone) for m in rows]


# --------------------------------------------------------------------------- Documents
def _format_size(n: int) -> str:
    if n < 1024 * 1024:
        return f"{max(n / 1024, 0.01):.2f} KB"
    return f"{n / 1024 / 1024:.2f} MB"


def _document_out(doc: ProjectDocument, updated_by_name: str) -> DocumentOut:
    ext = os.path.splitext(doc.name)[1].lstrip(".").upper() or "FILE"
    return DocumentOut(
        id=str(doc.id), name=doc.name, type=ext, size=_format_size(doc.size_bytes),
        updatedAt=doc.updated_at.isoformat(), updatedBy=updated_by_name,
        processingStatus=doc.processing_status, processingError=doc.processing_error,
    )


def _clean_filename(raw: str | None) -> str:
    name = (raw or "").replace("\\", "/").split("/")[-1]
    name = re.sub(r"[\x00-\x1f\x7f]", "", name).strip()
    return name[:255]


def _storage_unavailable() -> HTTPException:
    return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Không kết nối được kho lưu trữ tệp (MinIO)")


@router.get("/documents", response_model=list[DocumentOut])
def list_documents(
    access: ProjectAccess = Depends(project_permission("project.view")),
    db: Session = Depends(get_db),
):
    """Danh sách tài liệu chưa xóa, mới cập nhật nhất lên đầu."""
    rows = (
        db.query(ProjectDocument, User.full_name)
        .join(User, User.id == ProjectDocument.updated_by)
        .filter(ProjectDocument.project_id == access.project_id, ProjectDocument.deleted_at.is_(None))
        .order_by(ProjectDocument.updated_at.desc())
        .all()
    )
    return [_document_out(doc, name) for doc, name in rows]


@router.post("/documents", response_model=DocumentOut, status_code=status.HTTP_201_CREATED)
def upload_document(
    file: UploadFile = File(...),
    access: ProjectAccess = Depends(project_permission("document.manage")),
    db: Session = Depends(get_db),
):
    """
    Tải tài liệu lên MinIO và lưu metadata vào `project_documents`.

    Input: multipart/form-data, trường `file`. Tối đa MAX_UPLOAD_MB (mặc định 25 MB);
           chỉ nhận: pdf, doc(x), xls(x), ppt(x), txt, md, csv, png, jpg, gif, webp, zip.
    Output: 201 DocumentOut; 400 file rỗng/thiếu tên; 413 quá lớn; 415 sai định dạng; 503 MinIO lỗi.
    """
    name = _clean_filename(file.filename)
    if not name:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Thiếu tên tệp")
    ext = os.path.splitext(name)[1].lstrip(".").lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            "Định dạng không được hỗ trợ. Cho phép: " + ", ".join(sorted(ALLOWED_EXTENSIONS)),
        )

    file.file.seek(0, os.SEEK_END)
    size = file.file.tell()
    file.file.seek(0)
    if size == 0:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Tệp rỗng")
    if size > settings.MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(
            status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"Tệp vượt quá {settings.MAX_UPLOAD_MB} MB"
        )

    # Không tin Content-Type do client gửi: suy ra từ đuôi file
    mime = mimetypes.guess_type(f"x.{ext}")[0] or "application/octet-stream"
    # Khóa object do server sinh, không chứa tên người dùng -> không có path traversal / ký tự lạ
    object_key = f"projects/{access.project_id}/documents/{uuid.uuid4()}.{ext}"

    try:
        storage.put_object(object_key, file.file, size, mime)
    except storage.StorageError:
        raise _storage_unavailable()

    processable = ext in {"pdf", "doc", "docx"}
    doc = ProjectDocument(
        project_id=access.project_id, uploaded_by=access.user.id, updated_by=access.user.id,
        name=name, object_key=object_key, mime_type=mime, size_bytes=size,
        processing_status="queued" if processable else "unsupported",
        processing_error=None if processable else "Định dạng này được lưu trữ nhưng chưa hỗ trợ trích xuất nội dung.",
    )
    try:
        db.add(doc)
        db.flush()
        _log_activity(db, access, "document", doc.id, "created", f"đã tải lên tài liệu · {name}")
        commit_events(db, project_change(access.project_id, "documents.changed"))
    except Exception:
        db.rollback()
        storage.remove_object(object_key)  # tránh file mồ côi trên MinIO
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "Không lưu được thông tin tài liệu")
    db.refresh(doc)
    if processable:
        enqueue_document_processing(doc, db)
        db.refresh(doc)
    return _document_out(doc, access.user.full_name)


@router.post("/documents/{document_id}/process", response_model=DocumentOut)
def reprocess_document(
    document_id: uuid.UUID,
    access: ProjectAccess = Depends(project_permission("document.manage")),
    db: Session = Depends(get_db),
):
    """Tạo lại job xử lý cho tài liệu đã tải lên."""
    doc = _get_document(db, access, document_id)
    ext = os.path.splitext(doc.name)[1].lstrip(".").lower()
    if ext not in {"pdf", "doc", "docx"}:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Định dạng này chưa hỗ trợ xử lý nội dung")
    enqueue_document_processing(doc, db)
    db.refresh(doc)
    return _document_out(doc, access.user.full_name)


def _get_document(db: Session, access: ProjectAccess, document_id: uuid.UUID) -> ProjectDocument:
    doc = (
        db.query(ProjectDocument)
        .filter(
            ProjectDocument.id == document_id,
            ProjectDocument.project_id == access.project_id,  # chặn đọc tài liệu của dự án khác
            ProjectDocument.deleted_at.is_(None),
        )
        .first()
    )
    if not doc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Không tìm thấy tài liệu")
    return doc


@router.get("/documents/{document_id}/download")
def download_document(
    document_id: uuid.UUID,
    access: ProjectAccess = Depends(project_permission("project.view")),
    db: Session = Depends(get_db),
):
    """Tải tài liệu. Backend đọc từ MinIO và stream về (MinIO không mở trực tiếp ra trình duyệt)."""
    doc = _get_document(db, access, document_id)
    try:
        stream = storage.open_stream(doc.object_key)
    except storage.StorageError:
        raise _storage_unavailable()
    return StreamingResponse(
        stream,
        media_type=doc.mime_type,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(doc.name)}",
            "Content-Length": str(doc.size_bytes),
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete("/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(
    document_id: uuid.UUID,
    access: ProjectAccess = Depends(project_permission("document.manage")),
    db: Session = Depends(get_db),
):
    """Xóa tài liệu: đánh dấu deleted_at (giữ lịch sử), đồng thời xóa file gốc/bản đã xử lý trên MinIO
    và dữ liệu vector (Qdrant) để chatbot không còn trả lời từ tài liệu đã xóa."""
    doc = _get_document(db, access, document_id)
    doc.deleted_at = datetime.now(ZoneInfo("UTC"))
    doc.updated_by = access.user.id
    _log_activity(db, access, "document", doc.id, "deleted", f"đã xóa tài liệu · {doc.name}")
    object_keys = [k for k in (doc.object_key, doc.processed_object_key) if k]
    commit_events(db, project_change(access.project_id, "documents.changed"))
    for key in object_keys:
        try:
            storage.remove_object(key)
        except Exception:
            logger.exception("Could not remove %s from MinIO", key)
    try:
        vector_store.delete_source(
            f"project-document:{doc.id}", project_collection_name(str(doc.project_id))
        )
    except Exception:
        logger.exception("Could not remove deleted document %s from Qdrant", doc.id)
