// P5.2: the settings panel changes the live camera, and phones start on the Low preset.
import { test, expect } from '@playwright/test';

// Two full game loads (load + reload) don't fit Playwright's 30 s default on CI's software GL with 2 workers.
test.describe.configure({ timeout: 120000 });

test('P5.2 @desktop changing FOV changes the projection matrix and survives a reload', async ({ page }) => {
  await page.goto('/?mode=meshtex');
  await page.evaluate(() => window.__game.ready);
  const get = () => page.evaluate(() => { const p = window.__game.getPlayer(); return { fov: p.fov, projY: p.projY }; });
  const before = await get();
  expect(before.fov).toBe(60);
  await page.click('#settings-toggle');
  await expect(page.locator('#settings-panel')).toBeVisible();
  await page.locator('#set-fov').fill('90');
  const after = await get();
  expect(after.fov).toBe(90);
  // projection matrix [1][1] = 1 / tan(fov / 2): 60° -> 1.732, 90° -> 1.0
  expect(before.projY).toBeCloseTo(1 / Math.tan(30 * Math.PI / 180), 3);
  expect(after.projY).toBeCloseTo(1, 3);
  await page.reload();
  await page.evaluate(() => window.__game.ready);
  expect((await get()).fov).toBe(90);
});

test('P5.2 @desktop eye height moves the camera up and keeps the feet on the floor', async ({ page }) => {
  await page.goto('/?mode=meshtex');
  await page.evaluate(() => window.__game.ready);
  const y0 = (await page.evaluate(() => window.__game.getPlayer())).pos[1];
  await page.click('#settings-toggle');
  await page.selectOption('#set-eyeHeight', '1.6');
  await expect.poll(async () => (await page.evaluate(() => window.__game.getPlayer())).pos[1], { timeout: 15000 }).toBeCloseTo(y0 + 0.28, 1);
});

test('P5.2 @desktop the panel closes with Escape and "?quality=" overrides the saved quality', async ({ page }) => {
  await page.goto('/?quality=medium&mode=meshtex');
  await page.evaluate(() => window.__game.ready);
  expect(await page.evaluate(() => window.__game.quality)).toBe('medium');
  await page.click('#settings-toggle');
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-panel')).toBeHidden();
});

test('P5.2 @mobile starts on the Low preset and shows the touch rows', async ({ page }, testInfo) => {
  await page.goto('/?mode=meshtex');
  await page.evaluate(() => window.__game.ready);
  expect(await page.evaluate(() => window.__game.quality)).toBe('low');
  await page.locator('#start-overlay').tap();
  await page.tap('#settings-toggle');
  await expect(page.locator('#set-touchSens')).toBeVisible();
  await expect(page.locator('#set-gyro')).toBeVisible();
  await expect(page.locator('#set-mouseSens')).toHaveCount(0); // mouse row is desktop-only
  await page.screenshot({ path: testInfo.outputPath('settings-panel.png') });
});
