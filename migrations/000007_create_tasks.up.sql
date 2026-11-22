-- Tasks: what needs doing. Blocks are time set aside for a task (optional link).
CREATE TABLE IF NOT EXISTS tasks (
    id BIGSERIAL PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    category_id BIGINT REFERENCES categories(id) ON DELETE SET NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'open',
    priority SMALLINT NOT NULL DEFAULT 2,
    due_date DATE,
    estimate_min INT,
    -- The day this task is pinned as one of that day's top 3 (null = not pinned).
    focus_date DATE,
    done_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_tasks_status CHECK (status IN ('open', 'done', 'dropped')),
    CONSTRAINT chk_tasks_priority CHECK (priority BETWEEN 1 AND 3),
    CONSTRAINT chk_tasks_estimate CHECK (estimate_min IS NULL OR estimate_min BETWEEN 5 AND 1440),
    CONSTRAINT chk_tasks_done_at CHECK ((status = 'done') = (done_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_tasks_status_due ON tasks (status, due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_focus_date ON tasks (focus_date) WHERE focus_date IS NOT NULL;

ALTER TABLE blocks ADD COLUMN IF NOT EXISTS task_id BIGINT REFERENCES tasks(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_blocks_task_id ON blocks (task_id) WHERE task_id IS NOT NULL;
