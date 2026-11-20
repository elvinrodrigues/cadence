'use client';

import React from 'react';
import { Block, Habit, Settings, SleepSummary } from '@/lib/types';
import {
  awakeWindow,
  blockState,
  focusSummary,
  formatHours,
  minutesIntoDay,
  minutesToHHMM,
  nowMinutesIntoDay,
} from '@/lib/today-layout';

interface SummaryProps {
  viewDate: string;
  currentDate: string;
  now: number;
  blocks: Block[];
  habits: Habit[];
  settings: Settings;
  sleepSummary: SleepSummary | null;
  onOpenSleepModal: () => void;
}

export function Summary({
  viewDate,
  currentDate,
  now,
  blocks,
  habits,
  settings,
  sleepSummary,
  onOpenSleepModal,
}: SummaryProps) {
  const isFuture = viewDate > currentDate;
  const { doneMin, plannedMin } = focusSummary(blocks);
  const habitsDone = habits.filter((h) => h.done).length;

  const log = sleepSummary?.today_log;
  const avg = sleepSummary?.average_hours_last_7_days;

  let sleepTile: React.ReactNode;
  if (isFuture) {
    sleepTile = (
      <div className="stat">
        <div className="stat-label">Sleep</div>
        <div className="stat-value">
          <small>—</small>
        </div>
      </div>
    );
  } else if (log) {
    const under = log.duration_hours < 6;
    sleepTile = (
      <button
        type="button"
        className="stat"
        id="stat-sleep"
        title="Edit sleep log"
        onClick={onOpenSleepModal}
      >
        <div className="stat-label">Sleep</div>
        <div className={`stat-value ${under ? 'is-warn' : ''}`}>
          {log.duration_hours.toFixed(1)}h
        </div>
        {avg ? (
          <div className="stat-sub">7-day avg {avg.toFixed(1)}h</div>
        ) : null}
      </button>
    );
  } else {
    sleepTile = (
      <button
        type="button"
        className="stat"
        id="stat-sleep"
        onClick={onOpenSleepModal}
      >
        <div className="stat-label">Sleep</div>
        <div className="stat-cta">Log sleep</div>
      </button>
    );
  }

  // Day bar calculation
  const { wake, bed } = awakeWindow(settings);
  const span = bed - wake;
  const pct = (m: number) => Math.min(100, Math.max(0, ((m - wake) / span) * 100));

  const nowMin = nowMinutesIntoDay(viewDate, now);
  const showNowMark = nowMin >= wake && nowMin <= bed;

  return (
    <div className="summary">
      <div className="stats">
        <div className="stat">
          <div className="stat-label">Focus</div>
          <div className="stat-value">
            {formatHours(doneMin)}
            <small> / {formatHours(plannedMin)}h</small>
          </div>
        </div>
        {sleepTile}
        <div className="stat">
          <div className="stat-label">Habits</div>
          <div className="stat-value">
            {habitsDone}
            <small> / {habits.length}</small>
          </div>
        </div>
      </div>

      <div
        className="daybar"
        role="img"
        aria-label="Day progress from wake to bedtime"
      >
        {blocks.map((b) => {
          const s = pct(minutesIntoDay(viewDate, b.start_at));
          const e = pct(minutesIntoDay(viewDate, b.end_at));
          if (e <= s) return null;
          const st = blockState(b, now);
          return (
            <span
              key={b.id}
              className={`daybar-seg s-${st}`}
              style={{ left: `${s}%`, width: `${e - s}%` }}
            />
          );
        })}
        {showNowMark ? (
          <span
            className="daybar-now"
            style={{ left: `calc(${pct(nowMin)}% - 1px)` }}
          />
        ) : null}
      </div>

      <div className="daybar-legend">
        <span>{minutesToHHMM(wake)} wake</span>
        <span>{minutesToHHMM(bed)} bed</span>
      </div>
    </div>
  );
}
