// P5.3: the committed production build in /play/ works from a plain static server rooted at the repo
// (what GitHub Pages does), with no failed requests or console errors, and stays small.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startProdServer, root } from './prodServer.js';

let server, base, playDir;
test.beforeAll(async () => {
  server = await startProdServer();
  ({ base, playDir } = server);
});
test.afterAll(() => server.close());

test('P5.3 production build loads from a static server with no 404s or console errors', async ({ page }, info) => {
  const bad = [], errors = [];
  page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/play/`);
  await page.evaluate(() => window.__game.ready);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: info.outputPath('play.png') });
  expect(bad).toEqual([]);
  expect(errors).toEqual([]);
});

test('P5.3 @portrait play/ is under 20 MB', () => {
  const size = (d) => fs.readdirSync(d, { withFileTypes: true })
    .reduce((s, e) => s + (e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
  const mb = size(playDir) / 1e6;
  console.log(`play/ = ${mb.toFixed(1)} MB`);
  expect(mb).toBeLessThan(20);
});

// Pages runs Jekyll unless .nojekyll exists, and Jekyll drops every path with a segment ending in "~" — i.e. the
// whole archive (cdn-1…/assets/~/: mesh, textures, tiles). Checked in git, since CI's sparse checkout omits it.
test('P5.3 @desktop .nojekyll is committed so Pages serves assets/~/', () => {
  expect(() => execFileSync('git', ['cat-file', '-e', 'HEAD:.nojekyll'], { cwd: root })).not.toThrow();
});
