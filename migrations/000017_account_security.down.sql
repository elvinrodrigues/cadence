DROP INDEX IF EXISTS idx_sessions_prev_token_hash;
ALTER TABLE sessions
    DROP COLUMN IF EXISTS prev_valid_until,
    DROP COLUMN IF EXISTS prev_token_hash,
    DROP COLUMN IF EXISTS rotated_at,
    DROP COLUMN IF EXISTS csrf_token_hash;

DROP TABLE IF EXISTS partner_invitations;
DROP TABLE IF EXISTS invitations;
