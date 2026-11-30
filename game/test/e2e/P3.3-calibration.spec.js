// P3.3: projection-convention search. 96 candidates × 5 sweeps × 4 yaws, scored by mean SSIM against meshtex in one
// page session. Saves side-by-side PNGs (meshtex | winner) to test-results/calibration/.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { nonBlackRatio } from './helpers.js';
import { CONFIG } from '../../src/config.js';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds['P3.3'];
const here = path.dirname(fileURLToPath(import.meta.url));
const calFile = path.resolve(here, '../../public/data/calibration.json');
const outDir = path.resolve(here, '../../test-results/calibration');
const r3 = (v) => Math.round(v * 1000) / 1000;

test.describe.configure({ timeout: 600000 });

test('P3.3 @desktop tile order seam criterion holds', () => {
  const { tileOrder } = JSON.parse(fs.readFileSync(calFile, 'utf8'));
  expect(tileOrder.seamError).toBeLessThanOrEqual(T.seamRatioMax * tileOrder.runnerUpSeamError);
});

test('P3.3 @desktop mode=projection renders sweep 0 through the projection material', async ({ page }, info) => {
  await page.goto('/?freeze=1&mode=projection&sweep=0&w=640&h=480&yaw=0');
  await page.evaluate(() => window.__game.ready);
  const png = await page.screenshot({ path: `test-results/${info.project.name}/p3-projection-sweep0.png`, clip: { x: 0, y: 0, width: 640, height: 480 } });
  const r = nonBlackRatio(png);
  console.log(`P3.3 projection sweep 0: nonBlackRatio ${r.toFixed(3)}`);
  expect(r).toBeGreaterThan(T.projectionNonBlackMin);
  // Switching the convention is uniforms only: no new program.
  const programs = await page.evaluate(() => {
    const p = window.__game.projection, before = p.programs();
    p.proj.setConvention({ cubeRot: [0, 1, 0, -1, 0, 0, 0, 0, 1], mirrorX: false, invertQuat: false });
    p.render();
    return [before, p.programs()];
  });
  expect(programs[1]).toBe(programs[0]);
});

// The full search (96 candidates × 5 sweeps × 4 yaws, ~70 s in SwiftShader). It must reproduce the scores recorded in
// calibration.json; P33_WRITE=1 records them. The PLAN acceptance (winner >= ssimMin and >= ssimGapMin above the
// runner-up) is evaluated and reported in `projection.passed`; while it fails, P3.3 stays blocked and the runtime
// uses Matterport's convention from showcase.js (candidate 0).
test('P3.3 @desktop @slow projection convention search (SSIM vs meshtex)', async ({ page }) => {
  const cal = JSON.parse(fs.readFileSync(calFile, 'utf8'));
  const { w, h, yaws, fov, res } = CONFIG.calibration;
  await page.goto(`/?freeze=1&mode=projection&sweep=${cal.sweepIndices[0]}&w=${w}&h=${h}`);
  await page.evaluate(() => window.__game.ready);
  const r = await page.evaluate((o) => window.__game.projection.calibrate(o), { sweepIndices: cal.sweepIndices, yaws, w, h, fov, res });
  const [win, runner] = r.scored;
  const mp = r.scored.find((c) => c.index === 0);
  console.log(`P3.3 search: ${r.scored.length} candidates × ${r.views.length} views in ${r.ms} ms`);
  for (const c of r.scored.slice(0, 5)) console.log(`  #${c.index} rot ${c.rot} mirrorX ${c.mirrorX} invertQuat ${c.invertQuat}: SSIM ${c.ssim.toFixed(4)}`);
  console.log(`P3.3 winner ${win.ssim.toFixed(4)}, runner-up ${runner.ssim.toFixed(4)}, gap ${(win.ssim - runner.ssim).toFixed(4)}; ` +
    `Matterport convention #0 ${mp.ssim.toFixed(4)} (rank ${r.scored.indexOf(mp) + 1}/${r.scored.length})`);

  fs.mkdirSync(outDir, { recursive: true });
  for (const v of r.views) {
    const png = new PNG({ width: w * 2, height: h });
    const a = Buffer.from(v.meshtex, 'base64'), b = Buffer.from(v.projection, 'base64');
    for (let y = 0; y < h; y++) {
      const src = (h - 1 - y) * w * 4; // render targets read back bottom-up
      a.copy(png.data, y * w * 8, src, src + w * 4);
      b.copy(png.data, y * w * 8 + w * 4, src, src + w * 4);
    }
    fs.writeFileSync(path.join(outDir, `sweep${v.sweep}-yaw${v.yaw}.png`), PNG.sync.write(png));
  }

  const pick = (c) => ({ index: c.index, rot: c.rot, mirrorX: c.mirrorX, invertQuat: c.invertQuat, ssim: r3(c.ssim) });
  const passed = win.ssim >= T.ssimMin && win.ssim - runner.ssim >= T.ssimGapMin;
  const projection = { passed, winner: { ...pick(win), cubeRot: win.cubeRot }, runnerUp: pick(runner), matterport: { ...pick(mp), rank: r.scored.indexOf(mp) + 1 } };
  if (process.env.P33_WRITE) fs.writeFileSync(calFile, JSON.stringify({ ...cal, projection }, null, 2) + '\n');
  else {
    expect(cal.projection, 'calibration.json has no projection section (run with P33_WRITE=1)').toBeTruthy();
    expect(projection.passed).toBe(cal.projection.passed);
    expect(projection.winner.index).toBe(cal.projection.winner.index);
    expect(Math.abs(projection.winner.ssim - cal.projection.winner.ssim)).toBeLessThan(0.005);
    expect(Math.abs(projection.runnerUp.ssim - cal.projection.runnerUp.ssim)).toBeLessThan(0.005);
  }
});
