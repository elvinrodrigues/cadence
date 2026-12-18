DROP INDEX IF EXISTS idx_users_demo_expires;
ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_users_demo_expiry;
ALTER TABLE users
    DROP COLUMN IF EXISTS demo_expires_at,
    DROP COLUMN IF EXISTS is_demo;
