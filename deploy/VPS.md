# Triển khai VPS và CI/CD

VPS: Ubuntu 22.04, IP `221.121.3.102`, SSH port 22. Docker đã cài.
Ứng dụng: `/opt/Project_IT4409`.

## Luồng triển khai

- PR vào main: kiểm tra frontend, backend, khởi tạo thử schema PostgreSQL và cấu hình deploy.
- Frontend lint hiện là advisory vì có 4 lỗi React `set-state-in-effect` từ code có sẵn. Bỏ `continue-on-error: true` sau khi sửa chúng. Tests và build vẫn bắt buộc đạt.
- Push/merge main: build 3 images trên GitHub, push GHCR theo full commit SHA, rồi SSH vào VPS để pull và chạy.
- Backend image chứa sẵn agent/docs; worker dùng chung image. Frontend dùng Nginx. Chỉ mở cổng web 80.
- Database mới được khởi tạo một lần. Lần sau có backup PostgreSQL trước khi cập nhật ứng dụng. Schema SQL thay đổi thì dừng để xử lý migration thủ công.
- Sau deploy: kiểm tra health, trang chủ và Celery ping. Có thể gián đoạn ngắn khi thay container; không phải zero downtime.

## 1. Chuẩn bị VPS một lần

Windows PowerShell:

```powershell
scp D:\Project_IT4409\outputs\vps-deploy.tar.gz root@221.121.3.102:/opt/Project_IT4409/
```

Trong terminal SSH:

```bash
cd /opt/Project_IT4409
tar -xzf vps-deploy.tar.gz
if [ ! -f .env ]; then bash scripts/init-vps-env.sh http://221.121.3.102; fi
```

Script tạo mật khẩu PostgreSQL, MinIO và JWT ngẫu nhiên, quyền file 600. Giữ nguyên `.env` nếu đã tạo. Không cần build hoặc khởi tạo database thủ công; workflow thực hiện lần đầu.

## 2. Tạo SSH key riêng cho GitHub Actions

Windows PowerShell, ngoài cửa sổ SSH:

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.ssh" | Out-Null
ssh-keygen -t ed25519 -C "github-actions-it4409" -f "$env:USERPROFILE\.ssh\it4409_actions_v2"
```

Nhấn Enter hai lần để passphrase rỗng cho automation. Nếu file đã tồn tại, không ghi đè key cũ; dùng key đó hoặc chọn tên khác và sửa các lệnh tương ứng.

Chép file public key nguyên bản lên VPS (tránh lỗi mã hóa khi pipe qua PowerShell):

```powershell
scp "$env:USERPROFILE\.ssh\it4409_actions_v2.pub" root@221.121.3.102:/root/it4409_actions_v2.pub
ssh root@221.121.3.102
```

Trong phiên SSH trên VPS, kiểm tra file hợp lệ rồi thêm key:

```bash
ssh-keygen -lf /root/it4409_actions_v2.pub
```

Chỉ khi lệnh trên nhận diện đúng public key vừa tạo, chạy tiếp:

```bash
umask 077
mkdir -p /root/.ssh
printf '\n' >> /root/.ssh/authorized_keys
tr -d '\r' < /root/it4409_actions_v2.pub >> /root/.ssh/authorized_keys
printf '\n' >> /root/.ssh/authorized_keys
chmod 700 /root/.ssh
chmod 600 /root/.ssh/authorized_keys
exit
```

Quay lại Windows, xác nhận không cần nhập mật khẩu hoặc passphrase:

```powershell
ssh -o BatchMode=yes -o IdentitiesOnly=yes -i "$env:USERPROFILE\.ssh\it4409_actions_v2" root@221.121.3.102 "echo SSH_OK"
```

Nếu key đã có passphrase, dùng `ssh-keygen -p -f "$env:USERPROFILE\.ssh\it4409_actions_v2"`, nhập passphrase cũ và để trống passphrase mới, rồi kiểm tra lại. Đây phải là key riêng cho CI/CD.

Lấy host public key trong phiên SSH đang tin cậy trên VPS:

```bash
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
awk '{print "221.121.3.102 " $1 " " $2}' /etc/ssh/ssh_host_ed25519_key.pub
```

Fingerprint đã thấy lúc đăng nhập đầu: `SHA256:cvcpUSqQP/DfG/Dvyu5me5f4AkDS3qV4ZyE5/4Cnbko`.
Nếu VPS đã cài lại hoặc host key đổi, xác minh lại với nhà cung cấp.
Copy dòng có dạng `221.121.3.102 ssh-ed25519 AAAA...` để làm secret.

## 3. Cấu hình GitHub Environment và Secrets

Repository > Settings > Environments > New environment > tên `production`.
Giới hạn deployment branch là `main`. Thêm bốn environment secrets:

| Secret | Giá trị |
| --- | --- |
| VPS_HOST | 221.121.3.102 |
| VPS_USER | root |
| VPS_SSH_KEY | Toàn bộ private key it4409_actions_v2, gồm BEGIN/END |
| VPS_KNOWN_HOSTS | Dòng IP + ssh-ed25519 + public key vừa lấy trên VPS |

Copy private key vào clipboard rồi dán trực tiếp vào GitHub Secret:

```powershell
$ciPrivateKeyText = (Get-Content -Raw "$env:USERPROFILE\.ssh\it4409_actions_v2").Replace("`r", "").TrimEnd() + "`n"
Set-Clipboard -Value $ciPrivateKeyText
Remove-Variable ciPrivateKeyText
```

Lệnh chỉ copy vào clipboard. Dán ngay vào Value của `VPS_SSH_KEY`, không chạy lệnh copy khác trước khi dán. Chọn file không có đuôi `.pub`, gồm cả BEGIN/END và toàn bộ dòng ở giữa. Lỗi `error in libcrypto` khi deploy thường cần kiểm tra lại định dạng/nội dung secret này. Sau khi cập nhật secret, rerun sẽ dùng giá trị secret mới. Nếu có sửa file workflow, cần merge bản sửa vào main rồi dùng lần chạy mới; rerun một lần chạy cũ vẫn dùng mã workflow cũ.

Không gửi private key vào chat hoặc commit nó. SSH key này có quyền root; chỉ cấp cho repository và người được phép deploy.
Workflow dùng `GITHUB_TOKEN` tự động để push/pull GHCR; không cần PAT hay tài khoản Docker Hub. Token đi qua stdin SSH và Docker auth tạm trên VPS được xóa khi workflow kết thúc.
Nếu environment có required reviewer thì deployment sẽ đợi người đó duyệt.

## 4. Đưa workflow lên GitHub qua PR

Windows PowerShell, trong repo:

```powershell
git switch -c ci/vps-deploy
git add .github/workflows/deploy.yml .dockerignore .gitignore compose.vps.yaml docker/backend.vps.Dockerfile frontend/Dockerfile.vps frontend/nginx.vps.conf scripts/init-vps-env.sh scripts/deploy-vps.sh scripts/test-deploy-vps.sh deploy/VPS.md
git diff --cached --stat
git commit -m "ci: build images and deploy TaskFlow to VPS"
git push -u origin ci/vps-deploy
```

Chỉ commit các file liệt kê, không thêm `outputs/` hay `.env`. Nếu index có thay đổi riêng khác, bỏ stage chúng trước khi commit; lệnh `git diff --cached --stat` giúp kiểm tra. Thay đổi `compose.yaml` development trên máy không cần cho luồng này.
Tạo PR vào main, chờ checks đạt, review rồi merge. Theo dõi tab Actions > CI and deploy VPS.
Lần build MinIO đầu có thể lâu; các lần sau dùng cache.

Từ lần sau: nhánh tính năng > push > PR > checks > merge main > tự động deploy.
Có thể chạy lại từ Actions > CI and deploy VPS > Run workflow, chọn main.

## 5. Kiểm tra website

Mở `http://221.121.3.102`, đăng ký, đăng nhập, tạo dự án và upload file nhỏ.
Mở hai tab kiểm tra realtime.

