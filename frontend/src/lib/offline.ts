import { Block, Task } from './types';

// Offline mode: a small queue of actions tapped while offline (Done/Partial/Skip/Undo,
// Start/Stop, task done/reopen, new task), replayed in order once back online.
// Saved reads (served by the service worker) get the queued changes applied on top, so the
// screen shows what you did even before it syncs. The queue lives in this browser only.

export type QueuedKind = 'block-status' | 'block-start' | 'block-stop' | 'task-status' | 'task-create';

export interface QueuedOp {
  id: string;
  uid: number | null;
  kind: QueuedKind;
  method: 'POST' | 'PATCH';
  path: string;
  body: Record<string, unknown>;
  /** When the action was tapped (ISO). Start/Stop send it to the server as `at`. */
  at: string;
  /** Short description for sync messages, e.g. "Done · DSA". */
  label: string;
  /** Target block or task id (negative for a task created offline). */
  targetId: number;
}

export const QUEUE_KEY = 'cadence.offline-queue';
export const QUEUE_EVENT = 'cadence:offline-queue';
export const SYNCED_EVENT = 'cadence:synced';
export const STATE_EVENT = 'cadence:offline-state';
export const ACCOUNT_MISMATCH_EVENT = 'cadence:account-mismatch';
export const OFFLINE_HEADER = 'X-Cadence-Offline';
export const API_CACHE = 'cadence-api';

// ---------- storage ----------

let memoryQueue: QueuedOp[] = [];
let currentUid: number | null = null;

/** The signed-in user; queued actions are only replayed for the user who made them. */
export function setOfflineUser(uid: number | null): void {
  currentUid = uid;
}

export function getOfflineUser(): number | null {
  return currentUid;
}

export function readQueue(): QueuedOp[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) return parsed as QueuedOp[];
    }
    return [];
  } catch {
    return memoryQueue;
  }
}

function writeQueue(ops: QueuedOp[]): void {
  memoryQueue = ops;
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(ops));
  } catch {
    // Storage unavailable (private mode): the queue lives in memory until the tab closes.
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(QUEUE_EVENT));
}

/** Queued actions of the signed-in user, oldest first. Never returns items when signed out. */
export function pendingOps(): QueuedOp[] {
  if (currentUid == null) return [];
  return readQueue().filter((op) => op.uid === currentUid);
}

let seq = 0;
export function enqueue(op: Omit<QueuedOp, 'id' | 'uid'>): QueuedOp {
  if (currentUid == null) {
    throw new Error('Cannot queue offline action when signed out');
  }
  const full: QueuedOp = { ...op, id: `${Date.now()}-${seq++}`, uid: currentUid };
  writeQueue([...readQueue(), full]);
  return full;
}

export function removeOp(id: string): void {
  writeQueue(readQueue().filter((op) => op.id !== id));
}

let tempTaskId = -1;
/** Id for a task created offline (negative, so it never collides with a server id). */
export function nextTempTaskId(): number {
  const used = readQueue().filter((op) => op.kind === 'task-create').map((op) => op.targetId);
  tempTaskId = Math.min(tempTaskId, ...used, 0) - 1;
  return tempTaskId;
}

// ---------- detection ----------

/** fetch() rejects with a TypeError when the network is down (no response at all). */
export function isNetworkError(err: unknown): boolean {
  return err instanceof TypeError;
}

// ---------- overlay: show queued changes on top of saved data ----------

export function applyToBlock(block: Block, ops: QueuedOp[]): Block {
  let b = block;
  for (const op of ops) {
    if (op.targetId !== block.id) continue;
    if (op.kind === 'block-status') {
      const status = op.body.status as Block['status'];
      b = {
        ...b,
        status,
        skip_reason: status === 'skipped' ? ((op.body.skip_reason as string) ?? null) : null,
        skip_note: status === 'skipped' ? ((op.body.skip_note as string) ?? '') : '',
      };
    } else if (op.kind === 'block-start') {
      b = { ...b, actual_start_at: b.actual_start_at ?? op.at, actual_end_at: null };
    } else if (op.kind === 'block-stop' && b.actual_start_at && !b.actual_end_at) {
      b = { ...b, actual_end_at: op.at };
    }
  }
  return b;
}

export function applyToTask(task: Task, ops: QueuedOp[]): Task {
  let t = task;
  for (const op of ops) {
    if (op.kind === 'task-status' && op.targetId === task.id) {
      t = { ...t, status: op.body.status as Task['status'] };
    }
  }
  return t;
}

function isBlockLike(v: unknown): v is Block {
  return typeof v === 'object' && v !== null && 'start_at' in v && 'kind' in v && 'id' in v;
}

function isTaskLike(v: unknown): v is Task {
  return typeof v === 'object' && v !== null && 'priority' in v && 'status' in v && 'id' in v && !('start_at' in v);
}

/** Tasks created offline, as they should appear in an open-task list. */
export function pendingTasks(ops: QueuedOp[]): Task[] {
  return ops
    .filter((op) => op.kind === 'task-create')
    .map((op): Task => {
      const t = op.body as {
        title?: string;
        notes?: string;
        due_date?: string | null;
        category_id?: number | null;
        priority?: Task['priority'];
        estimate_min?: number | null;
      };
      return {
        id: op.targetId,
        title: t.title ?? '',
        notes: t.notes ?? '',
        category_id: t.category_id ?? null,
        status: 'open',
        priority: t.priority ?? 2,
        due_date: t.due_date ?? null,
        estimate_min: t.estimate_min ?? null,
        focus_date: null,
        block_count: 0,
        planned_minutes: 0,
        done_minutes: 0,
        created_at: op.at,
        updated_at: op.at,
      };
    });
}

/**
 * Apply queued changes to a GET response for the signed-in user's own data
 * (never to the partner view). Lists of blocks or tasks and single blocks/tasks are handled.
 */
export function applyPending<T>(path: string, data: T, ops: QueuedOp[] = pendingOps()): T {
  if (ops.length === 0 || /[?&]as=partner\b/.test(path)) return data;
  if (Array.isArray(data)) {
    let out: unknown[] = data.map((item) => {
      if (isBlockLike(item)) return applyToBlock(item, ops);
      if (isTaskLike(item)) return applyToTask(item, ops);
      return item;
    });
    if (/^\/api\/tasks\?/.test(path) && /status=open/.test(path) && !/focus_date=/.test(path)) {
      out = [...out, ...pendingTasks(ops)];
    }
    return out as T;
  }
  if (isBlockLike(data)) return applyToBlock(data, ops) as T;
  if (isTaskLike(data)) return applyToTask(data, ops) as T;
  return data;
}

// ---------- recently seen blocks (for optimistic results while offline) ----------

const seenBlocks = new Map<number, Block>();

export function rememberBlocks(data: unknown): void {
  const list = Array.isArray(data) ? data : [data];
  for (const item of list) {
    if (isBlockLike(item)) seenBlocks.set(item.id, item);
  }
}

export function seenBlock(id: number): Block | undefined {
  return seenBlocks.get(id);
}

export function clearSeenBlocks(): void {
  seenBlocks.clear();
}

// ---------- connection state for the header chip ----------

export interface OfflineState {
  /** The browser has no network, or the last API read was answered from saved data. */
  offline: boolean;
  syncing: boolean;
}

let state: OfflineState = { offline: false, syncing: false };

export function offlineState(): OfflineState {
  return state;
}

export function setOfflineState(patch: Partial<OfflineState>): void {
  const next = { ...state, ...patch };
  if (next.offline === state.offline && next.syncing === state.syncing) return;
  state = next;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(STATE_EVENT));
}
