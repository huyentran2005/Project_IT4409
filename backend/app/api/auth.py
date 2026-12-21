import logging
import secrets
import urllib.parse
from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response, HTTPException, status
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session
from app.core.config import settings
from app.core.auth_cookies import (
    REFRESH_COOKIE, clear_refresh_cookie, cookie_secure,
    require_frontend_origin, set_refresh_cookie,
)
from app.db.session import get_db
from app.api.deps import get_current_user
from app.models.user import User
from app.schemas.user import UserSummary, user_to_summary
from app.schemas.user import ProfileUpdate, ProfileResponse
from app.services.google_oauth import (
    get_google_auth_url,
    exchange_google_code,
    get_google_user_info,
)
from app.services.github_oauth import (
    get_github_auth_url,
    exchange_github_code,
    get_github_user_info,
)
from app.schemas.auth import (
    AuthResponse,
    ForgotPasswordRequest,
    LoginRequest,
    RegisterRequest,
    ResetPasswordRequest,
)
from app.services.email_service import EmailDeliveryError, send_password_reset_email, smtp_is_configured
from app.services.auth_service import (
    AuthError,
    check_password_reset_rate,
    handle_google_login,
    handle_github_login,
    login_with_password,
    refresh_session,
    issue_password_reset,
    register_with_password,
    reset_password_with_token,
    revoke_session,
)

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger(__name__)


@router.get("/sso/google")
def sso_google_redirect(response: Response):
    """
    Khởi tạo phiên đăng nhập Google SSO và chuyển hướng người dùng sang Google.

    Input (Đầu vào):
        - Không yêu cầu tham số truyền vào từ client.

    Output (Đầu ra):
        - 302 Found (Redirect): Chuyển hướng trình duyệt tới màn hình đăng nhập Google (accounts.google.com).
        - Set-Cookie: `oauth_state` lưu mã ngẫu nhiên (max-age 10 phút, HttpOnly, SameSite=Lax) để phòng chống tấn công CSRF.
    """
    state = secrets.token_urlsafe(32)
    redirect_url = get_google_auth_url(state)

    res = RedirectResponse(url=redirect_url, status_code=status.HTTP_302_FOUND)
    res.set_cookie(
        key="oauth_state",
        value=state,
        max_age=600,
        httponly=True,
        samesite="lax",
        secure=cookie_secure(),
    )
    return res


@router.get("/sso/google/callback")
async def sso_google_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: Session = Depends(get_db),
):
    """
    Tiếp nhận mã authorization code từ Google sau khi người dùng xác thực và cấp quyền.

    Input (Đầu vào):
        - code (str, query param): Mã ủy quyền do Google trả về để đổi lấy Access Token.
        - state (str, query param): Chuỗi bảo mật ngẫu nhiên để xác thực phiên chống CSRF.
        - error (str, optional query param): Thông báo lỗi nếu người dùng hủy cấp quyền hoặc Google từ chối.
        - Cookie: `oauth_state` chứa mã state đã lưu ở bước khởi tạo.
        - Database Session: Kết nối PostgreSQL để tra cứu và lưu trữ tài khoản.

    Output (Đầu ra):
        - 302 Found (Redirect):
            + Thành công: Lưu refresh token vào cookie HttpOnly và điều hướng
              về `${FRONTEND_URL}/auth/callback` (không có token trong URL).
            + Thất bại: Điều hướng về Frontend kèm thông tin lỗi:
              `${FRONTEND_URL}?error={error_message}`
        - Xóa Cookie: `oauth_state` sau khi hoàn tất xác thực.
    """
    # 1. Người dùng bấm Cancel hoặc Google báo lỗi
    if error:
        error_url = f"{settings.FRONTEND_URL}?error={urllib.parse.quote(error)}"
        return RedirectResponse(url=error_url, status_code=status.HTTP_302_FOUND)

    if not code:
        error_url = f"{settings.FRONTEND_URL}?error=missing_code"
        return RedirectResponse(url=error_url, status_code=status.HTTP_302_FOUND)

    # 2. Bắt buộc có state và cookie trùng khớp để chống CSRF
    saved_state = request.cookies.get("oauth_state")
    if not saved_state or not state or not secrets.compare_digest(saved_state.encode(), state.encode()):
        error_url = f"{settings.FRONTEND_URL}?error=invalid_state"
        return RedirectResponse(url=error_url, status_code=status.HTTP_302_FOUND)

    try:
        # 3. Đổi authorization code lấy access token của Google
        token_data = await exchange_google_code(code)
        google_access_token = token_data.get("access_token")
        if not google_access_token:
            error_url = f"{settings.FRONTEND_URL}?error=failed_to_retrieve_google_token"
            return RedirectResponse(url=error_url, status_code=status.HTTP_302_FOUND)

        # 4. Lấy thông tin người dùng từ Google
        google_user_info = await get_google_user_info(google_access_token)

        # 5. Xử lý lưu / liên kết tài khoản trong Database
        client_ip = request.client.host if request.client else None
        user_agent = request.headers.get("user-agent")

        access_token, refresh_token, user = handle_google_login(
            db=db,
            google_user_info=google_user_info,
            client_ip=client_ip,
            user_agent=user_agent,
        )

        # The browser receives only an HttpOnly refresh cookie; no credentials in URLs.
        res = RedirectResponse(
            url=f"{settings.FRONTEND_URL}/auth/callback",
            status_code=status.HTTP_302_FOUND,
        )
        set_refresh_cookie(res, refresh_token)
        res.delete_cookie(key="oauth_state", secure=cookie_secure(), httponly=True, samesite="lax")
        return res

    except Exception:
        # Provider/internal exceptions can contain credentials or private details.
        error_msg = "sso_failed"
        error_url = f"{settings.FRONTEND_URL}?error={error_msg}"
        return RedirectResponse(url=error_url, status_code=status.HTTP_302_FOUND)


