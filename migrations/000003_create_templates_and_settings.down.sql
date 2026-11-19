DROP TABLE IF EXISTS settings;
DROP INDEX IF EXISTS idx_blocks_template_apply;
ALTER TABLE blocks DROP CONSTRAINT IF EXISTS fk_blocks_template;
ALTER TABLE blocks DROP COLUMN IF EXISTS template_date;
DROP TABLE IF EXISTS block_templates;
