// TileCraft Offline-Capable Service Worker
// `scripts/inject-pwa-head.mjs` replaces CACHE_VERSION and PRECACHE_ASSETS
// with exact build-hashed app shell assets during `npm run build:pwa`.

const CACHE_NAME = '__TILECRAFT_CACHE_NAME__';
const THUMB_CACHE_NAME = 'tilecraft-thumbs-v1';
const MAX_CACHED_THUMBS = 80;

const PRECACHE_ASSETS = /*__TILECRAFT_PRECACHE_ASSETS__*/ [
  '/',
  '/index.html',
  '/privacy',
  '/terms',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/maskable-512.png',
  '/apple-touch-icon.png',
  '/favicon.png',
];

const NON_CACHEABLE_PATH_PREFIXES = ['/robots.txt', '/sitemap.xml', '/auth/', '/api/', '/admin'];

function isCacheablePublicPuzzleImage(url) {
  return (
    url.protocol === 'https:' &&
    url.hostname.endsWith('.supabase.co') &&
    (url.pathname.startsWith('/storage/v1/object/public/puzzle-images/') ||
      url.pathname.startsWith('/storage/v1/render/image/public/puzzle-images/'))
  );
}

function shouldBypassCache(url) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (isCacheablePublicPuzzleImage(url)) return false;
  if (url.hostname.endsWith('.supabase.co')) return true;
  if (url.hostname.includes('revenuecat') || url.hostname.includes('stripe')) return true;
  if (url.origin !== self.location.origin) return true;
  return NON_CACHEABLE_PATH_PREFIXES.some((prefix) =>
    url.pathname.startsWith(prefix)
  );
}

async function trimThumbCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length > MAX_CACHED_THUMBS) {
      const excess = keys.slice(0, keys.length - MAX_CACHED_THUMBS);
      await Promise.all(excess.map((k) => cache.delete(k)));
    }
  } catch {
    // Best-effort cache eviction
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await Promise.all(
          PRECACHE_ASSETS.map(async (assetUrl) => {
            try {
              const req = new Request(assetUrl, { cache: 'reload' });
              const res = await fetch(req);
              if (res && res.ok) {
                await cache.put(assetUrl, res);
              }
            } catch {
              // Skip individual optional asset failures during dev server mode
            }
          })
        );
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith('tilecraft-pwa-') &&
                key !== CACHE_NAME
            )
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (shouldBypassCache(url)) return;

  // Immutable public puzzle thumbnails (long-lived cache-first for fast Community Picks)
  if (isCacheablePublicPuzzleImage(url)) {
    event.respondWith(
      caches.open(THUMB_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response && (response.ok || response.type === 'opaque')) {
          cache.put(request, response.clone()).then(() => trimThumbCache(cache));
        }
        return response;
      })
    );
    return;
  }

  // HTML document navigations: Network-first with route-aware cached fallback
  if (request.mode === 'navigate') {
    const cleanPath = url.pathname.replace(/\/+$/, '') || '/';
    const routeCacheKey =
      cleanPath === '/privacy'
        ? '/privacy'
        : cleanPath === '/terms'
        ? '/terms'
        : '/index.html';

    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(routeCacheKey, copy));
          }
          return response;
        })
        .catch(async () => {
          const cachedRoute =
            (await caches.match(routeCacheKey)) ||
            (await caches.match('/index.html')) ||
            (await caches.match('/'));
          return (
            cachedRoute ||
            new Response('TileCraft is offline and has not finished caching yet.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          );
        })
    );
    return;
  }

  // Same-origin static assets (JS bundles, fonts, icons): Cache-first + background revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});

// -----------------------------------------------------------------------------
// Web Push Notifications (Host Board Room Join Request Alerts)
// -----------------------------------------------------------------------------
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    if (event.data) {
      payload = event.data.json();
    }
  } catch {
    try {
      payload = { body: event.data ? event.data.text() : '' };
    } catch {
      payload = {};
    }
  }

  const title = typeof payload.title === 'string' && payload.title ? payload.title : 'TileCraft';
  const body =
    typeof payload.body === 'string' && payload.body
      ? payload.body
      : 'Someone wants to race you';
  const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : '';
  const requestId = typeof payload.requestId === 'string' ? payload.requestId : '';
  const expiresAt = typeof payload.expiresAt === 'string' ? payload.expiresAt : '';
  const tag =
    typeof payload.tag === 'string' && payload.tag
      ? payload.tag
      : sessionId
      ? `tc-board-${sessionId.slice(0, 16)}`
      : 'tc-board-alert';

  const params = new URLSearchParams();
  params.set('boardRequest', '1');
  if (sessionId) params.set('sessionId', sessionId);
  if (requestId) params.set('requestId', requestId);
  if (expiresAt) params.set('expiresAt', expiresAt);
  const targetUrl =
    typeof payload.url === 'string' && payload.url.startsWith('/')
      ? payload.url
      : `/?${params.toString()}`;

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      renotify: true,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: {
        sessionId,
        requestId,
        expiresAt,
        url: targetUrl,
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const targetPath =
    typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/';
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (windowClients) => {
        for (const client of windowClients) {
          try {
            const clientUrl = new URL(client.url);
            if (
              clientUrl.origin === self.location.origin &&
              !clientUrl.pathname.startsWith('/admin')
            ) {
              if ('focus' in client) {
                await client.focus();
              }
              client.postMessage({
                type: 'TILECRAFT_OPEN_BOARD_REQUEST',
                sessionId: data.sessionId || '',
                requestId: data.requestId || '',
                expiresAt: data.expiresAt || '',
              });
              return;
            }
          } catch {
            // Try next client
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
