// P4.1: the production projection material is exact at the sweep centre. From each of the 5 calibration sweeps (P3.3),
// mode=projection (mesh + material) vs mode=skybox (the raw panorama as three's background, same pose): SSIM >= ssimMin.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ssim } from './helpers.js';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds['P4.1'];
const here = path.dirname(fileURLToPath(import.meta.url));
const { sweepIndices } = JSON.parse(fs.readFileSync(path.resolve(here, '../../public/data/calibration.json'), 'utf8'));
const YAWS = [0, 180];
const W = 640, H = 480, clip = { x: 0, y: 0, width: W, height: H };

test.describe.configure({ timeout: 300000 });

test('P4.1 @desktop projection matches the raw panorama at each calibration sweep (SSIM)', async ({ page }, info) => {
  const dir = `test-results/${info.project.name}`;
  // Projection: one page session, sweeps switched through the debug hook (uniforms only).
  await page.goto(`/?freeze=1&mode=projection&sweep=${sweepIndices[0]}&w=${W}&h=${H}`);
  await page.evaluate(() => window.__game.ready);
  const programs = await page.evaluate(() => window.__game.projection.programs());
  const proj = {};
  for (const si of sweepIndices) for (const yaw of YAWS) {
    await page.evaluate(([i, y]) => window.__game.projection.showSweep(i, { yaw: y, pitch: 0 }), [si, yaw]);
    proj[`${si}:${yaw}`] = await page.screenshot({ clip, path: `${dir}/p4-projection-sweep${si}-yaw${yaw}.png` });
  }
  // Switching sweeps never compiles a new program.
  expect(await page.evaluate(() => window.__game.projection.programs())).toBe(programs);

  const scores = [];
  for (const si of sweepIndices) for (const yaw of YAWS) {
    await page.goto(`/?freeze=1&mode=skybox&sweep=${si}&w=${W}&h=${H}&yaw=${yaw}&pitch=0`);
    await page.evaluate(() => window.__game.ready);
    const sky = await page.screenshot({ clip, path: `${dir}/p4-skybox-sweep${si}-yaw${yaw}.png` });
    const s = ssim(proj[`${si}:${yaw}`], sky);
    scores.push(s);
    console.log(`P4.1 sweep ${si} yaw ${yaw}: SSIM ${s.toFixed(4)}`);
  }
  console.log(`P4.1 min SSIM ${Math.min(...scores).toFixed(4)}, mean ${(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(4)}`);
  for (const s of scores) expect(s).toBeGreaterThanOrEqual(T.ssimMin);
});
