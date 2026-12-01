// P5.3: the committed production build in /play/ works from a plain static server rooted at the repo
// (what GitHub Pages does), with no failed requests or console errors, and stays small.
import { test, expect } from '@playwright/test';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream', '.jpg': 'image/jpeg', '.png': 'image/png', '.css': 'text/css', '.dam': 'application/octet-stream' };

// CI checks out sparsely (no play/), so build it there. Locally the committed build is what gets tested.
if (!fs.existsSync(path.join(root, 'play/index.html'))) {
  execFileSync('npx', ['vite', 'build'], { cwd: path.join(root, 'game'), stdio: 'ignore' });
}

let server, base;
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const p = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(root)) { res.writeHead(403).end(); return; }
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
  const mb = size(path.join(root, 'play')) / 1e6;
  console.log(`play/ = ${mb.toFixed(1)} MB`);
  expect(mb).toBeLessThan(20);
});
