"""Provider selection for personally supplied chatbot API keys."""

from typing import Literal

GEMINI_CHAT_MODEL = "gemini-3.1-flash-lite"
GEMINI_EMBEDDING_MODEL = "gemini-embedding-2"
GEMINI_API = "https://generativelanguage.googleapis.com/v1beta/models"
OPENROUTER_API = "https://openrouter.ai/api/v1"


def provider_for_key(api_key: str) -> Literal["gemini", "openrouter"]:
    return "openrouter" if api_key.startswith("sk-or-v1-") else "gemini"
