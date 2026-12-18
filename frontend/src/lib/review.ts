import { addDays, getMondayOfWeek } from './timezone';

// Helpers for the Review page. Pure, so they can be tested.

export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Monday of the week before/after (delta in weeks). */
export function shiftWeek(monday: string, delta: number): string {
  return addDays(getMondayOfWeek(monday), delta * 7);
}

/** "23–29 Nov" or "30 Nov – 6 Dec". */
export function weekRangeLabel(monday: string): string {
  const start = new Date(`${monday}T00:00:00Z`);
  const end = new Date(`${addDays(monday, 6)}T00:00:00Z`);
  const month = (d: Date) => d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
  if (start.getUTCMonth() === end.getUTCMonth()) {
    return `${start.getUTCDate()}–${end.getUTCDate()} ${month(end)}`;
  }
  return `${start.getUTCDate()} ${month(start)} – ${end.getUTCDate()} ${month(end)}`;
}

/** Bar length in percent of the largest value (0 when there is nothing to show). */
export function barPercent(value: number, max: number): number {
  if (!(max > 0) || !(value > 0)) return 0;
  return Math.min(100, Math.round((value / max) * 100));
}

/** "2h 30m", "45m", "0m". */
export function formatMinutes(mins: number): string {
  const m = Math.max(0, Math.round(mins));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}

/** Short label for small bars: "45m", "3.5h", "13h". */
export function formatCompact(mins: number): string {
  const m = Math.max(0, Math.round(mins));
  if (m < 60) return `${m}m`;
  const h = Math.round((m / 60) * 10) / 10;
  return `${h}h`;
}

// ---------- the weekly AI review (Markdown subset) ----------
// The review is written by the /weekly-review command; it is shown with a tiny renderer for
// the few constructs it uses (headings, numbered/bulleted lists, paragraphs, **bold**), as
// React text only: never as HTML.

export type MdBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] };

export function parseReviewMarkdown(src: string): MdBlock[] {
  const out: MdBlock[] = [];
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (para.length) out.push({ kind: 'paragraph', text: para.join(' ') });
    para = [];
    if (list) out.push({ kind: 'list', ...list });
    list = null;
  };
  for (const raw of src.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    const ordered = line.match(/^\d+[.)]\s+(.*)$/);
    const bullet = line.match(/^[-*]\s+(.*)$/);
    if (heading) {
      flush();
      out.push({ kind: 'heading', text: heading[1] });
    } else if (ordered || bullet) {
      const isOrdered = Boolean(ordered);
      const text = (ordered ?? bullet)![1];
      if (para.length) {
        out.push({ kind: 'paragraph', text: para.join(' ') });
        para = [];
      }
      if (list && list.ordered !== isOrdered) {
        out.push({ kind: 'list', ...list });
        list = null;
      }
      list = list ?? { ordered: isOrdered, items: [] };
      list.items.push(text);
    } else if (list && /^\s{2,}/.test(raw)) {
      // Continuation of the previous list item.
      list.items[list.items.length - 1] += ` ${line}`;
    } else {
      if (list) {
        out.push({ kind: 'list', ...list });
        list = null;
      }
      para.push(line);
    }
  }
  flush();
  return out;
}

export type InlineRun = { style: 'plain' | 'bold' | 'italic'; text: string };

/** Split text into plain, **bold** and *italic* runs. */
export function inlineRuns(text: string): InlineRun[] {
  const runs: InlineRun[] = [];
  const re = /\*\*(.+?)\*\*|\*([^*\s](?:[^*]*[^*\s])?)\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) runs.push({ style: 'plain', text: text.slice(last, m.index) });
    runs.push(m[1] !== undefined ? { style: 'bold', text: m[1] } : { style: 'italic', text: m[2] });
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ style: 'plain', text: text.slice(last) });
  return runs;
}
