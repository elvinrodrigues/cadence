// Pure time/layout helpers for the Today view. No DOM, no API calls.

const MIN = 60 * 1000;

// Minutes since local (IST) midnight of `dateStr` for an ISO timestamp. May be <0 or >1440.
export function minutesIntoDay(dateStr, iso) {
  const midnightUTC = Date.parse(`${dateStr}T00:00:00+05:30`);
  return Math.round((Date.parse(iso) - midnightUTC) / MIN);
}

export function nowMinutesIntoDay(dateStr, nowMs = Date.now()) {
  const midnightUTC = Date.parse(`${dateStr}T00:00:00+05:30`);
  return Math.round((nowMs - midnightUTC) / MIN);
}

export function hhmmToMinutes(hhmm, fallback) {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '');
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function minutesToHHMM(mins) {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function formatHours(mins) {
  const h = mins / 60;
  return Number.isInteger(h) ? `${h}` : h.toFixed(1);
}

export function formatSpan(mins) {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

// Awake window in minutes-into-day. Bedtime at/after midnight extends past 1440.
export function awakeWindow(settings) {
  const wake = hhmmToMinutes(settings?.target_wake, 7 * 60);
  let bed = hhmmToMinutes(settings?.target_bedtime, 23 * 60);
  if (bed <= wake) bed += 1440;
  return { wake, bed };
}

// One of: done | partial | skipped | debt | current | planned
export function blockState(block, nowMs = Date.now()) {
  if (block.status === 'done' || block.status === 'partial' || block.status === 'skipped') {
    return block.status;
  }
  const start = Date.parse(block.start_at);
  const end = Date.parse(block.end_at);
  if (end <= nowMs) return 'debt';
  if (start <= nowMs) return 'current';
  return 'planned';
}

export function blockMinutes(block) {
  return Math.max(0, Math.round((Date.parse(block.end_at) - Date.parse(block.start_at)) / MIN));
}

// Focus summary: partial blocks count half; skipped blocks are excluded from the plan.
export function focusSummary(blocks) {
  let doneMin = 0;
  let plannedMin = 0;
  for (const b of blocks) {
    const mins = blockMinutes(b);
    if (b.status === 'skipped') continue;
    plannedMin += mins;
    if (b.status === 'done') doneMin += mins;
    else if (b.status === 'partial') doneMin += mins / 2;
  }
  return { doneMin: Math.round(doneMin), plannedMin };
}

// Free gaps (>= minGap minutes) inside [from, to], skipping time covered by blocks.
export function freeGaps(dateStr, blocks, from, to, minGap = 30) {
  const spans = blocks
    .filter((b) => b.status !== 'skipped')
    .map((b) => [minutesIntoDay(dateStr, b.start_at), minutesIntoDay(dateStr, b.end_at)])
    .sort((a, b) => a[0] - b[0]);

  const gaps = [];
  let cursor = from;
  for (const [s, e] of spans) {
    if (s > cursor && Math.min(s, to) - cursor >= minGap) {
      gaps.push({ start: cursor, end: Math.min(s, to) });
    }
    cursor = Math.max(cursor, e);
    if (cursor >= to) break;
  }
  if (to - cursor >= minGap) gaps.push({ start: cursor, end: to });
  return gaps;
}

// Round a minute value up to the next multiple of `step`.
export function ceilTo(mins, step = 15) {
  return Math.ceil(mins / step) * step;
}

// Assign side-by-side lanes to overlapping blocks. Returns Map(id -> {lane, lanes}).
export function assignLanes(dateStr, blocks) {
  const items = blocks
    .map((b) => ({ id: b.id, s: minutesIntoDay(dateStr, b.start_at), e: minutesIntoDay(dateStr, b.end_at) }))
    .sort((a, b) => a.s - b.s || b.e - a.e);

  const result = new Map();
  let cluster = [];
  let clusterEnd = -Infinity;

  const flush = () => {
    const laneEnds = [];
    for (const it of cluster) {
      let lane = laneEnds.findIndex((end) => end <= it.s);
      if (lane === -1) { lane = laneEnds.length; laneEnds.push(it.e); } else { laneEnds[lane] = it.e; }
      it.lane = lane;
    }
    for (const it of cluster) result.set(it.id, { lane: it.lane, lanes: laneEnds.length });
    cluster = [];
  };

  for (const it of items) {
    if (it.s >= clusterEnd && cluster.length) flush();
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.e);
  }
  if (cluster.length) flush();
  return result;
}
