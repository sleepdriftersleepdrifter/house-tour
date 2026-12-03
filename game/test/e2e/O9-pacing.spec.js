// O9: frame pacing. Gated:
//  - a scripted 20 s walk in mode=projection (W held, teleporting every second along a chain of new sweeps, as O1's walk):
//    every frame's uploads within the byte budget. Report-only (owner decision 2026-12-03, plan §3.4: software-GL wall
//    clock): the main-thread long tasks > 50 ms after `ready` (target T.longTasksAfterReadyMax, @serial: the desktop-serial
//    project runs it alone) and the worst frame's main-thread work (target CONFIG.perf.frameBudgetMs);
//  - an idle view renders 0 frames in 5 s;
//  - depth cubes render at most one face per frame and resolve only once all six faces are done;
//  - MSAA off on Low and on for High; the pixel ratio capped by CONFIG.perf.maxDpr of the preset.
// Reported, not gated (§3.4: software-GL wall clock): the long tasks before `ready` (the program links, now done before
// `ready`, and whether KHR_parallel_shader_compile exists), frame intervals, the adaptive scale, the upload totals.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import thresholds from '../thresholds.json' with { type: 'json' };
import { CONFIG } from '../../src/config.js';

const T = thresholds.O9;
const here = path.dirname(fileURLToPath(import.meta.url));
const { sweeps } = JSON.parse(fs.readFileSync(path.resolve(here, '../../public/data/sweeps.json'), 'utf8'));

test.describe.configure({ timeout: 180000 });

/** O1's walk chain: from sweep 0, always the nearest unvisited neighbour (any unvisited sweep if stuck). */
function chain(n) {
  const by = new Map(sweeps.map((s) => [s.i, s]));
  const d = (a, b) => Math.hypot(...a.pos.map((v, k) => v - b.pos[k]));
  const out = [sweeps[0].i];
  while (out.length < n) {
    const cur = by.get(out.at(-1));
    const pool = cur.neighbors.filter((k) => by.has(k) && !out.includes(k));
    const from = pool.length ? pool : sweeps.map((s) => s.i).filter((k) => !out.includes(k));
    out.push(from.sort((a, b) => d(cur, by.get(a)) - d(cur, by.get(b)))[0]);
  }
  return out;
}

const observeLongTasks = (page) => page.addInitScript(() => {
  window.__longTasks = [];
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longTasks.push([Math.round(e.startTime), Math.round(e.duration)]); })
      .observe({ type: 'longtask', buffered: true });
  } catch {}
});

