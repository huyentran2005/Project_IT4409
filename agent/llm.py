import json
import re
from pathlib import Path

import httpx

from .config import settings
from .providers import GEMINI_API, GEMINI_CHAT_MODEL, OPENROUTER_API, provider_for_key


async def _call_llm(prompt: str, api_key: str) -> str:
    """Chọn model từ API key của người dùng."""
    provider = provider_for_key(api_key)
    async with httpx.AsyncClient(timeout=60) as http:
        if provider == "gemini":
            response = await http.post(
                f"{GEMINI_API}/{GEMINI_CHAT_MODEL}:generateContent",
                headers={"x-goog-api-key": api_key},
                json={"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"temperature": 0.1}},
            )
        else:
            response = await http.post(
                f"{OPENROUTER_API}/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model": settings.openrouter_model,
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0.1,
                },
            )
        response.raise_for_status()
        data = response.json()
        content = (
            data["candidates"][0]["content"]["parts"][0]["text"]
            if provider == "gemini"
            else data["choices"][0]["message"]["content"]
        )
        if not isinstance(content, str) or not content.strip():
            raise ValueError("LLM trả về nội dung rỗng; kiểm tra model/cấu hình API.")
        return content


async def analyze_question(
    question: str, history: list[dict] | None = None, *, api_key: str
) -> list[str]:
    """Dùng LLM tách câu hỏi nhiều ý thành các truy vấn độc lập."""
    history_text = ""
    if history:
        history_text = "\n\nLỊCH SỬ GẦN ĐÂY:\n" + "\n".join(
            f"{item['role']}: {str(item['content'])[-1200:]}" for item in history[-8:]
        )
    prompt = (
        "Phân tích câu hỏi để phục vụ tìm kiếm tài liệu. Giữ ngôn ngữ của câu hỏi. "
        "Nếu câu hỏi có nhiều ý hoặc nhiều câu hỏi con, hãy tách thành các truy vấn ngắn, "
        "mỗi truy vấn tập trung vào một ý và vẫn giữ đủ ngữ cảnh cần thiết. "
        "Dùng lịch sử gần đây để làm rõ các câu hỏi tiếp nối ngắn hoặc đại từ. "
        "Nếu chỉ có một ý, trả lại chính câu hỏi đó. Tối đa 5 truy vấn. "
        "Chỉ trả về một mảng JSON các chuỗi, không giải thích.\n\n"
        f"Câu hỏi: {question}{history_text}"
    )
    try:
        raw = await _call_llm(prompt, api_key)
        start, end = raw.find("["), raw.rfind("]")
        parsed = json.loads(raw[start : end + 1]) if start >= 0 and end > start else None
        if isinstance(parsed, list):
            questions = [item.strip() for item in parsed if isinstance(item, str) and item.strip()]
            if questions:
                return questions[:5]
    except (KeyError, TypeError, ValueError):
        pass
    return [question]


def build_prompt(
    question: str,
    contexts: list[dict],
    sub_questions: list[str] | None = None,
    history: list[dict] | None = None,
    *,
    language: str = "vi",
) -> str:
    """Tạo prompt có đánh số context để LLM trích nguồn."""
    evidence = "\n\n".join(
        f"{item['text']}\nTài liệu: {item.get('source_name') or Path(item['source']).name}, trang: {item.get('page') or 'N/A'}"
        for item in contexts
    )
    breakdown = ""
    if sub_questions and len(sub_questions) > 1:
        breakdown = "Các ý cần trả lời đầy đủ:\n" + "\n".join(
            f"- {item}" for item in sub_questions
        ) + "\n\n"
    conversation = ""
    if history:
        conversation = "LỊCH SỬ CHAT GẦN ĐÂY (chỉ dùng để hiểu mạch hội thoại):\n" + "\n".join(
            f"{item['role']}: {str(item['content'])[-1200:]}" for item in history[-8:]
        ) + "\n\n"
    answer_language = "tiếng Anh" if language == "en" else "tiếng Việt"
    return (
        "Bạn là trợ lý hỏi đáp tài liệu. Chỉ dùng NGỮ CẢNH dưới đây; nếu thiếu dữ liệu hãy nói rõ. "
        "Lịch sử chỉ giúp hiểu câu hỏi tiếp nối; mọi kết luận phải được hỗ trợ bởi NGỮ CẢNH hiện tại. "
        f"Trả lời bằng {answer_language} ngắn gọn, bỏ câu mở đầu rườm rà. Dùng Markdown chuẩn: tiêu đề, đoạn văn, "
        "danh sách gạch đầu dòng và chữ đậm khi phù hợp; mỗi ý chính nằm trên một dòng. "
        "Không chèn số trích dẫn dạng [n] vào cuối câu hoặc đoạn; nguồn được hiển thị riêng bên dưới câu trả lời. "
        "Dùng ký tự mũi tên Unicode (→, ←, ↔), không viết mũi tên bằng LaTeX hoặc ký hiệu $. "
        "Không escape các ký hiệu Markdown và không bọc toàn bộ câu trả lời trong code block.\n\n"
        f"{conversation}CÂU HỎI: {question}\n\n{breakdown}NGỮ CẢNH:\n{evidence}"
    )


async def generate_answer(
    question: str,
    contexts: list[dict],
    sub_questions: list[str] | None = None,
    history: list[dict] | None = None,
    *,
    api_key: str,
    language: str = "vi",
) -> str:
    """Gọi Gemini hoặc OpenRouter để sinh câu trả lời từ context."""
    prompt = build_prompt(question, contexts, sub_questions, history, language=language)
    answer = await _call_llm(prompt, api_key)
    return re.sub(r"\s*\[\d+\](?=\s*(?:\n|$))", "", answer)
