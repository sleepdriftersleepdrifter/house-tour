// P2.5: gyro look on touch devices (?gyro=fake feeds synthetic deviceorientation events).
import { test, expect } from '@playwright/test';
import { gyro, touch } from './helpers.js';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds['P2.5'];
test.describe.configure({ timeout: 90000 });
// These tests check angles, not pixels: render at 1x so SwiftShader (software GL) doesn't starve the other CI worker.
test.use({ deviceScaleFactor: 1 });

const open = async (page, query = '?gyro=fake') => {
  await page.goto('/' + (query ? `${query}&` : '?') + 'mode=meshtex'); // angles, not pixels: the render mode doesn't matter
  await page.evaluate(() => window.__game.ready);
  await page.locator('#start-overlay').tap();
  await expect(page.locator('#start-overlay')).toHaveCount(0);
};
const player = (page) => page.evaluate(() => window.__game.getPlayer());
const wrap = (d) => ((d + 540) % 360) - 180;
/** Wait until yaw and pitch stop changing (slerp converged). Samples once per two animation frames: the game
 *  only renders when the view changes, so the render counter can't be used. */
async function settle(page) {
  const tick = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  let prev = await player(page), good = 0;
  await expect.poll(async () => {
    await tick();
    const p = await player(page);
    good = Math.abs(wrap(p.yaw - prev.yaw)) < 0.2 && Math.abs(p.pitch - prev.pitch) < 0.2 ? good + 1 : 0;
    prev = p;
    return good >= 3;
  }, { timeout: 40000, intervals: [100] }).toBe(true);
  return prev;
}
const send = async (page, a, angle = 0) => { await gyro(page, a, angle); return settle(page); };

test('P2.5 @mobile @portrait orientation maths: beta 90 = horizon, beta 135 = up 45°, alpha +90° = yaw +90° (screen angles 0 and 90)', async ({ page }, info) => {
  await open(page); // one page load for all the angle checks
  let p = await send(page, { alpha: 0, beta: 135, gamma: 0 });
  expect(Math.abs(p.pitch - 45)).toBeLessThanOrEqual(T.pitch45TolDeg);
  expect(p.gyroActive).toBe(true);
  p = await send(page, { alpha: 0, beta: 90, gamma: 0 });
  expect(Math.abs(p.pitch)).toBeLessThanOrEqual(T.pitchTolDeg);
  await page.screenshot({ path: `test-results/${info.project.name}/p2.5-gyro-horizon.png` });
  // [screenAngle, beta, gamma] for a phone held upright in that orientation.
  for (const [angle, beta, gamma] of [[0, 90, 0], [90, 0, -90]]) {
    const a = await send(page, { alpha: 0, beta, gamma }, angle);
    const b = await send(page, { alpha: 90, beta, gamma }, angle);
    expect(Math.abs(wrap(b.yaw - a.yaw) - 90), `screenAngle ${angle}`).toBeLessThanOrEqual(T.yawTolDeg);
    expect(Math.abs(b.pitch), `screenAngle ${angle}`).toBeLessThanOrEqual(T.pitchTolDeg);
  }
});

test('P2.5 @mobile @portrait a 200 px drag with the gyro on turns yawOffset, and the next gyro event keeps it', async ({ page }) => {
  await open(page);
  const ev = { alpha: 20, beta: 90, gamma: 0 };
  const before = await send(page, ev);
  const x0 = 40, y0 = 150;
  await touch(page, 'start', [{ id: 1, x: x0, y: y0 }]);
  for (let i = 1; i <= 10; i++) { await touch(page, 'move', [{ id: 1, x: x0 + i * 20, y: y0 }]); await page.waitForTimeout(30); }
  await touch(page, 'end', []);
  // 200 px * 0.25 °/px = 50° to the right (negative yaw).
  await expect.poll(async () => (await player(page)).yawOffset * 180 / Math.PI - before.yawOffset * 180 / Math.PI,
    { timeout: 30000, intervals: [200] }).toBeLessThan(-50 + T.dragYawTolDeg);
  const dragged = await send(page, ev);
  expect(Math.abs(wrap(dragged.yaw - before.yaw) + 50)).toBeLessThanOrEqual(T.dragYawTolDeg);
  const off = dragged.yawOffset;
  await send(page, { alpha: 60, beta: 90, gamma: 0 });
  expect((await player(page)).yawOffset).toBe(off); // sensor events never move the offset
  expect(Math.abs(dragged.pitch)).toBeLessThanOrEqual(T.pitchTolDeg); // drag did not tilt the view
});

