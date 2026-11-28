/* 高星雷达 Service Worker · 静态数据版（GitHub Pages / 任意静态托管） */
const VERSION = 'v2.0.0';
const SHELL_CACHE = `sr-shell-${VERSION}`;
const DATA_CACHE = `sr-data-${VERSION}`;
const IMG_CACHE = `sr-img-${VERSION}`;
const SCOPE = self.registration.scope;

const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './metrics.js',
  './categories.js',
  './manifest.webmanifest',
  './data.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => ![SHELL_CACHE, DATA_CACHE, IMG_CACHE].includes(k))
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

async function trimCache(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  if (keys.length <= max) return;
  await Promise.all(keys.slice(0, keys.length - max).map((k) => cache.delete(k)));
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(request);
    if (res && res.ok) cache.put(request, res.clone());
    return res;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw new Error('offline');
  }
}

async function staleWhileRevalidate(request, cacheName, max) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((res) => {
      if (res && res.ok) {
        cache.put(request, res.clone());
        if (max) trimCache(cacheName, max);
      }
      return res;
    })
    .catch(() => cached);
  return cached || network;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!/^https?:$/.test(url.protocol)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      networkFirst(request, SHELL_CACHE)
        .catch(() => caches.match(new URL('index.html', SCOPE).href))
    );
    return;
  }

  if (url.origin === location.origin) {
    if (url.pathname.endsWith('/data.json')) {
      event.respondWith(networkFirst(request, DATA_CACHE));
      return;
    }
    if (/\.(png|jpg|jpeg|svg|webp|ico)$/.test(url.pathname)) {
      event.respondWith(staleWhileRevalidate(request, IMG_CACHE, 100));
      return;
    }
    event.respondWith(staleWhileRevalidate(request, SHELL_CACHE));
    return;
  }

  // 第三方头像等图片资源：缓存优先 + 后台更新
  if (request.destination === 'image') {
    event.respondWith(staleWhileRevalidate(request, IMG_CACHE, 120));
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = new URL(data.url || './', SCOPE).href;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of all) {
      if ('focus' in client) {
        if (data.name) client.postMessage({ type: 'open-repo', name: data.name });
        return client.focus();
      }
    }
    if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    return undefined;
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
