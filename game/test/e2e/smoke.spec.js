import { test, expect } from '@playwright/test';
import { shot, nonBlackRatio, meanLuma, ssim } from './helpers.js';

test('P0.2 @portrait smoke: frozen frame is deterministic and not black', async ({ page }, info) => {
  const a = await shot(page, { w: 640, h: 480 }, { path: `test-results/${info.project.name}/smoke.png` });
  const b = await shot(page, { w: 640, h: 480 });
  expect(nonBlackRatio(a)).toBeGreaterThan(0.5);
  expect(meanLuma(a)).toBeGreaterThan(0.05);
  expect(ssim(a, b)).toBeGreaterThan(0.99);
  const g = await page.evaluate(() => ({ s: window.__game.stats(), p: window.__game.getPlayer() }));
  expect(g.s.triangles).toBeGreaterThan(0);
  expect(g.p.fov).toBe(60);
});

test('P0.2 @portrait debug params move the camera', async ({ page }) => {
  const a = await shot(page, { w: 640, h: 480 });
  const b = await shot(page, { w: 640, h: 480, cam: '0,0,6', yaw: 20, pitch: 10, fov: 45 });
  const p = await page.evaluate(() => window.__game.getPlayer());
  expect(p.pos).toEqual([0, 0, 6]);
  expect(p.yaw).toBe(20);
  expect(ssim(a, b)).toBeLessThan(0.95);
});
