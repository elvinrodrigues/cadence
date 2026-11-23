import {
  Block,
  BlockStatus,
  Category,
  CategoryPayload,
  CreateBlockPayload,
  CreateTemplatePayload,
  DebtResponse,
  DailyReview,
  Habit,
  LogSleepPayload,
  CloseDayPayload,
  Settings,
  SleepLog,
  SleepSummary,
  Template,
  UpcomingResponse,
  UpdateBlockPayload,
  WeekResponse,
  ApplyTemplatesResponse,
  Task,
  TaskStatus,
  CreateTaskPayload,
  UpdateTaskPayload,
  PushKeyResponse,
  PushStatusResponse,
  PushSubscriptionPayload,
  PushTestResponse,
  PushDevice,
  WeekTargets,
  Deadline,
  DeadlinePayload,
  SetActualPayload,
  WeekSummary,
  ReactionKey,
} from './types';
import type { ReplanRequest } from './replan';
import {
  API_CACHE,
  OFFLINE_HEADER,
  QueuedOp,
  applyPending,
  applyToBlock,
  enqueue,
  isNetworkError,
  nextTempTaskId,
  pendingOps,
  pendingTasks,
  rememberBlocks,
  seenBlock,
  setOfflineState,
} from './offline';

export class ApiError extends Error {
  code?: string;
  status?: number;
  data?: unknown;