@router.get("/sso/github")
def sso_github_redirect(response: Response):
    """
    Khởi tạo phiên đăng nhập GitHub SSO và chuyển hướng người dùng sang GitHub.

    Input (Đầu vào):
        - Không yêu cầu tham số truyền vào từ client.

    Output (Đầu ra):
        - 302 Found (Redirect): Chuyển hướng trình duyệt tới màn hình ủy quyền GitHub (github.com/login/oauth/authorize).
        - Set-Cookie: `oauth_state` lưu mã ngẫu nhiên (max-age 10 phút, HttpOnly, SameSite=Lax) để phòng chống CSRF.
    """
    state = secrets.token_urlsafe(32)
    redirect_url = get_github_auth_url(state)

    res = RedirectResponse(url=redirect_url, status_code=status.HTTP_302_FOUND)
    res.set_cookie(
        key="oauth_state",
        value=state,
        max_age=600,
        httponly=True,
        samesite="lax",
        secure=cookie_secure(),
    )
    return res


@router.get("/sso/github/callback")
async def sso_github_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    error_description: str | None = None,
    db: Session = Depends(get_db),
):
    """
    Tiếp nhận mã authorization code từ GitHub sau khi người dùng xác thực và ủy quyền.

    Input (Đầu vào):
        - code (str, query param): Mã ủy quyền do GitHub trả về để đổi lấy Access Token.
        - state (str, query param): Chuỗi bảo mật ngẫu nhiên để xác thực phiên chống CSRF.
        - error (str, optional query param): Thông báo lỗi nếu người dùng hủy hoặc GitHub từ chối (vd: access_denied).
        - Cookie: `oauth_state` chứa mã state đã lưu ở bước khởi tạo.
        - Database Session: Kết nối PostgreSQL để tra cứu và lưu trữ tài khoản.

    Output (Đầu ra):
        - 302 Found (Redirect):
            + Thành công: Lưu refresh token vào cookie HttpOnly và điều hướng
              về `${FRONTEND_URL}/auth/callback` (không có token trong URL).
            + Thất bại: Điều hướng về Frontend kèm thông tin lỗi:
              `${FRONTEND_URL}?error={error_message}`
        - Xóa Cookie: `oauth_state` sau khi hoàn tất xác thực.
    """
    # 1. Người dùng bấm Cancel hoặc GitHub báo lỗi
    if error:
        err_detail = error_description or error
        error_url = f"{settings.FRONTEND_URL}?error={urllib.parse.quote(err_detail)}"
        return RedirectResponse(url=error_url, status_code=status.HTTP_302_FOUND)

    if not code:
        error_url = f"{settings.FRONTEND_URL}?error=missing_code"
        return RedirectResponse(url=error_url, status_code=status.HTTP_302_FOUND)

    # 2. Kiểm tra mã state chống tấn công CSRF
    saved_state = request.cookies.get("oauth_state")
    if not saved_state or not state or not secrets.compare_digest(saved_state.encode(), state.encode()):
        error_url = f"{settings.FRONTEND_URL}?error=invalid_state"
        return RedirectResponse(url=error_url, status_code=status.HTTP_302_FOUND)

    try:
        # 3. Đổi authorization code lấy access token của GitHub
        token_data = await exchange_github_code(code)
        github_access_token = token_data.get("access_token")
        if not github_access_token:
            err_msg = token_data.get("error_description") or token_data.get("error") or "failed_to_retrieve_github_token"
            error_url = f"{settings.FRONTEND_URL}?error={urllib.parse.quote(err_msg)}"
            return RedirectResponse(url=error_url, status_code=status.HTTP_302_FOUND)

        # 4. Lấy thông tin người dùng từ GitHub (đã xử lý bóc tách email private)
        github_user_info = await get_github_user_info(github_access_token)

        # 5. Xử lý lưu / liên kết tài khoản trong Database
        client_ip = request.client.host if request.client else None
        user_agent = request.headers.get("user-agent")

        access_token, refresh_token, user = handle_github_login(
            db=db,
            github_user_info=github_user_info,
            client_ip=client_ip,
            user_agent=user_agent,
        )

        # The browser receives only an HttpOnly refresh cookie; no credentials in URLs.
        res = RedirectResponse(
            url=f"{settings.FRONTEND_URL}/auth/callback",
            status_code=status.HTTP_302_FOUND,
        )
        set_refresh_cookie(res, refresh_token)
        res.delete_cookie(key="oauth_state", secure=cookie_secure(), httponly=True, samesite="lax")
        return res

    except Exception:
        # Provider/internal exceptions can contain credentials or private details.
        error_msg = "sso_failed"
        error_url = f"{settings.FRONTEND_URL}?error={error_msg}"
        return RedirectResponse(url=error_url, status_code=status.HTTP_302_FOUND)


