// ROOT service worker — generated at build time. Cache-first for the app shell and all assets.
const VERSION = 'd8e5f0fd6760';
const CACHE = `root-${VERSION}`;
const PRECACHE = [
  "./",
  "./assets/analysis.worker-BV7Jxw3i.js",
  "./assets/capture.worklet-BpYXYoNA.js",
  "./assets/index-CCk2l07k.js",
  "./assets/index-D0uLLLG1.css",
  "./assets/inter-cyrillic-ext-wght-normal-BOeWTOD4.woff2",
  "./assets/inter-cyrillic-wght-normal-DqGufNeO.woff2",
  "./assets/inter-greek-ext-wght-normal-DlzME5K_.woff2",
  "./assets/inter-greek-wght-normal-CkhJZR-_.woff2",
  "./assets/inter-latin-ext-wght-normal-DO1Apj_S.woff2",
  "./assets/inter-latin-wght-normal-Dx4kXJAl.woff2",
  "./assets/inter-vietnamese-wght-normal-CBcvBZtf.woff2",
  "./assets/manrope-cyrillic-ext-wght-normal-C8S-KRRz.woff2",
  "./assets/manrope-cyrillic-wght-normal-Dvxsihut.woff2",
  "./assets/manrope-greek-wght-normal-DL7QRZyv.woff2",
  "./assets/manrope-latin-ext-wght-normal-Ch3YOpNY.woff2",
  "./assets/manrope-latin-wght-normal-DHIcAJRg.woff2",
  "./assets/manrope-vietnamese-wght-normal-usUDDRr7.woff2",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./index.html",
  "./manifest.webmanifest"
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('root-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // App shell: network first (picks up deploys), cached shell offline.
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./', copy));
          return res;
        })
        .catch(() => caches.match('./', { ignoreSearch: true })),
    );
    return;
  }
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
