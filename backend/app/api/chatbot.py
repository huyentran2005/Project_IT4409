from pathlib import Path
from datetime import datetime, timezone
import uuid

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from sqlalchemy.orm import Session

from agent.qa import answer_question
from agent.config import settings as agent_settings
from agent.providers import GEMINI_CHAT_MODEL, OPENROUTER_API, provider_for_key
from agent.schemas import AskRequest, IngestRequest
from agent.service import ingest_path, safe_target
from agent.store import project_collection_name, store
from agent.taskflow_tools import ToolInvocation, ToolReply, run_tool
from app.api.project_content import ProjectAccess, project_permission
from app.api.tasks import _raise_http_error
from app.db.session import get_db
from app.models.project_chat import ProjectChatMessage, ProjectChatSession
from app.models.project_content import ProjectDocument
from app.schemas.project_chat import ProjectChatAskRequest
from app.services.task_service import TaskServiceError

router = APIRouter(prefix="/chatbot", tags=["document chatbot"])
project_router = APIRouter(prefix="/projects/{project_id}/chatbot", tags=["project document chatbot"])


@project_router.post("/tools", response_model=ToolReply)
def invoke_tool(
    body: ToolInvocation,
    request: Request,
    access: ProjectAccess = Depends(project_permission("project.view")),
    db: Session = Depends(get_db),
) -> ToolReply:
    try:
        return run_tool(db, access, body, request.client.host if request.client else None)
    except TaskServiceError as exc:
        _raise_http_error(exc)


def _chat_api_key(value: str | None, english: bool) -> str | None:
    key = (value or "").strip()
    if len(key) > 512 or any(not 33 <= ord(char) <= 126 for char in key):
        message = "The chatbot API key contains invalid characters." if english else "API key của chatbot chứa ký tự không hợp lệ."
        raise HTTPException(status_code=400, detail=message)
    return key or None


def _require_chat_api_key(value: str | None, english: bool) -> str:
    key = _chat_api_key(value, english)
    if not key:
        detail = (
            "Add a Gemini or OpenRouter API key in Settings to use the chatbot."
            if english else "Hãy nhập API key Gemini hoặc OpenRouter trong Cài đặt để dùng chatbot."
        )
        raise HTTPException(status_code=400, detail=detail)
    return key


def _provider_error(status: int, english: bool) -> HTTPException:
    if status in {400, 401, 403}:
        detail = "Check the chatbot API key and model access." if english else "Hãy kiểm tra API key và quyền truy cập model của chatbot."
        return HTTPException(status_code=400, detail=detail)
    if status == 429:
        detail = "The chatbot provider is rate limiting requests." if english else "Nhà cung cấp chatbot đang giới hạn lượt sử dụng."
        return HTTPException(status_code=429, detail=detail)
    return HTTPException(
        status_code=502,
        detail="Chatbot provider error." if english else "Nhà cung cấp chatbot gặp lỗi.",
    )


@project_router.get("/quota")
async def project_quota(
    access: ProjectAccess = Depends(project_permission("project.view")),
    x_chatbot_api_key: str | None = Header(default=None),
    accept_language: str = Header(default="vi"),
) -> dict:
    """Trả trạng thái quota an toàn, không bao giờ trả API key."""
    del access
    english = accept_language == "en"
    key = _chat_api_key(x_chatbot_api_key, english)
    if not key:
        return {"available": False, "provider": None, "model": None}
    provider = provider_for_key(key)
    if provider == "gemini":
        return {"available": False, "provider": provider, "model": GEMINI_CHAT_MODEL}
    model = agent_settings.openrouter_model
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(
                f"{OPENROUTER_API}/key",
                headers={"Authorization": f"Bearer {key}"},
            )
        response.raise_for_status()
        data = response.json().get("data", {})
        return {
            "available": True,
            "provider": provider,
            "model": model,
            "usage": data.get("usage"),
            "limit": data.get("limit"),
            "limitRemaining": data.get("limit_remaining"),
            "limitReset": data.get("limit_reset"),
        }
    except (httpx.HTTPError, ValueError):
        return {"available": False, "provider": provider, "model": model, "message": "Unable to read OpenRouter quota." if english else "Không đọc được quota OpenRouter."}


