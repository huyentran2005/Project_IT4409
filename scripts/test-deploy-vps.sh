#!/usr/bin/env bash
# Exercise deployment decisions without connecting to a VPS or Docker daemon.
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$repo/outputs"
test_root=$(mktemp -d "$repo/outputs/deploy-test.XXXXXX")
case "$test_root" in "$repo"/outputs/deploy-test.*) ;; *) exit 2 ;; esac
trap 'rm -rf -- "$test_root"' EXIT
mkdir -p "$test_root/bin"

cat > "$test_root/bin/docker" <<'STUB'
#!/usr/bin/env bash
set -eu
printf '%s\n' "$*" >> "$FAKE_LOG"
case "$*" in
    *"SELECT count("*) printf '%s\n' "${FAKE_TABLE_COUNT:-0}" ;;
    *"pg_dump "*) [[ "${FAKE_EMPTY_BACKUP:-0}" == 1 ]] || echo 'database-dump' ;;
    *" pull") [[ "${FAKE_FAIL_PULL:-0}" != 1 ]] ;;
    *"up -d --no-build --wait --wait-timeout 180") [[ "${FAKE_FAIL_APP:-0}" != 1 ]] ;;
esac
STUB
printf '#!/usr/bin/env bash\nexit 0\n' > "$test_root/bin/curl"
printf '#!/usr/bin/env bash\nexit 0\n' > "$test_root/bin/flock"
chmod +x "$test_root/bin/"*
export PATH="$test_root/bin:$PATH"

prepare() {
    local name=$1
    export TASKFLOW_APP_DIR="$test_root/$name/app"
    release="$test_root/$name/release"
    export FAKE_LOG="$test_root/$name/docker.log"
    mkdir -p "$TASKFLOW_APP_DIR" "$release/database"
    printf '# test env\n' > "$TASKFLOW_APP_DIR/.env"
    cp "$repo/compose.vps.yaml" "$release/compose.vps.yaml"
    printf 'SELECT 1;\n' > "$release/database/schema.sql"
    unset FAKE_TABLE_COUNT FAKE_EMPTY_BACKUP FAKE_FAIL_PULL FAKE_FAIL_APP
}

deploy() {
    bash "$repo/scripts/deploy-vps.sh" "$release" ghcr.io/example/taskflow "$revision" \
        > "$test_root/deploy.log" 2>&1
}

revision=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
prepare fresh
deploy
[[ -s "$TASKFLOW_APP_DIR/.schema.sha256" && -s "$TASKFLOW_APP_DIR/.images.env" ]]
grep -q -- '-f /database/schema.sql' "$FAKE_LOG"
[[ ! -f "$TASKFLOW_APP_DIR/.images.previous.env" ]]
echo 'PASS: fresh database initialized and release saved'

export FAKE_TABLE_COUNT=12
revision=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
deploy
grep -q 'aaaaaaaa' "$TASKFLOW_APP_DIR/.images.previous.env"
grep -q 'bbbbbbbb' "$TASKFLOW_APP_DIR/.images.env"
[[ $(find "$TASKFLOW_APP_DIR/backups" -name '*.dump' | wc -l) == 1 ]]
[[ $(grep -c -- '-f /database/schema.sql' "$FAKE_LOG") == 1 ]]
echo 'PASS: existing database backed up without reinitializing'

export FAKE_FAIL_APP=1
revision=cccccccccccccccccccccccccccccccccccccccc
if deploy; then echo 'FAIL: unhealthy app accepted'; exit 1; fi
grep -q 'bbbbbbbb' "$TASKFLOW_APP_DIR/.images.env"
grep -q 'aaaaaaaa' "$TASKFLOW_APP_DIR/.images.previous.env"
echo 'PASS: failed app keeps last healthy release metadata'
unset FAKE_FAIL_APP

export FAKE_EMPTY_BACKUP=1
if deploy; then echo 'FAIL: empty backup accepted'; exit 1; fi
grep -q 'bbbbbbbb' "$TASKFLOW_APP_DIR/.images.env"
echo 'PASS: empty backup blocks rollout'
unset FAKE_EMPTY_BACKUP

: > "$FAKE_LOG"
printf 'SELECT 2;\n' >> "$release/database/schema.sql"
if deploy; then echo 'FAIL: schema change accepted'; exit 1; fi
[[ ! -s "$FAKE_LOG" ]]
echo 'PASS: schema changes rejected before Docker operations'

prepare pull-failure
export FAKE_FAIL_PULL=1
if deploy; then echo 'FAIL: registry failure accepted'; exit 1; fi
[[ ! -f "$TASKFLOW_APP_DIR/.images.env" && ! -d "$TASKFLOW_APP_DIR/database" ]]
echo 'PASS: pull failure leaves application files untouched'

prepare unknown-database
export FAKE_TABLE_COUNT=12
if deploy; then echo 'FAIL: database without baseline accepted'; exit 1; fi
[[ ! -f "$TASKFLOW_APP_DIR/.schema.sha256" && ! -f "$TASKFLOW_APP_DIR/.images.env" ]]
echo 'PASS: existing database without schema baseline requires review'
