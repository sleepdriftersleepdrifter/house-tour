// P2.1: keyboard moves the camera.
import { test, expect } from '@playwright/test';

test('P2.1 @desktop WASD changes camera position, Shift runs faster', async ({ page }) => {
  await page.goto('/?mode=meshtex'); // input test: the render mode doesn't matter, and meshtex keeps frames fast under software GL
  await page.evaluate(() => window.__game.ready);
  const pos = () => page.evaluate(() => window.__game.getPlayer().pos);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
  // Hold W for at least 1.2 s AND at least 12 rendered frames: software GL on a loaded CI runner can render
  // only a couple of frames per second, and the controller caps dt, so a pure wall-clock window is flaky.
  const hold = async () => {
    const f0 = await page.evaluate(() => window.__game.stats().frame);
    const t0 = Date.now();
    await page.keyboard.down('KeyW');
    await expect.poll(async () => (await page.evaluate(() => window.__game.stats().frame)) - f0 >= 12 && Date.now() - t0 >= 1200,
      { timeout: 30000, intervals: [100] }).toBe(true);
    await page.keyboard.up('KeyW');
  };
  const p0 = await pos();
  await hold();
  const p1 = await pos();
  expect(dist(p0, p1)).toBeGreaterThan(0.1);
  await page.keyboard.down('Shift');
  await hold();
  await page.keyboard.up('Shift');
  const p2 = await pos();
  expect(dist(p1, p2)).toBeGreaterThan(dist(p0, p1));
});
