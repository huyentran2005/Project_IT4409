#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

if [ -e .env ]; then
    echo '.env already exists; left unchanged.'
    exit 1
fi

origin=${1:-http://221.121.3.102}
case "$origin" in
    http://*|https://*) ;;
    *) echo 'Usage: bash scripts/init-vps-env.sh http://SERVER_IP'; exit 1 ;;
esac
case "$origin" in
    *[!a-zA-Z0-9.:/-]*) echo 'Origin contains unsupported characters.'; exit 1 ;;
esac
origin=${origin%/}
random_hex() {
    od -An -N32 -tx1 /dev/urandom | tr -d ' \n'
}
db_password=$(random_hex)
minio_password=$(random_hex)
jwt_secret=$(random_hex)

umask 077
set -C
cat > .env <<EOF
POSTGRES_USER=task_user
POSTGRES_PASSWORD=$db_password
POSTGRES_DB=task_db
MINIO_ROOT_USER=taskflow_storage
MINIO_ROOT_PASSWORD=$minio_password
MINIO_BUCKET=task-files
MINIO_SECURE=false
JWT_SECRET_KEY=$jwt_secret
JWT_ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=60
REFRESH_TOKEN_EXPIRE_DAYS=7
FRONTEND_URL=$origin
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=$origin/api/auth/sso/google/callback
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
GITHUB_REDIRECT_URI=$origin/api/auth/sso/github/callback
SMTP_HOST=
SMTP_USERNAME=
SMTP_PASSWORD=
SMTP_FROM_EMAIL=
QDRANT_COLLECTION=documents_native_bm25
DOCS_DIR=docs
CHUNK_SIZE=1200
CHUNK_OVERLAP=180
EOF
echo 'Created .env with private permissions and random service passwords. No secrets printed.'
