import { QueuedOp, SYNCED_EVENT, pendingOps, removeOp, setOfflineState } from './offline';

export interface SyncResult {
  synced: number;
  /** Actions the server refused (they are dropped; the message says why). */
  failed: { label: string; error: string }[];
  /** True when sync stopped early (still offline, signed out, or a server error). */
  stopped: boolean;
}

function requestBody(op: QueuedOp): Record<string, unknown> {
  // Start/Stop replay with the time of the tap, not the time of the sync.
  if (op.kind === 'block-start' || op.kind === 'block-stop') return { at: op.at };
  return op.body;
}

let running: Promise<SyncResult> | null = null;

/**
 * Replay queued actions in order. A refused action (4xx, e.g. the block was deleted meanwhile)
 * is dropped and reported; a network error, sign-out (401) or server error (5xx) stops the run
 * and keeps the rest for next time. Only one sync runs at a time.
 */
export function flushQueue(fetchImpl: typeof fetch = fetch): Promise<SyncResult> {
  if (running) return running;
  running = (async () => {
    const result: SyncResult = { synced: 0, failed: [], stopped: false };
    const ops = pendingOps();
    if (ops.length === 0) return result;
    setOfflineState({ syncing: true });
    try {
      for (const op of ops) {
        let res: Response;
        try {
          res = await fetchImpl(op.path, {
            method: op.method,
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(requestBody(op)),
          });
        } catch {
          result.stopped = true;
          break;
        }
        if (res.status === 401 || res.status >= 500) {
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
      setOfflineState({ syncing: false, offline: result.stopped });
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
