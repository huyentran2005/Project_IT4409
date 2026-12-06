"""Điều phối phân tích câu hỏi, truy xuất ngữ cảnh và sinh câu trả lời."""

from asyncio import to_thread

from .llm import analyze_question, generate_answer
from .store import store


async def answer_question(
    question: str,
    top_k: int,
    collection_name: str | None = None,
    history: list[dict] | None = None,
    source_filter: list[str] | None = None,
    *,
    api_key: str,
    language: str = "vi",
) -> dict:
    sub_questions = await analyze_question(question, history, api_key=api_key)
    matches = await to_thread(
        store.search, sub_questions, top_k, collection_name=collection_name,
        source_filter=source_filter, api_key=api_key,
    )
    unique_contexts = {}
    for item in matches:
        identity = (item.get("source", ""), item.get("chunk", item.get("text", "")))
        unique_contexts.setdefault(identity, item)
    contexts = list(unique_contexts.values())

    if not contexts:
        return {
            "answer": "Chưa có dữ liệu phù hợp. Hãy gọi /ingest trước.",
            "sources": [],
            "sub_questions": sub_questions,
        }

    answer = await generate_answer(question, contexts, sub_questions, history, api_key=api_key, language=language)
    return {"answer": answer, "contexts": contexts, "sub_questions": sub_questions}
