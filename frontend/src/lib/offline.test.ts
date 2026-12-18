import { describe, it, expect, beforeEach } from 'vitest';
import { Block, Task } from './types';
import {
  ACCOUNT_MISMATCH_EVENT,
  API_CACHE,
  QueuedOp,
  applyPending,
  clearSeenBlocks,
  enqueue,
  pendingOps,
  readQueue,
  rememberBlocks,
  removeOp,
  seenBlock,
  setOfflineUser,
} from './offline';
import { flushQueue } from './offline-sync';
import { AUTH_SYNC_STORAGE_KEY, broadcastAuthEvent, clearSavedApiData, subscribeAuthEvents } from './api';

const block = (id: number, extra: Partial<Block> = {}): Block =>
  ({
    id,
    title: `B${id}`,
    category_id: 1,
    start_at: '2026-11-24T04:30:00Z',
    end_at: '2026-11-24T05:30:00Z',
    status: 'planned',
    kind: 'planned',
    skip_reason: null,
    move_count: 0,
    note: '',
    created_at: '',
    updated_at: '',
    ...extra,
  }) as Block;

function clearQueue() {
  for (const op of readQueue()) removeOp(op.id);
}

beforeEach(() => {
  clearQueue();
  clearSeenBlocks();
  setOfflineUser(1);
});

describe('applyPending', () => {
  it('shows queued status, start and stop on saved blocks', () => {
    enqueue({ kind: 'block-status', method: 'PATCH', path: '/api/blocks/1/status', body: { status: 'done' }, at: 'x', label: '', targetId: 1 });
    enqueue({ kind: 'block-start', method: 'POST', path: '/api/blocks/2/start', body: {}, at: '2026-11-24T05:00:00Z', label: '', targetId: 2 });
    enqueue({ kind: 'block-stop', method: 'POST', path: '/api/blocks/2/stop', body: {}, at: '2026-11-24T05:40:00Z', label: '', targetId: 2 });
    enqueue({ kind: 'block-status', method: 'PATCH', path: '/api/blocks/3/status', body: { status: 'skipped', skip_reason: 'tired', skip_note: 'late night' }, at: 'x', label: '', targetId: 3 });
    const out = applyPending('/api/blocks?date=2026-11-24', [block(1), block(2), block(3), block(4)]);
    expect(out[0].status).toBe('done');
    expect([out[1].actual_start_at, out[1].actual_end_at]).toEqual(['2026-11-24T05:00:00Z', '2026-11-24T05:40:00Z']);
    expect([out[2].status, out[2].skip_reason, out[2].skip_note]).toEqual(['skipped', 'tired', 'late night']);
    expect(out[3]).toEqual(block(4));
  });

  it('never changes the partner view', () => {
    enqueue({ kind: 'block-status', method: 'PATCH', path: '/api/blocks/1/status', body: { status: 'done' }, at: 'x', label: '', targetId: 1 });
    expect(applyPending('/api/blocks?date=2026-11-24&as=partner', [block(1)])[0].status).toBe('planned');
  });

  it('adds tasks created offline to the open-task list only', () => {
    enqueue({ kind: 'task-create', method: 'POST', path: '/api/tasks', body: { title: 'Buy book', priority: 2 }, at: 'x', label: '', targetId: -5 });
    const open = applyPending<Task[]>('/api/tasks?status=open', []);
    expect(open.map((t) => [t.id, t.title, t.status])).toEqual([[-5, 'Buy book', 'open']]);
    expect(applyPending<Task[]>('/api/tasks?focus_date=2026-11-24', [])).toEqual([]);
  });

  it('only uses the signed-in user’s queue and refuses queueing when signed out', () => {
    enqueue({ kind: 'block-status', method: 'PATCH', path: '/api/blocks/1/status', body: { status: 'done' }, at: 'x', label: '', targetId: 1 });
    setOfflineUser(2);
    expect(pendingOps()).toHaveLength(0);
    expect(applyPending('/api/blocks', [block(1)])[0].status).toBe('planned');
    setOfflineUser(null);
    expect(pendingOps()).toHaveLength(0);
    expect(() =>
      enqueue({ kind: 'block-status', method: 'PATCH', path: '/api/blocks/1/status', body: { status: 'done' }, at: 'x', label: '', targetId: 1 })
    ).toThrow();
  });
});

