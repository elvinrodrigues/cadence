ALTER TABLE blocks DROP CONSTRAINT IF EXISTS chk_blocks_skip_note_len;
ALTER TABLE blocks DROP COLUMN IF EXISTS skip_note;
