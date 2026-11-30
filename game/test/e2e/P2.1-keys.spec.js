// P2.1: keyboard moves the camera.
import { test, expect } from '@playwright/test';

test('P2.1 @desktop WASD changes camera position, Shift runs faster', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.__game.ready);
  const pos = () => page.evaluate(() => window.__game.getPlayer().pos);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
  const p0 = await pos();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1200);
  await page.keyboard.up('KeyW');
  const p1 = await pos();
  expect(dist(p0, p1)).toBeGreaterThan(0.1);
  await page.keyboard.down('Shift');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1200);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('Shift');
  const p2 = await pos();
  expect(dist(p1, p2)).toBeGreaterThan(dist(p0, p1));
});
