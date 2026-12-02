// P2.4: joystick + drag-to-look on touch devices.
import { test, expect } from '@playwright/test';
import { touch, WALK_ENGINES } from './helpers.js';

const start = async (page, walk) => {
  await page.goto(`/?mode=meshtex&walk=${walk}`); // input test: the render mode doesn't matter
  await page.evaluate(() => window.__game.ready);
  expect((await page.evaluate(() => window.__game.getPlayer())).engine).toBe(walk);
  await page.locator('#start-overlay').tap();
  await expect(page.locator('#start-overlay')).toHaveCount(0);
};
const joy = (page) => page.evaluate(() => {
  const r = document.querySelector('#joystick').getBoundingClientRect();
  return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, bottom: r.bottom, vw: innerWidth, vh: innerHeight };
});
const state = (page) => page.evaluate(() => window.__game.getPlayer());
const frames = (page) => page.evaluate(() => window.__game.stats().frame);

for (const walk of WALK_ENGINES) {
  test(`P2.4 @mobile joystick is bottom-centre [${walk}]`, async ({ page }, info) => {
    await start(page, walk);
    const j = await joy(page);
    expect(Math.abs(j.cx - j.vw / 2)).toBeLessThanOrEqual(2);
    expect(j.vh - j.bottom).toBeGreaterThanOrEqual(16);
    const name = j.vw > j.vh ? 'landscape' : 'portrait';
    await page.screenshot({ path: `test-results/mobile/p2.4-${name}-${walk}.png` });
  });

  test(`P2.4 @mobile @portrait joystick speed: rim runs 3.2, half walks 1.6 [${walk}]`, async ({ page }) => {
    test.setTimeout(180000);
    await start(page, walk);
    const j = await joy(page);
    const measure = async (dy, target) => {
      // Open floor with a clear run toward -Z (same spot as CONFIG.player.startPos).
      await page.evaluate(() => window.__game.setCamera({ pos: [0.06, 1.33, 3.52], yaw: 0, pitch: 0 }));
      await touch(page, 'start', [{ id: 1, x: j.cx, y: j.cy }]);
      await touch(page, 'move', [{ id: 1, x: j.cx, y: j.cy - dy }]);
      // Ramp-up: >= 0.5 s, then wait for the speed to settle at the target for 3 consecutive samples, each with new
      // frames in between (software GL is slow; the controller caps dt, so wall-clock timing alone is unreliable).
      await page.waitForTimeout(500);
      let v = 0, good = 0, lastFrame = await frames(page);
      await expect.poll(async () => {
        const f = await frames(page);
        if (f === lastFrame) return false;
        lastFrame = f;
        const w = (await state(page)).velocity; v = Math.hypot(w[0], w[2]);
        good = Math.abs(v - target) <= 0.2 ? good + 1 : 0;
        return good >= 3;
      }, { timeout: 60000, intervals: [200] }).toBe(true);
      await touch(page, 'end', [{ id: 1 }]);
      return v; // steady-state speed, m/s
    };
    const run = await measure(60, 3.2);
    expect(Math.abs(run - 3.2)).toBeLessThanOrEqual(0.2);
    const walked = await measure(30, 1.6);
    expect(Math.abs(walked - 1.6)).toBeLessThanOrEqual(0.2);
  });

  test(`P2.4 @mobile drag 200px outside joystick turns 50°, two touches work together, no scroll/zoom [${walk}]`, async ({ page }) => {
    test.setTimeout(90000);
    await start(page, walk);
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
    const turned = async () => {
      const dyaw = Math.abs((await state(page)).yaw - y0);
      return dyaw > 180 ? 360 - dyaw : dyaw;
    };
    // Frames are slow in software GL: wait until the controller has applied the queued look deltas.
    await expect.poll(async () => Math.abs((await turned()) - 50), { timeout: 30000, intervals: [200] }).toBeLessThanOrEqual(5);
    // The joystick (held the whole time) moved the player in the same window.
    await expect.poll(async () => { const q = (await state(page)).pos; return Math.hypot(q[0] - p0[0], q[2] - p0[2]); },
      { timeout: 30000, intervals: [200] }).toBeGreaterThan(0.1);
    await touch(page, 'end', []);
    const vp = await page.evaluate(() => ({ y: window.scrollY, z: visualViewport.scale }));
    expect(vp).toEqual({ y: 0, z: 1 });
  });

  test(`P2.4 @desktop no joystick on desktop [${walk}]`, async ({ page }) => {
    await page.goto(`/?mode=meshtex&walk=${walk}`); // input test: the render mode doesn't matter
    await page.evaluate(() => window.__game.ready);
    await expect(page.locator('#joystick')).toHaveCount(0);
  });
}
