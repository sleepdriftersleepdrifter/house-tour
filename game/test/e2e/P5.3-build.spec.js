// P5.3: the committed production build in /play/ works from a plain static server rooted at the repo
// (what GitHub Pages does), with no failed requests or console errors, and stays small.
import { test, expect } from '@playwright/test';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import os from 'node:os';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream', '.jpg': 'image/jpeg', '.png': 'image/png', '.css': 'text/css', '.dam': 'application/octet-stream' };

let server, base;
// The committed build is what gets tested. CI checks out sparsely (no play/), so there it is built into a
// temp dir, which the server mounts at /play/ so archive URLs (../cdn-1…) still resolve against the repo.
let playDir = path.join(root, 'play');
test.beforeAll(async () => {
  if (!fs.existsSync(path.join(playDir, 'index.html'))) {
    // One build per test run (workers share the runner as parent); concurrent vite builds can collide.
    playDir = path.join(os.tmpdir(), `house-tour-play-${process.ppid}`);
    const done = playDir + '.done';
    try {
      fs.mkdirSync(playDir + '.lock');
      execFileSync('npx', ['vite', 'build', '--outDir', playDir, '--emptyOutDir'], { cwd: path.join(root, 'game'), stdio: 'pipe' });
      fs.writeFileSync(done, '');
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const t0 = Date.now();
      while (!fs.existsSync(done)) {
        if (Date.now() - t0 > 60000) throw new Error('timed out waiting for the play/ build in another worker');
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }
  server = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const p = u.startsWith('/play/') ? path.join(playDir, u.slice(6)) : path.join(root, u);
    if (!p.startsWith(root) && !p.startsWith(playDir)) { res.writeHead(403).end(); return; }
    let f = p;
    try { if (fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); } catch { res.writeHead(404).end(); return; }
    fs.readFile(f, (e, buf) => {
      if (e) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }).end(buf);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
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
