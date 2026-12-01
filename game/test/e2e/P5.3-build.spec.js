// P5.3: the committed production build at the repo root works from a plain static server rooted at the repo
// (what GitHub Pages does), with no failed requests or console errors, and stays small. The site root is the game,
// in projection mode (the panoramas, not just the baked mesh texture), and the old /play/ URL redirects to it.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startProdServer, root, BUILD_ENTRIES } from './prodServer.js';

let server, base, buildDir;
test.beforeAll(async () => {
  server = await startProdServer();
  ({ base, buildDir } = server);
});
test.afterAll(() => server.close());

// The real default page (projection, High on desktop): the slowest boot in the suite under software GL on a CI runner
// (~24 s to `ready` on 2 cores), hence the longer timeout. @portrait: orientation doesn't change what loads.
test('P5.3 @portrait production build loads from a static server with no 404s or console errors', async ({ page }, info) => {
  test.setTimeout(120000);
  const bad = [], errors = [];
  page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/`);
  await page.evaluate(() => window.__game.ready);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: info.outputPath('play.png') });
  expect(bad).toEqual([]);
  expect(errors).toEqual([]);
  // The default mode is projection: the blender has sweeps in its slots.
  expect(await page.evaluate(() => !!window.__game.projection)).toBe(true);
});

test('P5.3 @desktop the old /play/ URL redirects to the site root, keeping the query', async ({ page }) => {
  await page.goto(`${base}/play/?mode=meshtex&quality=low`);
  await page.waitForURL(`${base}/?mode=meshtex&quality=low`);
  await page.evaluate(() => window.__game.ready);
});

test('P5.3 @portrait the build output is under 20 MB', () => {
  const size = (p) => (fs.statSync(p).isDirectory()
    ? fs.readdirSync(p).reduce((s, n) => s + size(path.join(p, n)), 0) : fs.statSync(p).size);
  const mb = BUILD_ENTRIES.reduce((s, e) => s + size(path.join(buildDir, e)), 0) / 1e6;
  console.log(`build = ${mb.toFixed(1)} MB`);
  expect(mb).toBeLessThan(20);
});

// Pages runs Jekyll unless .nojekyll exists, and Jekyll drops every path with a segment ending in "~" — i.e. the
// whole archive (cdn-1…/assets/~/: mesh, textures, tiles). Checked in git, since CI's sparse checkout omits it.
test('P5.3 @desktop .nojekyll is committed so Pages serves assets/~/', () => {
  expect(() => execFileSync('git', ['cat-file', '-e', 'HEAD:.nojekyll'], { cwd: root })).not.toThrow();
});
