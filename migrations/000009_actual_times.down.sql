DELETE FROM settings WHERE key = 'auto_apply_templates';
DROP INDEX IF EXISTS idx_blocks_one_running;
ALTER TABLE blocks DROP CONSTRAINT IF EXISTS chk_blocks_actual_times;
ALTER TABLE blocks DROP COLUMN IF EXISTS actual_end_at, DROP COLUMN IF EXISTS actual_start_at;
