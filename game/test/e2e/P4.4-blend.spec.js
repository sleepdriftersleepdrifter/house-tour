// P4.4: multi-sweep blending + mesh-texture fallback. A scripted walk through 3 sweeps (picked from the data: the first
// near-straight chain of same-floor neighbours, legs 1.5–3.5 m, ending in another room than it starts) lasts
// T.seconds of virtual time, sampled at T.fps. Each frame re-runs the selector, waits for tile loads and advances the
// blender's fades by 1/fps. Measured per frame f:
//  - pop: mean absolute luma delta between frame f-1's blend and frame f's blend, both rendered at frame f's pose
//    (walkMove, then walkBlend): the change blending alone makes from one frame to the next (popping).
//  - excess: the plain consecutive-frame delta minus the same walk's delta with the mesh texture (mode=meshtex material).
//    Walking itself moves ~20–40/255 per frame here (parallax of door frames at ~8 cm/frame, measured on the mesh
//    texture), so the raw delta can't meet the card's 12/255 for any renderer; blending may add at most that on top.
//    The pop limit is tightened to T.popDeltaMax: equal weights without fades (the P4.3 setup) measured 8.6/255 here.
//  - black: ratio of pure-black pixels (holes no sweep and no mesh texture covers).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds['P4.4'];
const here = path.dirname(fileURLToPath(import.meta.url));
const { sweeps } = JSON.parse(fs.readFileSync(path.resolve(here, '../../public/data/sweeps.json'), 'utf8'));
const W = 640, H = 480, clip = { x: 0, y: 0, width: W, height: H };
const LEG_M = [1.5, 3.5], STRAIGHT_COS = 0.7;

function walkPath() {
  const by = new Map(sweeps.map((s) => [s.i, s]));
  const d = (a, b) => Math.hypot(...a.pos.map((v, k) => v - b.pos[k]));
  const ok = (a, b) => b && b.floorIndex === a.floorIndex && d(a, b) >= LEG_M[0] && d(a, b) <= LEG_M[1];
  for (const a of sweeps) for (const j of a.neighbors) {
    const b = by.get(j);
    if (!ok(a, b)) continue;
    for (const k of b.neighbors) {
      const c = by.get(k);
      if (k === a.i || !ok(b, c) || c.room === a.room) continue;
      const u = [b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]], v = [c.pos[0] - b.pos[0], c.pos[2] - b.pos[2]];
      if ((u[0] * v[0] + u[1] * v[1]) / Math.hypot(...u) / Math.hypot(...v) >= STRAIGHT_COS) return [a.i, j, k];
    }
  }
  return null;
}

const delta = (a, b) => { let s = 0; for (let p = 0; p < a.length; p++) s += Math.abs(a[p] - b[p]); return s / a.length; };

/** Luma per pixel (0–255) and the pure-black ratio of a screenshot. */
function analyse(buf) {
  const { data } = PNG.sync.read(buf);
  const luma = new Float32Array(data.length / 4);
  let black = 0;
  for (let p = 0, i = 0; i < data.length; i += 4, p++) {
    luma[p] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0) black++;
  }
  return { luma, black: black / luma.length };
}

test.describe.configure({ timeout: 600000 });

test('P4.4 @desktop @slow scripted 3-sweep walk: no popping, no black holes', async ({ page }, info) => {
  const dir = `test-results/${info.project.name}`;
  const ids = walkPath();
  expect(ids).not.toBeNull();
  await page.goto(`/?freeze=1&mode=projection&sweep=${ids[0]}&w=${W}&h=${H}`);
  await page.evaluate(() => window.__game.ready);
  const frames = Math.round(T.seconds * T.fps);
  const shoot = (name) => page.screenshot({ clip, path: name ? `${dir}/${name}.png` : undefined }).then(analyse);
  const keep = (f) => f === 0 || f === frames || f === Math.round(frames / 2);

  // Pass 1: the mesh texture along the same walk (motion-only baseline).
  await page.evaluate((p) => { const g = window.__game.projection; g.setMeshtex(true); return g.startWalk(p); }, ids);
  const base = [];
  let prev = await shoot();
  for (let f = 1; f <= frames; f++) {
    await page.evaluate(([t, dt]) => window.__game.projection.walkFrame(t, dt), [f / frames, 1 / T.fps]);
    const cur = await shoot();
    base[f] = delta(cur.luma, prev.luma);
    prev = cur;
  }

  // Pass 2: blended projection.
  await page.evaluate((p) => { const g = window.__game.projection; g.setMeshtex(false); return g.startWalk(p); }, ids);
  prev = await shoot('p44-walk-00');
  const worst = { pop: [0, -1], excess: [0, -1], raw: [0, -1], black: [prev.black, 0] };
  const bump = (k, v, f) => { if (v > worst[k][0]) worst[k] = [v, f]; };
  const seen = new Set();
  for (let f = 1; f <= frames; f++) {
    await page.evaluate((t) => window.__game.projection.walkMove(t), f / frames);
    const before = await shoot();
    const st = await page.evaluate((dt) => window.__game.projection.walkBlend(dt), 1 / T.fps);
    st.slots.forEach((s) => s.id !== null && seen.add(s.id));
    const cur = await shoot(keep(f) ? `p44-walk-${String(f).padStart(2, '0')}` : undefined);
    const raw = delta(cur.luma, prev.luma);
    bump('pop', delta(cur.luma, before.luma), f);
    bump('raw', raw, f);
    bump('excess', raw - base[f], f);
    bump('black', cur.black, f);
    prev = cur;
  }
  const fmt = (k, scale = 1, unit = '/255') => `${(worst[k][0] * scale).toFixed(3)}${unit} (frame ${worst[k][1]})`;
  console.log(`P4.4 walk ${ids.join('->')}, ${frames + 1} frames, sweeps blended [${[...seen].sort((a, b) => a - b)}]: ` +
    `max pop ${fmt('pop')}, max raw ${fmt('raw')}, max excess over meshtex ${fmt('excess')}, ` +
    `meshtex max ${Math.max(...base.filter(Number.isFinite)).toFixed(2)}/255, max black ${fmt('black', 100, '%')}`);
  expect(seen.size).toBeGreaterThan(T.minSweepsBlended - 1);
  expect(worst.pop[0]).toBeLessThanOrEqual(T.popDeltaMax);
  expect(worst.excess[0]).toBeLessThanOrEqual(T.excessDeltaMax);
  expect(worst.black[0]).toBeLessThanOrEqual(T.blackRatioMax);
});
