'use client';

import React from 'react';
import Link from 'next/link';

export function RemindersBrokenCard() {
  return (
    <div
      className="side-card is-danger"
      id="reminders-broken-card"
      style={{ marginBottom: '12px' }}
    >
      <div className="side-card-title">Reminders aren&apos;t reaching you</div>
      <div
        className="side-card-sub"
        style={{ marginTop: '4px', marginBottom: '10px' }}
      >
        Your last reminders failed to send. Open Settings to fix or re-enable them.
      </div>
      <Link href="/settings" className="action-btn btn-sm">
        Open Settings
      </Link>
    </div>
  );
}
