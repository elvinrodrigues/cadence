-- Category types drive every metric (focus hours, accounted time, reviews) instead of hard-coded names.
ALTER TABLE categories
    ADD COLUMN IF NOT EXISTS type VARCHAR(20) NOT NULL DEFAULT 'focus',
    ADD COLUMN IF NOT EXISTS private BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0;

ALTER TABLE categories ADD CONSTRAINT chk_categories_type
    CHECK (type IN ('focus', 'essential', 'leisure', 'waste', 'social', 'rest'));

-- Existing defaults.
UPDATE categories SET name = 'DSA' WHERE name = 'Study/DSA'
    AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'DSA');
UPDATE categories SET type = 'focus',     sort_order = 10 WHERE name = 'DSA';
UPDATE categories SET type = 'focus',     sort_order = 20 WHERE name = 'Projects';
UPDATE categories SET type = 'focus',     sort_order = 50 WHERE name = 'College';
UPDATE categories SET type = 'essential', sort_order = 110 WHERE name = 'Health';
UPDATE categories SET type = 'rest', color = '#94a3b8', sort_order = 400 WHERE name = 'Rest';
UPDATE categories SET type = 'essential', archived = true, sort_order = 900 WHERE name = 'Personal';

-- Starter categories.
INSERT INTO categories (name, color, type, private, sort_order) VALUES
    ('CS fundamentals', '#0ea5e9', 'focus',     false, 30),
    ('Courses',         '#14b8a6', 'focus',     false, 40),
    ('Internship',      '#a855f7', 'focus',     false, 60),
    ('Meals',           '#84cc16', 'essential', false, 120),
    ('Chores',          '#78716c', 'essential', false, 130),
    ('Travel',          '#f97316', 'essential', false, 140),
    ('Gaming',          '#f43f5e', 'leisure',   false, 200),
    ('Shows',           '#e879f9', 'leisure',   false, 210),
    ('Social media',    '#fb7185', 'waste',     false, 250),
    ('Wasted',          '#b91c1c', 'waste',     false, 260),
    ('Friends',         '#f59e0b', 'social',    false, 300),
    ('Family',          '#eab308', 'social',    false, 310),
    ('Private',         '#db2777', 'social',    true,  320)
ON CONFLICT (name) DO NOTHING;

-- Blocks: 'planned' = time reserved in advance; 'logged' = time already spent, recorded afterwards.
ALTER TABLE blocks ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'planned';
ALTER TABLE blocks ADD CONSTRAINT chk_blocks_kind CHECK (kind IN ('planned', 'logged'));
-- A logged block is a record of what happened, so it is always done.
ALTER TABLE blocks ADD CONSTRAINT chk_blocks_logged_done CHECK (kind = 'planned' OR status = 'done');

-- Sleep targets: wake 06:30, bed 23:30 (only if still at the old defaults).
UPDATE settings SET value = '06:30', updated_at = NOW() WHERE key = 'target_wake' AND value = '07:00';
UPDATE settings SET value = '23:30', updated_at = NOW() WHERE key = 'target_bedtime' AND value = '23:00';
