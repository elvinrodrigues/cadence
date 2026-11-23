import type { Deadline, PushDevice, TargetProgress } from './types';

// "4.5h", "45m", "10h"
export function formatTargetMinutes(min: number): string {
  if (min < 60) return `${Math.round(min)}m`;
  const h = Math.round((min / 60) * 10) / 10;
  return `${Number.isInteger(h) ? h.toFixed(0) : h.toFixed(1)}h`;
}

// Share of the target done, 0..100 (capped).
export function targetPercent(t: Pick<TargetProgress, 'done_min' | 'target_min'>): number {
  if (t.target_min <= 0) return 0;
  return Math.min(100, Math.round((t.done_min / t.target_min) * 100));
}

// Where an even pace would be by now, 0..100 (capped) — for a marker on the bar.
export function pacePercent(t: Pick<TargetProgress, 'expected_min' | 'target_min'>): number {
  if (t.target_min <= 0) return 0;
  return Math.min(100, Math.round((t.expected_min / t.target_min) * 100));
}

export type TargetState = 'done' | 'behind' | 'on-track';

export function targetState(t: Pick<TargetProgress, 'remaining_min' | 'behind_pace'>): TargetState {
  if (t.remaining_min <= 0) return 'done';
  return t.behind_pace ? 'behind' : 'on-track';
}

// Whole days from today to date (both YYYY-MM-DD, IST calendar dates).
export function daysUntil(date: string, today: string): number {
  const a = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10));
  const b = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

// "today", "tomorrow", "in 3 days", "2 days ago"
export function countdownLabel(date: string, today: string): string {
  const d = daysUntil(date, today);
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d > 1) return `in ${d} days`;
  if (d === -1) return 'yesterday';
  return `${-d} days ago`;
}

// Countdowns at most this many days away are shown as urgent.
export const URGENT_DAYS = 2;

export function isUrgent(d: Pick<Deadline, 'date'>, today: string): boolean {
  const n = daysUntil(d.date, today);
  return n >= 0 && n <= URGENT_DAYS;
}

// Reminders are broken when every registered device's last attempt failed.
export function remindersBroken(devices: Pick<PushDevice, 'status'>[]): boolean {
  return devices.length > 0 && devices.every((d) => d.status === 'failing');
}
