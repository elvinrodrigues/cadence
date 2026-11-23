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
  SetActualPayload,
  WeekSummary,
} from './types';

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

  const response = await fetch(endpoint, config);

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

  return data as T;
}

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

  // Categories
  getCategories: () => apiRequest<Category[]>('/api/categories'),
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
  getBlocksForDate: (dateStr: string) =>
    apiRequest<Block[]>(`/api/blocks?date=${encodeURIComponent(dateStr)}`),
  getWeekBlocks: (dateStr: string) =>
    apiRequest<WeekResponse>(
      `/api/blocks/week?date=${encodeURIComponent(dateStr)}`
    ),
  getUpcomingBlocks: (days = 14) =>
    apiRequest<UpcomingResponse>(`/api/blocks/upcoming?days=${days}`),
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
    apiRequest<Block>(`/api/blocks/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, skip_reason: skipReason, skip_note: skipNote }),
    }),
  moveBlock: (id: number, startAt: string, endAt: string) =>
    apiRequest<Block>(`/api/blocks/${id}/move`, {
      method: 'PATCH',
      body: JSON.stringify({ start_at: startAt, end_at: endAt }),
    }),
  updateBlock: (id: number, block: UpdateBlockPayload) =>
    apiRequest<Block>(`/api/blocks/${id}`, {
      method: 'PUT',
      body: JSON.stringify(block),
    }),
  deleteBlock: (id: number) =>
    apiRequest<{ ok: boolean }>(`/api/blocks/${id}`, { method: 'DELETE' }),
  startBlock: (id: number) =>
    apiRequest<Block>(`/api/blocks/${id}/start`, { method: 'POST' }),
  stopBlock: (id: number) =>
    apiRequest<Block>(`/api/blocks/${id}/stop`, { method: 'POST' }),
  setBlockActual: (id: number, payload: SetActualPayload) =>
    apiRequest<Block>(`/api/blocks/${id}/actual`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getRunningBlock: () => apiRequest<Block | null>('/api/blocks/running'),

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
  getSettings: () => apiRequest<Settings>('/api/settings'),
  updateSettings: (settings: Settings) =>
    apiRequest<Settings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),

  // Habits
  getHabits: (dateStr: string) =>
    apiRequest<Habit[]>(`/api/habits?date=${encodeURIComponent(dateStr)}`),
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
  getSleep: (dateStr: string) =>
    apiRequest<SleepLog>(`/api/sleep?date=${encodeURIComponent(dateStr)}`),
  logSleep: (data: LogSleepPayload) =>
    apiRequest<SleepLog>('/api/sleep', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getSleepSummary: (dateStr: string) =>
    apiRequest<SleepSummary>(
      `/api/sleep/summary?date=${encodeURIComponent(dateStr)}`
    ),

  // Daily Reviews
  getDayReview: (dateStr: string) =>
    apiRequest<DailyReview>(
      `/api/review/day?date=${encodeURIComponent(dateStr)}`
    ),
  closeDay: (data: CloseDayPayload) =>
    apiRequest<DailyReview>('/api/review/day/close', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getWeekSummary: (dateStr?: string) =>
    apiRequest<WeekSummary>(
      dateStr
        ? `/api/review/week?date=${encodeURIComponent(dateStr)}`
        : '/api/review/week'
    ),

  // Tasks
  getTasks: (params?: {
    status?: 'open' | 'done' | 'dropped' | 'all' | 'overdue';
    focus_date?: string;
  }) => {
    const q = new URLSearchParams();
    if (params?.status) q.set('status', params.status);
    if (params?.focus_date) q.set('focus_date', params.focus_date);
    const qs = q.toString();
    return apiRequest<Task[]>(qs ? `/api/tasks?${qs}` : '/api/tasks');
  },
  getTask: (id: number) => apiRequest<Task>(`/api/tasks/${id}`),
  createTask: (task: CreateTaskPayload) =>
    apiRequest<Task>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(task),
    }),
  updateTask: (id: number, task: UpdateTaskPayload) =>
    apiRequest<Task>(`/api/tasks/${id}`, {
      method: 'PUT',
      body: JSON.stringify(task),
    }),
  setTaskStatus: (id: number, status: TaskStatus) =>
    apiRequest<Task>(`/api/tasks/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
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
};
