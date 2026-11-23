DROP TABLE IF EXISTS deadlines;
ALTER TABLE categories DROP CONSTRAINT IF EXISTS chk_categories_weekly_target;
ALTER TABLE categories DROP COLUMN IF EXISTS weekly_target_min;
