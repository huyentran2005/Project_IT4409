#!/usr/bin/env bash
# Invoked by GitHub Actions after uploading the release bundle.
set -Eeuo pipefail
umask 077

release_dir=$(cd "$1" && pwd)
image_prefix=$2
revision=$3
app_dir=${TASKFLOW_APP_DIR:-/opt/Project_IT4409}
[[ "$image_prefix" =~ ^ghcr\.io/[a-z0-9._/-]+$ ]] || exit 2
[[ "$revision" =~ ^[a-f0-9]{40}$ ]] || exit 2
cd "$app_dir"
[[ -f .env ]] || { echo 'Create the VPS .env first (see deploy/VPS.md).'; exit 1; }

# Lock also covers manual executions outside GitHub Actions.
exec 9>"$app_dir/.deploy.lock"
flock -n 9 || { echo 'Another deployment is running.'; exit 1; }

schema_hash=$(cd "$release_dir" && sha256sum database/*.sql | sha256sum | cut -d ' ' -f1)
if [[ -f .schema.sha256 && "$(cat .schema.sha256)" != "$schema_hash" ]]; then
    echo 'Database schema changed. Apply and verify a migration before updating .schema.sha256.'
    exit 1
fi

cat > "$release_dir/.images.env" <<EOF
BACKEND_IMAGE=$image_prefix-backend:$revision
FRONTEND_IMAGE=$image_prefix-frontend:$revision
MINIO_IMAGE=$image_prefix-minio:$revision
EOF

compose() {
    docker compose --project-directory "$app_dir" \
        --env-file "$app_dir/.env" --env-file "$release_dir/.images.env" \
        -f "$release_dir/compose.vps.yaml" "$@"
}

compose config --quiet
# Pull everything before changing running containers. Registry auth comes from
# a temporary DOCKER_CONFIG supplied by Actions and is deleted by that workflow.
compose pull
mkdir -p database backups
cp "$release_dir"/database/*.sql database/
compose up -d --no-build --wait --wait-timeout 180 db minio qdrant redis

table_count=$(compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT count(*) FROM information_schema.tables WHERE table_schema = '\''public'\'' AND table_type = '\''BASE TABLE'\''"')
if [[ "$table_count" == 0 ]]; then
    compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /database/schema.sql'
else
    if [[ ! -f .schema.sha256 ]]; then
        echo 'Existing database has no recorded schema baseline; review deploy/VPS.md before adopting it.'
        exit 1
    fi
    backup_file="backups/$(date -u +%Y%m%dT%H%M%SZ)-$revision.dump"
    compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$backup_file"
    [[ -s "$backup_file" ]] || { echo 'Database backup is empty.'; exit 1; }
fi

# Persist the baseline immediately after successful schema init so a failed app
# start can be retried safely without reinitializing an existing database.
printf '%s\n' "$schema_hash" > .schema.sha256
compose up -d --no-build --wait --wait-timeout 180
curl --fail --silent --show-error --retry 6 --retry-delay 5 --retry-connrefused http://127.0.0.1/health
curl --fail --silent --show-error http://127.0.0.1/ -o /dev/null
compose exec -T document-worker celery -A app.celery_app:celery_app inspect ping --timeout=10
compose ps
# Keep metadata on the last healthy release until all new checks pass.
if [[ -f .images.env ]]; then
    cp .images.env .images.previous.env
    cp compose.vps.yaml compose.previous.yaml
fi
cp "$release_dir/compose.vps.yaml" compose.vps.yaml
cp "$release_dir/.images.env" .images.env
echo "Deployed $revision"
