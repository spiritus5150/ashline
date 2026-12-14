const CACHE_NAME = 'ashline-v4';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/art/title_keyart.jpg',
  './assets/art/chapter_bunker.jpg',
  './assets/art/chapter_suburbs.jpg',
  './assets/art/chapter_overpass.jpg',
  './assets/art/chapter_avenue.jpg',
  './assets/art/chapter_depot.jpg',
  './assets/art/chapter_spire.jpg',
  './assets/art/chapter_cradle.jpg',
  './assets/icons/apple-touch-icon.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/sfx/tripod_horn.mp3',
  './assets/sfx/tripod_step.mp3',
  './assets/sfx/tripod_leg_lift.mp3',
  './assets/sfx/tripod_house_rattle.mp3',
];

const MEDIA_EXT_RE = /\.(glb|gltf|mp3|ogg|wav|jpg|jpeg|png|webp|svg|woff2?)$/i;
const SHELL_EXT_RE = /\.(html|js|mjs|css|webmanifest|json)$/i;
const LEGACY_CACHES = new Set(['ashline-v1', 'ashline-v2', 'ashline-v3']);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          CORE_ASSETS.map((url) =>
            cache.add(url).catch(() => {
              // Ignore individual precache failures so install never deadlocks
            })
          )
        )
      )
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
            .filter((k) => k !== CACHE_NAME || LEGACY_CACHES.has(k))
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;
    if (request.mode === 'navigate') {
      const fallback = (await caches.match('./index.html')) || (await caches.match('./'));
      if (fallback) return fallback;
    }
    return new Response('Offline — ASHLINE resource unavailable', {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

function staleWhileRevalidate(event, request) {
  return caches.open(CACHE_NAME).then(async (cache) => {
    const cached = await cache.match(request);
    const networkPromise = fetch(request)
      .then((response) => {
        if (response && (response.ok || response.type === 'opaque')) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      })
      .catch(() => null);

    if (cached) {
      event.waitUntil(networkPromise);
      return cached;
    }

    const netRes = await networkPromise;
    if (netRes) return netRes;
    return new Response('Offline — ASHLINE asset unavailable', {
      status: 503,
      statusText: 'Service Unavailable',
    });
  });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin;
  const isGoogleFonts =
    url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';

  if (!isSameOrigin && !isGoogleFonts) return;

  // Navigation, HTML, JS, CSS, manifest -> Network-First (always delivers fresh builds!)
  if (
    request.mode === 'navigate' ||
    (isSameOrigin && (url.pathname.endsWith('/') || SHELL_EXT_RE.test(url.pathname)))
  ) {
    event.respondWith(networkFirst(request));
    return;
  }

  // Heavy media (GLB, MP3, textures, art, fonts) -> Stale-While-Revalidate
  if (MEDIA_EXT_RE.test(url.pathname) || isGoogleFonts) {
    event.respondWith(staleWhileRevalidate(event, request));
    return;
  }

  // Default safe fallback: network-first
  event.respondWith(networkFirst(request));
});