  constructor(message: string, status?: number, code?: string, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

type UnauthorizedCallback = () => void;
let unauthorizedHandler: UnauthorizedCallback | null = null;

export function setOnUnauthorized(handler: UnauthorizedCallback | null): void {
  unauthorizedHandler = handler;
}

export async function apiRequest<T = unknown>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const defaultHeaders: Record<string, string> = {};

  // For mutating calls, ensure Content-Type is application/json
  if (
    options.method &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(options.method.toUpperCase())
  ) {
    defaultHeaders['Content-Type'] = 'application/json';
  }

  const config: RequestInit = {
    ...options,
    headers: {
      ...defaultHeaders,
      ...options.headers,
    },
    credentials: 'same-origin',
  };

  const method = (options.method || 'GET').toUpperCase();
  let response: Response;
  try {
    response = await fetch(endpoint, config);
  } catch (err) {
    if (isNetworkError(err)) setOfflineState({ offline: true });
    throw err;
  }
  if (method === 'GET') {
    // The service worker marks answers it served from saved data.
    setOfflineState({ offline: response.headers.get(OFFLINE_HEADER) === '1' || response.status === 503 });
  }

  // If session expired or unauthorized
  if (response.status === 401 && !endpoint.includes('/api/auth/login')) {
    if (unauthorizedHandler) {
      unauthorizedHandler();
    }
    throw new ApiError('Session expired. Please log in again.', 401);
  }

  const data = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;

  if (!response.ok) {
    const errorMsg =
      typeof data.error === 'string' && data.error
        ? data.error
        : `Request failed with status ${response.status}`;
    const code = typeof data.code === 'string' ? data.code : undefined;
    throw new ApiError(errorMsg, response.status, code, data);
  }

  if (method === 'GET') {
    rememberBlocks(data);
    // Show actions still waiting to sync on top of what the server (or saved data) returned.
    return applyPending(endpoint, data as T);
  }
  return data as T;
}

/**
 * A write that can wait: when the network is down (or earlier actions are still waiting,
 * to keep their order) it is queued and replayed later, and `optimistic` is returned so the
 * screen can carry on. Any other failure is thrown as usual.
 */
async function queueable<T>(
  endpoint: string,
  method: 'POST' | 'PATCH',
  body: Record<string, unknown>,
  op: Pick<QueuedOp, 'kind' | 'label' | 'targetId'>,
  optimistic: (queued: QueuedOp) => T,
  send: Record<string, unknown> | null = body
): Promise<T> {
  const queueIt = () => {
    const queued = enqueue({ ...op, method, path: endpoint, body, at: new Date().toISOString() });
    setOfflineState({ offline: true });
    return optimistic(queued);
  };
  if (pendingOps().length > 0) return queueIt();
  try {
    return await apiRequest<T>(endpoint, {
      method,
      ...(send ? { body: JSON.stringify(send) } : {}),
    });
  } catch (err) {
    if (isNetworkError(err)) return queueIt();
    throw err;
  }
}

function blockLabel(id: number, action: string): string {
  const b = seenBlock(id);
  const name = b ? (b.category_private ? b.category_name || 'Private' : b.title) : 'block';
  return `${action} · ${name}`;
}

/** What a queued block action will look like once synced (or a bare stand-in if never loaded). */
function optimisticBlock(id: number, queued: QueuedOp): Block {
  const base = seenBlock(id);
  return base ? applyToBlock(base, [queued]) : ({ id } as Block);
}

/** Forget saved API answers (on sign-in/out, so one account never sees another's saved data). */
export async function clearSavedApiData(): Promise<void> {
  try {
    if (typeof caches !== 'undefined') await caches.delete(API_CACHE);
  } catch {
    // Cache storage unavailable: nothing was saved.
  }
}

// Whose data a read is for: the signed-in user, or (read-only) their partner.
export type ViewAs = 'me' | 'partner';

export interface PublicUser {
  id: number;
  username: string;
  display_name: string;
}

export interface MeResponse {
  authenticated: boolean;
  user: PublicUser;
  partner: PublicUser | null;
}

// viewPath adds ?as=partner to a read when viewing the partner. The server allows this only
// on schedule reads (blocks, tasks, categories, habits, sleep, reviews, wake/bed settings).
export function viewPath(path: string, view: ViewAs = 'me'): string {
  if (view !== 'partner') return path;
  return `${path}${path.includes('?') ? '&' : '?'}as=partner`;
}

const STATUS_LABELS: Record<string, string> = {
  done: 'Done',
  partial: 'Partial',
  skipped: 'Skip',
  planned: 'Undo',
};

export const api = {
  // Auth
  login: (username: string, password: string) =>
    apiRequest<{ ok: boolean; message: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () =>
    apiRequest<{ ok: boolean; message: string }>('/api/auth/logout', {
      method: 'POST',
    }),
  checkAuth: () =>
    apiRequest<{ authenticated: boolean }>('/api/auth/me'),
  getMe: () => apiRequest<MeResponse>('/api/auth/me'),

  // Categories
  getCategories: (view?: ViewAs) =>
    apiRequest<Category[]>(viewPath('/api/categories', view)),
  createCategory: (cat: CategoryPayload) =>
    apiRequest<Category>('/api/categories', {
      method: 'POST',
      body: JSON.stringify(cat),
    }),
  updateCategory: (id: number, cat: Partial<CategoryPayload>) =>
    apiRequest<Category>(`/api/categories/${id}`, {
      method: 'PUT',
      body: JSON.stringify(cat),
    }),
  deleteCategory: (id: number) =>
    apiRequest<{ ok: boolean }>(`/api/categories/${id}`, {
      method: 'DELETE',
    }),

  // Blocks
  getBlocksForDate: (dateStr: string, view?: ViewAs) =>
    apiRequest<Block[]>(
      viewPath(`/api/blocks?date=${encodeURIComponent(dateStr)}`, view)
    ),
  getWeekBlocks: (dateStr: string, view?: ViewAs) =>
    apiRequest<WeekResponse>(
      viewPath(`/api/blocks/week?date=${encodeURIComponent(dateStr)}`, view)
    ),
  getUpcomingBlocks: (days = 14, view?: ViewAs) =>
    apiRequest<UpcomingResponse>(
      viewPath(`/api/blocks/upcoming?days=${days}`, view)
    ),
  getDebt: () => apiRequest<DebtResponse>('/api/blocks/debt'),
  createBlock: (block: CreateBlockPayload) =>
    apiRequest<Block>('/api/blocks', {
      method: 'POST',
      body: JSON.stringify(block),
    }),
  updateStatus: (
    id: number,
    status: BlockStatus,
    skipReason: string | null = null,
    skipNote = ''
  ) =>
    queueable<Block>(
      `/api/blocks/${id}/status`,
      'PATCH',
      { status, skip_reason: skipReason, skip_note: skipNote },
      { kind: 'block-status', targetId: id, label: blockLabel(id, STATUS_LABELS[status] ?? status) },
      (q) => optimisticBlock(id, q)
    ),
  moveBlock: (id: number, startAt: string, endAt: string) =>
    apiRequest<Block>(`/api/blocks/${id}/move`, {
      method: 'PATCH',
      body: JSON.stringify({ start_at: startAt, end_at: endAt }),
    }),
  // Reactions: always on the partner's block (the one write allowed in partner view).
  setReaction: (blockId: number, emoji: ReactionKey) =>
    apiRequest<Block>(`/api/blocks/${blockId}/reaction?as=partner`, {
      method: 'PUT',
      body: JSON.stringify({ emoji }),
    }),
  removeReaction: (blockId: number) =>
    apiRequest<Block>(`/api/blocks/${blockId}/reaction?as=partner`, { method: 'DELETE' }),
  replanDay: (req: ReplanRequest) =>
    apiRequest<{ moved: number; dropped: number }>('/api/blocks/replan', {
      method: 'POST',
      body: JSON.stringify(req),
    }),
  updateBlock: (id: number, block: UpdateBlockPayload) =>
    apiRequest<Block>(`/api/blocks/${id}`, {
      method: 'PUT',
      body: JSON.stringify(block),
    }),
  deleteBlock: (id: number) =>
    apiRequest<{ ok: boolean }>(`/api/blocks/${id}`, { method: 'DELETE' }),
  // Online these use the server's clock; a queued tap is replayed with its own time (`at`).
  startBlock: (id: number) =>
    queueable<Block>(
      `/api/blocks/${id}/start`,
      'POST',
      {},
      { kind: 'block-start', targetId: id, label: blockLabel(id, 'Start') },
      (q) => optimisticBlock(id, q)
    ),
  stopBlock: (id: number) =>
    queueable<Block>(
      `/api/blocks/${id}/stop`,
      'POST',
      {},
      { kind: 'block-stop', targetId: id, label: blockLabel(id, 'Stop') },
      (q) => optimisticBlock(id, q)
    ),
  setBlockActual: (id: number, payload: SetActualPayload) =>
    apiRequest<Block>(`/api/blocks/${id}/actual`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getRunningBlock: (view?: ViewAs) =>
    apiRequest<Block | null>(viewPath('/api/blocks/running', view)),

  // Templates
  getTemplates: () => apiRequest<Template[]>('/api/templates'),
  createTemplate: (t: CreateTemplatePayload) =>
    apiRequest<Template>('/api/templates', {
      method: 'POST',
      body: JSON.stringify(t),
    }),
  updateTemplate: (id: number, t: Partial<Template>) =>
    apiRequest<Template>(`/api/templates/${id}`, {
      method: 'PUT',
      body: JSON.stringify(t),
    }),
  deleteTemplate: (id: number) =>
    apiRequest<{ ok: boolean }>(`/api/templates/${id}`, { method: 'DELETE' }),
  applyTemplates: (weekStr: string) =>
    apiRequest<ApplyTemplatesResponse>(
      `/api/templates/apply?week=${encodeURIComponent(weekStr)}`,
      {
        method: 'POST',
      }
    ),

  // Settings
  getSettings: (view?: ViewAs) =>
    apiRequest<Settings>(viewPath('/api/settings', view)),
  updateSettings: (settings: Settings) =>
    apiRequest<Settings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),

  // Habits
  getHabits: (dateStr: string, view?: ViewAs) =>
    apiRequest<Habit[]>(
      viewPath(`/api/habits?date=${encodeURIComponent(dateStr)}`, view)
    ),
  getAllHabits: () => apiRequest<Habit[]>('/api/habits/all'),
  createHabit: (name: string) =>
    apiRequest<Habit>('/api/habits', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  setHabitDone: (id: number, dateStr: string, done: boolean) =>
    apiRequest<{
      ok: boolean;
      habit_id: number;
      date: string;
      done: boolean;
    }>(`/api/habits/${id}/done`, {
      method: 'PUT',
      body: JSON.stringify({ date: dateStr, done }),
    }),
  deactivateHabit: (id: number) =>
    apiRequest<{ ok: boolean; deactivated: boolean }>(`/api/habits/${id}`, {
      method: 'DELETE',
    }),
  activateHabit: (id: number) =>
    apiRequest<{ ok: boolean; activated: boolean }>(
      `/api/habits/${id}/activate`,
      { method: 'POST' }
    ),

  // Sleep
  getSleep: (dateStr: string, view?: ViewAs) =>
    apiRequest<SleepLog>(
      viewPath(`/api/sleep?date=${encodeURIComponent(dateStr)}`, view)
    ),
  logSleep: (data: LogSleepPayload) =>
    apiRequest<SleepLog>('/api/sleep', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getSleepSummary: (dateStr: string, view?: ViewAs) =>
    apiRequest<SleepSummary>(
      viewPath(`/api/sleep/summary?date=${encodeURIComponent(dateStr)}`, view)
    ),

  // Daily Reviews
  getDayReview: (dateStr: string, view?: ViewAs) =>
    apiRequest<DailyReview>(
      viewPath(`/api/review/day?date=${encodeURIComponent(dateStr)}`, view)
    ),
  closeDay: (data: CloseDayPayload) =>
    apiRequest<DailyReview>('/api/review/day/close', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getWeekSummary: (dateStr?: string, view?: ViewAs) =>
    apiRequest<WeekSummary>(
      viewPath(
        dateStr
          ? `/api/review/week?date=${encodeURIComponent(dateStr)}`
          : '/api/review/week',
        view
      )
    ),

  // Tasks
  getTasks: (
    params?: {
      status?: 'open' | 'done' | 'dropped' | 'all' | 'overdue';
      focus_date?: string;
    },
    view?: ViewAs
  ) => {
    const q = new URLSearchParams();
    if (params?.status) q.set('status', params.status);
    if (params?.focus_date) q.set('focus_date', params.focus_date);
    const qs = q.toString();
    return apiRequest<Task[]>(
      viewPath(qs ? `/api/tasks?${qs}` : '/api/tasks', view)
    );
  },
  getTask: (id: number, view?: ViewAs) =>
    apiRequest<Task>(viewPath(`/api/tasks/${id}`, view)),
  createTask: (task: CreateTaskPayload) =>
    queueable<Task>(
      '/api/tasks',
      'POST',
      { ...task },
      { kind: 'task-create', targetId: nextTempTaskId(), label: `New task · ${task.title}` },
      (q) => pendingTasks([q])[0]
    ),
  updateTask: (id: number, task: UpdateTaskPayload) =>
    apiRequest<Task>(`/api/tasks/${id}`, {
      method: 'PUT',
      body: JSON.stringify(task),
    }),
  setTaskStatus: (id: number, status: TaskStatus) =>
    queueable<Task>(
      `/api/tasks/${id}/status`,
      'PATCH',
      { status },
      { kind: 'task-status', targetId: id, label: `Task ${status === 'done' ? 'done' : status === 'open' ? 'reopened' : 'dropped'}` },
      () => ({ id, status }) as Task
    ),
  setTaskFocus: (id: number, date: string | null) =>
    apiRequest<Task>(`/api/tasks/${id}/focus`, {
      method: 'PUT',
      body: JSON.stringify({ date }),
    }),
  deleteTask: (id: number) =>
    apiRequest<{ ok: boolean }>(`/api/tasks/${id}`, {
      method: 'DELETE',
    }),

  // Push
  getPushKey: () => apiRequest<PushKeyResponse>('/api/push/key'),
  getPushStatus: () => apiRequest<PushStatusResponse>('/api/push/status'),
  subscribePush: (sub: PushSubscriptionPayload) =>
    apiRequest<{ ok: boolean }>('/api/push/subscriptions', {
      method: 'POST',
      body: JSON.stringify(sub),
    }),
  unsubscribePush: (endpoint: string) =>
    apiRequest<{ ok: boolean }>('/api/push/subscriptions', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint }),
    }),
  testPush: () =>
    apiRequest<PushTestResponse>('/api/push/test', {
      method: 'POST',
    }),
  getPushDevices: () => apiRequest<PushDevice[]>('/api/push/devices'),
  deletePushDevice: (id: number) =>
    apiRequest<{ ok: boolean }>(`/api/push/devices/${id}`, { method: 'DELETE' }),

  // Weekly targets (progress for the week containing `date`, default this week)
  getTargets: (date?: string, view?: ViewAs) =>
    apiRequest<WeekTargets>(
      viewPath(
        date ? `/api/targets?week=${encodeURIComponent(date)}` : '/api/targets',
        view
      )
    ),
  // minutes: weekly target in minutes, or null to remove it
  setCategoryTarget: (categoryId: number, minutes: number | null) =>
    apiRequest<Category>(`/api/categories/${categoryId}/target`, {
      method: 'PUT',
      body: JSON.stringify({ weekly_target_min: minutes }),
    }),

  // Deadlines / countdowns (upcoming from today; all=true includes past ones)
  getDeadlines: (all = false, view?: ViewAs) =>
    apiRequest<Deadline[]>(
      viewPath(all ? '/api/deadlines?all=1' : '/api/deadlines', view)
    ),
  createDeadline: (d: DeadlinePayload) =>
    apiRequest<Deadline>('/api/deadlines', {
      method: 'POST',
      body: JSON.stringify(d),
    }),
  updateDeadline: (id: number, d: DeadlinePayload) =>
    apiRequest<Deadline>(`/api/deadlines/${id}`, {
      method: 'PUT',
      body: JSON.stringify(d),
    }),
  deleteDeadline: (id: number) =>
    apiRequest<{ ok: boolean }>(`/api/deadlines/${id}`, { method: 'DELETE' }),
};
