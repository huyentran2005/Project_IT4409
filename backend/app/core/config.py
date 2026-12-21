from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore"
    )

    PROJECT_NAME: str = "Task Management API"

    # Database
    DATABASE_URL: str = "postgresql+psycopg://task_user:task_password@localhost:5433/task_db"

    # Google SSO OAuth 2.0
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = "http://localhost:8000/api/auth/sso/google/callback"
    FRONTEND_URL: str = "http://localhost:5173"

    # GitHub SSO OAuth 2.0
    GITHUB_CLIENT_ID: str = ""
    GITHUB_CLIENT_SECRET: str = ""
    GITHUB_REDIRECT_URI: str = "http://localhost:8000/api/auth/sso/github/callback"

    # MinIO (lưu tài liệu)
    MINIO_ENDPOINT: str = "localhost:9000"
    MINIO_ROOT_USER: str = "minioadmin"
    MINIO_ROOT_PASSWORD: str = "minioadmin_password"
    MINIO_BUCKET: str = "task-files"
    MINIO_SECURE: bool = False
    MAX_UPLOAD_MB: int = 25

    # Document processing jobs
    CELERY_BROKER_URL: str = "redis://localhost:6379/0"

    # JWT Security
    JWT_SECRET_KEY: str = "taskflow_super_secret_jwt_key_it4409_2026"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    # None: infer HTTPS from FRONTEND_URL; override only for local development.
    AUTH_COOKIE_SECURE: bool | None = None

    # SMTP invitation email
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = ""
    SMTP_FROM_NAME: str = "TaskFlow"
    SMTP_USE_TLS: bool = True
    SMTP_USE_SSL: bool = False
    SMTP_TIMEOUT_SECONDS: int = 15

    # Quên mật khẩu: thời hạn liên kết đặt lại (phút).
    PASSWORD_RESET_EXPIRE_MINUTES: int = 30
    # Chỉ dùng khi phát triển: nếu SMTP chưa cấu hình, ghi liên kết đặt lại vào log backend
    # thay vì báo lỗi. Tuyệt đối không bật trên môi trường thật.
    PASSWORD_RESET_LOG_LINK: bool = False


settings = Settings()

