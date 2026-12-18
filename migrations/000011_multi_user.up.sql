-- Multi-user: every person has their own data; existing data becomes user 1.
-- user_id columns get a temporary DEFAULT 1 so the app keeps working until every
-- query is scoped by user; a later migration drops those defaults.

CREATE TABLE IF NOT EXISTS users (
    id BIGSERIAL PRIMARY KEY,
    username VARCHAR(50) NOT NULL UNIQUE,
    display_name VARCHAR(100) NOT NULL DEFAULT '',
    -- NULL until set; user 1 falls back to AUTH_PASSWORD_HASH until then.
    password_hash TEXT,
    -- The one person who can view this user's schedule (read-only).
    partner_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_users_username CHECK (username ~ '^[a-z0-9_]{2,50}$'),
    CONSTRAINT chk_users_partner_not_self CHECK (partner_id IS NULL OR partner_id <> id)
);

-- The first account. Its name was changed from 'elvin' to 'admin' after this migration had
-- run in production: golang-migrate records only the version number, so databases that
-- already ran it keep their existing user 1; only fresh installs start with 'admin'.
INSERT INTO users (id, username, display_name) VALUES (1, 'admin', 'Admin')
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('users', 'id'), GREATEST((SELECT MAX(id) FROM users), 1));

-- Owner column on every per-person table (existing rows are backfilled to user 1).
ALTER TABLE blocks             ADD COLUMN IF NOT EXISTS user_id BIGINT NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE tasks              ADD COLUMN IF NOT EXISTS user_id BIGINT NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE categories         ADD COLUMN IF NOT EXISTS user_id BIGINT NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE block_templates    ADD COLUMN IF NOT EXISTS user_id BIGINT NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE habits             ADD COLUMN IF NOT EXISTS user_id BIGINT NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE settings           ADD COLUMN IF NOT EXISTS user_id BIGINT NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE sleep_logs         ADD COLUMN IF NOT EXISTS user_id BIGINT NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE daily_reviews      ADD COLUMN IF NOT EXISTS user_id BIGINT NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS user_id BIGINT NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE sessions           ADD COLUMN IF NOT EXISTS user_id BIGINT NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;

-- Uniqueness becomes per person.
ALTER TABLE categories DROP CONSTRAINT IF EXISTS categories_name_key;
ALTER TABLE categories ADD CONSTRAINT categories_user_name_key UNIQUE (user_id, name);

ALTER TABLE settings DROP CONSTRAINT IF EXISTS settings_pkey;
ALTER TABLE settings ADD CONSTRAINT settings_pkey PRIMARY KEY (user_id, key);

ALTER TABLE sleep_logs DROP CONSTRAINT IF EXISTS sleep_logs_pkey;
ALTER TABLE sleep_logs ADD CONSTRAINT sleep_logs_pkey PRIMARY KEY (user_id, date);

ALTER TABLE daily_reviews DROP CONSTRAINT IF EXISTS daily_reviews_pkey;
ALTER TABLE daily_reviews ADD CONSTRAINT daily_reviews_pkey PRIMARY KEY (user_id, date);

-- Each person can have one running block at a time.
DROP INDEX IF EXISTS idx_blocks_one_running;
CREATE UNIQUE INDEX IF NOT EXISTS idx_blocks_one_running
    ON blocks (user_id) WHERE actual_start_at IS NOT NULL AND actual_end_at IS NULL;

-- Lookups are always by owner first.
DROP INDEX IF EXISTS idx_blocks_start_end;
CREATE INDEX IF NOT EXISTS idx_blocks_user_start_end ON blocks (user_id, start_at, end_at);
DROP INDEX IF EXISTS idx_blocks_status_end;
CREATE INDEX IF NOT EXISTS idx_blocks_user_status_end ON blocks (user_id, status, end_at);
DROP INDEX IF EXISTS idx_tasks_status_due;
CREATE INDEX IF NOT EXISTS idx_tasks_user_status_due ON tasks (user_id, status, due_date);
DROP INDEX IF EXISTS idx_tasks_focus_date;
CREATE INDEX IF NOT EXISTS idx_tasks_user_focus_date ON tasks (user_id, focus_date) WHERE focus_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
