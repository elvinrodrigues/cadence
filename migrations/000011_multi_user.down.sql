-- Back to single-user. Only safe while user 1 is the only user: rows of other
-- users would collide on the restored single-user unique keys, so they are removed first.
DELETE FROM users WHERE id <> 1;

DROP INDEX IF EXISTS idx_sessions_user;
DROP INDEX IF EXISTS idx_push_subscriptions_user;
DROP INDEX IF EXISTS idx_tasks_user_focus_date;
CREATE INDEX IF NOT EXISTS idx_tasks_focus_date ON tasks (focus_date) WHERE focus_date IS NOT NULL;
DROP INDEX IF EXISTS idx_tasks_user_status_due;
CREATE INDEX IF NOT EXISTS idx_tasks_status_due ON tasks (status, due_date);
DROP INDEX IF EXISTS idx_blocks_user_status_end;
CREATE INDEX IF NOT EXISTS idx_blocks_status_end ON blocks (status, end_at);
DROP INDEX IF EXISTS idx_blocks_user_start_end;
CREATE INDEX IF NOT EXISTS idx_blocks_start_end ON blocks (start_at, end_at);

DROP INDEX IF EXISTS idx_blocks_one_running;
CREATE UNIQUE INDEX IF NOT EXISTS idx_blocks_one_running
    ON blocks ((true)) WHERE actual_start_at IS NOT NULL AND actual_end_at IS NULL;

ALTER TABLE daily_reviews DROP CONSTRAINT IF EXISTS daily_reviews_pkey;
ALTER TABLE daily_reviews ADD CONSTRAINT daily_reviews_pkey PRIMARY KEY (date);
ALTER TABLE sleep_logs DROP CONSTRAINT IF EXISTS sleep_logs_pkey;
ALTER TABLE sleep_logs ADD CONSTRAINT sleep_logs_pkey PRIMARY KEY (date);
ALTER TABLE settings DROP CONSTRAINT IF EXISTS settings_pkey;
ALTER TABLE settings ADD CONSTRAINT settings_pkey PRIMARY KEY (key);
ALTER TABLE categories DROP CONSTRAINT IF EXISTS categories_user_name_key;
ALTER TABLE categories ADD CONSTRAINT categories_name_key UNIQUE (name);

ALTER TABLE sessions           DROP COLUMN IF EXISTS user_id;
ALTER TABLE push_subscriptions DROP COLUMN IF EXISTS user_id;
ALTER TABLE daily_reviews      DROP COLUMN IF EXISTS user_id;
ALTER TABLE sleep_logs         DROP COLUMN IF EXISTS user_id;
ALTER TABLE settings           DROP COLUMN IF EXISTS user_id;
ALTER TABLE habits             DROP COLUMN IF EXISTS user_id;
ALTER TABLE block_templates    DROP COLUMN IF EXISTS user_id;
ALTER TABLE categories         DROP COLUMN IF EXISTS user_id;
ALTER TABLE tasks              DROP COLUMN IF EXISTS user_id;
ALTER TABLE blocks             DROP COLUMN IF EXISTS user_id;

DROP TABLE IF EXISTS users;
