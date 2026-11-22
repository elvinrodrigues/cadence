'use client';

import React from 'react';
import { Block } from '@/lib/types';
import { TIMEZONE, dateInKolkata } from '@/lib/timezone';
import { Icon } from '@/components/Icon';
import { displayTitle } from '@/lib/privacy';

interface DebtCardProps {
  viewDate: string;
  debtBlocks: Block[];
  onResolveEarlier: () => void;
}

function weekdayShort(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: TIMEZONE,
    weekday: 'short',
  }).format(new Date(iso));
}

export function DebtCard({
  viewDate,
  debtBlocks,
  onResolveEarlier,
}: DebtCardProps) {
  const earlier = debtBlocks.filter(
    (b) => dateInKolkata(b.start_at) < viewDate
  );

  if (earlier.length === 0) return null;

  const shown = earlier.slice(0, 4);
  const remainingCount = earlier.length - 4;

  return (
    <div className="side-card is-danger">
      <div className="side-card-title">
        <Icon name="alert" size={14} /> {earlier.length} unresolved from earlier
      </div>
      <ul className="debt-list">
        {shown.map((b) => (
          <li key={b.id}>
            <span>{displayTitle(b)}</span>
            <span>{weekdayShort(b.start_at)}</span>
          </li>
        ))}
        {remainingCount > 0 ? (
          <li>
            <span>+{remainingCount} more</span>
            <span></span>
          </li>
        ) : null}
      </ul>
      <button
        type="button"
        className="action-btn btn-sm"
        id="btn-resolve-earlier"
        onClick={onResolveEarlier}
      >
        Resolve
      </button>
    </div>
  );
}
