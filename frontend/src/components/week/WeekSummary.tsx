'use client';

import React from 'react';
import { Block } from '@/lib/types';
import { blockState, focusSummary, formatHours } from '@/lib/today-layout';

interface WeekSummaryProps {
  blocks: Block[];
  now: number;
}

export function WeekSummary({ blocks, now }: WeekSummaryProps) {
  const { doneMin, plannedMin } = focusSummary(blocks);
  const counted = blocks.filter((b) => b.status !== 'skipped');
  const doneCount = blocks.filter((b) => b.status === 'done').length;
  const unresolved = blocks.filter(
    (b) => blockState(b, now) === 'debt'
  ).length;

  return (
    <div id="week-summary" className="week-summary">
      <div className="week-stat">
        <span className="stat-label">Planned</span>
        <span className="stat-value">{formatHours(plannedMin)}h</span>
      </div>
      <div className="week-stat">
        <span className="stat-label">Done</span>
        <span className="stat-value">{formatHours(doneMin)}h</span>
      </div>
      <div className="week-stat">
        <span className="stat-label">Blocks done</span>
        <span className="stat-value">
          {doneCount}
          <small> / {counted.length}</small>
        </span>
      </div>
      <div className={`week-stat ${unresolved ? 'is-danger' : ''}`}>
        <span className="stat-label">Unresolved</span>
        <span className="stat-value">{unresolved}</span>
      </div>
    </div>
  );
}
