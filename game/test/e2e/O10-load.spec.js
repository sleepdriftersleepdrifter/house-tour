// O10: the load path. Gated: bytes fetched before `ready` (<= 60 % of the O1 baseline), requests before `ready`, the sweeps /
// calibration / house fetches start together, the collision BVH is built in a worker, the full-resolution atlas arrives after
// `ready` and replaces the 512 px one, and Low never fetches a full-resolution mesh tile. Main-thread long tasks before `ready`:
// the JavaScript self-time inside each one is gated (<= loadLongTaskJsMsMax); the full durations are only reported, because
// under SwiftShader the program links and texture uploads are native GPU time on the main thread (OPTIMIZATION.md, O10 / O9).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds.O10;
test.describe.configure({ timeout: 120000 });

/** JS self-time (ms) inside each [start, end] window (page time) of a CPU profile: every sample that isn't native `(program)` / `(idle)`. */
function jsSelfMs(profile, offsetMs, windows) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n.callFrame.functionName]));
  const out = windows.map(() => 0);
  let t = profile.startTime;
  profile.samples.forEach((id, i) => {
    t += profile.timeDeltas[i];
    const name = nodes.get(id);
    if (name === '(program)' || name === '(idle)' || name === '(root)') return;
    const at = t / 1000 - offsetMs;
    windows.forEach(([s, e], k) => { if (at >= s && at <= e) out[k] += profile.timeDeltas[i] / 1000; });
  });
  return out.map((v) => Math.round(v));
}

async function load(page, query, { profile = false } = {}) {
  const cdp = profile ? await page.context().newCDPSession(page) : null;
  if (cdp) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
    await cdp.send('Profiler.start');
  }
  await page.addInitScript(() => {
    window.__longTasks = [];
    try {
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longTasks.push([Math.round(e.startTime), Math.round(e.duration)]); })
        .observe({ type: 'longtask', buffered: true });
    } catch {}
  });
  const workers = [];
  page.on('worker', (w) => workers.push(w.url()));
  await page.goto('/?' + query);
  // Everything measured is what had finished at the moment `ready` resolved.
  const at = await page.evaluate(async () => { await window.__game.ready; return performance.now(); });
  const seen = await page.evaluate((t) => ({
    entries: performance.getEntriesByType('resource').filter((e) => e.responseEnd <= t)
      .map((e) => ({ url: new URL(e.name).pathname, start: e.startTime, end: e.responseEnd, bytes: e.encodedBodySize })),
    longTasks: window.__longTasks.filter(([s, d]) => s + d <= t),
    marks: performance.getEntriesByType('mark').filter((m) => m.name.startsWith('o10:')).map((m) => [m.name, Math.round(m.startTime)]),
  }), at);
  let jsMs = null;
  if (cdp) {
    // Page time of the profile's end: the page clock read just before stopping (a few ms of skew at most).
    const now = await page.evaluate(() => performance.now());
    const { profile: prof } = await cdp.send('Profiler.stop');
    jsMs = jsSelfMs(prof, prof.endTime / 1000 - now, seen.longTasks.map(([s, d]) => [s, s + d]));
  }
  return { at, workers, jsMs, ...seen };
}

/** @desktop: the viewport doesn't matter, and the byte budget is the desktop (full-resolution atlas) one. */
test('O10 load path @desktop', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const r = await load(page, 'mode=projection&w=320&h=180', { profile: true });
  const bytes = r.entries.reduce((a, e) => a + e.bytes, 0);
  const limit = T.o1BaselineBytesBeforeReady * T.bytesBeforeReadyFractionMax;
  const find = (name) => r.entries.find((e) => e.url.endsWith(name));
  const slow = r.longTasks.filter(([, d]) => d > T.loadLongTaskMsReportOver);

  const report = {
    bytesBeforeReady: bytes, requestsBeforeReady: r.entries.length, limitBytes: limit,
    readyMs: Math.round(r.at), workers: r.workers.map((u) => u.split('/').pop()),
    loadLongTasks: { count: r.longTasks.length, over200: slow.length, worstMs: Math.max(0, ...r.longTasks.map(([, d]) => d)), all: r.longTasks, jsSelfMs: r.jsMs, worstJsMs: Math.max(0, ...r.jsMs) },
    marks: r.marks,
  };
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync('test-results/perf-load.json', JSON.stringify(report, null, 2) + '\n');
  console.log('O10 load: ' + JSON.stringify({ ...report, loadLongTasks: { ...report.loadLongTasks, all: undefined } }));

  expect(report.loadLongTasks.worstJsMs, `JS self-time of the worst load long task (per task: ${r.jsMs})`).toBeLessThanOrEqual(T.loadLongTaskJsMsMax);
  expect(bytes, 'bytes fetched before ready').toBeLessThanOrEqual(limit);
  expect(r.entries.length, 'requests before ready').toBeLessThanOrEqual(T.requestsBeforeReadyMax);
  // Concurrent: the house is requested without waiting for the sweeps/calibration JSON (before O10 it started after both ended).
  const sweeps = find('/data/sweeps.json'), cal = find('/data/calibration.json'), house = find('/data/house.json');
  expect(house.start, 'house.json is requested before the sweeps/calibration responses are in').toBeLessThanOrEqual(Math.max(sweeps.end, cal.end) + T.concurrentStartSlackMs);
  expect(Math.abs(house.start - sweeps.start), 'sweeps.json and house.json start together').toBeLessThanOrEqual(T.concurrentStartSlackMs);
  // The BVH is built in the worker.
  expect(r.workers.some((u) => /generateMeshBVH/.test(u)), `BVH worker started (workers: ${r.workers})`).toBe(true);
  // 512 px atlases gate `ready`; no full-resolution tile was fetched before it.
  expect(r.entries.filter((e) => /_texture_jpg_high\//.test(e.url)), 'full-resolution mesh tiles before ready').toEqual([]);

  // After `ready` the detail atlas streams in and replaces the 512 px one (desktop preset: 2k tiles).
  await page.evaluate(() => window.__game.detail);
  const atlas = await page.evaluate(() => window.__game.projection.proj.material.uniforms.meshMap.value.name);
  expect(atlas).toBe('meshAtlas-2k');
  expect(errors).toEqual([]);
});

/** @desktop: Low (phones) keeps the 512 px atlas for good: no full-resolution mesh tile, ever. */
test('O10 Low never fetches full-resolution mesh tiles @desktop', async ({ page }) => {
  const r = await load(page, 'mode=projection&w=320&h=180&quality=low');
  await page.evaluate(() => window.__game.detail);
  await page.waitForTimeout(500);
  const all = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname));
  expect(all.filter((u) => /_texture_jpg_high\//.test(u))).toEqual([]);
  expect(await page.evaluate(() => window.__game.projection.proj.material.uniforms.meshMap.value.name)).toBe('meshAtlas-512');
  expect(r.workers.some((u) => /generateMeshBVH/.test(u))).toBe(true);
});
