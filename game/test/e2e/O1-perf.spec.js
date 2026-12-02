// O1: perf baseline, report-only. In mode=projection at 3 fixed poses it records draw calls, triangles, programs and textures;
// over a scripted 20 s walk it records main-thread long tasks (> 50 ms); it also records the bytes fetched before `ready`.
// Nothing here is gated (software GL timing means nothing): the numbers go to test-results/perf.json and later tasks
// tighten the O1 values in thresholds.json into gates. The one hard check is the Done-when: draw calls in view <= callsMax.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds.O1;
const here = path.dirname(fileURLToPath(import.meta.url));
const { sweeps } = JSON.parse(fs.readFileSync(path.resolve(here, '../../public/data/sweeps.json'), 'utf8'));

test.describe.configure({ timeout: 240000 });

/** @desktop: perf.json is a desktop-viewport measurement. */
test('O1 perf baseline @desktop', async ({ page }) => {
  await page.addInitScript(() => {
    window.__longTasks = [];
    try {
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longTasks.push(Math.round(e.duration)); })
        .observe({ type: 'longtask', buffered: true });
    } catch {}
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?mode=projection&w=320&h=180');
  const readyAt = await page.evaluate(async () => { await window.__game.ready; return performance.now(); });
  await page.waitForFunction(() => window.__game.projection);

  // Bytes fetched before `ready`: every resource that had finished by then (Resource Timing, incl. the document).
  const bytesBeforeReady = await page.evaluate((t) => {
    let enc = 0, n = 0;
    for (const e of performance.getEntriesByType('resource')) if (e.responseEnd <= t) { enc += e.encodedBodySize; n++; }
    return { encodedBodyBytes: enc, requests: n };
  }, readyAt);

  await page.evaluate(() => window.__game.detail); // O10: the full-resolution atlas streams in after `ready`; the poses use it
  const poses = {};
  for (const [name, i] of Object.entries(T.poses)) {
    await page.evaluate((s) => window.__game.teleportToSweep(s), i);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const s = await page.evaluate(() => { const g = window.__game.stats(); return { calls: g.calls, triangles: g.triangles, programs: g.programs, textures: g.textures }; });
    poses[name] = { sweep: i, ...s };
  }

  // Scripted walk: T.walkSeconds seconds, W held, teleporting to the next sweep of a fixed chain every second.
  const by = new Map(sweeps.map((s) => [s.i, s]));
  const chain = [sweeps[0].i];
  const d = (a, b) => Math.hypot(...a.pos.map((v, k) => v - b.pos[k]));
  while (chain.length < T.walkSeconds) {
    const cur = by.get(chain.at(-1));
    const pool = cur.neighbors.filter((n) => by.has(n) && !chain.includes(n));
    const from = pool.length ? pool : sweeps.map((s) => s.i).filter((n) => !chain.includes(n));
    chain.push(from.sort((a, b) => d(cur, by.get(a)) - d(cur, by.get(b)))[0]);
  }
  await page.evaluate(() => { window.__longTasks.length = 0; });
  await page.keyboard.down('w');
  for (const i of chain) {
    await page.evaluate((s) => window.__game.teleportToSweep(s), i);
    await page.waitForTimeout(1000);
  }
  await page.keyboard.up('w');
  const longTasks = await page.evaluate(() => window.__longTasks.slice());

  const perf = {
    note: 'report-only baseline (software GL); draw calls/triangles/programs/textures are deterministic proxies',
    poses,
    walk: { seconds: T.walkSeconds, longTasks: longTasks.length, longTaskMs: longTasks.reduce((a, b) => a + b, 0), worstMs: Math.max(0, ...longTasks) },
    bytesBeforeReady,
  };
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync('test-results/perf.json', JSON.stringify(perf, null, 2) + '\n');
  console.log('O1 perf: ' + JSON.stringify(perf));

  expect(errors).toEqual([]);
  for (const [name, p] of Object.entries(poses)) {
    expect(p.calls, `draw calls at ${name}`).toBeGreaterThan(0);
    expect(p.calls, `draw calls at ${name}`).toBeLessThanOrEqual(T.callsMax);
  }
});
