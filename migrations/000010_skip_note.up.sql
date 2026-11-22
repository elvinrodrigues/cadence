-- Optional free-text detail for why a block was skipped, kept for reviews.
ALTER TABLE blocks ADD COLUMN IF NOT EXISTS skip_note TEXT NOT NULL DEFAULT '';
ALTER TABLE blocks ADD CONSTRAINT chk_blocks_skip_note_len CHECK (char_length(skip_note) <= 500);
