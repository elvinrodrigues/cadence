import { describe, it, expect, beforeEach } from 'vitest';
import { Block, Task } from './types';
import {
  QueuedOp,
  applyPending,
  enqueue,
  pendingOps,
  readQueue,
  removeOp,
  setOfflineUser,
} from './offline';
import { flushQueue } from './offline-sync';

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

  it('only uses the signed-in user’s queue', () => {
    enqueue({ kind: 'block-status', method: 'PATCH', path: '/api/blocks/1/status', body: { status: 'done' }, at: 'x', label: '', targetId: 1 });
    setOfflineUser(2);
    expect(pendingOps()).toHaveLength(0);
    expect(applyPending('/api/blocks', [block(1)])[0].status).toBe('planned');
  });
});

describe('flushQueue', () => {
  const op = (path: string, kind: QueuedOp['kind'], at = '2026-11-24T05:00:00Z') =>
    enqueue({ kind, method: 'POST', path, body: { status: 'done' }, at, label: path, targetId: 1 });

  it('replays in order, sends the tap time for start/stop, and drops refused actions', async () => {
    op('/a', 'block-start');
    op('/b', 'block-status');
    op('/c', 'block-status');
    const calls: Array<[string, string]> = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push([url, String(init.body)]);
      if (url === '/b') return new Response(JSON.stringify({ error: 'block not found' }), { status: 404 });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const res = await flushQueue(fake);
    expect(calls).toEqual([
      ['/a', '{"at":"2026-11-24T05:00:00Z"}'],
      ['/b', '{"status":"done"}'],
      ['/c', '{"status":"done"}'],
    ]);
    expect(res).toEqual({ synced: 2, failed: [{ label: '/b', error: 'block not found' }], stopped: false });
    expect(pendingOps()).toHaveLength(0);
  });

  it('stops and keeps the rest on a network error, sign-out or server error', async () => {
    for (const fail of ['network', 401, 503] as const) {
      clearQueue();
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
