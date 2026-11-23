ALTER TABLE push_subscriptions
    DROP COLUMN IF EXISTS last_error,
    DROP COLUMN IF EXISTS last_failure_at,
    DROP COLUMN IF EXISTS last_attempt_at;
