// Quick capture: turns text shared from another app (Android share sheet → /capture?title&text&url)
// into a task draft. Pure functions so they can be tested.

export const TASK_TITLE_MAX = 255;
export const TASK_NOTES_MAX = 5000;
/** Where the capture URL is kept while the user signs in (session only). */
export const AFTER_LOGIN_KEY = 'cadence:after-login';

export interface CaptureDraft {
  title: string;
  notes: string;
}

const URL_RE = /https?:\/\/[^\s<>"']+/i;

function clip(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : s;
}

/**
 * Build a task draft from shared fields. Apps fill these inconsistently: some put the link in
 * `text`, some in `url`, some send only a `title`. The first meaningful line becomes the title;
 * everything else (other lines and the link) goes into the notes.
 */
export function captureDraft(params: { title?: string | null; text?: string | null; url?: string | null }): CaptureDraft {
  const sharedTitle = (params.title ?? '').trim();
  let text = (params.text ?? '').trim();
  let url = (params.url ?? '').trim();

  if (!url) {
    const m = text.match(URL_RE);
    if (m) url = m[0];
  }
  if (url) text = text.split(url).join(' ').replace(/[ \t]+/g, ' ').trim();

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let title = sharedTitle;
  let rest = lines;
  if (!title && lines.length > 0) {
    title = lines[0];
    rest = lines.slice(1);
  }
  if (!title && url) {
    try {
      title = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      title = url;
    }
  }

  const notes = [...rest, url].filter(Boolean).join('\n');
  return { title: clip(title, TASK_TITLE_MAX), notes: clip(notes, TASK_NOTES_MAX) };
}

/** Only internal capture or partner invite URLs may be resumed after login (never an arbitrary redirect). */
export function safeAfterLogin(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\/capture(\?[^#]*)?$/.test(value)) return value;
  if (/^\/settings\?partner_invite=[a-fA-F0-9]+$/.test(value)) return value;
  return null;
}
