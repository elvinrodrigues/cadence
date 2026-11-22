'use client';

import React, { useState, useEffect } from 'react';
import { Settings } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import {
  pushSupport,
  getDeviceSubscription,
  enableReminders,
  disableReminders,
  PushSupport,
} from '@/lib/push';
import { useToast } from '@/components/providers/ToastProvider';

interface RemindersSettingsProps {
  settings: Settings;
  isLoaded: boolean;
  onRefreshSettings: () => Promise<void>;
}

export function RemindersSettings({
  settings,
  isLoaded,
  onRefreshSettings,
}: RemindersSettingsProps) {
  const { showToast } = useToast();

  const [support, setSupport] = useState<PushSupport>('unsupported');
  const [permission, setPermission] = useState<NotificationPermission>('default');
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [deviceCount, setDeviceCount] = useState(0);
  const [deviceLoading, setDeviceLoading] = useState(false);
  const [testing, setTesting] = useState(false);

  // Form state
  const [blockStart, setBlockStart] = useState(
    () => (isLoaded ? settings.notify_block_start !== 'false' : true)
  );
  const [leadMin, setLeadMin] = useState(
    () => (isLoaded ? settings.notify_lead_min || '5' : '5')
  );
  const [blockEnd, setBlockEnd] = useState(
    () => (isLoaded ? settings.notify_block_end !== 'false' : true)
  );
  const [morning, setMorning] = useState(
    () => (isLoaded ? settings.notify_morning !== 'false' : true)
  );
  const [closeDay, setCloseDay] = useState(
    () => (isLoaded ? settings.notify_close_day !== 'false' : true)
  );
  const [quietHoursEnabled, setQuietHoursEnabled] = useState(() => {
    if (!isLoaded) return false;
    return Boolean(settings.quiet_start && settings.quiet_end);
  });
  const [quietStart, setQuietStart] = useState(() =>
    isLoaded && settings.quiet_start ? settings.quiet_start : '23:30'
  );
  const [quietEnd, setQuietEnd] = useState(() =>
    isLoaded && settings.quiet_end ? settings.quiet_end : '06:30'
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Check device capabilities and subscription status after hydration
  useEffect(() => {
    let active = true;

    const checkDevice = async () => {
      try {
        const sup = pushSupport();
        let perm: NotificationPermission = 'default';
        if (typeof Notification !== 'undefined') {
          perm = Notification.permission;
        }
        const sub = await getDeviceSubscription();
        const statusRes = await api
          .getPushStatus()
          .catch(() => ({ devices: 0 }));

        if (!active) return;
        setSupport(sup);
        setPermission(perm);
        setIsSubscribed(Boolean(sub));
        setDeviceCount(statusRes.devices || 0);
      } catch {
        // Fall back gracefully
      }
    };

    checkDevice();

    return () => {
      active = false;
    };
  }, []);

  const handleTurnOn = async () => {
    setDeviceLoading(true);
    try {
      const res = await enableReminders();
      if (res === 'enabled') {
        showToast('Reminders enabled', 'success');
      } else if (res === 'denied') {
        showToast('Notifications blocked in browser settings', 'warning');
      } else if (res === 'unsupported') {
        showToast('Reminders are not supported in this browser', 'info');
      } else {
        showToast('Failed to turn on reminders', 'error');
      }

      const sub = await getDeviceSubscription();
      setIsSubscribed(Boolean(sub));
      if (typeof Notification !== 'undefined') {
        setPermission(Notification.permission);
      }
      const statusRes = await api.getPushStatus().catch(() => ({ devices: 0 }));
      setDeviceCount(statusRes.devices || 0);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to turn on reminders';
      showToast(msg, 'error');
    } finally {
      setDeviceLoading(false);
    }
  };

  const handleTurnOff = async () => {
    setDeviceLoading(true);
    try {
      await disableReminders();
      showToast('Reminders turned off on this device');
      setIsSubscribed(false);
      const statusRes = await api.getPushStatus().catch(() => ({ devices: 0 }));
      setDeviceCount(statusRes.devices || 0);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to turn off reminders';
      showToast(msg, 'error');
    } finally {
      setDeviceLoading(false);
    }
  };

  const handleSendTest = async () => {
    setTesting(true);
    try {
      await api.testPush();
      showToast('Test sent', 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      const msg =
        err instanceof Error ? err.message : 'Failed to send test notification';
      showToast(msg, 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleQuietToggle = (enabled: boolean) => {
    setQuietHoursEnabled(enabled);
    if (enabled) {
      if (!quietStart) setQuietStart('23:30');
      if (!quietEnd) setQuietEnd('06:30');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const changed: Record<string, string> = {};

    const currentBlockStart = settings.notify_block_start !== 'false';
    if (blockStart !== currentBlockStart) {
      changed.notify_block_start = blockStart ? 'true' : 'false';
    }

    const currentLead = settings.notify_lead_min || '5';
    if (leadMin !== currentLead) {
      changed.notify_lead_min = leadMin;
    }

    const currentBlockEnd = settings.notify_block_end !== 'false';
    if (blockEnd !== currentBlockEnd) {
      changed.notify_block_end = blockEnd ? 'true' : 'false';
    }

    const currentMorning = settings.notify_morning !== 'false';
    if (morning !== currentMorning) {
      changed.notify_morning = morning ? 'true' : 'false';
    }

    const currentCloseDay = settings.notify_close_day !== 'false';
    if (closeDay !== currentCloseDay) {
      changed.notify_close_day = closeDay ? 'true' : 'false';
    }

    const currentQStart = settings.quiet_start || '';
    const currentQEnd = settings.quiet_end || '';
    const targetQStart = quietHoursEnabled ? quietStart : '';
    const targetQEnd = quietHoursEnabled ? quietEnd : '';

    if (targetQStart !== currentQStart) {
      changed.quiet_start = targetQStart;
    }
    if (targetQEnd !== currentQEnd) {
      changed.quiet_end = targetQEnd;
    }

    try {
      if (Object.keys(changed).length > 0) {
        await api.updateSettings(changed);
        await onRefreshSettings();
      }
      showToast('Settings saved', 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setError(
        err instanceof Error ? err.message : 'Failed to save settings'
      );
    } finally {
      setSaving(false);
    }
  };

  let statusText = '';
  if (support === 'ios-needs-install') {
    statusText =
      'On iPhone, add Cadence to your Home Screen first, then turn reminders on there';
  } else if (support === 'unsupported') {
    statusText = 'Not supported in this browser';
  } else if (permission === 'denied') {
    statusText =
      'Blocked — allow notifications for this site in your browser settings';
  } else if (isSubscribed) {
    statusText = 'On for this device';
  } else {
    statusText = 'Off on this device';
  }

  const deviceCountText =
    deviceCount > 0
      ? deviceCount === 1
        ? '1 device'
        : `${deviceCount} devices`
      : null;

  return (
    <section
      className="settings-section"
      aria-labelledby="settings-reminders-title"
    >
      <h2 id="settings-reminders-title" className="settings-section-title">
        Reminders
      </h2>

      <div
        style={{
          marginBottom: '20px',
          paddingBottom: '16px',
          borderBottom: '1px solid var(--border)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div
              style={{
                fontSize: '14px',
                fontWeight: 500,
                color: 'var(--text)',
              }}
            >
              {statusText}
            </div>
            {deviceCountText ? (
              <div className="form-hint" style={{ marginTop: '2px' }}>
                {deviceCountText}
              </div>
            ) : null}
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            {isSubscribed ? (
              <button
                type="button"
                className="action-btn"
                disabled={deviceLoading}
                onClick={handleTurnOff}
              >
                Turn off on this device
              </button>
            ) : support === 'supported' && permission !== 'denied' ? (
              <button
                type="button"
                className="btn-primary"
                disabled={deviceLoading}
                onClick={handleTurnOn}
              >
                Turn on reminders
              </button>
            ) : null}
            {isSubscribed ? (
              <button
                type="button"
                className="action-btn"
                disabled={testing}
                onClick={handleSendTest}
              >
                Send a test
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit}>
        {error ? <div className="error-box">{error}</div> : null}

        <div className="form-group">
          <label
            htmlFor="toggle-block-start"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              id="toggle-block-start"
              checked={blockStart}
              disabled={!isLoaded}
              onChange={(e) => setBlockStart(e.target.checked)}
            />
            <span className="form-label" style={{ marginBottom: 0 }}>
              Before a block starts
            </span>
          </label>
          <div className="form-hint">
            Get a nudge before each scheduled block starts.
          </div>
          {blockStart ? (
            <div style={{ marginTop: '8px', maxWidth: '180px' }}>
              <label className="sr-only" htmlFor="select-lead-min">
                Lead time
              </label>
              <select
                id="select-lead-min"
                className="form-select"
                value={leadMin}
                disabled={!isLoaded}
                onChange={(e) => setLeadMin(e.target.value)}
              >
                <option value="0">At start</option>
                <option value="5">5 min</option>
                <option value="10">10 min</option>
                <option value="15">15 min</option>
              </select>
            </div>
          ) : null}
        </div>

        <div className="form-group">
          <label
            htmlFor="toggle-block-end"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              id="toggle-block-end"
              checked={blockEnd}
              disabled={!isLoaded}
              onChange={(e) => setBlockEnd(e.target.checked)}
            />
            <span className="form-label" style={{ marginBottom: 0 }}>
              Check in when a block ends
            </span>
          </label>
          <div className="form-hint">
            Prompt to mark the block done or partial.
          </div>
        </div>

        <div className="form-group">
          <label
            htmlFor="toggle-morning"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              id="toggle-morning"
              checked={morning}
              disabled={!isLoaded}
              onChange={(e) => setMorning(e.target.checked)}
            />
            <span className="form-label" style={{ marginBottom: 0 }}>
              Morning: sleep and due tasks
            </span>
          </label>
          <div className="form-hint">
            A morning reminder to log sleep and review tasks.
          </div>
        </div>

        <div className="form-group">
          <label
            htmlFor="toggle-close-day"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              id="toggle-close-day"
              checked={closeDay}
              disabled={!isLoaded}
              onChange={(e) => setCloseDay(e.target.checked)}
            />
            <span className="form-label" style={{ marginBottom: 0 }}>
              Close-the-day reminder
            </span>
          </label>
          <div className="form-hint">
            A nudge at your close-day time to wrap up.
          </div>
        </div>

        <div className="form-group">
          <label
            htmlFor="toggle-quiet-hours"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              id="toggle-quiet-hours"
              checked={quietHoursEnabled}
              disabled={!isLoaded}
              onChange={(e) => handleQuietToggle(e.target.checked)}
            />
            <span className="form-label" style={{ marginBottom: 0 }}>
              Quiet hours
            </span>
          </label>
          <div className="form-hint">
            Silence all reminders between these times.
          </div>

          {quietHoursEnabled ? (
            <div
              className="form-row"
              style={{ marginTop: '8px', maxWidth: '300px' }}
            >
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label" htmlFor="quiet-start">
                  Start
                </label>
                <input
                  type="time"
                  id="quiet-start"
                  className="form-input"
                  value={quietStart}
                  required={quietHoursEnabled}
                  disabled={!isLoaded}
                  onChange={(e) => setQuietStart(e.target.value)}
                />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label" htmlFor="quiet-end">
                  End
                </label>
                <input
                  type="time"
                  id="quiet-end"
                  className="form-input"
                  value={quietEnd}
                  required={quietHoursEnabled}
                  disabled={!isLoaded}
                  onChange={(e) => setQuietEnd(e.target.value)}
                />
              </div>
            </div>
          ) : null}
        </div>

        <button
          type="submit"
          className="btn-primary"
          disabled={!isLoaded || saving}
        >
          Save
        </button>
      </form>
    </section>
  );
}
