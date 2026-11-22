-- When work on a planned block actually started and stopped (planned vs actual).
ALTER TABLE blocks
    ADD COLUMN IF NOT EXISTS actual_start_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS actual_end_at TIMESTAMPTZ;

ALTER TABLE blocks ADD CONSTRAINT chk_blocks_actual_times CHECK (
    actual_end_at IS NULL OR (actual_start_at IS NOT NULL AND actual_end_at > actual_start_at)
);

-- At most one block can be running (started, not stopped) at a time.
CREATE UNIQUE INDEX IF NOT EXISTS idx_blocks_one_running
    ON blocks ((true)) WHERE actual_start_at IS NOT NULL AND actual_end_at IS NULL;

INSERT INTO settings (key, value) VALUES ('auto_apply_templates', 'true')
ON CONFLICT (key) DO NOTHING;
