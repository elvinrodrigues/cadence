import {
  ACCOUNT_MISMATCH_EVENT,
  QueuedOp,
  SYNCED_EVENT,
  getOfflineUser,
  pendingOps,
  removeOp,
  setOfflineState,
} from './offline';

export interface SyncResult {
  synced: number;
  /** Actions the server refused (they are dropped; the message says why). */
  failed: { label: string; error: string }[];
  /** True when sync stopped early (still offline, signed out, account switched, or server error). */
  stopped: boolean;
}

function requestBody(op: QueuedOp): Record<string, unknown> {
  // Start/Stop replay with the time of the tap, not the time of the sync.
  if (op.kind === 'block-start' || op.kind === 'block-stop') return { at: op.at };
  return op.body;
}

function readCSRFCookie(): string {
  if (typeof document === 'undefined') return '';
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith('cadence_csrf=')) {
      return decodeURIComponent(trimmed.slice('cadence_csrf='.length));
    }
  }
  return '';
}

let running: Promise<SyncResult> | null = null;

/**
 * Replay queued actions in order. A refused action (4xx, e.g. the block was deleted meanwhile)
 * is dropped and reported; a network error, sign-out (401), account mismatch (409), CSRF rejection (403)
 * or server error (5xx) stops the run and keeps the rest for the owning user. Only one sync runs at a time.
 */
export function flushQueue(fetchImpl: typeof fetch = fetch): Promise<SyncResult> {
  if (running) return running;
  running = (async () => {
    const result: SyncResult = { synced: 0, failed: [], stopped: false };
    const actorUid = getOfflineUser();
    if (actorUid == null) return result;
    const ops = pendingOps();
    if (ops.length === 0) return result;
    setOfflineState({ syncing: true });
    let accountMismatch = false;
    try {
      for (const op of ops) {
        if (getOfflineUser() !== actorUid || op.uid !== actorUid) {
          result.stopped = true;
          break;
        }
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-Cadence-Actor': String(actorUid),
        };
        const csrf = readCSRFCookie();
        if (csrf) {
          headers['X-CSRF-Token'] = csrf;
        }

        let res: Response;
        try {
          res = await fetchImpl(op.path, {
            method: op.method,
            headers,
            credentials: 'same-origin',
            body: JSON.stringify(requestBody(op)),
          });
          if (res.status === 403) {
            const csrfRes = await fetchImpl('/api/auth/csrf', {
              cache: 'no-store',
              credentials: 'same-origin',
            }).catch(() => null);
            if (csrfRes && csrfRes.ok) {
              const csrfBody = (await csrfRes.json().catch(() => ({}))) as { csrf_token?: string };
              const nextToken =
                typeof csrfBody.csrf_token === 'string' && csrfBody.csrf_token
                  ? csrfBody.csrf_token
                  : readCSRFCookie();
              if (nextToken) {
                headers['X-CSRF-Token'] = nextToken;
                res = await fetchImpl(op.path, {
                  method: op.method,
                  headers,
                  credentials: 'same-origin',
                  body: JSON.stringify(requestBody(op)),
                });
              }
            }
          }
        } catch {
          result.stopped = true;
          break;
        }
        if (res.status === 401 || res.status === 403 || res.status === 409 || res.status >= 500) {
          if (res.status === 409) accountMismatch = true;
          result.stopped = true;
          break;
        }
        if (res.ok) {
          result.synced++;
        } else {
          const data = (await res.json().catch(() => ({}))) as { error?: unknown };
          result.failed.push({
            label: op.label,
            error: typeof data.error === 'string' && data.error ? data.error : `status ${res.status}`,
          });
        }
        removeOp(op.id);
      }
    } finally {
      setOfflineState({ syncing: false, offline: result.stopped && !accountMismatch });
    }
    if (accountMismatch && typeof window !== 'undefined') {
      window.dispatchEvent(new Event(ACCOUNT_MISMATCH_EVENT));
    }
    if ((result.synced > 0 || result.failed.length > 0) && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(SYNCED_EVENT, { detail: result }));
    }
    return result;
  })().finally(() => {
    running = null;
  });
  return running;
}
