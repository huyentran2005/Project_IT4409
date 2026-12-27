\set ON_ERROR_STOP on

BEGIN;
SET LOCAL search_path = public;

CREATE UNIQUE INDEX IF NOT EXISTS uq_projects_owner_key_active
    ON projects (owner_id, upper(key)) WHERE deleted_at IS NULL;
DROP INDEX IF EXISTS uq_projects_key_active;

COMMIT;
