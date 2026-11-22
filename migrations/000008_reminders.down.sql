DELETE FROM settings WHERE key IN (
    'notify_block_start', 'notify_block_end', 'notify_morning', 'notify_close_day',
    'notify_lead_min', 'quiet_start', 'quiet_end'
);
DROP TABLE IF EXISTS app_secrets;
DROP TABLE IF EXISTS notification_log;
DROP TABLE IF EXISTS push_subscriptions;
