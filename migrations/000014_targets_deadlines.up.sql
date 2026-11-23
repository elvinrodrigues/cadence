-- Weekly time target per category (minutes, Mon–Sun IST); NULL = no target.
ALTER TABLE categories ADD COLUMN IF NOT EXISTS weekly_target_min INT;
ALTER TABLE categories ADD CONSTRAINT chk_categories_weekly_target
    CHECK (weekly_target_min IS NULL OR weekly_target_min BETWEEN 15 AND 6720);

-- Exams and other dates to count down to.
CREATE TABLE IF NOT EXISTS deadlines (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(120) NOT NULL,
    date DATE NOT NULL,
    category_id BIGINT REFERENCES categories(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_deadlines_title CHECK (char_length(btrim(title)) > 0)
);
CREATE INDEX IF NOT EXISTS idx_deadlines_user_date ON deadlines (user_id, date);
