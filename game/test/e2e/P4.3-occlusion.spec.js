// P4.3: depth cubes stop a sweep's photo from being painted through walls. Test scene = doorways picked from the data:
// neighbouring sweeps on the same floor but in different rooms (sweeps.json `room`), 1.2–3.5 m apart. The camera stands
// halfway between the two and looks from A toward B; the selector (P4.2) picks the N sweeps, as the game will.
// Measured: mean SSIM against the plain mesh texture (mode=meshtex) with occlusion on vs off (P4.1 behaviour), and the
// same with the RGBA8-packed depth path (?depthFormat=rgba8).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ssim } from './helpers.js';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds['P4.3'];
const here = path.dirname(fileURLToPath(import.meta.url));
const { sweeps } = JSON.parse(fs.readFileSync(path.resolve(here, '../../public/data/sweeps.json'), 'utf8'));
const W = 640, H = 480, clip = { x: 0, y: 0, width: W, height: H };
const PAIR_M = [1.2, 3.5];

/** The doorway positions: first T.positions pairs by sweep index, no sweep used twice. */
function doorways() {
  const by = new Map(sweeps.map((s) => [s.i, s]));
  const used = new Set(), out = [];
  for (const a of sweeps) for (const j of a.neighbors) {
    const b = by.get(j);
    if (!b || j <= a.i || used.has(a.i) || used.has(j) || out.length >= T.positions) continue;
    if (a.floorIndex !== b.floorIndex || a.room === b.room) continue;
    const d = Math.hypot(...a.pos.map((v, k) => v - b.pos[k]));
    if (d < PAIR_M[0] || d > PAIR_M[1]) continue;
    used.add(a.i); used.add(j);
    const pos = a.pos.map((v, k) => (v + b.pos[k]) / 2);
    const yaw = Math.atan2(-(b.pos[0] - a.pos[0]), -(b.pos[2] - a.pos[2])) * 180 / Math.PI; // camera looks down -Z
    out.push({ a: a.i, b: j, pos, yaw });
  }
  return out;
}

test.describe.configure({ timeout: 600000 });

test('P4.3 @desktop @slow occlusion removes far-room photos at doorways (SSIM vs meshtex)', async ({ page }, info) => {
  const dir = `test-results/${info.project.name}`;
  const spots = doorways();
  expect(spots.length).toBe(T.positions);
  const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

  // Float depth path: occlusion on, off, and the mesh texture, all from one page.
  await page.goto(`/?freeze=1&mode=projection&sweep=${spots[0].a}&w=${W}&h=${H}`);
  await page.evaluate(() => window.__game.ready);
  expect((await page.evaluate(() => window.__game.projection.depthStats())).format).toBe('float');
  const shots = [];
  for (const [n, s] of spots.entries()) {
    const ids = await page.evaluate(([p, yaw]) => window.__game.projection.showAt(p, { yaw }), [s.pos, s.yaw]);
    const on = await page.screenshot({ clip, path: n < 2 ? `${dir}/p43-on-${s.a}-${s.b}.png` : undefined });
    await page.evaluate(() => window.__game.projection.setOcclusion(false));
    const off = await page.screenshot({ clip, path: n < 2 ? `${dir}/p43-off-${s.a}-${s.b}.png` : undefined });
    await page.evaluate(() => { window.__game.projection.setMeshtex(true); window.__game.projection.render(); });
    const mesh = await page.screenshot({ clip, path: n < 2 ? `${dir}/p43-meshtex-${s.a}-${s.b}.png` : undefined });
    await page.evaluate(() => { const p = window.__game.projection; p.setMeshtex(false); p.setOcclusion(true); });
    shots.push({ ...s, ids, on, off, mesh });
  }

  // Packed RGBA8 depth path.
  await page.goto(`/?freeze=1&mode=projection&sweep=${spots[0].a}&w=${W}&h=${H}&depthFormat=rgba8`);
  await page.evaluate(() => window.__game.ready);
  expect((await page.evaluate(() => window.__game.projection.depthStats())).format).toBe('rgba8');
  for (const s of shots) {
    await page.evaluate(([p, yaw]) => window.__game.projection.showAt(p, { yaw }), [s.pos, s.yaw]);
    s.rgba8 = await page.screenshot({ clip });
  }

  const on = [], off = [], rgba8 = [];
  for (const s of shots) {
    on.push(ssim(s.on, s.mesh)); off.push(ssim(s.off, s.mesh)); rgba8.push(ssim(s.rgba8, s.mesh));
    console.log(`P4.3 ${s.a}->${s.b} active [${s.ids}]: off ${off.at(-1).toFixed(4)} on ${on.at(-1).toFixed(4)} rgba8 ${rgba8.at(-1).toFixed(4)}`);
  }
  console.log(`P4.3 mean SSIM vs meshtex: off ${mean(off).toFixed(4)}, on ${mean(on).toFixed(4)} (gain ${(mean(on) - mean(off)).toFixed(4)}), rgba8 ${mean(rgba8).toFixed(4)}`);
  expect(mean(on) - mean(off)).toBeGreaterThanOrEqual(T.ssimGainMin);
  expect(Math.abs(mean(rgba8) - mean(on))).toBeLessThanOrEqual(T.rgba8SsimTol);
});