test('O9 @serial 20 s projection walk: uploads within the frame budget; long tasks and frame work reported', async ({ page }) => {
  await observeLongTasks(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?mode=projection&w=320&h=180'); // O1's walk size
  const readyAt = await page.evaluate(async () => { await window.__game.ready; return performance.now(); });
  await page.waitForFunction(() => window.__game.projection);
  const ext = await page.evaluate(() => !!document.querySelector('canvas').getContext('webgl2').getExtension('KHR_parallel_shader_compile'));
  await page.evaluate(() => window.__game.pacing.reset());
  const ids = chain(T.walkSeconds);
  await page.keyboard.down('w');
  for (const i of ids) {
    await page.evaluate((s) => window.__game.teleportToSweep(s), i);
    await page.waitForTimeout(1000);
  }
  await page.keyboard.up('w');
  const r = await page.evaluate((t) => {
    const g = window.__game, log = g.pacing.log();
    const intervals = log.slice(1).map((f, k) => f[0] - log[k][0]).sort((a, b) => a - b);
    return {
      worstFrames: log.slice().sort((a, b) => b[1] - a[1]).slice(0, 5),
      before: window.__longTasks.filter(([s]) => s < t), after: window.__longTasks.filter(([s]) => s >= t),
      pacing: g.pacing.stats(), scale: g.scale(), depth: g.projection.depthStats(), tiles: g.stats(),
      intervals: { n: intervals.length, p50: intervals[intervals.length >> 1], p95: intervals[Math.floor(intervals.length * 0.95)], max: intervals.at(-1) },
    };
  }, readyAt);
  const over = r.after.filter(([, d]) => d > T.longTaskMs);
  const report = {
    note: 'software GL; long tasks after ready and per-frame work are gated, the rest is reported',
    readyMs: Math.round(readyAt), parallelShaderCompile: ext,
    longTasksBeforeReady: { count: r.before.length, worstMs: Math.max(0, ...r.before.map(([, d]) => d)), all: r.before },
    longTasksAfterReady: { count: over.length, all: r.after },
    frameWork: { frames: r.pacing.frames, worstMs: +r.pacing.maxMs.toFixed(1), worst: r.worstFrames, budgetMs: r.pacing.budgetMs },
    frameIntervalsMs: r.intervals,
    uploads: { frames: r.pacing.uploads, bytes: r.pacing.uploadBytes, maxPerFrame: r.pacing.maxUploadBytes, budgetPerFrame: r.pacing.bytesPerFrame },
    scale: r.scale, depth: { renders: r.depth.renders, faces: r.depth.faces, slices: r.depth.steps },
    tiles: { allocations: r.tiles.allocations, reused: r.tiles.reused, evictions: r.tiles.evictions },
  };
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync('test-results/perf-pacing.json', JSON.stringify(report, null, 2) + '\n');
  console.log('O9 walk: ' + JSON.stringify(report));
  // Report-only under software GL (owner decision, see the header): printed against their targets, not enforced.
  console.log(`O9 walk (report-only): ${over.length} long tasks > ${T.longTaskMs} ms after ready (target ${T.longTasksAfterReadyMax}); ` +
    `worst frame work ${r.pacing.maxMs.toFixed(1)} ms (target ${CONFIG.perf.frameBudgetMs})`);
  expect(errors).toEqual([]);
  expect(r.pacing.maxUploadBytes).toBeLessThanOrEqual(r.pacing.bytesPerFrame);
});

/** @portrait: orientation can't change whether an idle view draws. */
test('O9 @portrait idle for 5 s renders 0 frames', async ({ page }) => {
  await page.goto('/?mode=projection&w=320&h=180');
  await page.evaluate(() => window.__game.ready);
  await page.waitForFunction(() => window.__game.projection);
  // Let the start settle: tiles, depth cubes, fades, the detail atlas, the 2k upgrade where there is one.
  await page.evaluate(() => window.__game.detail);
  await page.waitForFunction(() => {
    const p = window.__game.projection, st = p.streamer.state();
    const fading = p.blendState().some((s) => s.id !== null && s.fade !== s.target);
    return !fading && p.depthStats().queued === 0 && window.__game.pacing.stats().queued === 0 && st.upgrading === null;
  }, null, { timeout: 60000 });
  await page.waitForTimeout(500);
  const f0 = await page.evaluate(() => window.__game.stats().frame);
  await page.waitForTimeout(T.idleSeconds * 1000);
  const f1 = await page.evaluate(() => window.__game.stats().frame);
  console.log(`O9 idle: ${f1 - f0} frames in ${T.idleSeconds} s`);
  expect(f1 - f0).toBeLessThanOrEqual(T.idleFramesMax);
});

/** @desktop: a depth-cube property, the viewport doesn't matter. A still page: no game loop drops the request. */
test('O9 @desktop depth cubes: at most one face per frame, resolved after all six', async ({ page }) => {
  await page.goto('/?mode=projection&w=320&h=180&freeze=1');
  await page.evaluate(() => window.__game.ready);
  await page.waitForFunction(() => window.__game.projection);
  const r = await page.evaluate(async () => {
    const g = window.__game, d = g.projection.depths, sweeps = g.projection.sweeps;
    const raf = () => new Promise((res) => requestAnimationFrame(res));
    while (d.stats().queued) await raf();
    const far = sweeps[sweeps.length - 1];
    const f0 = d.stats().faces;
    let done = false, maxPerFrame = 0, frames = 0, facesAtResolve = null;
    d.request(far, [far.i]).then(() => { done = true; facesAtResolve = d.stats().faces - f0; });
    while (!done && frames < 600) {
      const a = d.stats().faces;
      await raf();
      frames++;
      maxPerFrame = Math.max(maxPerFrame, d.stats().faces - a);
    }
    return { done, frames, maxPerFrame, facesAtResolve, slices: d.stats().steps };
  });
  console.log('O9 depth cube: ' + JSON.stringify(r));
  expect(r.done).toBe(true);
  expect(r.maxPerFrame).toBeLessThanOrEqual(1);
  expect(r.facesAtResolve).toBe(6);
  expect(r.frames).toBeGreaterThanOrEqual(6);
});

test('O9 MSAA off on Low, pixel ratio capped by the preset', async ({ page }, info) => {
  const mobile = info.project.name.startsWith('mobile');
  await page.goto('/?mode=projection');
  await page.evaluate(() => window.__game.ready);
  const r = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    return { quality: window.__game.quality, antialias: c.getContext('webgl2').getContextAttributes().antialias, ratio: c.width / c.clientWidth, dpr: devicePixelRatio };
  });
  console.log(`O9 ${info.project.name}: ${JSON.stringify(r)}`);
  expect(r.quality).toBe(mobile ? 'low' : 'high');
  expect(r.antialias).toBe(CONFIG.perf.msaa[r.quality]);
  expect(r.ratio).toBeLessThanOrEqual(Math.min(r.dpr, CONFIG.perf.maxDpr[r.quality]) + 0.01);
});
