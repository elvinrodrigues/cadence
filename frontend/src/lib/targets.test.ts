import { describe, expect, it } from 'vitest';
import {
  countdownLabel,
  daysUntil,
  formatTargetMinutes,
  isUrgent,
  pacePercent,
  remindersBroken,
  targetPercent,
  targetState,
} from './targets';

describe('targets helpers', () => {
  it('formats minutes', () => {
    expect(formatTargetMinutes(45)).toBe('45m');
    expect(formatTargetMinutes(600)).toBe('10h');
    expect(formatTargetMinutes(270)).toBe('4.5h');
  });

  it('computes percentages capped at 100', () => {
    expect(targetPercent({ done_min: 150, target_min: 600 })).toBe(25);
    expect(targetPercent({ done_min: 900, target_min: 600 })).toBe(100);
    expect(targetPercent({ done_min: 10, target_min: 0 })).toBe(0);
    expect(pacePercent({ expected_min: 300, target_min: 600 })).toBe(50);
  });

  it('classifies state', () => {
    expect(targetState({ remaining_min: 0, behind_pace: false })).toBe('done');
    expect(targetState({ remaining_min: 60, behind_pace: true })).toBe('behind');
    expect(targetState({ remaining_min: 60, behind_pace: false })).toBe('on-track');
  });

  it('counts calendar days across months', () => {
    expect(daysUntil('2026-12-03', '2026-11-28')).toBe(5);
    expect(countdownLabel('2026-11-28', '2026-11-28')).toBe('today');
    expect(countdownLabel('2026-11-29', '2026-11-28')).toBe('tomorrow');
    expect(countdownLabel('2026-12-09', '2026-11-28')).toBe('in 11 days');
    expect(countdownLabel('2026-11-26', '2026-11-28')).toBe('2 days ago');
    expect(isUrgent({ date: '2026-11-30' }, '2026-11-28')).toBe(true);
    expect(isUrgent({ date: '2026-12-01' }, '2026-11-28')).toBe(false);
    expect(isUrgent({ date: '2026-11-27' }, '2026-11-28')).toBe(false);
  });

  it('flags reminders broken only when every device is failing', () => {
    expect(remindersBroken([])).toBe(false);
    expect(remindersBroken([{ status: 'failing' }, { status: 'ok' }])).toBe(false);
    expect(remindersBroken([{ status: 'failing' }, { status: 'failing' }])).toBe(true);
  });
});
