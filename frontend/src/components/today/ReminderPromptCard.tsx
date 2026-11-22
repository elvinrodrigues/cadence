'use client';

import React, { useState, useEffect } from 'react';
import { pushSupport, enableReminders } from '@/lib/push';
import { useToast } from '@/components/providers/ToastProvider';

const DISMISSED_KEY = 'cadence:reminder-prompt-dismissed';

export function ReminderPromptCard() {
  const { showToast } = useToast();
  const [visible, setVisible] = useState(false);
  const [enabling, setEnabling] = useState(false);

  useEffect(() => {
    try {
      if (typeof window === 'undefined') return;
      if (localStorage.getItem(DISMISSED_KEY) === 'true') return;
      if (pushSupport() !== 'supported') return;
      if (
        typeof Notification === 'undefined' ||
        Notification.permission !== 'default'
      ) {
        return;
      }
      setVisible(true);
    } catch {
      // Ignore storage/feature check failures
    }
  }, []);

  if (!visible) return null;

  const handleDismiss = () => {
    try {
      localStorage.setItem(DISMISSED_KEY, 'true');
    } catch {
      // Ignore storage write error
    }
    setVisible(false);
  };

  const handleEnable = async () => {
    setEnabling(true);
    try {
      const res = await enableReminders();
      if (res === 'enabled') {
        showToast('Reminders enabled', 'success');
        setVisible(false);
      } else if (res === 'denied') {
        showToast('Notifications blocked in browser settings', 'warning');
        setVisible(false);
      } else if (res === 'unsupported') {
        showToast('Reminders are not supported in this browser', 'info');
        setVisible(false);
      } else {
        showToast('Failed to turn on reminders', 'error');
      }
    } catch {
      showToast('Failed to turn on reminders', 'error');
    } finally {
      setEnabling(false);
    }
  };

  return (
    <div className="side-card reminder-prompt-card">
      <div className="side-card-title">Turn on reminders</div>
      <div
        className="side-card-sub"
        style={{ marginTop: '4px', marginBottom: '10px' }}
      >
        Get a nudge before blocks start and when it&apos;s time to close the day.
      </div>
      <div style={{ display: 'flex', gap: '8px' }}>
        <button
          type="button"
          className="btn-primary btn-sm"
          disabled={enabling}
          onClick={handleEnable}
        >
          Turn on
        </button>
        <button
          type="button"
          className="btn-ghost btn-sm"
          disabled={enabling}
          onClick={handleDismiss}
        >
          Not now
        </button>
      </div>
    </div>
  );
}
