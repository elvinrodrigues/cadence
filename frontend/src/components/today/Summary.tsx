'use client';

import React, { useState } from 'react';
import { Block, Habit, Settings, SleepSummary } from '@/lib/types';
import { formatTimeKolkata } from '@/lib/timezone';
import {
  accountedMinutes,
  awakeWindow,
  blockState,
  elapsedAwakeWindow,
  focusSummary,
  formatHours,
  formatSpan,
  minutesIntoDay,
  minutesToHHMM,
  nowMinutesIntoDay,
  untrackedGaps,
} from '@/lib/today-layout';

interface SummaryProps {
  viewDate: string;
  currentDate: string;
  now: number;
  blocks: Block[];
  habits: Habit[];
  settings: Settings;
  sleepSummary: SleepSummary | null;
  onOpenSleepModal?: () => void;
  readOnly?: boolean;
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
  readOnly = false,
}: SummaryProps) {
  const isFuture = viewDate > currentDate;
  const { doneMin, plannedMin } = focusSummary(blocks);
  const habitsDone = habits.filter((h) => h.done).length;

  const log = sleepSummary?.today_log;
  const avg = sleepSummary?.average_hours_last_7_days;
  // Read-only (partner) view: tapping the tile reveals when they slept and woke.
  const [showSleepTimes, setShowSleepTimes] = useState(false);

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
    if (readOnly) {
      sleepTile = (
        <button
          type="button"
          className="stat"
          id="stat-sleep"
          aria-expanded={showSleepTimes}
          title={showSleepTimes ? 'Hide sleep times' : 'Show sleep times'}
          onClick={() => setShowSleepTimes((v) => !v)}
        >
          <div className="stat-label">Sleep</div>
          <div className={`stat-value ${under ? 'is-warn' : ''}`}>
            {log.duration_hours.toFixed(1)}h
          </div>
          {showSleepTimes ? (
            <div className="stat-sub">
              Slept {formatTimeKolkata(log.sleep_at)} · woke{' '}
              {formatTimeKolkata(log.wake_at)} · quality {log.quality}/5
            </div>
          ) : avg ? (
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
    }
  } else if (readOnly) {
    sleepTile = (
      <div className="stat" id="stat-sleep">
        <div className="stat-label">Sleep</div>
        <div className="stat-value">
          <small>—</small>
        </div>
      </div>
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

  // Accounted stat
  const nowMin = nowMinutesIntoDay(viewDate, now);
  const elapsed = elapsedAwakeWindow(viewDate, currentDate, nowMin, settings);

  let accountedTile: React.ReactNode = null;
  if (!isFuture) {
    if (!elapsed || nowMin < elapsed.start) {
      accountedTile = (
        <div className="stat" id="stat-accounted">
          <div className="stat-label">Accounted</div>
          <div className="stat-value">
            <small>—</small>
          </div>
        </div>
      );
    } else {
      const elapsedSpan = elapsed.end - elapsed.start;
      const accMin = accountedMinutes(viewDate, blocks, elapsed.start, elapsed.end);
      const pct = elapsedSpan > 0 ? Math.round((accMin / elapsedSpan) * 100) : 0;
      const gaps = untrackedGaps(viewDate, blocks, elapsed.start, elapsed.end, 15);
      const untrackedMin = gaps.reduce((sum, g) => sum + (g.end - g.start), 0);

      accountedTile = (
        <div className="stat" id="stat-accounted">
          <div className="stat-label">Accounted</div>
          <div className="stat-value">{pct}%</div>
          {untrackedMin >= 15 ? (
            <div className="stat-sub" style={{ color: 'var(--warning-text)' }}>
              {formatSpan(untrackedMin)} untracked
            </div>
          ) : null}
        </div>
      );
    }
  }

  // Day bar calculation
  const { wake, bed } = awakeWindow(settings);
  const span = bed - wake;
  const pct = (m: number) => Math.min(100, Math.max(0, ((m - wake) / span) * 100));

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
        {accountedTile}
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
          const isLogged = st === 'logged';
          const color = b.category_color || 'var(--accent)';
          return (
            <span
              key={b.id}
              className={`daybar-seg s-${st}`}
              style={{
                left: `${s}%`,
                width: `${e - s}%`,
                ...(isLogged ? { background: color } : {}),
              }}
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
