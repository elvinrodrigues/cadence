-- Sessions table: stores SHA-256 hash of active session tokens
CREATE TABLE IF NOT EXISTS sessions (
    token_hash VARCHAR(64) PRIMARY KEY,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

-- Categories table
CREATE TABLE IF NOT EXISTS categories (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    color VARCHAR(20) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Blocks table
CREATE TABLE IF NOT EXISTS blocks (
    id BIGSERIAL PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    category_id BIGINT REFERENCES categories(id) ON DELETE SET NULL,
    start_at TIMESTAMPTZ NOT NULL,
    end_at TIMESTAMPTZ NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'done', 'partial', 'skipped', 'moved')),
    skip_reason VARCHAR(50) CHECK (skip_reason IS NULL OR skip_reason IN ('tired', 'distracted', 'overran', 'priorities_changed', 'other')),
    move_count INT NOT NULL DEFAULT 0 CHECK (move_count >= 0),
    note TEXT NOT NULL DEFAULT '',
    template_id BIGINT DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_blocks_times CHECK (end_at > start_at),
    CONSTRAINT chk_blocks_skip_reason CHECK (status != 'skipped' OR skip_reason IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_blocks_start_end ON blocks(start_at, end_at);
CREATE INDEX IF NOT EXISTS idx_blocks_status_end ON blocks(status, end_at);
