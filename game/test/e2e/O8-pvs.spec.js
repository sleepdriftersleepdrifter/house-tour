// O8: precomputed visibility. (1) At O1's 3 poses (mode=projection, O1's 320×180 view) the triangles submitted with
// frustum ∩ PVS culling must be <= trianglesFractionMax of frustum-only culling (the O6 state, measured in the same page
// with the PVS switched off); draw calls are reported. Deterministic counts, gated under software GL. (2) No popping: a
// scripted walk along the O1 path at stepM steps renders every frame with the PVS and without it (?pvs=0 in a second
// page, so its depth cubes draw everything too); every frame pair must have SSIM >= ssimMin.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ssim as ssimFn } from 'ssim.js';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds.O8, O1 = thresholds.O1;
const here = path.dirname(fileURLToPath(import.meta.url));
const { sweeps } = JSON.parse(fs.readFileSync(path.resolve(here, '../../public/data/sweeps.json'), 'utf8'));

const twoFrames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** @desktop: the poses are measured at O1's fixed desktop render size. */
test('O8 triangles at the O1 poses: frustum ∩ PVS <= 50 % of frustum only @desktop', async ({ page }) => {
  test.setTimeout(180000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?mode=projection&w=320&h=180');
  await page.evaluate(() => window.__game.ready);
  await page.waitForFunction(() => window.__game.projection && window.__game.pvs);
  const got = {};
  for (const [name, i] of Object.entries(O1.poses)) {
    await page.evaluate((s) => window.__game.teleportToSweep(s), i);
    const pose = {};
    for (const on of [false, true]) {
      await page.evaluate((v) => window.__game.pvs.setEnabled(v), on);
      await twoFrames(page);
      pose[on ? 'pvs' : 'frustum'] = await page.evaluate(() => {
        const s = window.__game.stats();
        return { calls: s.calls, triangles: s.triangles, passes: s.passes, pvsTriangles: window.__game.pvs.stats().triangles };
      });
    }
    pose.ratio = +(pose.pvs.triangles / pose.frustum.triangles).toFixed(3);
    got[name] = pose;
  }
  console.log('O8 triangles: ' + JSON.stringify(got));
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync('test-results/perf-pvs.json', JSON.stringify(got, null, 2) + '\n');
  expect(errors).toEqual([]);
  for (const [name, p] of Object.entries(got)) {
    expect(p.pvs.triangles, `triangles at ${name}`).toBeGreaterThan(0);
    expect(p.ratio, `triangles at ${name}: PVS / frustum only`).toBeLessThanOrEqual(T.trianglesFractionMax);
    expect(p.pvs.calls, `draw calls at ${name}`).toBeLessThanOrEqual(p.frustum.calls);
  }
});

/** O1's 20 s walk chain (O1-perf.spec.js): sweep 0, then each time the nearest unvisited neighbour. */
function o1Chain() {
  const by = new Map(sweeps.map((s) => [s.i, s]));
  const chain = [sweeps[0].i];
  const d = (a, b) => Math.hypot(...a.pos.map((v, k) => v - b.pos[k]));
  while (chain.length < O1.walkSeconds) {
    const cur = by.get(chain.at(-1));
    const pool = cur.neighbors.filter((n) => by.has(n) && !chain.includes(n));
    const from = pool.length ? pool : sweeps.map((s) => s.i).filter((n) => !chain.includes(n));
    chain.push(from.sort((a, b) => d(cur, by.get(a)) - d(cur, by.get(b)))[0]);
  }
  return { chain, len: (a, b) => d(by.get(a), by.get(b)) };
}

// In-page frame grab: the canvas (preserveDrawingBuffer under freeze=1) read back, with an FNV-1a hash so identical
// frames need not cross the wire.
const grab = (page, send) => page.evaluate((sendPixels) => {
  const c = document.querySelector('canvas');
  const gl = c.getContext('webgl2');
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let hash = 2166136261;
  for (let i = 0; i < px.length; i++) hash = Math.imul(hash ^ px[i], 16777619);
  return { w, h, hash: hash >>> 0, px: sendPixels ? Array.from(px) : null };
}, send);

/** @desktop @slow: ~650 frames in each of two software-GL pages. */
test('O8 no popping: a 5 cm-step walk along the O1 path, PVS vs frustum only, SSIM per frame @desktop @slow', async ({ browser }) => {
  test.setTimeout(1800000);
  const W = 320, H = 180;
  const pages = [];
  for (const q of ['', '&pvs=0']) {
    const page = await browser.newPage({ viewport: { width: W, height: H } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`/?freeze=1&mode=projection&sweep=0&w=${W}&h=${H}${q}`);
    await page.evaluate(() => window.__game.ready);
    pages.push({ page, errors });
  }
  const [withPvs, without] = pages;
  expect(await withPvs.page.evaluate(() => !!window.__game.pvs && !window.__game.pvs.stats().held)).toBe(true);
  expect(await without.page.evaluate(() => window.__game.pvs.stats().held)).toBe(true);

  const { chain, len } = o1Chain();
  const dt = T.stepM / 1.4; // virtual time per step at a walking pace (the fades advance identically in both pages)
  let frames = 0, identical = 0, worst = { ssim: 1 };
  for (let k = 1; k < chain.length; k++) {
    const ids = [chain[k - 1], chain[k]], n = Math.max(1, Math.round(len(...ids) / T.stepM));
    await Promise.all(pages.map(({ page }) => page.evaluate((x) => window.__game.projection.startWalk(x), ids)));
    for (let j = 0; j <= n; j++) {
      await Promise.all(pages.map(({ page }) => page.evaluate(([t, d]) => window.__game.projection.walkFrame(t, d), [j / n, j ? dt : 0])));
      const [a, b] = await Promise.all(pages.map(({ page }) => grab(page, false)));
      frames++;
      if (a.hash === b.hash) { identical++; continue; }
      const [pa, pb] = await Promise.all(pages.map(({ page }) => grab(page, true)));
      const s = ssimFn({ data: Uint8ClampedArray.from(pa.px), width: pa.w, height: pa.h }, { data: Uint8ClampedArray.from(pb.px), width: pb.w, height: pb.h }).mssim;
      if (s < worst.ssim) worst = { ssim: +s.toFixed(5), segment: ids, step: j };
    }
  }
  const report = { frames, identical, worst };
  console.log('O8 popping: ' + JSON.stringify(report));
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync('test-results/pvs-popping.json', JSON.stringify(report, null, 2) + '\n');
  for (const { errors } of pages) expect(errors).toEqual([]);
  expect(frames).toBeGreaterThan(500);
  expect(worst.ssim, `worst frame ${JSON.stringify(worst)}`).toBeGreaterThanOrEqual(T.ssimMin);
});
