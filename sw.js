self.__BUILD__ = {"version":"16b381f38065","precache":["assets/calibrate-B4hTsgkb.js","assets/generateMeshBVH.bundled.worker-CzWkEUZe.js","assets/index-DOV2hQae.js","assets/tileWorker-CA6QCmCH.js","assets/touchSetup-BG96EMlP.js","index.html","data/calibration.json","data/house.bin","data/house.json","data/pvs.bin","data/pvs.json","data/spawns.json","data/sweeps.json","data/walkmap.bin","data/walkmap.json","icons/apple-touch-icon-180.png","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable-512.png","manifest.webmanifest","play/index.html","cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/da1a5ccd99d044f586788232864f0004_50k_texture_jpg_low/da1a5ccd99d044f586788232864f0004_50k_000.1.jpg","cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/da1a5ccd99d044f586788232864f0004_50k_texture_jpg_low/da1a5ccd99d044f586788232864f0004_50k_001.1.jpg","cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/da1a5ccd99d044f586788232864f0004_50k_texture_jpg_low/da1a5ccd99d044f586788232864f0004_50k_002.1.jpg","cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/da1a5ccd99d044f586788232864f0004_50k_texture_jpg_low/da1a5ccd99d044f586788232864f0004_50k_003.1.jpg","cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/da1a5ccd99d044f586788232864f0004_50k_texture_jpg_low/da1a5ccd99d044f586788232864f0004_50k_004.1.jpg","cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/da1a5ccd99d044f586788232864f0004_50k_texture_jpg_low/da1a5ccd99d044f586788232864f0004_50k_005.1.jpg","cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/da1a5ccd99d044f586788232864f0004_50k_texture_jpg_low/da1a5ccd99d044f586788232864f0004_50k_006.1.jpg","cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/da1a5ccd99d044f586788232864f0004_50k_texture_jpg_low/da1a5ccd99d044f586788232864f0004_50k_007.1.jpg","cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/da1a5ccd99d044f586788232864f0004_50k_texture_jpg_low/da1a5ccd99d044f586788232864f0004_50k_008.1.jpg","cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/da1a5ccd99d044f586788232864f0004_50k_texture_jpg_low/da1a5ccd99d044f586788232864f0004_50k_009.1.jpg","cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/da1a5ccd99d044f586788232864f0004_50k_texture_jpg_low/da1a5ccd99d044f586788232864f0004_50k_010.1.jpg","cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/da1a5ccd99d044f586788232864f0004_50k_texture_jpg_low/da1a5ccd99d044f586788232864f0004_50k_011.1.jpg","cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/da1a5ccd99d044f586788232864f0004_50k_texture_jpg_low/da1a5ccd99d044f586788232864f0004_50k_012.1.jpg"],"tileCap":3000};
// Service worker (P5.5). Hand-written, no Workbox. vite-plugins/emitSW.js prepends one line,
//   self.__BUILD__ = { version, precache: [urls relative to this file], tileCap };
// and writes the result unhashed to sw.js at the site root. Registered only in production builds (pwa/register.js).
//
//  * Precache (versioned cache): the app shell, the mesh, the manifests, the icons and the low-res mesh textures (~10 MB).
//    Never the panoramas (811 MB).
//  * Runtime cache (cache-first, one cache that survives updates): panorama tiles and high-res mesh textures from the archive
//    (`/cdn-1.matterport.com/…`), capped at tileCap entries, oldest first.
//  * Navigations: only the app's own page (the scope root or index.html) gets the cached shell. The scope is the whole site,
//    so other pages (e.g. the /play/ redirect, docs) go to the network.
//  * A new version waits until the page asks for it ({ type: 'SKIP_WAITING' }, sent when the user taps Reload).
const { version, precache, tileCap } = self.__BUILD__;
const PREFIX = 'house-tour-';
const PRECACHE = `${PREFIX}precache-${version}`;
const RUNTIME = `${PREFIX}tiles-v1`;
const abs = (p) => new URL(p, self.location).href;
const precached = new Set(precache.map(abs));
const SHELL = abs('./index.html');
const ARCHIVE = /\/cdn-1\.matterport\.com\/.+\.jpg$/;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(PRECACHE).then((cache) => cache.addAll(precache.map((p) => new Request(abs(p), { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== PRECACHE && key !== RUNTIME) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

// Runtime-cache bookkeeping. `count` is read once per SW lifetime; `queue` serialises writes so trimming never races.
let count = null;
let queue = Promise.resolve();
async function store(cache, request, response) {
  if (await cache.match(request)) return; // two concurrent misses for one URL
  if (count === null) count = (await cache.keys()).length;
  if (count >= tileCap) {
    // Make room before writing, so the cache never holds more than tileCap. Cache.keys() is in insertion order.
    const keys = await cache.keys();
    const drop = keys.length - Math.floor(tileCap * 0.9);
    for (const k of keys.slice(0, Math.max(drop, 1))) await cache.delete(k);
    count = (await cache.keys()).length;
  }
  await cache.put(request, response);
  count++;
}

async function archive(event) {
  const cache = await caches.open(RUNTIME);
  const hit = await cache.match(event.request);
  if (hit) return hit;
  const response = await fetch(event.request);
  if (response.status === 200) {
    const copy = response.clone();
    const job = queue.then(() => store(cache, event.request, copy)).catch(() => {});
    queue = job;
    event.waitUntil(job);
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    // The shell is cache-first: it is versioned together with the hashed bundles it names (they arrive with a SW update).
    const scope = self.registration.scope;
    if (url.origin + url.pathname === scope || url.origin + url.pathname === SHELL) {
      event.respondWith(caches.open(PRECACHE).then((c) => c.match(SHELL)).then((r) => r || fetch(request)));
    }
    return;
  }
  const key = url.origin + url.pathname;
  if (precached.has(key)) {
    event.respondWith(caches.open(PRECACHE).then((c) => c.match(key)).then((r) => r || fetch(request)));
  } else if (ARCHIVE.test(url.pathname)) {
    event.respondWith(archive(event));
  }
});
