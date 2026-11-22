// Timezone conversion and formatting utilities for Asia/Kolkata (IST)

export const TIMEZONE = 'Asia/Kolkata';

// Returns today's calendar date string (YYYY-MM-DD) in Asia/Kolkata.
export function getTodayDateString(): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date());
}

// Formats an ISO UTC date string into HH:mm in Asia/Kolkata.
export function formatTimeKolkata(isoString: string): string {
  if (!isoString) return '';
  const date = new Date(isoString);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

// Formats an ISO UTC date string into a friendly header (e.g. "Thursday, 19 Nov").
export function formatDateFriendly(dateStrOrISO: string): string {
  let date: Date;
  if (dateStrOrISO.includes('T')) {
    date = new Date(dateStrOrISO);
  } else {
    // YYYY-MM-DD date string
    const [y, m, d] = dateStrOrISO.split('-').map(Number);
    date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  }

  return new Intl.DateTimeFormat('en-IN', {
    timeZone: TIMEZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(date);
}

// Formats time range e.g. "09:00 – 10:30"
export function formatTimeRange(startISO: string, endISO: string): string {
  return `${formatTimeKolkata(startISO)} – ${formatTimeKolkata(endISO)}`;
}

// Human readable duration string e.g. "1h 15m" or "45m"
export function formatDuration(startISO: string, endISO: string): string {
  const start = new Date(startISO).getTime();
  const end = new Date(endISO).getTime();
  const diffMinutes = Math.max(0, Math.round((end - start) / (1000 * 60)));

  const hours = Math.floor(diffMinutes / 60);
  const minutes = diffMinutes % 60;

  if (hours > 0 && minutes > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (hours > 0) {
    return `${hours}h`;
  }
  return `${minutes}m`;
}

// Calculates duration in minutes
export function getDurationMinutes(startISO: string, endISO: string): number {
  const start = new Date(startISO).getTime();
  const end = new Date(endISO).getTime();
  return Math.max(0, Math.round((end - start) / (1000 * 60)));
}

// Converts a local YYYY-MM-DD and HH:mm in Asia/Kolkata into an ISO UTC string.
export function kolkataTimeToUTC(dateStr: string, timeStr: string): string {
  // Asia/Kolkata is fixed at UTC+05:30 (no daylight saving time)
  // Format: YYYY-MM-DDTHH:mm:00+05:30
  const localISO = `${dateStr}T${timeStr}:00+05:30`;
  const d = new Date(localISO);
  return d.toISOString();
}

// Determines if a block is active right now
export function isBlockActiveNow(startISO: string, endISO: string): boolean {
  const now = Date.now();
  const start = new Date(startISO).getTime();
  const end = new Date(endISO).getTime();
  return now >= start && now < end;
}

// Formats current IST time e.g. "10:35 PM IST"
export function getCurrentISTClock(): string {
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date()) + ' IST'
  );
}

// Adds days to YYYY-MM-DD string and returns new YYYY-MM-DD
export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return date.toISOString().slice(0, 10);
}

// Returns the Monday (YYYY-MM-DD) for the given YYYY-MM-DD in UTC/IST calendar
export function getMondayOfWeek(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const day = date.getUTCDay(); // 0 is Sun, 1 is Mon, ..., 6 is Sat
  const diff = (day === 0 ? -6 : 1) - day;
  date.setUTCDate(date.getUTCDate() + diff);
  return date.toISOString().slice(0, 10);
}

// Returns the Asia/Kolkata calendar date (YYYY-MM-DD) of an ISO timestamp.
export function dateInKolkata(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

// Shifts an ISO UTC date string by `days` days using UTC ms + 86400000 * days.
export function shiftIsoByDays(iso: string, days: number): string {
  const ms = Date.parse(iso);
  const shifted = new Date(ms + days * 86400000);
  return shifted.toISOString();
}

// Returns the date string (YYYY-MM-DD) for tomorrow of dateStr.
export function tomorrowOf(dateStr: string): string {
  return addDays(dateStr, 1);
}

// Hour of day (0-23) in Asia/Kolkata for a timestamp in milliseconds.
export function istHour(ms: number): number {
  const h = new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, hour: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
  return Number(h) % 24;
}
