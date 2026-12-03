// P2.1: keyboard moves the camera.
import { test, expect } from '@playwright/test';

test('P2.1 @desktop WASD changes camera position, Shift runs faster', async ({ page }) => {
  await page.goto('/?mode=meshtex'); // input test: the render mode doesn't matter, and meshtex keeps frames fast under software GL
  await page.evaluate(() => window.__game.ready);
  const pos = () => page.evaluate(() => window.__game.getPlayer().pos);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
  // Hold W for at least 1.2 s AND at least 12 rendered frames: software GL on a loaded CI runner can render
  // only a couple of frames per second, and the controller caps dt, so a pure wall-clock window is flaky.
  // Both legs start from the same pose and last ~0.6 s: the spawn faces a wall ~2.1 m away, which a 1.2 s run reaches
  // once frames are fast (O9), and then the run leg would measure the wall, not the speed.
  const hold = async () => {
    const f0 = await page.evaluate(() => window.__game.stats().frame);
    const t0 = Date.now();
    await page.keyboard.down('KeyW');
    await expect.poll(async () => (await page.evaluate(() => window.__game.stats().frame)) - f0 >= 12 && Date.now() - t0 >= 600,
      { timeout: 30000, intervals: [100] }).toBe(true);
    await page.keyboard.up('KeyW');
  };
  const start = await page.evaluate(() => window.__game.getPlayer());
  const p0 = start.pos;
  await hold();
  const p1 = await pos();
  expect(dist(p0, p1)).toBeGreaterThan(0.1);
  await page.evaluate((s) => window.__game.setCamera({ pos: s.pos, yaw: s.yaw, pitch: s.pitch }), start);
  await page.keyboard.down('Shift');
  await hold();
  await page.keyboard.up('Shift');
  const p2 = await pos();
  expect(dist(p0, p2)).toBeGreaterThan(dist(p0, p1));
});
