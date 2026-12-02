// P5.5: installable web app. Manifest + icons, the service worker (offline shell, tile cache cap, update toast) against the
// production build served like GitHub Pages, and the install UI (dev server; it doesn't depend on the build).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { startProdServer, root } from './prodServer.js';
import { nonBlackRatio } from './helpers.js';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds['P5.5'];
const sweeps = JSON.parse(fs.readFileSync(path.join(root, 'game/public/data/sweeps.json'), 'utf8')).sweeps;
const TILES = 'house-tour-tiles-v1';

test.describe.configure({ timeout: 180000 });

let server, base;
test.beforeAll(async () => { server = await startProdServer(); base = server.base; });
test.afterAll(() => server.close());
test.afterEach(() => { server.sw = undefined; });

/** Load the site root, wait for the game and for the service worker to be active. */
async function open(page, query = '') {
  await page.goto(`${base}/${query}`);
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
}
const cacheKeys = (page, name) => page.evaluate(async (n) => (await caches.keys()).includes(n) ? (await (await caches.open(n)).keys()).map((r) => r.url) : [], name);
const precacheName = (page) => page.evaluate(async () => (await caches.keys()).find((k) => k.includes('precache')));

// ---- manifest + icons ------------------------------------------------------------------------------------------------
test('P5.5 @desktop manifest is linked and parsed, every icon is 200 with its declared size, one is maskable and respects the safe zone', async ({ page, request }) => {
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  const manifestUrl = new URL(href, `${base}/`).href;
  const res = await request.get(manifestUrl);
  expect(res.status()).toBe(200);
  const m = await res.json();
  expect(m).toMatchObject({ name: '8800 Blue Lick — Walkthrough', short_name: 'Blue Lick', start_url: './', scope: './', display: 'fullscreen', orientation: 'any' });
  expect(m.display_override).toEqual(['fullscreen', 'standalone']);
  expect(m.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  expect(m.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
  expect(new URL(m.start_url, manifestUrl).href).toBe(`${base}/`);
  expect(m.icons.some((i) => i.purpose === 'maskable')).toBe(true);
  for (const icon of m.icons) {
    const r = await request.get(new URL(icon.src, manifestUrl).href);
    expect(r.status(), icon.src).toBe(200);
    const png = PNG.sync.read(await r.body());
    expect(`${png.width}x${png.height}`, icon.src).toBe(icon.sizes);
    if (icon.purpose === 'maskable') {
      // Outside the central 80 % the icon is one solid colour (the manifest's background), so any OS mask crops only background.
      const bg = [...Buffer.from(m.background_color.slice(1), 'hex')];
      const margin = Math.round(png.width * 0.1);
      for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
        if (x >= margin && x < png.width - margin && y >= margin && y < png.height - margin) continue;
        const o = (y * png.width + x) * 4;
        if (png.data[o] !== bg[0] || png.data[o + 1] !== bg[1] || png.data[o + 2] !== bg[2]) throw new Error(`maskable icon: non-background pixel at ${x},${y}`);
      }
    }
  }
  // iOS ignores parts of the manifest: its own tags.
  const meta = (n) => page.locator(`meta[name="${n}"]`).getAttribute('content');
  expect(await meta('apple-mobile-web-app-capable')).toBe('yes');
  expect(await meta('mobile-web-app-capable')).toBe('yes');
  expect(await meta('apple-mobile-web-app-status-bar-style')).toBe('black-translucent');
  expect(await meta('apple-mobile-web-app-title')).toBe('Blue Lick');
  expect(await meta('theme-color')).toMatch(/^#/);
  const touchIcon = await request.get(new URL(await page.locator('link[rel=apple-touch-icon]').getAttribute('href'), `${base}/`).href);
  expect(touchIcon.status()).toBe(200);
  expect(PNG.sync.read(await touchIcon.body()).width).toBe(180);
});

// ---- service worker --------------------------------------------------------------------------------------------------
test('P5.5 @desktop @slow service worker precaches the shell (no panoramas), controls the page after one reload, and the shell works offline', async ({ page, context }, info) => {
  await open(page, '?mode=projection');
  // Precache: app shell + data + low-res mesh textures, small, and not a single panorama tile.
  const pre = await precacheName(page);
  const urls = await cacheKeys(page, pre);
  expect(urls.some((u) => u.endsWith('/data/house.bin'))).toBe(true);
  expect(urls.some((u) => u.endsWith('/data/sweeps.json'))).toBe(true);
  expect(urls.some((u) => u.includes('_texture_jpg_low/'))).toBe(true);
  expect(urls.some((u) => u.includes('/tiles/'))).toBe(false);
  const bytes = await page.evaluate(async (n) => {
    const c = await caches.open(n);
    let total = 0;
    for (const r of await c.keys()) total += (await (await c.match(r)).blob()).size;
    return total;
  }, pre);
  console.log(`precache: ${urls.length} files, ${(bytes / 1e6).toFixed(1)} MB`);
  expect(bytes / 1e6).toBeLessThan(T.precacheMBMax);

  await page.reload();
  await page.evaluate(() => window.__game.ready);
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  // Sweep 0's 1k tiles end up in the runtime cache; let loading settle so the offline reload sees a stable cache.
  const dir = sweeps[0].tileDir;
  const tile0 = async () => (await cacheKeys(page, TILES)).filter((u) => u.includes(`/${dir}/1k_`)).length;
  await expect.poll(tile0, { timeout: 60000 }).toBe(24);
  let last = -1;
  await expect.poll(async () => { const n = (await cacheKeys(page, TILES)).length; const same = n === last; last = n; return same; }, { timeout: 60000, intervals: [1500] }).toBe(true);

  await context.setOffline(true);
  const hits = [];
  page.on('response', (r) => { if (r.url().includes(`/${dir}/1k_`)) hits.push({ ok: r.status() === 200, sw: r.fromServiceWorker() }); });
  await page.reload();
  await page.evaluate(() => window.__game.ready);
  await page.waitForTimeout(1500);
  const shot = await page.screenshot({ path: info.outputPath('offline.png') });
  const ratio = nonBlackRatio(shot);
  console.log(`offline: non-black ${ratio.toFixed(3)}, ${hits.length} sweep-0 tile responses, ${hits.filter((h) => h.sw && h.ok).length} from the SW cache`);
  expect(ratio).toBeGreaterThanOrEqual(T.nonBlackMin);
  expect(await page.evaluate(() => window.__game.getPlayer().pos.length)).toBe(3); // the game is running, not an error page
  expect(hits.length).toBeGreaterThanOrEqual(T.minTileHits);
  expect(hits.every((h) => h.ok && h.sw)).toBe(true); // visited sweeps' tiles come from the cache
  await context.setOffline(false);
});

test('P5.5 @desktop the tile cache never grows past its entry cap during a 30-sweep tour', async ({ page }) => {
  // The cap is injected at build time; ship a small one so 30 sweeps overflow it.
  server.sw = (t) => t.replace(/"tileCap":\d+/, `"tileCap":${T.testTileCap}`);
  // A small canvas: the test counts cached tiles, not pixels, and full-size projection frames dominate its run time.
  await open(page, '?mode=projection&w=160&h=120');
  await page.reload();
  await page.evaluate(() => window.__game.ready);
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const requested = new Set();
  page.on('response', (r) => { if (r.url().includes('/tiles/')) requested.add(r.url()); });
  await page.evaluate((name) => {
    window.__tileMax = 0;
    setInterval(async () => { window.__tileMax = Math.max(window.__tileMax, (await (await caches.open(name)).keys()).length); }, 20);
  }, TILES);
  for (let k = 0; k < T.tourSweeps; k++) {
    await page.evaluate((i) => window.__game.teleportToSweep(i), k * T.tourStride);
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(1500);
  const max = await page.evaluate(() => window.__tileMax);
  const final = (await cacheKeys(page, TILES)).length;
  console.log(`tour: ${requested.size} distinct tiles requested, cache peak ${max}, final ${final}, cap ${T.testTileCap}`);
  expect(requested.size).toBeGreaterThan(T.testTileCap * 2); // the cap was really exercised
  expect(max).toBeLessThanOrEqual(T.testTileCap);
  expect(final).toBeGreaterThan(T.testTileCap / 2); // trimmed, not emptied
});

test('P5.5 @desktop a new build shows "Update available", does not reload by itself, and Reload swaps the caches', async ({ page }) => {
  await open(page, '?mode=meshtex'); // the update flow doesn't depend on the render mode
  const v1 = await precacheName(page);
  await page.evaluate(() => { window.__marker = 'same page'; });
  server.sw = (t) => t.replace(/"version":"[^"]*"/, '"version":"next"'); // "deploy" a new build
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  await expect(page.locator('#update-toast')).toBeVisible({ timeout: 60000 });
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__marker)).toBe('same page'); // no reload
  const state = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return { waiting: !!r.waiting, active: !!r.active }; });
  expect(state).toEqual({ waiting: true, active: true });
  expect(await page.evaluate(() => caches.keys())).toEqual(expect.arrayContaining([v1, v1.replace(/-[^-]+$/, '-next')])); // old stays until the swap
  await Promise.all([page.waitForEvent('load'), page.click('#update-reload')]);
  await page.evaluate(() => window.__game.ready);
  expect(await page.evaluate(() => window.__marker)).toBeUndefined(); // reloaded
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).filter((k) => k.includes('precache'))), { timeout: 30000 }).toEqual([v1.replace(/-[^-]+$/, '-next')]);
  await expect(page.locator('#update-toast')).toHaveCount(0);
});

