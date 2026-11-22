-- Browser push subscriptions (one per installed device/browser).
CREATE TABLE IF NOT EXISTS push_subscriptions (
    id BIGSERIAL PRIMARY KEY,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_agent TEXT NOT NULL DEFAULT '',
    failure_count INT NOT NULL DEFAULT 0,
    last_success_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One row per reminder already sent, so each reminder fires at most once.
CREATE TABLE IF NOT EXISTS notification_log (
    key TEXT PRIMARY KEY,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notification_log_sent_at ON notification_log (sent_at);

-- Server-generated secrets (VAPID key pair for Web Push).
CREATE TABLE IF NOT EXISTS app_secrets (
    key VARCHAR(50) PRIMARY KEY,
    value TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Reminder preferences (all on by default; quiet hours off).
INSERT INTO settings (key, value) VALUES
    ('notify_block_start', 'true'),
    ('notify_block_end', 'true'),
    ('notify_morning', 'true'),
    ('notify_close_day', 'true'),
    ('notify_lead_min', '5'),
    ('quiet_start', ''),
    ('quiet_end', '')
ON CONFLICT (key) DO NOTHING;
