-- Every query now sets user_id explicitly; without a default, an insert that forgets
-- its owner fails instead of silently landing in user 1's data.
ALTER TABLE blocks             ALTER COLUMN user_id DROP DEFAULT;
ALTER TABLE tasks              ALTER COLUMN user_id DROP DEFAULT;
ALTER TABLE categories         ALTER COLUMN user_id DROP DEFAULT;
ALTER TABLE block_templates    ALTER COLUMN user_id DROP DEFAULT;
ALTER TABLE habits             ALTER COLUMN user_id DROP DEFAULT;
ALTER TABLE settings           ALTER COLUMN user_id DROP DEFAULT;
ALTER TABLE sleep_logs         ALTER COLUMN user_id DROP DEFAULT;
ALTER TABLE daily_reviews      ALTER COLUMN user_id DROP DEFAULT;
ALTER TABLE push_subscriptions ALTER COLUMN user_id DROP DEFAULT;
ALTER TABLE sessions           ALTER COLUMN user_id DROP DEFAULT;
