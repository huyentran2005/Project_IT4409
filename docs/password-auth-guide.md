# Hướng dẫn: Đăng nhập truyền thống (Email + Mật khẩu)

Bổ sung cho `docs/sso-guide.md`. Dùng **chung** bảng `users`, `auth_sessions` với SSO — **không cần sửa database**.

> Lưu ý: trang https://project.aiservice.vn/ là ứng dụng JS cần render/đăng nhập nên chưa đọc được giao diện thật. Logic dưới đây bám theo SRS TaskFlow (mục đăng ký/đăng nhập, JWT + refresh token, argon2) và luồng chuẩn của một web quản lý dự án. Nếu bạn gửi ảnh chụp màn hình trang đó, mình sẽ đối chiếu thêm.

## 1. Khớp với database

| Cột / bảng | Dùng cho đăng nhập mật khẩu |
|---|---|
| `users.email` (unique `lower(email)` khi `deleted_at IS NULL`) | định danh đăng nhập, luôn lưu chữ thường |
| `users.password_hash` | băm **Argon2id**; `NULL` = tài khoản chỉ có SSO |
| `users.full_name`, `phone` | điền từ form đăng ký |
| `users.email_verified_at` | `NULL` khi đăng ký bằng mật khẩu (chưa xác minh); SSO tự gán |
| `users.is_active`, `deleted_at` | khóa / xóa mềm → không đăng nhập được |
| `users.last_login_at` | cập nhật mỗi lần đăng nhập |
| `auth_sessions` | mỗi lần login/register tạo 1 dòng: `refresh_token_hash` (SHA-256), `expires_at` (7 ngày), `revoked_at` |

## 2. API mới (`/api/auth`)

| Method | Path | Body | Kết quả |
|---|---|---|---|
| POST | `/register` | `{name, email, phone (đúng 10 chữ số), password≥8}` | 201 `{accessToken, user} + HttpOnly refresh cookie`; 409 email đã tồn tại; 422 dữ liệu sai |
| POST | `/login` | `{email, password}` | 200 như trên; 401 sai thông tin; 403 tài khoản bị khóa |
| POST | `/refresh` | Cookie `taskflow_refresh` | 200 access token + cookie mới (rotation); 401 nếu sai/hết hạn/đã thu hồi |
| POST | `/logout` | Cookie `taskflow_refresh` | 200; thu hồi phiên và xóa cookie |
| GET | `/me` | Header `Bearer` | (đã có) |

## 3. Logic & bảo mật đã làm

1. **Argon2id** (`pwdlib`) – đúng yêu cầu SRS (bcrypt/argon2).
2. **Thông báo lỗi chung** "Email hoặc mật khẩu không đúng" + luôn verify hash giả khi email không tồn tại hoặc là tài khoản chỉ SSO → không lộ email nào đã đăng ký (user enumeration/timing).
3. **Đăng ký trùng email** (kể cả email đã có từ SSO) → 409, *không* tự gắn mật khẩu vào tài khoản SSO vì email chưa được xác minh.
4. **Chống pre-hijack**: nếu ai đó đăng ký mật khẩu bằng email của bạn, sau đó bạn đăng nhập Google/GitHub cùng email, hệ thống liên kết SSO nhưng **xóa `password_hash` cũ** và đặt `email_verified_at`. Kẻ tạo trước không còn vào được.
5. **Refresh token rotation**: mỗi lần `/refresh` thu hồi token cũ, cấp token mới. Token đã thu hồi bị dùng lại sẽ bị từ chối; không thu hồi các phiên khác vì request trùng có thể đến từ nhiều tab. Backend khóa bản ghi khi rotation; frontend dùng Web Locks để tuần tự hóa refresh giữa các tab cùng origin (HTTPS hoặc localhost).
6. Tài khoản bị khóa (`is_active=false`) hoặc xóa mềm không đăng nhập/refresh được.

## 4. File thay đổi

Backend: `core/security.py` (hash/verify mật khẩu), `schemas/auth.py` (mới), `services/auth_service.py` (register/login/refresh/revoke + chống pre-hijack), `api/auth.py` (4 endpoint).
Frontend: `services/apiClient.ts` (đọc thông báo lỗi từ `detail`), `services/authApi.ts`, `App.tsx` (khôi phục phiên bằng cookie, giữ access token trong bộ nhớ), `pages/AuthPage.tsx` (mật khẩu tối thiểu 8 ký tự khi đăng ký).

