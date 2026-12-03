// O7: depth pre-pass + overdraw metric. At O1's 3 poses (mode=projection, the same 320×180 view as O1-perf/O6-draws) the
// debug overdraw counter reports the main pass's shaded fragments / covered pixels without the pre-pass (before) and with
// it (after). The after value is gated (<= overdrawMax); it is deterministic (fragments passing the depth test in a fixed
// draw order), so it holds under software GL. The pre-pass doubles the house draws (depth-only + EQUAL), so the O6
// draw-call gates still apply, and it must not compile a program of its own. Separately, in freeze mode, the frame with
// the pre-pass is pixel-compared with the frame without it at the same poses: EQUAL must not z-fight.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { PNG } from 'pngjs';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds.O7;

test.describe.configure({ timeout: 240000 });

const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** @desktop: the poses are measured at O1's fixed desktop render size. */
test('O7 main-pass overdraw <= overdrawMax with the depth pre-pass @desktop', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // adaptive=0 (O9): the adaptive render scale starts lean, without the pre-pass; this test is about the pre-pass itself.
  await page.goto('/?mode=projection&w=320&h=180&adaptive=0');
  await page.evaluate(() => window.__game.ready);
  await page.waitForFunction(() => window.__game.projection);
  expect(await page.evaluate(() => window.__game.projection.prepassActive())).toBe(true);
  const got = {};
  // Frame stats first: the counter's own debug programs (count material, depth material for a render target) come after.
  for (const [name, i] of Object.entries(thresholds.O1.poses)) {
    await page.evaluate((s) => window.__game.teleportToSweep(s), i);
    await frames(page);
    got[name] = await page.evaluate(() => { const s = window.__game.stats(); return { calls: s.calls, programs: s.programs }; });
  }
  for (const [name, i] of Object.entries(thresholds.O1.poses)) {
    await page.evaluate((s) => window.__game.teleportToSweep(s), i);
    await frames(page);
    Object.assign(got[name], await page.evaluate(() => {
      const p = window.__game.projection;
      const before = p.overdraw({ prepass: false }), after = p.overdraw({ prepass: true }), again = p.overdraw({ prepass: true });
      return { before, after, deterministic: again.fragments === after.fragments };
    }));
  }
  const report = Object.fromEntries(Object.entries(got).map(([k, v]) => [k, {
    calls: v.calls, programs: v.programs, before: +v.before.overdraw.toFixed(4), after: +v.after.overdraw.toFixed(4),
    covered: v.after.covered, pixels: v.after.pixels, fragmentsBefore: v.before.fragments, fragmentsAfter: v.after.fragments,
  }]));
  console.log('O7 overdraw: ' + JSON.stringify(report));
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync('test-results/overdraw.json', JSON.stringify(report, null, 2) + '\n');
  expect(errors).toEqual([]);
  for (const [name, v] of Object.entries(got)) {
    expect(v.deterministic, `counter repeats at ${name}`).toBe(true);
    expect(v.after.prepass, `pre-pass used at ${name}`).toBe(true);
    expect(v.after.covered, `covered pixels at ${name}`).toBe(v.before.covered); // same coverage, fewer shaded fragments
    expect(v.after.covered, `covered pixels at ${name}`).toBeGreaterThan(0);
    expect(v.after.overdraw, `overdraw at ${name}`).toBeLessThanOrEqual(T.overdrawMax);
    expect(v.calls, `draw calls at ${name}`).toBeLessThanOrEqual(thresholds.O6.callsMax[name]);
    expect(v.programs, `programs at ${name}`).toBeLessThanOrEqual(thresholds.O6.programsMax);
  }
});

/** @desktop: fixed-size render comparison. */
test('O7 the pre-pass frame equals the frame without it (no z-fighting from EQUAL) @desktop', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const W = 320, H = 240, clip = { x: 0, y: 0, width: W, height: H };
  await page.goto(`/?freeze=1&mode=projection&sweep=0&w=${W}&h=${H}`);
  await page.evaluate(() => window.__game.ready);
  const programs = await page.evaluate(() => window.__game.projection.programs());
  const decode = (b) => PNG.sync.read(b).data;
  for (const i of Object.values(thresholds.O1.poses)) for (const yaw of [0, 120, 240]) {
    await page.evaluate(([s, y]) => window.__game.projection.showSweep(s, { yaw: y, pitch: -10 }), [i, yaw]);
    await page.evaluate(() => window.__game.projection.setPrepass(true));
    const on = decode(await page.screenshot({ clip }));
    await page.evaluate(() => window.__game.projection.setPrepass(false));
    const off = decode(await page.screenshot({ clip }));
    let diff = 0, maxDelta = 0;
    for (let k = 0; k < on.length; k += 4) {
      const d = Math.max(Math.abs(on[k] - off[k]), Math.abs(on[k + 1] - off[k + 1]), Math.abs(on[k + 2] - off[k + 2]));
      if (d > 0) diff++;
      if (d > maxDelta) maxDelta = d;
    }
    console.log(`O7 sweep ${i} yaw ${yaw}: ${diff} differing pixels, max delta ${maxDelta}`);
    expect(diff / (W * H), `differing pixels at sweep ${i} yaw ${yaw}`).toBeLessThanOrEqual(T.imageDiffFracMax);
  }
  await page.evaluate(() => window.__game.projection.setPrepass(true));
  expect(await page.evaluate(() => window.__game.projection.programs()), 'the pre-pass compiles no program').toBe(programs);
  expect(errors).toEqual([]);
});