def _sources_out(contexts: list[dict]) -> list[dict]:
    """Trả mỗi tài liệu/trang một lần, theo thứ tự độ liên quan."""
    sources = []
    seen: set[tuple[str, int | str | None]] = set()
    for item in contexts:
        file_name = item.get("source_name") or item.get("file") or Path(item.get("source") or "").name
        page = item.get("page")
        identity = (item.get("source") or file_name, page)
        if identity in seen:
            continue
        seen.add(identity)
        sources.append({
            "file": file_name,
            "page": page,
            "headings": item.get("headings"),
            "score": item.get("score"),
        })
    return sources


@router.get("/health")
def health() -> dict:
    """Báo trạng thái kết nối từ backend tới Qdrant."""
    return {"ok": True, "qdrant": store.is_ready()}


@router.post("/ingest")
def ingest(request: IngestRequest) -> dict:
    """Nạp một file hoặc toàn bộ PDF/DOC/DOCX trong thư mục tài liệu."""
    try:
        return ingest_path(safe_target(request.path))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/ask")
async def ask(
    request: AskRequest,
    x_chatbot_api_key: str | None = Header(default=None),
    accept_language: str = Header(default="vi"),
) -> dict:
    """Hybrid search tài liệu và sinh câu trả lời bằng API key cá nhân."""
    english = accept_language == "en"
    api_key = _require_chat_api_key(x_chatbot_api_key, english)
    try:
        result = await answer_question(
            request.question, request.top_k, api_key=api_key, language="en" if english else "vi",
        )
        sources = _sources_out(result.pop("contexts", []))
        return {**result, "sources": sources}
    except httpx.HTTPStatusError as exc:
        raise _provider_error(exc.response.status_code, english) from None
    except Exception:
        raise HTTPException(status_code=500, detail="Unable to generate a chatbot answer." if english else "Không thể tạo câu trả lời từ chatbot.") from None


@project_router.post("/ask")
async def ask_project_documents(
    request: ProjectChatAskRequest,
    access: ProjectAccess = Depends(project_permission("project.view")),
    db: Session = Depends(get_db),
    x_chatbot_api_key: str | None = Header(default=None),
    accept_language: str = Header(default="vi"),
) -> dict:
    """Hỏi tài liệu dự án và lưu hội thoại riêng theo user/project."""
    english = accept_language == "en"
    api_key = _require_chat_api_key(x_chatbot_api_key, english)
    session = None
    if request.session_id:
        session = (
            db.query(ProjectChatSession)
            .filter(
                ProjectChatSession.id == request.session_id,
                ProjectChatSession.project_id == access.project_id,
                ProjectChatSession.user_id == access.user.id,
            )
            .first()
        )
        if not session:
            raise HTTPException(status_code=404, detail="Conversation not found." if english else "Không tìm thấy cuộc trò chuyện")

    history = []
    if session:
        recent_messages = (
            db.query(ProjectChatMessage)
            .filter(ProjectChatMessage.session_id == session.id)
            .order_by(ProjectChatMessage.created_at.desc())
            .limit(8)
            .all()
        )
        history = [
            {"role": item.role, "content": item.content}
            for item in reversed(recent_messages)
        ]

    try:
        docs = db.query(ProjectDocument.id).filter(
            ProjectDocument.project_id == access.project_id,
            ProjectDocument.deleted_at.is_(None),
            ProjectDocument.processing_status == "completed",
        )
        if request.document_ids:
            docs = docs.filter(ProjectDocument.id.in_(request.document_ids))
        source_filter = [f"project-document:{doc_id}" for (doc_id,) in docs.all()]
        if request.document_ids and len(source_filter) != len(set(request.document_ids)):
            raise HTTPException(status_code=400, detail="Some documents are still processing or do not belong to this project." if english else "Có tài liệu chưa xử lý xong hoặc không thuộc dự án.")
        result = await answer_question(
            request.question,
            request.top_k,
            collection_name=project_collection_name(str(access.project_id)),
            history=history,
            source_filter=source_filter,
            api_key=api_key,
            language="en" if english else "vi",
        )
        sources = _sources_out(result.pop("contexts", []))
        if not sources:
            result["answer"] = (
                "No matching processed documents were found. Upload a PDF or DOCX document first."
                if english else "Dự án chưa có tài liệu phù hợp đã được xử lý. Hãy tải tài liệu PDF hoặc DOCX lên trước."
            )
    except HTTPException:
        raise
    except httpx.HTTPStatusError as exc:
        raise _provider_error(exc.response.status_code, english) from None
    except Exception:
        raise HTTPException(status_code=500, detail="Unable to generate a chatbot answer." if english else "Không thể tạo câu trả lời từ chatbot.") from None

    if session is None:
        session = ProjectChatSession(
            project_id=access.project_id,
            user_id=access.user.id,
            title=request.question.strip()[:180],
        )
        db.add(session)
        db.flush()

    session.updated_at = datetime.now(timezone.utc)
    user_message = ProjectChatMessage(
        session_id=session.id,
        role="user",
        content=request.question.strip(),
        sources=[],
    )
    assistant_message = ProjectChatMessage(
        session_id=session.id,
        role="assistant",
        content=result["answer"],
        sources=sources,
    )
    db.add_all([user_message, assistant_message])
    db.commit()
    db.refresh(session)
    db.refresh(user_message)
    db.refresh(assistant_message)
    return {
        **result,
        "sessionId": str(session.id),
        "sources": sources,
        "messages": [
            _chat_message_out(user_message),
            _chat_message_out(assistant_message),
        ],
    }