`AuthPage` và các lời gọi `authApi.login/register` đã có sẵn trong project, backend chỉ thiếu endpoint nên không cần đổi giao diện.

## 5. Chạy thử

```bash
cp .env.example .env
# BẮT BUỘC đổi JWT_SECRET_KEY:  python -c "import secrets;print(secrets.token_urlsafe(48))"
docker compose up --build
# frontend/.env:  VITE_USE_MOCKS=false   (mặc định true = dữ liệu giả, không gọi backend)
```

Kiểm tra bằng curl:

```bash
curl -c /tmp/taskflow-cookies -X POST localhost:8000/api/auth/register -H 'Origin: http://localhost:5173' -H 'Content-Type: application/json' \
  -d '{"name":"Nguyễn Văn A","email":"a@example.com","phone":"0123456789","password":"matkhau123"}'
curl -c /tmp/taskflow-cookies -X POST localhost:8000/api/auth/login -H 'Origin: http://localhost:5173' -H 'Content-Type: application/json' \
  -d '{"email":"a@example.com","password":"matkhau123"}'
curl localhost:8000/api/auth/me -H "Authorization: Bearer <accessToken>"
curl -b /tmp/taskflow-cookies -c /tmp/taskflow-cookies -X POST localhost:8000/api/auth/refresh -H 'Origin: http://localhost:5173'
```

Kiểm tra DB: `SELECT email, password_hash IS NOT NULL AS has_pw, email_verified_at FROM users;` và `SELECT user_id, expires_at, revoked_at FROM auth_sessions;`.

Checklist thử tay: đăng ký → vào dashboard · đăng ký lại cùng email → báo trùng · sai mật khẩu → báo chung · đăng xuất → `revoked_at` có giá trị · tài khoản chỉ SSO đăng nhập mật khẩu → báo chung · đăng nhập Google cùng email với tài khoản mật khẩu → vẫn vào được, `password_hash` thành NULL.

## 6. Chưa làm (SRS có nêu) – bước tiếp theo

- **Quên/đặt lại mật khẩu qua email** và **xác minh email**: cần bảng token (vd `password_reset_tokens`) + dịch vụ gửi mail; schema hiện chưa có nên chưa thêm.
- **Chống dò mật khẩu** (rate limit theo IP/email, khóa tạm): nên thêm `slowapi` hoặc Redis.

## 7. Phiên trình duyệt sau khi sửa issue #11

- Callback SSO chỉ redirect tới `/auth/callback`. Refresh token được đặt qua `Set-Cookie`, không đi qua URL hoặc JSON response.
- Cookie `taskflow_refresh`: HttpOnly, SameSite=Lax, Path=/api/auth, không có Domain, thời hạn theo `REFRESH_TOKEN_EXPIRE_DAYS`. Secure tự bật khi `FRONTEND_URL` dùng HTTPS. `AUTH_COOKIE_SECURE` chỉ dùng để ghi đè khi cấu hình môi trường có nhu cầu cụ thể.
- Frontend dùng `credentials: include`; access token chỉ nằm trong bộ nhớ. Khi tải lại trang, gọi POST `/api/auth/refresh` để khôi phục phiên. Khi API trả 401, refresh rồi thử lại một lần. Các token trong localStorage từ phiên bản cũ bị xóa; người dùng cần đăng nhập lại sau cập nhật.
- Các POST đăng nhập, đăng ký, refresh, logout và đổi mật khẩu yêu cầu header `Origin` khớp origin của `FRONTEND_URL` để chống CSRF. Client ngoài trình duyệt cũng cần gửi header này.
- Frontend và API phải cùng site (cùng scheme và registrable domain; localhost có thể khác port) để cookie SameSite=Lax hoạt động. Môi trường production dùng HTTPS cho cả hai. Không trộn localhost và 127.0.0.1.
- HttpOnly ngăn JavaScript đọc refresh token; XSS vẫn có thể thực hiện yêu cầu trong phiên người dùng và cần được phòng chống riêng.

Kiểm thử hồi quy:

```bash
cd backend
python -m unittest discover -s tests -p test_auth_browser_session.py -v
cd ../frontend
npm run test:auth
npm run build
```

Thử tích hợp với OAuth thật: đăng nhập Google/GitHub → URL callback không chứa token → dashboard; tải lại trang vẫn đăng nhập; truy cập từ invitation vẫn quay về invitation; đổi mật khẩu giữ phiên hiện tại; logout rồi tải lại trang phải hiện đăng nhập.
