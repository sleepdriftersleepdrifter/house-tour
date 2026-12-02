// O6: one material + offline chunks. At O1's 3 poses (mode=projection, the same 320×180 view as O1-perf), the draw calls
// must be <= 25 % of the O1 baseline (81 / 21 / 169) and the program count must not grow (O1: 3 = projection + depth +
// the meshtex material compiled at load). Draw calls and programs are deterministic, so they are gated even under software GL.
import { test, expect } from '@playwright/test';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds.O6;

test.describe.configure({ timeout: 180000 });

/** @desktop: the poses are measured at O1's fixed desktop render size. */
test('O6 draw calls per pose <= 25 % of O1, programs do not grow @desktop', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?mode=projection&w=320&h=180');
  await page.evaluate(() => window.__game.ready);
  await page.waitForFunction(() => window.__game.projection);
  const got = {};
  for (const [name, i] of Object.entries(thresholds.O1.poses)) {
    await page.evaluate((s) => window.__game.teleportToSweep(s), i);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    got[name] = await page.evaluate(() => { const s = window.__game.stats(); return { calls: s.calls, triangles: s.triangles, programs: s.programs, textures: s.textures }; });
  }
  console.log('O6 draws: ' + JSON.stringify(got));
  expect(errors).toEqual([]);
  for (const [name, s] of Object.entries(got)) {
    expect(s.calls, `draw calls at ${name}`).toBeGreaterThan(0);
    expect(s.calls, `draw calls at ${name}`).toBeLessThanOrEqual(T.callsMax[name]);
    expect(s.programs, `programs at ${name}`).toBeLessThanOrEqual(T.programsMax);
  }
});
