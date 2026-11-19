-- Block templates table
CREATE TABLE IF NOT EXISTS block_templates (
    id BIGSERIAL PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    category_id BIGINT REFERENCES categories(id) ON DELETE SET NULL,
    weekdays INT[] NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Add template_date column and foreign key to blocks
ALTER TABLE blocks ADD COLUMN IF NOT EXISTS template_date DATE DEFAULT NULL;
ALTER TABLE blocks ADD CONSTRAINT fk_blocks_template FOREIGN KEY (template_id) REFERENCES block_templates(id) ON DELETE SET NULL;

-- Unique index for idempotent template application
CREATE UNIQUE INDEX IF NOT EXISTS idx_blocks_template_apply
ON blocks (template_id, template_date)
WHERE template_id IS NOT NULL AND template_date IS NOT NULL;

-- Settings table
CREATE TABLE IF NOT EXISTS settings (
    key VARCHAR(50) PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Default settings for awake window and schedule
INSERT INTO settings (key, value) VALUES
    ('target_bedtime', '23:00'),
    ('target_wake', '07:00'),
    ('close_day_time', '22:00')
ON CONFLICT (key) DO NOTHING;
