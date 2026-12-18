import { describe, expect, it, vi } from 'vitest';
import { apiRequest, viewPath } from './api';

describe('viewPath', () => {
  it('leaves your own reads unchanged', () => {
    expect(viewPath('/api/blocks?date=2026-12-01')).toBe('/api/blocks?date=2026-12-01');
    expect(viewPath('/api/categories', 'me')).toBe('/api/categories');
  });

  it('adds as=partner with the right separator', () => {
    expect(viewPath('/api/categories', 'partner')).toBe('/api/categories?as=partner');
    expect(viewPath('/api/blocks?date=2026-12-01', 'partner')).toBe(
      '/api/blocks?date=2026-12-01&as=partner'
    );
  });
});

describe('apiRequest CSRF recovery', () => {
  it('refreshes CSRF token and retries once on 403 CSRF_FAILED', async () => {
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; csrf?: string }> = [];
    let attempt = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers || {}) as Record<string, string>;
      calls.push({ url, csrf: headers['X-CSRF-Token'] });
      if (url === '/api/auth/csrf') {
        return new Response(JSON.stringify({ csrf_token: 'fresh-csrf-token' }), { status: 200 });
      }
      attempt++;
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: 'session CSRF token mismatch', code: 'CSRF_FAILED' }), { status: 403 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;

    try {
      const res = await apiRequest<{ ok: boolean }>('/api/auth/account', {
        method: 'PATCH',
        body: JSON.stringify({ display_name: 'Alice' }),
      });
      expect(res.ok).toBe(true);
      expect(calls.filter((c) => c.url === '/api/auth/account')).toHaveLength(2);
      expect(calls.at(-1)?.csrf).toBe('fresh-csrf-token');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
