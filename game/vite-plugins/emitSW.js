// Build only: writes src/sw.js to <outDir>/sw.js (unhashed, so the browser can find updates) with the precache list and a
// build version prepended. The version is a hash of every precached file's content (override: BUILD_VERSION), so it changes
// exactly when something the SW serves changes, and rebuilding unchanged sources gives a byte-identical sw.js.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const walk = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')]);

export function emitSW({ source = 'src/sw.js', tileCap }) {
  let cfg;
  return {
    name: 'emit-sw',
    apply: 'build',
    enforce: 'post',
    configResolved(c) { cfg = c; },
    generateBundle(_options, bundle) {
      const hash = crypto.createHash('sha256');
      const list = []; // URLs relative to sw.js
      const add = (url, content) => { list.push(url); hash.update(url); hash.update('\0'); hash.update(content); };
      // Hashed bundle files, plus index.html.
      for (const [name, item] of Object.entries(bundle).sort(([a], [b]) => (a < b ? -1 : 1))) {
        if (/\.(js|css)$/.test(name)) add(name, item.type === 'chunk' ? item.code : item.source);
      }
      const html = bundle['index.html'];
      add('index.html', html ? html.source : '');
      // public/ (copied to the output after this hook): mesh, sweeps, calibration, spawns, icons, manifest.
      const pub = cfg.publicDir;
      for (const f of walk(pub).sort()) add(f, fs.readFileSync(path.join(pub, f)));
      // The low-res (512 px) mesh texture atlases house.json points at: archive files next to the build at the site root
      // (read-only; hashed by size).
      const house = JSON.parse(fs.readFileSync(path.join(pub, 'data/house.json'), 'utf8'));
      for (const { low: uri } of house.layers ?? []) {
        const rel = path.posix.join('data', uri); // house.json lives in data/; the page and sw.js are one level up
        const file = path.resolve(cfg.root, '..', rel); // the site root is the repo root, one level above game/
        if (!fs.existsSync(file)) this.error(`emit-sw: mesh texture missing from the archive: ${rel}`);
        add(rel, String(fs.statSync(file).size));
      }
      const version = process.env.BUILD_VERSION || hash.digest('hex').slice(0, 12);
      const head = `self.__BUILD__ = ${JSON.stringify({ version, precache: list, tileCap })};\n`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: head + fs.readFileSync(path.resolve(cfg.root, source), 'utf8') });
    },
  };
}
