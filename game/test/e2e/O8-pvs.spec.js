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
