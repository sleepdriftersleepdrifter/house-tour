// Static server for the production build, shaped like GitHub Pages: /play/ = the build, everything else = the repo root
// (so ../cdn-1.matterport.com/… resolves). Shared by the P5.3 and P5.5 specs.
// The committed play/ is what gets tested. CI checks out sparsely (no play/), so there it is built once into a temp dir,
// which the server mounts at /play/.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream', '.jpg': 'image/jpeg', '.png': 'image/png', '.css': 'text/css', '.dam': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json' };

async function resolvePlayDir() {
  const committed = path.join(root, 'play');
  if (fs.existsSync(path.join(committed, 'index.html'))) return committed;
  // One build per test run (workers share the runner as parent); concurrent vite builds can collide.
  const dir = path.join(os.tmpdir(), `house-tour-play-${process.ppid}`);
  const done = dir + '.done';
  try {
    fs.mkdirSync(dir + '.lock');
    execFileSync('npx', ['vite', 'build', '--outDir', dir, '--emptyOutDir'], { cwd: path.join(root, 'game'), stdio: 'pipe' });
    fs.writeFileSync(done, '');
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const t0 = Date.now();
    while (!fs.existsSync(done)) {
      if (Date.now() - t0 > 60000) throw new Error('timed out waiting for the play/ build in another worker');
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  return dir;
}

/**
 * @param {{ sw?: (text: string) => string }} [o]  `sw` rewrites sw.js on its way out, so a test can ship "a new build" or a
 *   smaller cache cap without rebuilding. Assign `server.sw` to change it while the server runs.
 */
export async function startProdServer({ sw } = {}) {
  const playDir = await resolvePlayDir();
  const state = { sw, playDir, base: '', close: () => {} };
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const p = u.startsWith('/play/') ? path.join(playDir, u.slice(6)) : path.join(root, u);
    if (!p.startsWith(root) && !p.startsWith(playDir)) { res.writeHead(403).end(); return; }
    let f = p;
    try { if (fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); } catch { res.writeHead(404).end(); return; }
    fs.readFile(f, (e, buf) => {
      if (e) { res.writeHead(404).end(); return; }
      if (state.sw && u === '/play/sw.js') buf = Buffer.from(state.sw(buf.toString('utf8')));
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' }).end(buf);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  state.base = `http://127.0.0.1:${server.address().port}`;
  state.close = () => server.close();
  return state;
}