// ---- install UI (dev server) -----------------------------------------------------------------------------------------
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const standalone = () => {
  const orig = window.matchMedia.bind(window);
  window.matchMedia = (q) => (/display-mode/.test(q)
    ? { matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }
    : orig(q));
};
// On touch devices "Tap to start" covers the gear until it is tapped (which is what a player does first).
async function openMenu(page) {
  await page.waitForSelector('#settings-toggle', { state: 'attached' });
  if (await page.locator('#start-overlay').count()) await page.click('#start-overlay');
  await page.click('#settings-toggle');
}
const offerInstall = (page) => page.evaluate(() => {
  window.__prompted = 0;
  const e = new Event('beforeinstallprompt', { cancelable: true });
  e.prompt = async () => { window.__prompted++; };
  window.dispatchEvent(e);
  return e.defaultPrevented;
});

test('P5.5 @portrait Install button appears in the menu when the browser offers an install, and only then', async ({ page }) => {
  await page.goto('/?mode=meshtex');
  await openMenu(page);
  await expect(page.locator('#install-btn')).toBeHidden();
  expect(await offerInstall(page)).toBe(true); // we took over the browser's own prompt
  await expect(page.locator('#install-btn')).toBeVisible();
  await page.click('#install-btn');
  expect(await page.evaluate(() => window.__prompted)).toBe(1);
  await expect(page.locator('#install-btn')).toBeHidden(); // an offer is single-use
});