test('P2.5 @mobile @portrait gyro off: events do nothing, the view holds, and the choice persists', async ({ page }) => {
  await open(page);
  await send(page, { alpha: 0, beta: 135, gamma: 0 });
  const toggle = page.locator('#gyro-toggle');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.tap();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.waitForTimeout(500); // frames stop when nothing changes, so no settle() here
  const held = await player(page);
  expect(Math.abs(held.pitch - 45)).toBeLessThanOrEqual(T.pitch45TolDeg); // no snap back to the horizon
  expect(held.gyroActive).toBe(false);
  await gyro(page, { alpha: 120, beta: 90, gamma: 0 });
  await page.waitForTimeout(1000);
  const after = await player(page);
  expect(Math.abs(after.pitch - held.pitch)).toBeLessThan(0.5);
  expect(Math.abs(wrap(after.yaw - held.yaw))).toBeLessThan(0.5);
  // Persisted: after a reload the toggle stays off even though events arrive.
  await open(page);
  await gyro(page, { alpha: 0, beta: 135, gamma: 0 });
  await expect(page.locator('#gyro-toggle')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#gyro-toggle')).toBeEnabled();
  expect((await player(page)).gyroActive).toBe(false);
});

test('P2.5 @mobile @portrait no sensor events within 1 s: toast + greyed toggle, drag-to-look still works', async ({ page }, info) => {
  // Real mode, no permission API (Android-style): Chromium emulation sends no non-null orientation events.
  await page.addInitScript(() => { delete DeviceOrientationEvent.requestPermission; });
  await open(page, '');
  await expect(page.locator('#toast')).toContainText('No motion sensor', { timeout: T.noEventMs + 5000 });
  await expect(page.locator('#gyro-toggle')).toBeDisabled();
  await page.screenshot({ path: `test-results/${info.project.name}/p2.5-fallback-toast.png` });
  const y0 = (await player(page)).yaw;
  await touch(page, 'start', [{ id: 1, x: 40, y: 150 }]);
  for (let i = 1; i <= 5; i++) { await touch(page, 'move', [{ id: 1, x: 40 + i * 20, y: 150 }]); await page.waitForTimeout(30); }
  await touch(page, 'end', []);
  await expect.poll(async () => Math.abs(wrap((await player(page)).yaw - y0)), { timeout: 30000, intervals: [200] }).toBeGreaterThan(20);
  // Record the input events around the tap so a failure says which step went missing.
  await page.evaluate(() => {
    window.__ev = [];
    for (const t of ['touchstart', 'touchend', 'touchcancel', 'pointerdown', 'pointerup', 'pointercancel', 'click'])
      addEventListener(t, (e) => window.__ev.push(`${t}:${e.target.id || e.target.tagName}@${Math.round(performance.now())}`), true);
  });
  // CI showed all four touch/pointer events arriving in the same millisecond but no `click` (Chrome dropped a 0 ms tap
  // fired right after the swipe). Press like a finger would: settle after the swipe, hold for 60 ms.
  await page.waitForTimeout(500);
  const bb = await page.locator('#toast button').boundingBox();
  const pt = { id: 1, x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 };
  await touch(page, 'start', [pt]);
  await page.waitForTimeout(60);
  await touch(page, 'end', []);
  try {
    await expect(page.locator('#toast')).toHaveCount(0);
  } catch (e) {
    throw new Error(`${e.message}\ninput events: ${(await page.evaluate(() => window.__ev)).join(' ')}`);
  }
});

test('P2.5 @mobile @portrait iOS-style permission: requested inside the start tap; denied falls back with a toast', async ({ page }) => {
  await page.addInitScript(() => {
    window.__permCalls = [];
    DeviceOrientationEvent.requestPermission = async () => {
      window.__permCalls.push({ activated: navigator.userActivation.isActive });
      return window.__permResult;
    };
    window.__permResult = 'denied';
  });
  await page.goto('/?mode=meshtex');
  await page.evaluate(() => window.__game.ready);
  await page.locator('#start-overlay').tap();
  await expect(page.locator('#toast')).toContainText('denied');
  await expect(page.locator('#gyro-toggle')).toBeDisabled();
  expect(await page.evaluate(() => window.__permCalls)).toEqual([{ activated: true }]);
});

test('P2.5 @mobile a look-drag that starts on the toast text still turns the view', async ({ page }) => {
  await page.addInitScript(() => { DeviceOrientationEvent.requestPermission = async () => 'denied'; });
  await open(page, '');
  const box = await page.locator('#toast span').boundingBox();
  const x0 = box.x + 10, y = box.y + box.height / 2; // inside the toast text
  const y0 = (await player(page)).yaw;
  await touch(page, 'start', [{ id: 1, x: x0, y }]);
  for (let i = 1; i <= 5; i++) { await touch(page, 'move', [{ id: 1, x: x0 + i * 20, y }]); await page.waitForTimeout(30); }
  await touch(page, 'end', []);
  await expect.poll(async () => Math.abs(wrap((await player(page)).yaw - y0)), { timeout: 30000, intervals: [200] }).toBeGreaterThan(20);
  await expect(page.locator('#toast')).toBeVisible(); // the toast itself did not react
});

test('P2.5 @mobile @portrait iOS-style permission granted: events then drive the camera', async ({ page }) => {
  await page.addInitScript(() => { DeviceOrientationEvent.requestPermission = async () => 'granted'; });
  await open(page, '');
  const p = await send(page, { alpha: 0, beta: 135, gamma: 0 });
  expect(Math.abs(p.pitch - 45)).toBeLessThanOrEqual(T.pitch45TolDeg);
  await expect(page.locator('#toast')).toHaveCount(0);
});

test('P2.5 @desktop no gyro UI on desktop', async ({ page }) => {
  await page.goto('/?mode=meshtex');
  await page.evaluate(() => window.__game.ready);
  await expect(page.locator('#gyro-toggle')).toHaveCount(0);
});