@router.get("/me", response_model=ProfileResponse)
def get_current_user_profile(current_user: User = Depends(get_current_user)):
    """
    Lấy thông tin hồ sơ của người dùng hiện tại đang đăng nhập.

    Input (Đầu vào):
        - Header: Authorization: Bearer <access_token> (JWT token hợp lệ sinh ra khi đăng nhập).

    Output (Đầu ra):
        - Status 200 OK: Trả về đối tượng JSON UserSummary gồm:
            + id (str): Định danh UUID của người dùng.
            + name (str): Họ và tên hiển thị.
            + email (str): Địa chỉ email.
            + avatarUrl (str | None): Đường dẫn ảnh đại diện.
            + initials (str): Hai chữ cái viết tắt tên hiển thị.
            + color (str): Mã màu đại diện (#RRGGBB).
        - Status 401 Unauthorized: Nếu thiếu token, token không hợp lệ hoặc tài khoản bị khóa.
    """
    #cho api lấy hồ sơ trả cả số điện thoại
    return ProfileResponse(
        **user_to_summary(current_user).model_dump(),
        phone=current_user.phone,
    )

#endpoint cập nhật hồ sơ user đang đăng nhập
@router.patch("/me", response_model=ProfileResponse)
def update_current_user_profile(
    payload: ProfileUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Cập nhật hồ sơ của tài khoản đang đăng nhập."""
    changes = payload.model_dump(exclude_unset=True)

    if "name" in changes:
        current_user.full_name = changes["name"]

    if "phone" in changes:
        current_user.phone = changes["phone"] or None

    try:
        db.commit()
    except Exception:
        db.rollback()
        raise

    db.refresh(current_user)

    return ProfileResponse(
        **user_to_summary(current_user).model_dump(),
        phone=current_user.phone,
    )


_AUTH_STATUS = {
    "invalid_credentials": status.HTTP_401_UNAUTHORIZED,
    "invalid_token": status.HTTP_401_UNAUTHORIZED,
    "expired": status.HTTP_401_UNAUTHORIZED,
    "inactive": status.HTTP_403_FORBIDDEN,
    "email_taken": status.HTTP_409_CONFLICT,
}


def _raise(err: AuthError):
    raise HTTPException(
        status_code=_AUTH_STATUS.get(err.code, status.HTTP_400_BAD_REQUEST),
        detail=err.message,
    )


def _client_meta(request: Request) -> tuple[str | None, str | None]:
    return (request.client.host if request.client else None, request.headers.get("user-agent"))


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED,
             dependencies=[Depends(require_frontend_origin)])
def register(body: RegisterRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    """
    Đăng ký tài khoản bằng email + mật khẩu.

    Input: JSON {name, email, phone (đúng 10 chữ số), password (>= 8 ký tự)}.
    Output: 201 {accessToken, user} + HttpOnly refresh cookie; 409 nếu email đã tồn tại; 422 nếu dữ liệu sai.
    """
    ip, ua = _client_meta(request)
    try:
        access, refresh, user = register_with_password(
            db, name=body.name, email=body.email, password=body.password,
            phone=body.phone, client_ip=ip, user_agent=ua,
        )
    except AuthError as err:
        _raise(err)
    set_refresh_cookie(response, refresh)
    return AuthResponse(accessToken=access, user=user_to_summary(user))


@router.post("/login", response_model=AuthResponse, dependencies=[Depends(require_frontend_origin)])
def login(body: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    """
    Đăng nhập bằng email + mật khẩu.

    Input: JSON {email, password}.
    Output: 200 {accessToken, user} + HttpOnly refresh cookie; 401 sai thông tin; 403 tài khoản bị khóa.
    """
    ip, ua = _client_meta(request)
    try:
        access, refresh, user = login_with_password(
            db, email=body.email, password=body.password, client_ip=ip, user_agent=ua
        )
    except AuthError as err:
        _raise(err)
    set_refresh_cookie(response, refresh)
    return AuthResponse(accessToken=access, user=user_to_summary(user))


@router.post("/refresh", response_model=AuthResponse, dependencies=[Depends(require_frontend_origin)])
def refresh(request: Request, response: Response, db: Session = Depends(get_db)):
    """Đổi refresh token lấy cặp token mới (rotation). 401 nếu token sai/hết hạn/đã thu hồi."""
    token = request.cookies.get(REFRESH_COOKIE)
    if not token:
        raise HTTPException(status_code=401, detail="Missing refresh cookie")
    ip, ua = _client_meta(request)
    try:
        access, new_refresh, user = refresh_session(
            db, refresh_token=token, client_ip=ip, user_agent=ua
        )
    except AuthError as err:
        _raise(err)
    set_refresh_cookie(response, new_refresh)
    return AuthResponse(accessToken=access, user=user_to_summary(user))


@router.post("/logout", dependencies=[Depends(require_frontend_origin)])
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    """Revoke the browser refresh session and expire its HttpOnly cookie."""
    revoke_session(db, request.cookies.get(REFRESH_COOKIE))
    clear_refresh_cookie(response)
    return {"status": "ok"}


def _send_reset_email(recipient: str, user_name: str, token: str) -> None:
    """Chạy nền sau khi đã trả lời client: thời gian phản hồi không lộ email có tồn tại hay không."""
    reset_url = f"{settings.FRONTEND_URL.rstrip('/')}/reset-password#token={token}"
    if not smtp_is_configured():
        # Chỉ tới đây khi PASSWORD_RESET_LOG_LINK bật (môi trường phát triển).
        logger.warning("DEV password reset link for %s: %s", recipient, reset_url)
        return
    try:
        send_password_reset_email(
            recipient=recipient, user_name=user_name, reset_url=reset_url,
            expires_in_minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES,
        )
    except EmailDeliveryError:
        logger.exception("Could not send password reset email")


@router.post("/forgot-password", dependencies=[Depends(require_frontend_origin)])
def forgot_password(
    body: ForgotPasswordRequest,
    request: Request,
    background: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """
    Yêu cầu liên kết đặt lại mật khẩu qua email.

    Input: JSON {email}.
    Output: 200 {"status": "ok"} với MỌI email hợp lệ (đúng hay không đều như nhau để không lộ tài khoản);
            429 nếu một IP gửi quá nhiều yêu cầu; 503 nếu máy chủ chưa cấu hình gửi email.
    Hiệu ứng: nếu email thuộc tài khoản đang hoạt động, gửi (chạy nền) email có liên kết
    `{FRONTEND_URL}/reset-password#token=...`, hiệu lực PASSWORD_RESET_EXPIRE_MINUTES phút, dùng một lần.
    """
    if not smtp_is_configured() and not settings.PASSWORD_RESET_LOG_LINK:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Hệ thống chưa cấu hình gửi email. Vui lòng liên hệ quản trị viên.",
        )
    ip, _ = _client_meta(request)
    verdict = check_password_reset_rate(body.email, ip)
    if verdict == "ip_limited":
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Bạn đã yêu cầu quá nhiều lần. Vui lòng thử lại sau ít phút.",
        )
    if verdict == "ok":
        issued = issue_password_reset(db, email=body.email)
        if issued:
            user, token = issued
            background.add_task(_send_reset_email, user.email, user.full_name, token)
    return {"status": "ok"}


@router.post("/reset-password", dependencies=[Depends(require_frontend_origin)])
def reset_password(body: ResetPasswordRequest, response: Response, db: Session = Depends(get_db)):
    """
    Đặt mật khẩu mới bằng token trong email.

    Input: JSON {token, password (>= 8 ký tự)}.
    Output: 200 {"status": "ok"}; 400 nếu liên kết sai, hết hạn hoặc đã dùng; 422 nếu mật khẩu quá ngắn.
    Hiệu ứng: đổi mật khẩu, thu hồi mọi phiên đăng nhập của tài khoản (phải đăng nhập lại).
    """
    try:
        reset_password_with_token(db, token=body.token, new_password=body.password)
    except AuthError as err:
        _raise(err)
    clear_refresh_cookie(response)
    return {"status": "ok"}
