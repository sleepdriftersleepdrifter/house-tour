import { test, expect } from '@playwright/test';

// mode=meshtex: a fixed 1 s wait is a smoke check of the page and the GL canvas, not of the panorama pipeline, which
// takes longer than that to set up under software GL (P5.3 checks the default projection mode after `ready`).
test('P0.1 @portrait canvas is not black', async ({ page }, info) => {
  await page.goto('/?mode=meshtex');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: info.outputPath('smoke.png') });
  const buf = await page.screenshot();
  const bright = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) n++;
    return n / (d.length / 4);
  }, buf.toString('base64'));
  expect(bright).toBeGreaterThan(0.5);
});

test('P0.1 @desktop archive served in dev: 171 sweeps', async ({ page }) => {
  await page.goto('/?mode=meshtex');
  const n = await page.evaluate(async () => {
    const j = await (await fetch('../my.matterport.com/api/v2/models/BGMifUnvLxQ/sweeps')).json();
    const arr = Array.isArray(j) ? j : j.sweeps || j.data?.sweeps || Object.values(j).find(Array.isArray);
    return arr?.length;
  });
  expect(n).toBe(171);
});
