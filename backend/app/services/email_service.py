import html
import smtplib
from email.message import EmailMessage
from email.utils import formataddr

from app.core.config import settings


class EmailDeliveryError(Exception):
    """Lỗi nghiệp vụ được phát sinh khi không thể gửi email."""

    pass


def smtp_is_configured() -> bool:
    """Mục đích:
        Kiểm tra các cấu hình SMTP tối thiểu đã được khai báo.

    Đầu vào:
        Không có; hàm đọc cấu hình SMTP từ biến môi trường của ứng dụng.
    Đầu ra:
        ``True`` nếu có SMTP host và email người gửi, ngược lại là ``False``.
    """
    return bool(settings.SMTP_HOST and settings.SMTP_FROM_EMAIL)


def _deliver_email(message: EmailMessage, error_message: str) -> None:
    try:
        if settings.SMTP_USE_SSL:
            smtp: smtplib.SMTP = smtplib.SMTP_SSL(
                settings.SMTP_HOST,
                settings.SMTP_PORT,
                timeout=settings.SMTP_TIMEOUT_SECONDS,
            )
        else:
            smtp = smtplib.SMTP(
                settings.SMTP_HOST,
                settings.SMTP_PORT,
                timeout=settings.SMTP_TIMEOUT_SECONDS,
            )

        with smtp:
            smtp.ehlo()
            if settings.SMTP_USE_TLS and not settings.SMTP_USE_SSL:
                smtp.starttls()
                smtp.ehlo()
            if settings.SMTP_USERNAME:
                smtp.login(settings.SMTP_USERNAME, settings.SMTP_PASSWORD)
            smtp.send_message(message)
    except (OSError, smtplib.SMTPException) as exc:
        raise EmailDeliveryError(error_message) from exc


def send_project_invitation_email(
    *,
    recipient: str,
    project_name: str,
    inviter_name: str,
    invite_url: str,
    expires_in_days: int = 7,
) -> None:
    """Mục đích:
        Tạo và gửi email mời người dùng tham gia dự án.

    Đầu vào:
        recipient: Địa chỉ email của người nhận lời mời.
        project_name: Tên dự án được mời tham gia.
        inviter_name: Tên người gửi lời mời.
        invite_url: Đường dẫn để người nhận mở và xử lý lời mời.
        expires_in_days: Số ngày lời mời còn hiệu lực, mặc định là 7 ngày.
    Đầu ra:
        Không trả về dữ liệu khi gửi thành công; phát sinh EmailDeliveryError
        nếu SMTP chưa được cấu hình hoặc quá trình gửi thư thất bại.
    """
    if not smtp_is_configured():
        raise EmailDeliveryError("SMTP chưa được cấu hình")

    safe_project = html.escape(project_name)
    safe_inviter = html.escape(inviter_name)
    safe_url = html.escape(invite_url, quote=True)

    message = EmailMessage()
    message["Subject"] = f"{inviter_name} mời bạn tham gia {project_name}"
    message["From"] = formataddr(
        (settings.SMTP_FROM_NAME, settings.SMTP_FROM_EMAIL)
    )
    message["To"] = recipient
    message.set_content(
        f"{inviter_name} đã mời bạn tham gia dự án {project_name}.\n\n"
        f"Mở lời mời: {invite_url}\n\n"
        f"Lời mời hết hạn sau {expires_in_days} ngày."
    )
    message.add_alternative(
        f"""
        <!doctype html>
        <html lang="vi">
          <body style="font-family:Arial,sans-serif;color:#1f2937;line-height:1.6">
            <div style="max-width:560px;margin:32px auto;padding:28px;border:1px solid #e5e7eb;border-radius:16px">
              <h2 style="margin-top:0">Lời mời tham gia dự án</h2>
              <p><strong>{safe_inviter}</strong> đã mời bạn tham gia dự án <strong>{safe_project}</strong>.</p>
              <p style="margin:28px 0">
                <a href="{safe_url}" style="display:inline-block;padding:12px 20px;color:#fff;background:#5b5ce2;text-decoration:none;border-radius:8px">
                  Xem lời mời
                </a>
              </p>
              <p style="font-size:13px;color:#6b7280">Lời mời hết hạn sau {expires_in_days} ngày. Bạn cần đăng nhập bằng đúng email nhận thư để chấp nhận hoặc từ chối.</p>
            </div>
          </body>
        </html>
        """,
        subtype="html",
    )

    _deliver_email(message, "Không thể gửi email lời mời")


