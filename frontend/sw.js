// Service worker.
//  * The page itself (HTML): NETWORK-FIRST, so a new release shows up at once; the saved
//    copy is only used offline.
//  * Versioned files (app.js?v=NN, style.css?v=NN …) and images: CACHE-FIRST. A versioned
//    file never changes (a release changes the ?v=), so there is no reason to download
//    400 KB of JavaScript again on every visit — this is what made repeat visits slow.
//  * API calls and other sites (Google sign-in, fonts, ads) are not touched.
const CACHE_NAME = 'market-wisdom-v132';
const V = CACHE_NAME.split('-v').pop();
const urlsToCache = [
  '/', '/manifest.json', '/logo-96.jpg',
  ...['style.css', 'api.js', 'auth.js', 'components.js', 'shell.js', 'app.js'].map(f => `/${f}?v=${V}`)   // page files load on demand
];

// Install: pre-cache the shell for offline use; DO NOT skipWaiting so an open
// tab keeps its current SW until it's actually reloaded.
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(urlsToCache)).catch(() => {})
  );
});

// Activate: delete every old cache and take control of open pages immediately.
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.map(n => n !== CACHE_NAME ? caches.delete(n) : null));
    await self.clients.claim();
  })());
});

// Allow the page to force an update by posting {type:'SKIP_WAITING'}.
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

const IMMUTABLE = /\.(js|css)$/i;
const MEDIA = /\.(png|jpe?g|webp|svg|ico|gif|woff2?)$/i;

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.startsWith('/api/') || url.origin !== self.location.origin) return;

  const versioned = IMMUTABLE.test(url.pathname) && url.searchParams.has('v');
  if (versioned || MEDIA.test(url.pathname)) {
    // Cache-first; fetch and save on a miss.
    event.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const fresh = await fetch(req);
      if (fresh && fresh.status === 200 && fresh.type === 'basic') {
        const copy = fresh.clone();
        caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
      }
      return fresh;
    })());
    return;
  }

  // Everything else (the page, sw-less files): network-first, saved copy when offline.
  event.respondWith((async () => {
    try {
      const fresh = await fetch(req);
      if (fresh && fresh.status === 200 && fresh.type === 'basic') {
        const copy = fresh.clone();
        caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
      }
      return fresh;
    } catch (e) {
      const cached = await caches.match(req);
      if (cached) return cached;
      if (req.mode === 'navigate') return caches.match('/');
      throw e;
    }
  })());
});
