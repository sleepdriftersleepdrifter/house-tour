// P2.3: spawn at the start sweep (CONFIG.player.startSweep = 127, yaw -81), recover from a fall below the floor within 1 s, R returns to the nearest sweep.
import { test, expect } from '@playwright/test';

test.describe.configure({ timeout: 120000 });

test(`P2.3 @desktop spawn, fall recovery and R key`, async ({ page }, info) => {
  await page.goto(`/?mode=meshtex`); // physics test: meshtex keeps frames fast under software GL, so the 1 s recovery is timed on the guard
  await page.evaluate(() => window.__game.ready);
  const player = () => page.evaluate(() => window.__game.getPlayer());
  expect((await player()).engine).toBe('walkmap');
  const sweeps = (await (await page.request.get('/data/spawns.json')).json()).sweeps;
  const s0 = { ...sweeps.find((s) => s.i === 127), yawDeg: -81 }; // CONFIG.player.startSweep / startYawDeg

  // Spawn: at the start sweep, facing the start yaw.
  const p0 = await player();
  console.log(`P2.3 spawn: pos ${p0.pos.map((v) => v.toFixed(2))}, yaw ${p0.yaw.toFixed(1)} (start yaw ${s0.yawDeg})`);
  expect(Math.hypot(p0.pos[0] - s0.floor[0], p0.pos[2] - s0.floor[2])).toBeLessThan(0.3);
  expect(Math.abs(((p0.yaw - s0.yawDeg + 540) % 360) - 180)).toBeLessThan(1);

  // Fall guard: teleport 10 m below the floor; must be back on a floor within 1 s.
  const floorY = Math.min(...sweeps.map((s) => s.floor[1]));
  const t0 = Date.now();
  await page.evaluate((y) => window.__game.setCamera({ pos: [0.5, y, 0.5] }), floorY - 10);
  await expect.poll(async () => (await player()).pos[1], { timeout: 1000, intervals: [50] }).toBeGreaterThan(floorY - 1);
  console.log(`P2.3 fall recovery took ${Date.now() - t0} ms`);
  await expect.poll(async () => (await player()).onGround, { timeout: 20000 }).toBe(true);

  // R: move away (still on the floor), press R, end up at the nearest sweep.
  const s = sweeps[60];
  await page.evaluate((p) => window.__game.setCamera({ pos: [p[0] + 0.5, p[1] + 0.2, p[2]] }), s.pos);
  await expect.poll(async () => (await player()).onGround, { timeout: 20000 }).toBe(true);
  await page.keyboard.press('KeyR');
  await expect.poll(async () => {
    const p = await player();
    return Math.hypot(p.pos[0] - s.floor[0], p.pos[2] - s.floor[2]);
  }, { timeout: 3000 }).toBeLessThan(0.6);
  await page.screenshot({ path: `test-results/${info.project.name}/p2.3-after-r.png` });
});
