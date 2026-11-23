-- Delivery outcomes per device, so the app can show whether reminders actually arrive.
ALTER TABLE push_subscriptions
    ADD COLUMN IF NOT EXISTS last_attempt_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_failure_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_error VARCHAR(120) NOT NULL DEFAULT '';
