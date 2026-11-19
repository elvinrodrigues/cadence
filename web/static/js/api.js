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
};
