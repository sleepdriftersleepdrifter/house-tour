// P5.5: service worker logic (run in a vm with fake Cache Storage), the build plugin that emits it, registration, install helpers.
import { test, expect } from 'vitest';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { emitSW } from '../../vite-plugins/emitSW.js';
import { registerServiceWorker } from '../../src/pwa/register.js';
import { isInstalled, isIosSafari } from '../../src/pwa/install.js';

const game = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const swSource = fs.readFileSync(path.join(game, 'src/sw.js'), 'utf8');
const ORIGIN = 'https://example.test';
const A = (n) => `${ORIGIN}/cdn-1.matterport.com/models/m/assets/~/tiles/sweep/1k_face0_0_${n}.jpg`;

// ---- a fake Cache Storage: insertion-ordered, keyed by URL --------------------------------------------------------------
const urlOf = (r) => (typeof r === 'string' ? r : r.url);
function fakeCaches() {
  const stores = new Map();
  const make = () => {
    const m = new Map();
    return {
      m,
      match: async (r) => m.get(urlOf(r)),
      put: async (r, res) => { m.delete(urlOf(r)); m.set(urlOf(r), res); },
      delete: async (r) => m.delete(urlOf(r)),
      keys: async () => [...m.keys()].map((url) => ({ url })),
      addAll: async (reqs) => { for (const r of reqs) m.set(r.url, await fakeFetch(r)); },
    };
  };
  let fakeFetch;
  return {
    stores,
    setFetch: (f) => { fakeFetch = f; },
    open: async (n) => { if (!stores.has(n)) stores.set(n, make()); return stores.get(n); },
    keys: async () => [...stores.keys()],
    delete: async (n) => stores.delete(n),
  };
}

function loadSW({ version = 'v1', precache = ['index.html', 'data/house.bin'], tileCap = 10 } = {}) {
  const handlers = {};
  const caches = fakeCaches();
  const network = [];
  const fakeFetch = async (r) => { network.push(urlOf(r)); return { status: 200, body: `net:${urlOf(r)}`, clone() { return this; } }; };
  caches.setFetch(fakeFetch);
  const self = {
    __BUILD__: { version, precache, tileCap },
    location: { origin: ORIGIN, href: `${ORIGIN}/play/sw.js`, toString() { return this.href; } },
    registration: { scope: `${ORIGIN}/play/` },
    clients: { claim: async () => { self.claimed = true; } },
    skipWaiting: () => { self.skipped = true; },
    addEventListener: (type, fn) => { handlers[type] = fn; },
  };
  vm.runInNewContext(swSource, { self, caches, fetch: fakeFetch, Request: class { constructor(url, init) { this.url = new URL(url).href; Object.assign(this, init); } }, URL, Promise, Math });
  const lifecycle = async (type) => { let p; handlers[type]({ waitUntil: (x) => { p = x; } }); await p; };
  const request = (url, { method = 'GET', mode = 'cors', range = false } = {}) => ({ url, method, mode, headers: { has: (h) => range && h === 'range' } });
  const fetchEvent = async (req) => {
    let response, waits = [];
    handlers.fetch({ request: req, respondWith: (p) => { response = p; }, waitUntil: (p) => waits.push(p) });
    const res = response ? await response : undefined;
    await Promise.all(waits);
    return res;
  };
  return { self, caches, network, lifecycle, fetchEvent, request, handlers };
}

test('P5.5 sw: install precaches exactly the listed URLs, activate drops old versions but keeps the tile cache', async () => {
  const sw = loadSW({ version: 'v2' });
  await sw.caches.open('house-tour-precache-v1');
  await sw.caches.open('house-tour-tiles-v1');
  await sw.caches.open('someone-elses-cache');
  await sw.lifecycle('install');
  expect([...(await sw.caches.open('house-tour-precache-v2')).m.keys()]).toEqual([`${ORIGIN}/play/index.html`, `${ORIGIN}/play/data/house.bin`]);
  await sw.lifecycle('activate');
  expect(await sw.caches.keys()).toEqual(['house-tour-tiles-v1', 'someone-elses-cache', 'house-tour-precache-v2']);
  expect(sw.self.claimed).toBe(true);
  expect(sw.self.skipped).toBeUndefined(); // an update waits for the user
  sw.handlers.message({ data: { type: 'SKIP_WAITING' } });
  expect(sw.self.skipped).toBe(true);
});