Trên VPS:

```bash
cd /opt/Project_IT4409
docker compose --env-file .env --env-file .images.env -f compose.vps.yaml ps
curl -f http://127.0.0.1/health
docker compose --env-file .env --env-file .images.env -f compose.vps.yaml logs --tail=80 backend document-worker frontend
```

Nếu localhost hoạt động nhưng IP không vào được, kiểm tra inbound TCP 80 ở firewall VPS/nhà cung cấp. Không cần mở cổng PostgreSQL, MinIO, Redis, Qdrant.
HTTP bằng IP chỉ để kiểm tra ban đầu. Thêm domain và HTTPS trước khi dùng dữ liệu thật; khi đó cập nhật FRONTEND_URL, OAuth redirect URLs trong `.env` và cấu hình TLS.
SSO/SMTP cần thông tin nhà cung cấp riêng. Chatbot dùng API key cá nhân nhập trong Settings của ứng dụng. Dữ liệu local chưa được chuyển lên VPS.

## 6. Database, backup và rollback

Backup PostgreSQL nằm trong `backups/*.dump`, chưa bao gồm file MinIO. Copy backup ra ngoài VPS, sao lưu MinIO riêng và theo dõi dung lượng. Script không tự xóa backup hoặc image cũ. Không chạy `down -v` với dữ liệu cần giữ.

Nếu workflow báo schema changed: đọc diff SQL, tạo và chạy migration phù hợp sau khi backup, kiểm tra kết quả rồi mới ghi baseline mới. Nếu tiếp nhận database cũ chưa có baseline, xác nhận schema của nó khớp bộ SQL chuẩn bị deploy.
Chỉ sau khi đã xác minh, chạy lệnh sau trong bộ SQL của phiên bản tương ứng (không dùng để bỏ qua migration chưa chạy):

```bash
cd /opt/Project_IT4409
sha256sum database/*.sql | sha256sum | cut -d ' ' -f1 > .schema.sha256
```

Workflow chặn schema mới trước khi copy SQL vào thư mục ứng dụng. Vì vậy, khi có migration, lấy bộ SQL của commit đích từ GitHub hoặc thư mục release tạm được in trong log trước khi cập nhật baseline.

Nếu deploy mới thất bại và đã từng có bản chạy thành công, metadata vẫn trỏ đến bản thành công đó. Phục hồi bằng:

```bash
docker compose --env-file .env --env-file .images.env -f compose.vps.yaml up -d --no-build --wait
```

Nếu bản mới đã deploy thành công nhưng muốn quay về bản trước:

```bash
docker compose --env-file .env --env-file .images.previous.env -f compose.previous.yaml up -d --no-build --wait
cp .images.previous.env .images.env
cp compose.previous.yaml compose.vps.yaml
```

Rollback image không hoàn tác thay đổi dữ liệu. Workflow không tự rollback. Lần đầu chưa có bản cũ để quay lại.