test('P5.5 @mobile @portrait running from the home screen (display-mode: standalone) hides all install UI but keeps the start overlay', async ({ page }) => {
  await page.addInitScript(standalone);
  await page.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { value: true }); });
  await page.addInitScript((ua) => Object.defineProperty(navigator, 'userAgent', { get: () => ua }), IOS_UA); // would otherwise get the iOS hint
  await page.goto('/?mode=meshtex');
  await page.waitForSelector('#settings-toggle');
  await offerInstall(page);
  await expect(page.locator('#start-overlay')).toBeVisible(); // still where the (per-app) iOS gyro permission request happens
  await openMenu(page);
  await expect(page.locator('#settings-panel')).toBeVisible();
  await expect(page.locator('#install-btn')).toHaveCount(0);
  await expect(page.locator('#ios-hint')).toHaveCount(0);
  expect(await page.evaluate(() => window.__prompted)).toBe(0);
});

test.describe('iOS Safari', () => {
  test.use({ userAgent: IOS_UA });
  test('P5.5 @mobile @portrait shows the Add-to-Home-Screen hint exactly once', async ({ page }) => {
    await page.goto('/?mode=meshtex');
    await page.waitForSelector('#settings-toggle');
    await expect(page.locator('#ios-hint')).toHaveCount(T.hintCount);
    await expect(page.locator('#ios-hint')).toContainText('Add to Home Screen');
    await page.reload();
    await page.waitForSelector('#settings-toggle');
    await expect(page.locator('#ios-hint')).toHaveCount(0);
    await page.reload();
    await page.waitForSelector('#settings-toggle');
    await expect(page.locator('#ios-hint')).toHaveCount(0);
  });
});
