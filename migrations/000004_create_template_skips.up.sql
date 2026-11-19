CREATE TABLE IF NOT EXISTS template_skips (
    template_id BIGINT NOT NULL REFERENCES block_templates(id) ON DELETE CASCADE,
    template_date DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (template_id, template_date)
);