def _chat_message_out(message: ProjectChatMessage) -> dict:
    return {
        "id": str(message.id),
        "role": message.role,
        "content": message.content,
        "sources": _sources_out(message.sources or []),
        "createdAt": message.created_at.isoformat(),
    }


@project_router.get("/history")
def list_project_chat_history(
    access: ProjectAccess = Depends(project_permission("project.view")),
    db: Session = Depends(get_db),
) -> list[dict]:
    sessions = (
        db.query(ProjectChatSession)
        .filter(
            ProjectChatSession.project_id == access.project_id,
            ProjectChatSession.user_id == access.user.id,
        )
        .order_by(ProjectChatSession.updated_at.desc())
        .all()
    )
    return [
        {
            "id": str(session.id),
            "title": session.title,
            "createdAt": session.created_at.isoformat(),
            "updatedAt": session.updated_at.isoformat(),
        }
        for session in sessions
    ]


@project_router.get("/history/{session_id}")
def get_project_chat_history(
    session_id: uuid.UUID,
    access: ProjectAccess = Depends(project_permission("project.view")),
    db: Session = Depends(get_db),
) -> dict:
    session = (
        db.query(ProjectChatSession)
        .filter(
            ProjectChatSession.id == session_id,
            ProjectChatSession.project_id == access.project_id,
            ProjectChatSession.user_id == access.user.id,
        )
        .first()
    )
    if not session:
        raise HTTPException(status_code=404, detail="Không tìm thấy cuộc trò chuyện")
    messages = (
        db.query(ProjectChatMessage)
        .filter(ProjectChatMessage.session_id == session.id)
        .order_by(ProjectChatMessage.created_at.asc())
        .all()
    )
    return {
        "id": str(session.id),
        "title": session.title,
        "messages": [_chat_message_out(message) for message in messages],
    }


@project_router.delete("/history")
def reset_project_chat_history(
    access: ProjectAccess = Depends(project_permission("project.view")),
    db: Session = Depends(get_db),
) -> dict:
    """Xóa mọi phiên và tin nhắn của user hiện tại trong project hiện tại."""
    deleted = (
        db.query(ProjectChatSession)
        .filter(
            ProjectChatSession.project_id == access.project_id,
            ProjectChatSession.user_id == access.user.id,
        )
        .delete(synchronize_session=False)
    )
    db.commit()
    return {"deletedSessions": deleted}
