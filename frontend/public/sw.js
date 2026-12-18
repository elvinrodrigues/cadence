// Cadence service worker: makes the app installable, lets the app open offline,
// and shows reminders sent by the server (Web Push).
// API reads are network first: the live answer is always used when the server can be reached;
// the last answer is kept only so the planner can still be read offline.

const VERSION = 'cadence-v7';
// Saved API answers live in their own cache (cleared on sign-in/out/401 by the page and SW).
const API_CACHE = 'cadence-api';
const API_TIMEOUT_MS = 6000;
const SHELL = ['/', '/now', '/tasks', '/week', '/upcoming', '/review', '/capture', '/login', '/register', '/manifest.json', '/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== API_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_API_CACHE') {
    event.waitUntil(caches.delete(API_CACHE));
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Any auth state transition clears cached API responses immediately so data never crosses accounts.
  if (req.method !== 'GET') {
    if (
      url.pathname === '/api/auth/logout' ||
      url.pathname === '/api/auth/logout-all' ||
      url.pathname === '/api/auth/login' ||
      url.pathname === '/api/auth/register'
    ) {
      caches.delete(API_CACHE).catch(() => {});
    }
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    // Never keep sign-in actions, partner invitation endpoints, or device data;
    // who is signed in (/api/auth/me) and schedule reads can be read offline.
    if (
      (url.pathname.startsWith('/api/auth/') && url.pathname !== '/api/auth/me') ||
      url.pathname.startsWith('/api/partner') ||
      url.pathname.startsWith('/api/push/')
    ) {
      return;
    }
    event.respondWith(apiNetworkFirst(req));
    return;
  }
  if (url.pathname === '/healthz' || url.pathname === '/sw.js') return;

  // Hashed build assets never change: cache first.
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put(req, copy));
        }
        return res;
      })),
    );
    return;
  }

  // Pages and router data: network first so a new deploy shows up immediately,
  // falling back to the cached copy (or the Today page) when offline.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: req.mode === 'navigate' })
        .then((hit) => hit || (req.mode === 'navigate' ? caches.match('/') : undefined))
        .then((hit) => hit || new Response('Offline', { status: 503, statusText: 'Offline' }))),
  );
});

// Live answer when the server answers within a few seconds (patchy wifi counts as offline);
// otherwise the last saved answer, marked with X-Cadence-Offline so the page can say so.
async function apiNetworkFirst(req) {
  const cache = await caches.open(API_CACHE);
  try {
    const res = await Promise.race([
      fetch(req),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), API_TIMEOUT_MS)),
    ]);
    if (res.status === 401) {
      caches.delete(API_CACHE).catch(() => {});
      return res;
    }
    if (res.ok) cache.put(req, res.clone()).catch(() => {});
    return res;
  } catch {
    const hit = await cache.match(req);
    if (hit) {
      const headers = new Headers(hit.headers);
      headers.set('X-Cadence-Offline', '1');
      return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
    }
    return new Response(
      JSON.stringify({ error: "You're offline, and this hasn't been opened on this device before.", code: 'OFFLINE' }),
      { status: 503, headers: { 'Content-Type': 'application/json', 'X-Cadence-Offline': '1' } },
    );
  }
}

// ---------- Reminders (Web Push) ----------

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Cadence', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Cadence';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      tag: data.tag || undefined,
      renotify: Boolean(data.tag),
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      actions: Array.isArray(data.actions) ? data.actions.slice(0, 2) : [],
      data: { url: data.url || '/', blockId: data.blockId || null },
    }),
  );
});

async function openApp(url) {
  const target = new URL(url || '/', self.location.origin).href;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) {
    if (new URL(client.url).origin === self.location.origin) {
      await client.focus();
      if ('navigate' in client) return client.navigate(target);
      return client;
    }
  }
  return self.clients.openWindow(target);
}

async function getSwCSRFToken() {
  try {
    if (self.cookieStore && typeof self.cookieStore.get === 'function') {
      const c = await self.cookieStore.get('cadence_csrf');
      if (c && c.value) return c.value;
    }
  } catch {
    // Fallback to /api/auth/me below
  }
  const meRes = await fetch('/api/auth/me', { cache: 'no-store', credentials: 'same-origin' });
  if (!meRes.ok) throw new Error(String(meRes.status));
  const me = await meRes.json().catch(() => ({}));
  return typeof me.csrf_token === 'string' ? me.csrf_token : '';
}

async function markBlock(blockId, status, fallbackUrl) {
  try {
    const csrf = await getSwCSRFToken();
    const headers = { 'Content-Type': 'application/json' };
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const res = await fetch(`/api/blocks/${blockId}/status`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({ status }),
    });
    if (!res.ok) throw new Error(String(res.status));
    await self.registration.showNotification(status === 'done' ? 'Marked done' : 'Marked partial', {
      tag: `block-${blockId}`,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      silent: true,
      data: { url: fallbackUrl },
    });
  } catch {
    // Not logged in, block already resolved, or offline: open the check-in in the app instead.
    await openApp(fallbackUrl);
  }
}

self.addEventListener('notificationclick', (event) => {
  const { url, blockId } = event.notification.data || {};
  event.notification.close();
  if ((event.action === 'done' || event.action === 'partial') && blockId) {
    event.waitUntil(markBlock(blockId, event.action, url));
    return;
  }
  event.waitUntil(openApp(url));
});

// Browsers occasionally rotate push subscriptions; re-register the new one with the server.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    const keyRes = await fetch('/api/push/key', { credentials: 'same-origin' });
    if (!keyRes.ok) return;
    const { public_key: publicKey } = await keyRes.json();
    const padding = '='.repeat((4 - (publicKey.length % 4)) % 4);
    const raw = atob((publicKey + padding).replace(/-/g, '+').replace(/_/g, '/'));
    const key = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const csrf = await getSwCSRFToken().catch(() => '');
    const headers = { 'Content-Type': 'application/json' };
    if (csrf) headers['X-CSRF-Token'] = csrf;
    await fetch('/api/push/subscriptions', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify(sub.toJSON()),
    });
  })());
});
