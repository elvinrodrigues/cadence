// Cadence service worker: makes the app installable, lets the shell open offline,
// and shows reminders sent by the server (Web Push).
// API responses are never cached, so planner data is always live.

const VERSION = 'cadence-v4';
const SHELL = ['/', '/now', '/tasks', '/week', '/upcoming', '/capture', '/login', '/manifest.json', '/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/healthz' || url.pathname === '/sw.js') return;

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

async function markBlock(blockId, status, fallbackUrl) {
  try {
    const res = await fetch(`/api/blocks/${blockId}/status`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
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
    await fetch('/api/push/subscriptions', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sub.toJSON()),
    });
  })());
});
