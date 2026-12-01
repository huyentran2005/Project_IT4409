"""Browser session cookies and CSRF checks for cookie-authenticated operations."""
from urllib.parse import urlsplit

from fastapi import HTTPException, Request, Response
from app.core.config import settings

REFRESH_COOKIE = "taskflow_refresh"
AUTH_COOKIE_PATH = "/api/auth"


def cookie_secure() -> bool:
    if settings.AUTH_COOKIE_SECURE is not None:
        return settings.AUTH_COOKIE_SECURE
    return urlsplit(settings.FRONTEND_URL).scheme == "https"


def require_frontend_origin(request: Request) -> None:
    # SameSite alone does not protect against requests from sibling subdomains.
    frontend = urlsplit(settings.FRONTEND_URL)
    expected = f"{frontend.scheme}://{frontend.netloc}"
    if request.headers.get("origin") != expected:
        raise HTTPException(status_code=403, detail="Invalid request origin")


def set_refresh_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        REFRESH_COOKIE, token,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        path=AUTH_COOKIE_PATH, httponly=True, secure=cookie_secure(), samesite="lax",
    )
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"


def clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        REFRESH_COOKIE, path=AUTH_COOKIE_PATH,
        httponly=True, secure=cookie_secure(), samesite="lax",
    )
    response.headers["Cache-Control"] = "no-store"