test('P5.5 sw: navigations to the app page get the cached shell, precached files come from the precache, other requests pass through', async () => {
  const sw = loadSW();
  await sw.lifecycle('install');
  sw.network.length = 0;
  const nav = await sw.fetchEvent(sw.request(`${ORIGIN}/play/?quality=low`, { mode: 'navigate' }));
  expect(nav.body).toBe(`net:${ORIGIN}/play/index.html`); // from the cache: install fetched it, nothing since
  expect(sw.network).toEqual([]);
  expect((await sw.fetchEvent(sw.request(`${ORIGIN}/play/data/house.bin`))).body).toContain('house.bin');
  expect(sw.network).toEqual([]);
  expect(await sw.fetchEvent(sw.request(`${ORIGIN}/elsewhere/page`, { mode: 'navigate' }))).toBeUndefined(); // outside the scope
  // Inside the scope but another page (the scope is the whole site, e.g. the /play/ redirect): the network, not the shell.
  expect(await sw.fetchEvent(sw.request(`${ORIGIN}/play/play/`, { mode: 'navigate' }))).toBeUndefined();
  expect((await sw.fetchEvent(sw.request(`${ORIGIN}/play/index.html`, { mode: 'navigate' }))).body).toBe(`net:${ORIGIN}/play/index.html`);
  expect(await sw.fetchEvent(sw.request(`${ORIGIN}/play/unknown.json`))).toBeUndefined();
  expect(await sw.fetchEvent(sw.request('https://other.test/x/cdn-1.matterport.com/a.jpg'))).toBeUndefined();
  expect(await sw.fetchEvent(sw.request(A(0), { method: 'POST' }))).toBeUndefined();
  expect(await sw.fetchEvent(sw.request(A(0), { range: true }))).toBeUndefined();
});

test('P5.5 sw: archive jpgs are cache-first at runtime and never part of the precache', async () => {
  const sw = loadSW();
  await sw.lifecycle('install');
  sw.network.length = 0;
  expect((await sw.fetchEvent(sw.request(A(1)))).body).toBe(`net:${A(1)}`);
  expect((await sw.fetchEvent(sw.request(A(1)))).body).toBe(`net:${A(1)}`);
  expect(sw.network).toEqual([A(1)]); // the second one was a cache hit
  expect([...(await sw.caches.open('house-tour-tiles-v1')).m.keys()]).toEqual([A(1)]);
  expect([...(await sw.caches.open('house-tour-precache-v1')).m.keys()].some((k) => k.includes('/tiles/'))).toBe(false);
});

test('P5.5 sw: the tile cache never holds more than its cap and evicts oldest first', async () => {
  const cap = 10;
  const sw = loadSW({ tileCap: cap });
  await sw.lifecycle('install');
  const cache = await sw.caches.open('house-tour-tiles-v1');
  let max = 0;
  for (let n = 0; n < 57; n++) {
    await sw.fetchEvent(sw.request(A(n)));
    max = Math.max(max, cache.m.size);
  }
  expect(max).toBeLessThanOrEqual(cap);
  const left = [...cache.m.keys()];
  expect(left.length).toBeGreaterThan(cap / 2);
  expect(left.at(-1)).toBe(A(56)); // newest kept
  expect(left).toEqual(left.slice().sort((a, b) => Number(a.match(/_(\d+)\.jpg/)[1]) - Number(b.match(/_(\d+)\.jpg/)[1]))); // order = age
  expect(cache.m.has(A(0))).toBe(false); // oldest gone
});

// ---- the build plugin ------------------------------------------------------------------------------------------------
function buildSW({ code = 'console.log(1)', bin = 'bin', tileCap = 3000 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'emitsw-'));
  const game = path.join(root, 'game');
  fs.mkdirSync(path.join(game, 'public/data'), { recursive: true });
  fs.mkdirSync(path.join(game, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'cdn/tex'), { recursive: true });
  fs.writeFileSync(path.join(root, 'cdn/tex/a.jpg'), 'jpg');
  fs.writeFileSync(path.join(game, 'public/data/house.bin'), bin);
  fs.writeFileSync(path.join(game, 'public/data/house.json'), JSON.stringify({ layers: [{ low: '../cdn/tex/a.jpg' }] }));
  fs.writeFileSync(path.join(game, 'src/sw.js'), '// sw source\n');
  const plugin = emitSW({ tileCap });
  plugin.configResolved({ root: game, publicDir: path.join(game, 'public') });
  const emitted = [];
  plugin.generateBundle.call({ emitFile: (f) => emitted.push(f), error: (m) => { throw new Error(m); } }, {}, {
    'assets/index-abc.js': { type: 'chunk', code },
    'assets/tileWorker-def.js': { type: 'chunk', code: 'w' },
    'assets/x.css': { type: 'asset', source: 'a{}' },
    'index.html': { type: 'asset', source: '<html>' },
  });
  expect(emitted).toHaveLength(1);
  const head = emitted[0].source.split('\n')[0];
  return { file: emitted[0], build: JSON.parse(head.slice(head.indexOf('{'), -1)), source: emitted[0].source };
}

