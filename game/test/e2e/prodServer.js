// Static server for the production build, shaped like GitHub Pages: the build is the site root, and the archive
// (./cdn-1.matterport.com/…) sits next to it. Shared by the P5.3 and P5.5 specs.
// The build committed at the repo root is what gets tested. CI checks out sparsely (no build output), so there it is built
// once into a temp dir; the server looks there first and falls back to the repo root for the archive.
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

// What `npm run build` writes into the repo root (everything else there is the archive, docs and sources).
export { BUILD_ENTRIES } from '../../vite-plugins/cleanBuild.js';

async function resolveBuildDir() {
  // The committed build at the repo root.
  if (fs.existsSync(path.join(root, 'assets')) && fs.existsSync(path.join(root, 'sw.js'))) return root;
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
      if (Date.now() - t0 > 60000) throw new Error('timed out waiting for the production build in another worker');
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
  const buildDir = await resolveBuildDir();
  const state = { sw, buildDir, base: '', close: () => {} };
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    // Build output first, then the repo root (the archive). Both are the same folder for the committed build.
    const find = (dir) => {
      const p = path.join(dir, u);
      if (!p.startsWith(dir)) return null;
      try { return fs.statSync(p).isDirectory() ? path.join(p, 'index.html') : p; } catch { return null; }
    };
    const f = [find(buildDir), find(root)].find((x) => x && fs.existsSync(x));
    if (!f) { res.writeHead(404).end(); return; }
    fs.readFile(f, (e, buf) => {
      if (e) { res.writeHead(404).end(); return; }
      if (state.sw && u === '/sw.js') buf = Buffer.from(state.sw(buf.toString('utf8')));
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' }).end(buf);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  state.base = `http://127.0.0.1:${server.address().port}`;
  state.close = () => server.close();
  return state;
}
