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
  clearSeenBlocks,
  enqueue,
  getOfflineUser,
  isNetworkError,
  nextTempTaskId,
  pendingOps,
  pendingTasks,
  rememberBlocks,
  seenBlock,
  setOfflineState,
  setOfflineUser,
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
let inMemoryCSRF = '';

const AUTH_CHANNEL_NAME = 'cadence-auth';
export const AUTH_SYNC_STORAGE_KEY = 'cadence.auth-sync';
const TAB_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export type AuthSyncAction = 'logout' | 'login' | 'expired';

export function setOnUnauthorized(handler: UnauthorizedCallback | null): void {
  unauthorizedHandler = handler;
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

function currentCSRFToken(): string {
  return readCSRFCookie() || inMemoryCSRF;
}

async function refreshCSRFToken(): Promise<string> {
  try {
    const res = await fetch('/api/auth/csrf', {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (res.ok) {
      const body = (await res.json().catch(() => ({}))) as { csrf_token?: string };
      if (typeof body.csrf_token === 'string' && body.csrf_token) {
        inMemoryCSRF = body.csrf_token;
        return inMemoryCSRF;
      }
    }
  } catch {
    // Offline or unreachable; mutating request will fail naturally.
  }
  return readCSRFCookie() || inMemoryCSRF;
}

async function ensureCSRFToken(): Promise<string> {
  const existing = currentCSRFToken();
  if (existing) return existing;
  return refreshCSRFToken();
}

export function broadcastAuthEvent(action: AuthSyncAction, userId?: number | null): void {
  if (typeof window === 'undefined') return;
  const payload = { action, userId: userId ?? null, tabId: TAB_ID, at: Date.now() };
  try {
    if ('BroadcastChannel' in window) {
      const ch = new BroadcastChannel(AUTH_CHANNEL_NAME);
      ch.postMessage(payload);
      ch.close();
    }
  } catch {
    // BroadcastChannel unavailable
  }
  try {
    localStorage.setItem(AUTH_SYNC_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Storage unavailable
  }
}

export function subscribeAuthEvents(cb: (action: AuthSyncAction, userId: number | null) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  let ch: BroadcastChannel | null = null;
  const handlePayload = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const p = raw as { action?: unknown; userId?: unknown; tabId?: unknown };
    if (p.tabId === TAB_ID) return;
    if (p.action === 'logout' || p.action === 'login' || p.action === 'expired') {
      cb(p.action, typeof p.userId === 'number' ? p.userId : null);
    }
  };
  try {
    if ('BroadcastChannel' in window) {
      ch = new BroadcastChannel(AUTH_CHANNEL_NAME);
      ch.onmessage = (e) => handlePayload(e.data);
    }
  } catch {
    ch = null;
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key !== AUTH_SYNC_STORAGE_KEY || !e.newValue) return;
    try {
      handlePayload(JSON.parse(e.newValue));
    } catch {
      // Ignore malformed entry
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    if (ch) ch.close();
    window.removeEventListener('storage', onStorage);
  };
}

/** Forget saved API answers, memory block cache, and active user context. */
export async function clearSavedApiData(): Promise<void> {
  clearSeenBlocks();
  setOfflineUser(null);
  setOfflineState({ offline: false, syncing: false });
  inMemoryCSRF = '';
  try {
    sessionStorage.removeItem('cadence.view');
  } catch {
    // Session storage unavailable
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_API_CACHE' });
    }
  } catch {
    // Ignore SW message error
  }
  try {
    if (typeof caches !== 'undefined') await caches.delete(API_CACHE);
  } catch {
    // Cache storage unavailable: nothing was saved.
  }
}

export async function apiRequest<T = unknown>(
  endpoint: string,
  options: RequestInit = {},
  csrfRetried = false
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
  const defaultHeaders: Record<string, string> = {};

  if (isMutating) {
    defaultHeaders['Content-Type'] = 'application/json';
    const csrf = await ensureCSRFToken();
    if (csrf) {
      defaultHeaders['X-CSRF-Token'] = csrf;
    }
    const actorUid = getOfflineUser();
    if (actorUid != null && !endpoint.startsWith('/api/auth/')) {
      defaultHeaders['X-Cadence-Actor'] = String(actorUid);
    }
  }

  const config: RequestInit = {
    ...options,
    headers: {
      ...defaultHeaders,
      ...options.headers,
    },
    credentials: 'same-origin',
  };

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
  const isPreAuthEndpoint =
    endpoint.includes('/api/auth/login') ||
    endpoint.includes('/api/auth/register') ||
    endpoint.includes('/api/auth/invite/check');
  if (response.status === 401 && !isPreAuthEndpoint) {
    await clearSavedApiData();
    broadcastAuthEvent('expired');
    if (unauthorizedHandler) {
      unauthorizedHandler();
    }
    throw new ApiError('Session expired. Please log in again.', 401);
  }

  const rawData: unknown = await response.json().catch(() => ({}));
  const data =
    rawData && typeof rawData === 'object' && !Array.isArray(rawData)
      ? (rawData as Record<string, unknown>)
      : null;

  if (data && typeof data.csrf_token === 'string' && data.csrf_token) {
    inMemoryCSRF = data.csrf_token;
  }

  if (!response.ok) {
    const code = data && typeof data.code === 'string' ? data.code : undefined;
    if (response.status === 403 && code === 'CSRF_FAILED' && isMutating && !csrfRetried) {
      inMemoryCSRF = '';
      const refreshed = await refreshCSRFToken();
      if (refreshed) {
        return apiRequest<T>(
          endpoint,
          {
            ...options,
            headers: {
              ...(options.headers as Record<string, string> | undefined),
              'X-CSRF-Token': refreshed,
            },
          },
          true
        );
      }
    }
    const errorMsg =
      data && typeof data.error === 'string' && data.error
        ? data.error
        : `Request failed with status ${response.status}`;
    throw new ApiError(errorMsg, response.status, code, rawData);
  }

  if (method === 'GET') {
    rememberBlocks(rawData);
    // Show actions still waiting to sync on top of what the server (or saved data) returned.
    return applyPending(endpoint, rawData as T);
  }
  return rawData as T;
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
  demo?: boolean;
  demo_expires_at?: string | null;
  csrf_token?: string;
}

export interface AuthConfigResponse {
  csrf_token: string;
  public_signup: boolean;
  demo_mode?: boolean;
}

export interface InviteCheckResponse {
  valid: boolean;
  username?: string | null;
  display_name: string;
  expires_at: string;
}

export interface PartnerInvitationSummary {
  id: number;
  inviter_user_id: number;
  expires_at: string;
  created_at: string;
}

export interface PartnerStatusResponse {
  partner: PublicUser | null;
  pending_invitations: PartnerInvitationSummary[];
}

export interface PartnerInvitePreview {
  id: number;
  inviter_id: number;
  inviter_username: string;
  inviter_display_name: string;
  expires_at: string;
}

export interface PartnerInviteInspectResponse {
  invitation: PartnerInvitePreview;
  is_self: boolean;
  viewer_has_partner: boolean;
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
  // Auth & Account
  getAuthConfig: () => apiRequest<AuthConfigResponse>('/api/auth/csrf'),
  startDemo: () =>
    apiRequest<{
      ok: boolean;
      demo: boolean;
      demo_expires_at?: string | null;
      user: PublicUser;
      partner: PublicUser | null;
      csrf_token?: string;
    }>('/api/auth/demo', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  resetDemo: () =>
    apiRequest<{ ok: boolean; message: string }>('/api/auth/demo/reset', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  login: (username: string, password: string) =>
    apiRequest<{ ok: boolean; message: string; user: PublicUser; csrf_token?: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  checkInvite: (token: string) =>
    apiRequest<InviteCheckResponse>('/api/auth/invite/check', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  register: (payload: {
    token?: string;
    username: string;
    display_name: string;
    password: string;
  }) =>
    apiRequest<{ ok: boolean; message: string; user: PublicUser; csrf_token?: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () =>
    apiRequest<{ ok: boolean; message: string }>('/api/auth/logout', {
      method: 'POST',
    }),
  logoutAll: () =>
    apiRequest<{ ok: boolean; message: string }>('/api/auth/logout-all', {
      method: 'POST',
    }),
  checkAuth: () =>
    apiRequest<{ authenticated: boolean }>('/api/auth/me'),
  getMe: () => apiRequest<MeResponse>('/api/auth/me'),
  updateAccount: (display_name: string) =>
    apiRequest<{ ok: boolean; user: PublicUser }>('/api/auth/account', {
      method: 'PATCH',
      body: JSON.stringify({ display_name }),
    }),
  changePassword: (current_password: string, new_password: string) =>
    apiRequest<{ ok: boolean; message: string; reauth?: boolean; csrf_token?: string }>('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    }),

  // Partner management
  getPartnerStatus: () => apiRequest<PartnerStatusResponse>('/api/partner'),
  createPartnerInvite: () =>
    apiRequest<{ invitation: PartnerInvitationSummary; invite_path: string }>('/api/partner/invitations', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  revokePartnerInvite: (id: number) =>
    apiRequest<{ ok: boolean }>(`/api/partner/invitations/${id}`, {
      method: 'DELETE',
    }),
  inspectPartnerInvite: (token: string) =>
    apiRequest<PartnerInviteInspectResponse>('/api/partner/invitations/inspect', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  acceptPartnerInvite: (token: string) =>
    apiRequest<{ ok: boolean; partner: PublicUser }>('/api/partner/invitations/accept', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  declinePartnerInvite: (token: string) =>
    apiRequest<{ ok: boolean }>('/api/partner/invitations/decline', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  disconnectPartner: () =>
    apiRequest<{ ok: boolean }>('/api/partner/disconnect', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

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
