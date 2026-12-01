// P3.2: runtime tile loader. Skybox debug mode shows one sweep's cube map; a 10-sweep sequence must respect the byte budget.
import { test, expect } from '@playwright/test';
import { shot, nonBlackRatio } from './helpers.js';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds['P3.2'];
test.describe.configure({ timeout: 180000 });

test('P3.2 @desktop skybox sweep 0 renders (nonBlackRatio)', async ({ page }, info) => {
  const png = await shot(page, { mode: 'skybox', sweep: 0, w: 640, h: 480, yaw: 0, pitch: 0 },
    { path: `test-results/${info.project.name}/p3-skybox-sweep0.png` });
  const r = nonBlackRatio(png);
  console.log(`P3.2 skybox sweep 0: nonBlackRatio ${r.toFixed(3)}`);
  expect(r).toBeGreaterThan(T.nonBlackMin);
  const s = await page.evaluate(() => window.__game.stats());
  expect(s.tilesFetched).toBe(24);
});

// quality=medium: its 200 MB budget (8 x 1k) forces evictions within the 10 sweeps, and the peak stays low for CI's RAM.
test('P3.2 @desktop 10 sweeps in sequence stay within the byte budget', async ({ page }) => {
  await page.goto('/?freeze=1&mode=skybox&quality=medium&sweep=0&w=320&h=240');
  await page.evaluate(() => window.__game.ready);
  let peak = 0;
  for (let i = 1; i <= T.sequence; i++) {
    const s = await page.evaluate(async (n) => { await window.__game.tiles.get(n, '1k'); return window.__game.stats(); }, i);
    peak = Math.max(peak, s.textureBytes);
    expect(s.textureBytes).toBeLessThanOrEqual(s.budgetBytes);
  }
  const s = await page.evaluate(() => window.__game.stats());
  console.log(`P3.2 sequence: peak ${(peak / 1048576).toFixed(0)} MB / budget ${(s.budgetBytes / 1048576).toFixed(0)} MB, entries ${s.entries}, evictions ${s.evictions}`);
  expect(s.evictions).toBeGreaterThan(0);
  expect(s.textures).toBe(s.entries); // every evicted cube map was disposed on the GPU
  // Re-requesting the newest sweep is a cache hit.
  const hit = await page.evaluate(async (n) => { const t = window.__game.stats().hits; await window.__game.tiles.get(n, '1k'); return window.__game.stats().hits - t; }, T.sequence);
  expect(hit).toBe(1);
});

test('P3.2 @desktop concurrent requests are deduplicated and aborts free the texture', async ({ page }) => {
  await page.goto('/?freeze=1&mode=skybox&sweep=0&w=320&h=240');
  await page.evaluate(() => window.__game.ready);
  const r = await page.evaluate(async () => {
    const tl = window.__game.tiles;
    const before = window.__game.stats();
    const [a, b] = await Promise.all([tl.get(20, '1k'), tl.get(20, '1k')]);
    const mid = window.__game.stats();
    const ac = new AbortController();
    const p = tl.get(21, '1k', { signal: ac.signal }).catch((e) => e.name);
    ac.abort();
    const outcome = await p;
    const after = window.__game.stats();
    return { same: a === b, fetched: mid.tilesFetched - before.tilesFetched, outcome, bytesDelta: after.textureBytes - mid.textureBytes, inflight: after.inflight };
  });
  expect(r.same).toBe(true);
  expect(r.fetched).toBe(24);
  expect(r.outcome).toBe('AbortError');
  expect(r.bytesDelta).toBe(0);
  expect(r.inflight).toBe(0);
});

test('P3.2 @desktop a 2k cube map is accounted at 100 MB', async ({ page }) => {
  await page.goto('/?freeze=1&mode=skybox&sweep=0&w=320&h=240');
  await page.evaluate(() => window.__game.ready);
  const s = await page.evaluate(async () => { await window.__game.tiles.get(1, '2k'); return window.__game.stats(); });
  expect(s.textureBytes).toBeLessThanOrEqual(s.budgetBytes);
  expect(s.textureBytes).toBeGreaterThanOrEqual(100 * 1048576);
});
