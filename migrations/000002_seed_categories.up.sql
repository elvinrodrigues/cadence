INSERT INTO categories (name, color) VALUES
    ('Study/DSA', '#6366f1'),
    ('Projects', '#3b82f6'),
    ('College', '#ec4899'),
    ('Health', '#10b981'),
    ('Personal', '#f59e0b'),
    ('Rest', '#8b5cf6')
ON CONFLICT (name) DO NOTHING;
