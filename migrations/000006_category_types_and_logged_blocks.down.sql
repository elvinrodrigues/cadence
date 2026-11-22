ALTER TABLE blocks DROP CONSTRAINT IF EXISTS chk_blocks_logged_done;
ALTER TABLE blocks DROP CONSTRAINT IF EXISTS chk_blocks_kind;
ALTER TABLE blocks DROP COLUMN IF EXISTS kind;

DELETE FROM categories WHERE name IN (
    'CS fundamentals', 'Courses', 'Internship', 'Meals', 'Chores', 'Travel', 'Gaming', 'Shows',
    'Social media', 'Wasted', 'Friends', 'Family', 'Private'
);
UPDATE categories SET name = 'Study/DSA' WHERE name = 'DSA';

ALTER TABLE categories DROP CONSTRAINT IF EXISTS chk_categories_type;
ALTER TABLE categories
    DROP COLUMN IF EXISTS sort_order,
    DROP COLUMN IF EXISTS archived,
    DROP COLUMN IF EXISTS private,
    DROP COLUMN IF EXISTS type;
