-- Weekly review written in Claude Code (/weekly-review) from an export, saved per user and week.
CREATE TABLE IF NOT EXISTS weekly_ai_reviews (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    week_start DATE NOT NULL,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, week_start),
    CONSTRAINT chk_weekly_ai_reviews_monday CHECK (EXTRACT(ISODOW FROM week_start) = 1),
    CONSTRAINT chk_weekly_ai_reviews_content CHECK (char_length(btrim(content)) BETWEEN 1 AND 20000)
);
