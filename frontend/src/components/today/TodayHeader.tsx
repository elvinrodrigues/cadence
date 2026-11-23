'use client';

import React from 'react';
import Link from 'next/link';
import { Icon } from '@/components/Icon';
import { addDays, TIMEZONE } from '@/lib/timezone';

interface TodayHeaderProps {
  viewDate: string;
  currentDate: string;
  clock: string;
  onGoToDay: (date: string) => void;
  onPlanBlock: () => void;
  onLogTime: () => void;
  readOnly?: boolean;
}

export function relativeDayLabel(
  dateStr: string,
  currentDate: string
): string {
  if (dateStr === currentDate) return '';
  if (dateStr === addDays(currentDate, -1)) return 'Yesterday';
  if (dateStr === addDays(currentDate, 1)) return 'Tomorrow';
  return dateStr < currentDate ? 'Past day' : 'Planning ahead';
}

export function TodayHeader({
  viewDate,
  currentDate,
  clock,
  onGoToDay,
  onPlanBlock,
  onLogTime,
  readOnly = false,
}: TodayHeaderProps) {
  const rel = relativeDayLabel(viewDate, currentDate);
  const noon = new Date(`${viewDate}T12:00:00+05:30`);
  const weekday = new Intl.DateTimeFormat('en-IN', {
    timeZone: TIMEZONE,
    weekday: 'long',
  }).format(noon);

  const eyebrowText = rel ? `${rel} · ${weekday}` : `${weekday} · ${clock}`;

  const sameYear = viewDate.slice(0, 4) === currentDate.slice(0, 4);
  const titleText = new Intl.DateTimeFormat('en-IN', {
    timeZone: TIMEZONE,
    day: 'numeric',
    month: 'long',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(noon);

  const canLogTime = viewDate <= currentDate;

  return (
    <div className="today-head">
      <div className="today-heading">
        <div
          className={`today-eyebrow ${rel ? 'is-other' : ''}`}
          id="header-date"
        >
          {eyebrowText}
        </div>
        <h1 className="today-title" id="today-title">
          {titleText}
        </h1>
      </div>
      <div className="today-controls">
        <div className="day-nav" role="group" aria-label="Change day">
          <button
            id="day-prev-btn"
            className="btn-icon"
            aria-label="Previous day"
            title="Previous day (←)"
            onClick={() => onGoToDay(addDays(viewDate, -1))}
          >
            <Icon name="chevronLeft" />
          </button>
          <label className="day-picker" title="Pick a date">
            <Icon name="calendar" />
            <span className="sr-only">Pick a date</span>
            <input
              type="date"
              id="day-picker-input"
              aria-label="Pick a date"
              value={viewDate}
              onChange={(e) => onGoToDay(e.target.value)}
            />
          </label>
          <button
            id="day-next-btn"
            className="btn-icon"
            aria-label="Next day"
            title="Next day (→)"
            onClick={() => onGoToDay(addDays(viewDate, 1))}
          >
            <Icon name="chevronRight" />
          </button>
          <button
            id="day-today-btn"
            className="action-btn btn-sm"
            style={{ display: rel ? 'inline-flex' : 'none' }}
            onClick={() => onGoToDay(currentDate)}
          >
            Today
          </button>
        </div>
        {!readOnly && canLogTime ? (
          <button
            id="log-time-btn"
            type="button"
            className="action-btn"
            onClick={onLogTime}
          >
            <Icon name="clock" /> Log time
          </button>
        ) : null}
        {!readOnly ? (
          <button id="add-block-btn" className="btn-primary" onClick={onPlanBlock}>
            <Icon name="plus" /> Plan block
          </button>
        ) : null}
        <Link
          href="/now"
          id="today-now-btn"
          className="action-btn"
          title="Open Now screen"
        >
          <Icon name="clock" /> Now
        </Link>
      </div>
    </div>
  );
}
