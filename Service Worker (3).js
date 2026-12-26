/* WASHINGTON CAR WASH — Offline-Ready Service Worker (GitHub Pages & iOS PWA Safe) */
const APP_CACHE = 'wcw-app-shell-v1';
const RUNTIME_CACHE = 'wcw-runtime-cdn-v1';
const VALID_CACHES = new Set([APP_CACHE, RUNTIME_CACHE]);

const APP_SHELL_FILES = [
  './',
  './index.html',
  './manifest.json',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png'
];

// Never intercept or cache live Google Apps Script / Drive / Auth backend requests
const BYPASS_HOSTS = [
  'script.google.com',
  'script.googleusercontent.com',
  'www.googleapis.com',
  'drive.google.com',
  'docs.google.com',
  'accounts.google.com'
];

// Safe third-party CDN hosts used for UI/fonts/PDF/OCR assets
const CACHEABLE_CDN_HOSTS = [
  'cdn.tailwindcss.com',
  'unpkg.com',
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'tessdata.projectnaptha.com'
];

function resolveInScope(relativePath) {
  return new URL(relativePath, self.registration.scope).toString();
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE).then(async (cache) => {
      const urls = APP_SHELL_FILES.map(resolveInScope);
      await Promise.allSettled(
        urls.map(async (url) => {
          try {
            const resp = await fetch(new Request(url, { cache: 'reload' }));
            if (resp && resp.ok) {
              await cache.put(url, resp);
            }
          } catch (_) {
            // Keep install resilient if an individual asset fetch fails offline
          }
        })
      );
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => (VALID_CACHES.has(key) ? Promise.resolve() : caches.delete(key)))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event && event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;
  if (req.headers && req.headers.has('range')) return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_) {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Always bypass Google Apps Script & Google backend APIs (network-only)
  if (BYPASS_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith('.' + host))) {
    return;
  }

  const scopeOrigin = new URL(self.registration.scope).origin;

  // 1. HTML navigation requests: Network-first with cached ./index.html offline fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((networkResp) => {
          if (networkResp && networkResp.ok && networkResp.type === 'basic') {
            const clone = networkResp.clone();
            caches.open(APP_CACHE).then((cache) => {
              cache.put(resolveInScope('./index.html'), clone).catch(() => {});
            });
          }
          return networkResp;
        })
        .catch(async () => {
          const cache = await caches.open(APP_CACHE);
          return (
            (await cache.match(req, { ignoreSearch: true })) ||
            (await cache.match(resolveInScope('./index.html'))) ||
            (await cache.match(resolveInScope('./'))) ||
            new Response('Offline — please reconnect to load WASHINGTON CAR WASH.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' }
            })
          );
        })
    );
    return;
  }

  // 2. Same-origin static assets (manifest, icons, local files): Stale-while-revalidate
  if (url.origin === scopeOrigin) {
    event.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        const cached = await cache.match(req, { ignoreSearch: true });
        const networkPromise = fetch(req)
          .then((networkResp) => {
            if (networkResp && networkResp.ok) {
              cache.put(req, networkResp.clone()).catch(() => {});
            }
            return networkResp;
          })
          .catch(() => null);
        return cached || (await networkPromise) || new Response('', { status: 504 });
      })
    );
    return;
  }

  // 3. Whitelisted CDN libraries/fonts: Stale-while-revalidate for offline resilience
  if (CACHEABLE_CDN_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith('.' + host))) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then((networkResp) => {
            if (networkResp && (networkResp.ok || networkResp.type === 'opaque')) {
              cache.put(req, networkResp.clone()).catch(() => {});
            }
            return networkResp;
          })
          .catch(() => null);
        return cached || (await networkPromise) || new Response('', { status: 504 });
      })
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = resolveInScope('./index.html');
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
      for (const client of clientsList) {
        if (client.url && client.url.startsWith(self.registration.scope)) {
          client.postMessage({ type: 'WCW_OPEN_UNPAID' });
          if ('focus' in client) return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl).then((win) => {
          if (win) {
            setTimeout(() => {
              try { win.postMessage({ type: 'WCW_OPEN_UNPAID' }); } catch (_) {}
            }, 800);
          }
          return win;
        });
      }
      return undefined;
    })
  );
});