# Tên miền của TaskFlow

Địa chỉ chính: `https://taskflow.aischool.io.vn`.
DNS: bản ghi A `taskflow` và `@` cùng trỏ tới `221.121.3.102`.
Firewall phía nhà cung cấp cho phép inbound TCP 80 và 443.

## HTTPS trên VPS

Caddy được cài từ kho Ubuntu chính thức của Caddy và chạy dưới systemd,
nghe cổng 443. Docker Nginx tiếp tục nghe cổng 80 để luồng CI/CD hiện tại
và các lệnh health check không phải đổi. Caddy dùng TLS-ALPN-01 trên 443
để cấp và tự gia hạn chứng chỉ Let's Encrypt.

File trong repo: `deploy/Caddyfile.aischool`.
File được áp dụng trên VPS: `/etc/caddy/Caddyfile`.
HTTPS ở tên miền gốc chuyển hướng tới subdomain TaskFlow.
Dùng URL HTTPS khi truy cập ứng dụng; proxy này không thực hiện redirect
HTTP vì Docker Nginx đang sở hữu cổng 80.

Sau khi sửa cấu hình Caddy trên VPS:

```bash
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl reload caddy
systemctl status caddy --no-pager
```

Trạng thái chứng chỉ:

```bash
journalctl -u caddy -n 50 --no-pager
```

## URL ứng dụng trong .env trên VPS

```dotenv
FRONTEND_URL=https://taskflow.aischool.io.vn
GOOGLE_REDIRECT_URI=https://taskflow.aischool.io.vn/api/auth/sso/google/callback
GITHUB_REDIRECT_URI=https://taskflow.aischool.io.vn/api/auth/sso/github/callback
AUTH_COOKIE_SECURE=true
```

Sau khi đổi các URL, tạo lại backend và worker để nạp cấu hình mới:

```bash
cd /opt/Project_IT4409
docker compose --env-file .env --env-file .images.env -f compose.vps.yaml up -d --no-deps --no-build --pull never --force-recreate --wait backend document-worker
```

Client ID và Client Secret OAuth cần cấu hình riêng trong .env của VPS;
thay URL không tự bổ sung các credential này. Khai báo callback tương ứng
trong Google Cloud và GitHub OAuth App. Không commit .env hay credential.

CI/CD tiếp tục dùng IP VPS để SSH. Caddy và kho chứng chỉ nằm ngoài container
ứng dụng nên được giữ lại qua các lần deploy thông thường. Không xóa dữ liệu
trong `/var/lib/caddy` khi dọn Docker images hoặc thư mục release.
