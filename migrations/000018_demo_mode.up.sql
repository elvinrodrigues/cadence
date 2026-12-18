-- Append-only migration for isolated, expiring demo visitor accounts.
-- Existing private users default to is_demo = false and are unaffected.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS demo_expires_at TIMESTAMPTZ;

ALTER TABLE users
    DROP CONSTRAINT IF EXISTS chk_users_demo_expiry;
ALTER TABLE users
    ADD CONSTRAINT chk_users_demo_expiry CHECK (NOT is_demo OR demo_expires_at IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_users_demo_expires
    ON users (is_demo, demo_expires_at) WHERE is_demo = true;
