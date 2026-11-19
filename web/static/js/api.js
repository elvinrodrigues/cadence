// API Client with automatic JSON headers and error handling

export async function apiRequest(endpoint, options = {}) {
  const defaultHeaders = {};

  // For mutating calls, ensure Content-Type is application/json
  if (options.method && ['POST', 'PUT', 'PATCH'].includes(options.method.toUpperCase())) {
    defaultHeaders['Content-Type'] = 'application/json';
  }

  const config = {
    ...options,
    headers: {
      ...defaultHeaders,
      ...options.headers,
    },
    credentials: 'same-origin',
  };

  try {
    const response = await fetch(endpoint, config);

    // If session expired or unauthorized
    if (response.status === 401 && !endpoint.includes('/api/auth/login')) {
      window.dispatchEvent(new CustomEvent('cadence:unauthorized'));
      throw new Error('Session expired. Please log in again.');
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const errorMsg = data.error || `Request failed with status ${response.status}`;
      const err = new Error(errorMsg);
      err.code = data.code;
      err.status = response.status;
      err.data = data;
      throw err;
    }

    return data;
  } catch (err) {
    throw err;
  }
}

export const api = {
  // Auth
  login: (password) => apiRequest('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ password }),
  }),
  logout: () => apiRequest('/api/auth/logout', { method: 'POST' }),
  checkAuth: () => apiRequest('/api/auth/me'),

  // Categories
  getCategories: () => apiRequest('/api/categories'),
  createCategory: (cat) => apiRequest('/api/categories', {
    method: 'POST',
    body: JSON.stringify(cat),
  }),

  // Blocks
  getBlocksForDate: (dateStr) => apiRequest(`/api/blocks?date=${encodeURIComponent(dateStr)}`),
  getWeekBlocks: (dateStr) => apiRequest(`/api/blocks/week?date=${encodeURIComponent(dateStr)}`),
  getUpcomingBlocks: (days = 14) => apiRequest(`/api/blocks/upcoming?days=${days}`),
  getDebt: () => apiRequest('/api/blocks/debt'),
  createBlock: (block) => apiRequest('/api/blocks', {
    method: 'POST',
    body: JSON.stringify(block),
  }),
  updateStatus: (id, status, skipReason = null) => apiRequest(`/api/blocks/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status, skip_reason: skipReason }),
  }),
  moveBlock: (id, startAt, endAt) => apiRequest(`/api/blocks/${id}/move`, {
    method: 'PATCH',
    body: JSON.stringify({ start_at: startAt, end_at: endAt }),
  }),
  updateBlock: (id, block) => apiRequest(`/api/blocks/${id}`, {
    method: 'PUT',
    body: JSON.stringify(block),
  }),
  deleteBlock: (id) => apiRequest(`/api/blocks/${id}`, { method: 'DELETE' }),

  // Templates
  getTemplates: () => apiRequest('/api/templates'),
  createTemplate: (t) => apiRequest('/api/templates', {
    method: 'POST',
    body: JSON.stringify(t),
  }),
  updateTemplate: (id, t) => apiRequest(`/api/templates/${id}`, {
    method: 'PUT',
    body: JSON.stringify(t),
  }),
  deleteTemplate: (id) => apiRequest(`/api/templates/${id}`, { method: 'DELETE' }),
  applyTemplates: (weekStr) => apiRequest(`/api/templates/apply?week=${encodeURIComponent(weekStr)}`, {
    method: 'POST',
  }),

  // Settings
  getSettings: () => apiRequest('/api/settings'),
  updateSettings: (settings) => apiRequest('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  }),

  // Habits
  getHabits: (dateStr) => apiRequest(`/api/habits?date=${encodeURIComponent(dateStr)}`),
  getAllHabits: () => apiRequest('/api/habits/all'),
  createHabit: (name) => apiRequest('/api/habits', {
    method: 'POST',
    body: JSON.stringify({ name }),
  }),
  setHabitDone: (id, dateStr, done) => apiRequest(`/api/habits/${id}/done`, {
    method: 'PUT',
    body: JSON.stringify({ date: dateStr, done }),
  }),
  deactivateHabit: (id) => apiRequest(`/api/habits/${id}`, { method: 'DELETE' }),
  activateHabit: (id) => apiRequest(`/api/habits/${id}/activate`, { method: 'POST' }),

  // Sleep
  getSleep: (dateStr) => apiRequest(`/api/sleep?date=${encodeURIComponent(dateStr)}`),
  logSleep: (data) => apiRequest('/api/sleep', {
    method: 'POST',
    body: JSON.stringify(data),
  }),
  getSleepSummary: (dateStr) => apiRequest(`/api/sleep/summary?date=${encodeURIComponent(dateStr)}`),

  // Daily Reviews
  getDayReview: (dateStr) => apiRequest(`/api/review/day?date=${encodeURIComponent(dateStr)}`),
  closeDay: (data) => apiRequest('/api/review/day/close', {
    method: 'POST',
    body: JSON.stringify(data),
  }),
};