test('P5.5 emitSW: unhashed sw.js with the bundle, public files and low-res textures, and a content-derived version', () => {
  const a = buildSW();
  expect(a.file.fileName).toBe('sw.js');
  expect(a.source.endsWith('// sw source\n')).toBe(true);
  expect(a.build.precache).toEqual(['assets/index-abc.js', 'assets/tileWorker-def.js', 'assets/x.css', 'index.html',
    'data/house.bin', 'data/house.json', 'cdn/tex/a.jpg']); // sw.js sits at the site root, next to the archive
  expect(a.build.tileCap).toBe(3000);
  expect(a.build.version).toMatch(/^[0-9a-f]{12}$/);
  expect(buildSW().build.version).toBe(a.build.version); // reproducible
  expect(buildSW({ code: 'console.log(2)' }).build.version).not.toBe(a.build.version);
  expect(buildSW({ bin: 'other' }).build.version).not.toBe(a.build.version);
});

// ---- registration ----------------------------------------------------------------------------------------------------
function fakeSW({ controller = {} } = {}) {
  const listeners = {};
  const reg = Object.assign(new EventTarget(), { waiting: null, installing: null, update: async () => {} });
  const sw = {
    controller,
    register: async (url, opts) => { sw.registered = { url, opts }; return reg; },
    addEventListener: (t, f) => { listeners[t] = f; },
    fire: (t) => listeners[t]?.(),
  };
  return { sw, reg };
}
const newWorker = () => Object.assign(new EventTarget(), { state: 'installing', posted: [], postMessage(m) { this.posted.push(m); } });

test('P5.5 register: a waiting update is offered once and only reloads after the user taps; the first install is not an update', async () => {
  const offers = [];
  const { sw, reg } = fakeSW();
  await registerServiceWorker({ sw, onUpdate: (reload) => offers.push(reload) });
  expect(sw.registered).toEqual({ url: './sw.js', opts: { updateViaCache: 'none' } });
  const w = newWorker();
  reg.installing = w;
  reg.dispatchEvent(new Event('updatefound'));
  w.state = 'installed';
  w.dispatchEvent(new Event('statechange'));
  w.dispatchEvent(new Event('statechange')); // duplicate event: still one offer
  expect(offers).toHaveLength(1);
  expect(w.posted).toEqual([]); // nothing happens by itself
  globalThis.location = { reload: () => { globalThis.reloaded = (globalThis.reloaded ?? 0) + 1; } };
  offers[0]();
  expect(w.posted).toEqual([{ type: 'SKIP_WAITING' }]);
  expect(globalThis.reloaded).toBeUndefined(); // until the new worker has taken control
  sw.fire('controllerchange');
  expect(globalThis.reloaded).toBe(1);

  const first = fakeSW({ controller: null }); // no controller yet: first visit
  const none = [];
  await registerServiceWorker({ sw: first.sw, onUpdate: () => none.push(1) });
  const w2 = newWorker();
  first.reg.installing = w2;
  first.reg.dispatchEvent(new Event('updatefound'));
  w2.state = 'installed';
  w2.dispatchEvent(new Event('statechange'));
  expect(none).toEqual([]);

  const waiting = fakeSW();
  waiting.reg.waiting = newWorker();
  const seen = [];
  await registerServiceWorker({ sw: waiting.sw, onUpdate: () => seen.push(1) });
  expect(seen).toEqual([1]); // an update that finished installing before this page loaded
  expect(await registerServiceWorker({ sw: undefined })).toBeNull();
});

// ---- install helpers -------------------------------------------------------------------------------------------------
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
test('P5.5 isIosSafari: Safari on iPhone / iPad (incl. iPadOS as a Mac) yes; Chrome / Firefox on iOS, Android, desktop no', () => {
  expect(isIosSafari(IPHONE)).toBe(true);
  expect(isIosSafari('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15', 'MacIntel', 5)).toBe(true);
  expect(isIosSafari('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15', 'MacIntel', 0)).toBe(false); // a real Mac
  expect(isIosSafari(IPHONE.replace('Version/17.0', 'CriOS/120.0'))).toBe(false);
  expect(isIosSafari(IPHONE.replace('Version/17.0', 'FxiOS/120.0'))).toBe(false);
  expect(isIosSafari('Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36')).toBe(false);
});

test('P5.5 isInstalled: iOS standalone flag or a standalone / fullscreen display mode', () => {
  const win = (standalone, matches) => ({ navigator: { standalone }, matchMedia: (q) => ({ matches: matches && /standalone/.test(q) && /fullscreen/.test(q) }) });
  expect(isInstalled(win(true, false))).toBe(true);
  expect(isInstalled(win(undefined, true))).toBe(true);
  expect(isInstalled(win(false, false))).toBe(false);
  expect(isInstalled(win(undefined, false))).toBe(false);
});