def send_task_deadline_email(
    *,
    recipient: str,
    recipient_name: str,
    project_name: str,
    task_key: str,
    task_title: str,
    deadline_display: str,
    task_url: str,
) -> None:
    """Tạo và gửi email nhắc hạn trước 1 giờ cho thành viên chưa hoàn thành công việc."""
    if not smtp_is_configured():
        raise EmailDeliveryError("SMTP chưa được cấu hình")

    safe_recipient = html.escape(recipient_name)
    safe_project = html.escape(project_name)
    safe_key = html.escape(task_key)
    safe_title = html.escape(task_title)
    safe_deadline = html.escape(deadline_display)
    safe_url = html.escape(task_url, quote=True)

    message = EmailMessage()
    message["Subject"] = f"[TaskFlow] Sắp hết hạn công việc {task_key}: {task_title}"
    message["From"] = formataddr(
        (settings.SMTP_FROM_NAME, settings.SMTP_FROM_EMAIL)
    )
    message["To"] = recipient
    message.set_content(
        f"Xin chào {recipient_name},\n\n"
        f"Công việc {task_key} - {task_title} trong dự án {project_name} "
        f"sẽ hết hạn lúc {deadline_display} (còn khoảng 1 giờ nữa) và hiện chưa hoàn thành.\n\n"
        f"Xem công việc: {task_url}\n"
    )
    message.add_alternative(
        f"""
        <!doctype html>
        <html lang="vi">
          <body style="font-family:Arial,sans-serif;color:#1f2937;line-height:1.6">
            <div style="max-width:560px;margin:32px auto;padding:28px;border:1px solid #e5e7eb;border-radius:16px">
              <h2 style="margin-top:0;color:#dc2626">Nhắc hạn công việc sắp đến hạn</h2>
              <p>Xin chào <strong>{safe_recipient}</strong>,</p>
              <p>Công việc bạn được giao trong dự án <strong>{safe_project}</strong> còn khoảng <strong>1 giờ</strong> nữa sẽ hết hạn và hiện chưa ở trạng thái Hoàn thành:</p>
              <div style="margin:20px 0;padding:16px;background:#f9fafb;border-radius:10px;border:1px solid #e5e7eb">
                <p style="margin:0 0 6px"><strong>{safe_key}</strong> · {safe_title}</p>
                <p style="margin:0;font-size:14px;color:#b91c1c">Hạn chót: <strong>{safe_deadline}</strong></p>
              </div>
              <p style="margin:24px 0">
                <a href="{safe_url}" style="display:inline-block;padding:12px 20px;color:#fff;background:#5b5ce2;text-decoration:none;border-radius:8px">
                  Mở công việc
                </a>
              </p>
              <p style="font-size:13px;color:#6b7280">Vui lòng kiểm tra tiến độ và cập nhật trạng thái công việc đúng hạn.</p>
            </div>
          </body>
        </html>
        """,
        subtype="html",
    )

    _deliver_email(message, "Không thể gửi email nhắc hạn công việc")


def send_password_reset_email(
    *,
    recipient: str,
    user_name: str,
    reset_url: str,
    expires_in_minutes: int = 30,
) -> None:
    """Mục đích:
        Gửi email chứa liên kết đặt lại mật khẩu.

    Đầu vào:
        recipient: Email người nhận. user_name: Tên hiển thị. reset_url: Liên kết đặt lại
        (token nằm sau dấu #). expires_in_minutes: Thời hạn của liên kết.
    Đầu ra:
        None khi gửi thành công; phát sinh EmailDeliveryError nếu SMTP chưa cấu hình hoặc gửi lỗi.
    """
    if not smtp_is_configured():
        raise EmailDeliveryError("SMTP chưa được cấu hình")

    safe_name = html.escape(user_name)
    safe_url = html.escape(reset_url, quote=True)

    message = EmailMessage()
    message["Subject"] = "Đặt lại mật khẩu TaskFlow"
    message["From"] = formataddr((settings.SMTP_FROM_NAME, settings.SMTP_FROM_EMAIL))
    message["To"] = recipient
    message.set_content(
        f"Xin chào {user_name},\n\n"
        "Chúng tôi nhận được yêu cầu đặt lại mật khẩu TaskFlow của bạn.\n"
        f"Mở liên kết sau để đặt mật khẩu mới (hiệu lực {expires_in_minutes} phút, chỉ dùng một lần):\n"
        f"{reset_url}\n\n"
        "Nếu bạn không yêu cầu, hãy bỏ qua email này; mật khẩu hiện tại vẫn giữ nguyên."
    )
    message.add_alternative(
        f"""
        <!doctype html>
        <html lang="vi">
          <body style="font-family:Arial,sans-serif;color:#1f2937;line-height:1.6">
            <div style="max-width:560px;margin:32px auto;padding:28px;border:1px solid #e5e7eb;border-radius:16px">
              <h2 style="margin-top:0">Đặt lại mật khẩu</h2>
              <p>Xin chào <strong>{safe_name}</strong>, chúng tôi nhận được yêu cầu đặt lại mật khẩu TaskFlow của bạn.</p>
              <p style="margin:28px 0">
                <a href="{safe_url}" style="display:inline-block;padding:12px 20px;color:#fff;background:#5b5ce2;text-decoration:none;border-radius:8px">
                  Đặt mật khẩu mới
                </a>
              </p>
              <p style="font-size:13px;color:#6b7280">Liên kết có hiệu lực {expires_in_minutes} phút và chỉ dùng được một lần. Nếu bạn không yêu cầu, hãy bỏ qua email này; mật khẩu hiện tại vẫn giữ nguyên.</p>
            </div>
          </body>
        </html>
        """,
        subtype="html",
    )
    _deliver_email(message, "Không thể gửi email đặt lại mật khẩu")