describe('flushQueue', () => {
  const op = (path: string, kind: QueuedOp['kind'], at = '2026-11-24T05:00:00Z') =>
    enqueue({ kind, method: 'POST', path, body: { status: 'done' }, at, label: path, targetId: 1 });

  it('replays in order, sends actor & tap time, and drops refused actions', async () => {
    op('/a', 'block-start');
    op('/b', 'block-status');
    op('/c', 'block-status');
    const calls: Array<[string, string, string | undefined]> = [];
    const fake = (async (url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      calls.push([url, String(init.body), headers['X-Cadence-Actor']]);
      if (url === '/b') return new Response(JSON.stringify({ error: 'block not found' }), { status: 404 });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const res = await flushQueue(fake);
    expect(calls).toEqual([
      ['/a', '{"at":"2026-11-24T05:00:00Z"}', '1'],
      ['/b', '{"status":"done"}', '1'],
      ['/c', '{"status":"done"}', '1'],
    ]);
    expect(res).toEqual({ synced: 2, failed: [{ label: '/b', error: 'block not found' }], stopped: false });
    expect(pendingOps()).toHaveLength(0);
  });

  it('stops and keeps the rest on a network error, sign-out, CSRF rejection, account mismatch, or server error', async () => {
    for (const fail of ['network', 401, 403, 409, 503] as const) {
      clearQueue();
      setOfflineUser(1);
      op('/ok', 'block-status');
      op('/fail', 'block-status');
      op('/later', 'block-status');
      const fake = (async (url: string) => {
        if (url !== '/fail') return new Response('{}', { status: 200 });
        if (fail === 'network') throw new TypeError('Failed to fetch');
        return new Response('{}', { status: fail });
      }) as unknown as typeof fetch;
      const res = await flushQueue(fake);
      expect(res.synced).toBe(1);
      expect(res.stopped).toBe(true);
      expect(pendingOps().map((o) => o.path)).toEqual(['/fail', '/later']);
    }
  });
});

describe('cross-account offline & cache isolation', () => {
  it('prevents User A cached blocks and queued writes from crossing to User B on logout or expiry', async () => {
    // 1. User A logs in, loads personal data, and queues offline changes.
    setOfflineUser(1);
    rememberBlocks([block(42, { title: 'User A Secret Study' })]);
    expect(seenBlock(42)?.title).toBe('User A Secret Study');
    enqueue({
      kind: 'block-status',
      method: 'PATCH',
      path: '/api/blocks/42/status',
      body: { status: 'done' },
      at: '2026-11-24T05:00:00Z',
      label: 'Done · User A',
      targetId: 42,
    });

    // Simulate populated CacheStorage + partner view in sessionStorage.
    let deletedCache: string | null = null;
    const origCaches = globalThis.caches;
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: {
        delete: async (name: string) => {
          deletedCache = name;
          return true;
        },
      },
    });
    const sessionMock = new Map<string, string>([['cadence.view', 'partner']]);
    const origSession = globalThis.sessionStorage;
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => sessionMock.get(k) ?? null,
        setItem: (k: string, v: string) => sessionMock.set(k, v),
        removeItem: (k: string) => sessionMock.delete(k),
      },
    });

    try {
      // 2. User A logs out (or session expires) -> client state cleared.
      await clearSavedApiData();
      expect(deletedCache).toBe(API_CACHE);
      expect(seenBlock(42)).toBeUndefined();
      expect(sessionMock.has('cadence.view')).toBe(false);

      // 3. User B logs in on the same device.
      setOfflineUser(2);
      expect(pendingOps()).toHaveLength(0);

      // User B sees their own block #42 cleanly without User A's pending overlay.
      const userBBlocks = applyPending('/api/blocks?date=2026-11-24', [block(42, { title: 'User B Block' })]);
      expect(userBBlocks[0].status).toBe('planned');

      // Flushing as User B must NEVER send User A's queued ops.
      let calls = 0;
      const resB = await flushQueue((async () => {
        calls++;
        return new Response('{}', { status: 200 });
      }) as unknown as typeof fetch);
      expect(calls).toBe(0);
      expect(resB).toEqual({ synced: 0, failed: [], stopped: false });

      // User A's ops stay preserved in storage for User A only (never deleted or executed by User B).
      setOfflineUser(1);
      expect(pendingOps()).toHaveLength(1);
      expect(pendingOps()[0].targetId).toBe(42);
    } finally {
      Object.defineProperty(globalThis, 'caches', { configurable: true, value: origCaches });
      Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: origSession });
    }
  });

  it('notifies and aborts when server rejects stale actor with 409 ACCOUNT_MISMATCH', async () => {
    const events: string[] = [];
    const origWindow = globalThis.window;
    const listeners = new Map<string, Set<EventListener>>();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        addEventListener: (t: string, cb: EventListener) => {
          if (!listeners.has(t)) listeners.set(t, new Set());
          listeners.get(t)!.add(cb);
        },
        removeEventListener: (t: string, cb: EventListener) => listeners.get(t)?.delete(cb),
        dispatchEvent: (ev: Event) => {
          events.push(ev.type);
          listeners.get(ev.type)?.forEach((cb) => cb(ev));
          return true;
        },
      },
    });
    const storageMap = new Map<string, string>();
    const origLocal = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, v),
        removeItem: (k: string) => storageMap.delete(k),
      },
    });

    try {
      setOfflineUser(1);
      enqueue({
        kind: 'task-status',
        method: 'PATCH',
        path: '/api/tasks/9/status',
        body: { status: 'done' },
        at: 'x',
        label: 'Task done',
        targetId: 9,
      });

      const res = await flushQueue((async () => {
        return new Response(JSON.stringify({ error: 'signed-in account changed', code: 'ACCOUNT_MISMATCH' }), { status: 409 });
      }) as unknown as typeof fetch);
      expect(res.stopped).toBe(true);
      expect(events).toContain(ACCOUNT_MISMATCH_EVENT);
      expect(pendingOps()).toHaveLength(1);

      // Multi-tab auth broadcast propagation via storage fallback (from another tab)
      const received: string[] = [];
      const unsub = subscribeAuthEvents((action) => received.push(action));
      broadcastAuthEvent('logout');
      const raw = storageMap.get(AUTH_SYNC_STORAGE_KEY);
      expect(raw).toBeTruthy();
      const otherTabPayload = JSON.stringify({ ...JSON.parse(raw!), tabId: 'other-tab-id' });
      listeners.get('storage')?.forEach((cb) =>
        cb({ key: AUTH_SYNC_STORAGE_KEY, newValue: otherTabPayload } as unknown as StorageEvent)
      );
      expect(received).toContain('logout');
      unsub();
    } finally {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow });
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: origLocal });
    }
  });
});
