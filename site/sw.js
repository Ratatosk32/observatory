const VERSION = 'dev';
const CACHE = 'lookup-' + VERSION;
const STAMPED = /[?&]v=[\w-]+/;

self.addEventListener('install', () => { self.skipWaiting(); });

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('lookup-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function fromNetwork(request, cache) {
  const response = await fetch(request);
  if (response.ok && response.type === 'basic') cache.put(request, response.clone()).catch(() => {});
  return response;
}

async function respond(request) {
  const cache = await caches.open(CACHE);
  if (STAMPED.test(new URL(request.url).search)) return (await cache.match(request)) || fromNetwork(request, cache);
  try {
    return await fromNetwork(request, cache);
  } catch (err) {
    const navigate = request.mode === 'navigate';
    const hit = (await cache.match(request, { ignoreSearch: navigate })) || (navigate ? await cache.match('./', { ignoreSearch: true }) : null);
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(respond(request));
});
