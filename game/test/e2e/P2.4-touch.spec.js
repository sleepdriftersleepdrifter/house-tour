// P2.4: joystick + drag-to-look on touch devices.
import { test, expect } from '@playwright/test';
import { touch } from './helpers.js';

const start = async (page) => {
  await page.goto('/');
  await page.evaluate(() => window.__game.ready);
  await page.locator('#start-overlay').tap();
  await expect(page.locator('#start-overlay')).toHaveCount(0);
};
const joy = (page) => page.evaluate(() => {
  const r = document.querySelector('#joystick').getBoundingClientRect();
  return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, bottom: r.bottom, vw: innerWidth, vh: innerHeight };
});
const state = (page) => page.evaluate(() => window.__game.getPlayer());
const frames = (page) => page.evaluate(() => window.__game.stats().frame);

test('P2.4 @mobile joystick is bottom-centre', async ({ page }, info) => {
  await start(page);
  const j = await joy(page);
  expect(Math.abs(j.cx - j.vw / 2)).toBeLessThanOrEqual(2);
  expect(j.vh - j.bottom).toBeGreaterThanOrEqual(16);
  const name = j.vw > j.vh ? 'landscape' : 'portrait';
  await page.screenshot({ path: `test-results/mobile/p2.4-${name}.png` });
});

test('P2.4 @mobile joystick speed: rim runs 3.2, half walks 1.6', async ({ page }) => {
  test.setTimeout(120000);
  await start(page);
  const j = await joy(page);
  const measure = async (dy) => {
    // Open floor with a clear run toward -Z (same spot as CONFIG.player.startPos).
    await page.evaluate(() => window.__game.setCamera({ pos: [0.06, 1.33, 3.52], yaw: 0, pitch: 0 }));
    await touch(page, 'start', [{ id: 1, x: j.cx, y: j.cy }]);
    await touch(page, 'move', [{ id: 1, x: j.cx, y: j.cy - dy }]);
    // Ramp-up: wait >= 0.5 s, then until the speed is steady (software GL is slow; the controller caps dt).
    await page.waitForTimeout(500);
    let prev = -1, v = 0;
    await expect.poll(async () => {
      const w = (await state(page)).velocity; v = Math.hypot(w[0], w[2]);
      const ok = Math.abs(v - prev) < 0.02 && v > 0.1; prev = v; return ok;
    }, { timeout: 40000, intervals: [400] }).toBe(true);
    await touch(page, 'end', [{ id: 1 }]);
    return v; // steady-state speed, m/s
  };
  const run = await measure(60);
  expect(Math.abs(run - 3.2)).toBeLessThanOrEqual(0.2);
  const walk = await measure(30);
  expect(Math.abs(walk - 1.6)).toBeLessThanOrEqual(0.2);
});

test('P2.4 @mobile drag 200px outside joystick turns 50°, two touches work together, no scroll/zoom', async ({ page }) => {
  await start(page);
  const j = await joy(page);
  const y0 = (await state(page)).yaw, p0 = (await state(page)).pos;
  await touch(page, 'start', [{ id: 1, x: j.cx, y: j.cy }]);
  await touch(page, 'move', [{ id: 1, x: j.cx, y: j.cy - 40 }]);
  const lx = 40, ly = 150;
  await touch(page, 'start', [{ id: 1, x: j.cx, y: j.cy - 40 }, { id: 2, x: lx, y: ly }]);
  for (let i = 1; i <= 10; i++) {
    await touch(page, 'move', [{ id: 1, x: j.cx, y: j.cy - 40 }, { id: 2, x: lx + i * 20, y: ly }]);
    await page.waitForTimeout(50);
  }
  await page.waitForTimeout(500);
  const s = await state(page);
  await touch(page, 'end', []);
  const dyaw = Math.abs(s.yaw - y0);
  const d = dyaw > 180 ? 360 - dyaw : dyaw;
  expect(Math.abs(d - 50)).toBeLessThanOrEqual(5);
  expect(Math.hypot(s.pos[0] - p0[0], s.pos[2] - p0[2])).toBeGreaterThan(0.1);
  const vp = await page.evaluate(() => ({ y: window.scrollY, z: visualViewport.scale }));
  expect(vp).toEqual({ y: 0, z: 1 });
});

test('P2.4 @desktop no joystick on desktop', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.__game.ready);
  await expect(page.locator('#joystick')).toHaveCount(0);
});
