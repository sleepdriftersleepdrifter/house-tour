// P5.1: HUD on desktop and mobile: minimap, floor indicator, device-aware help, nothing over the joystick.
import { test, expect } from '@playwright/test';

const load = async (page, q = '') => {
  await page.goto('/' + q);
  await page.evaluate(() => window.__game.ready);
  await page.waitForFunction(() => window.__game.hud);
};
const arrowPx = (page) => page.evaluate(() => window.__game.hud.state().arrow);
const arrowPainted = (page) => page.evaluate(() => {
  const h = window.__game.hud, c = h.canvas, a = h.state().arrow;
  const d = c.getContext('2d').getImageData(Math.round(a.x) - 1, Math.round(a.y) + 1, 3, 3).data;
  // some pixel of the 3x3 patch under the arrow is the arrow colour (255, 90, 54)
  for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 130 && d[i + 2] < 100 && d[i + 3] > 200) return true;
  return false;
});

test('P5.1 @desktop minimap, floor and help are visible; arrow follows the player', async ({ page }) => {
  test.setTimeout(120000);
  await load(page);
  await expect(page.locator('#hud-minimap')).toBeVisible();
  await expect(page.locator('#hud-floor')).toHaveText('Floor 1');
  const help = await page.locator('#hud-help').innerText();
  for (const w of ['Click to play', 'WASD', 'Shift', 'R', 'Esc']) expect(help).toContain(w);
  await expect(page.locator('#joystick')).toHaveCount(0);
  const a0 = await arrowPx(page);
  expect(await arrowPainted(page)).toBe(true);
  await page.screenshot({ path: 'test-results/desktop/p5.1-hud.png' });
  // Move 3 m toward +X: the arrow moves right on the map.
  const p = await page.evaluate(() => window.__game.getPlayer().pos);
  await page.evaluate((p) => window.__game.setCamera({ pos: [p[0] + 3, p[1], p[2]], yaw: 90 }), p);
  await expect.poll(async () => (await arrowPx(page)).x - a0.x, { timeout: 20000 }).toBeGreaterThan(5);
  expect(Math.abs((await arrowPx(page)).y - a0.y)).toBeLessThan(10);
  expect(await arrowPainted(page)).toBe(true);
  // Upstairs: the floor indicator changes.
  await page.evaluate(() => window.__game.teleportToSweep(0));
  const up = await page.evaluate(async () => {
    const s = (await (await fetch('./data/spawns.json')).json()).sweeps.find((s) => s.floor[1] > 2);
    return s.i;
  });
  await page.evaluate((i) => window.__game.teleportToSweep(i), up);
  await expect(page.locator('#hud-floor')).toHaveText('Floor 2', { timeout: 20000 });
});

test('P5.1 @mobile minimap collapses to a button; help is touch text; HUD clears the joystick', async ({ page }) => {
  test.setTimeout(120000);
  await load(page);
  await page.locator('#start-overlay').tap();
  await expect(page.locator('#hud-map-btn')).toBeVisible();
  await expect(page.locator('#hud-minimap')).toBeHidden();
  const help = await page.locator('#hud-help').innerText();
  expect(help).toMatch(/joystick/i);
  expect(help).not.toContain('WASD');
  await page.locator('#hud-map-btn').tap();
  await expect(page.locator('#hud-minimap')).toBeVisible();
  await page.screenshot({ path: 'test-results/mobile/p5.1-hud.png' });
  const a0 = await arrowPx(page);
  const p = await page.evaluate(() => window.__game.getPlayer().pos);
  await page.evaluate((p) => window.__game.setCamera({ pos: [p[0] + 3, p[1], p[2]], yaw: 90 }), p);
  await expect.poll(async () => (await arrowPx(page)).x - a0.x, { timeout: 30000 }).toBeGreaterThan(5);
  // No visible HUD element's box intersects the joystick's.
  const hits = await page.evaluate(() => {
    const j = document.querySelector('#joystick').getBoundingClientRect();
    const out = [];
    for (const el of document.querySelectorAll('#hud-root *, #gyro-toggle, #toast, [data-hud]')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).display === 'none') continue;
      if (r.left < j.right && r.right > j.left && r.top < j.bottom && r.bottom > j.top) out.push(el.id || el.tagName);
    }
    return out;
  });
  expect(hits).toEqual([]);
});
