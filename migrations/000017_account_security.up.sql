-- Append-only migration for account invitations, partner invitations, and session security.
-- Existing users, password hashes, IDs, schedules, and partner links are untouched.

CREATE TABLE IF NOT EXISTS invitations (
    id BIGSERIAL PRIMARY KEY,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    username VARCHAR(50),
    display_name VARCHAR(100) NOT NULL DEFAULT '',
    copy_from_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    consumed_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_invitations_username CHECK (username IS NULL OR username ~ '^[a-z0-9_]{2,50}$')
);
CREATE INDEX IF NOT EXISTS idx_invitations_expires_at ON invitations (expires_at);

CREATE TABLE IF NOT EXISTS partner_invitations (
    id BIGSERIAL PRIMARY KEY,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    inviter_user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    accepted_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    accepted_at TIMESTAMPTZ,
    declined_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    declined_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_partner_invitations_inviter ON partner_invitations (inviter_user_id, created_at DESC);

ALTER TABLE sessions
    ADD COLUMN IF NOT EXISTS csrf_token_hash VARCHAR(64),
    ADD COLUMN IF NOT EXISTS rotated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS prev_token_hash VARCHAR(64),
    ADD COLUMN IF NOT EXISTS prev_valid_until TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_sessions_prev_token_hash
    ON sessions (prev_token_hash) WHERE prev_token_hash IS NOT NULL;
