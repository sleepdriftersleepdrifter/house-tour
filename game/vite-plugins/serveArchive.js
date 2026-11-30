// Dev only: serve the read-only archive folders (one level above game/) at the site root.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIME = {
  '.json': 'application/json', '.js': 'text/javascript', '.jpg': 'image/jpeg', '.png': 'image/png',
  '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
};
const FOLDERS = ['my.matterport.com', 'cdn-1.matterport.com', 'static.matterport.com'];

export function serveArchive() {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  return {
    name: 'serve-archive',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url || '').split('?')[0]);
        const top = url.split('/')[1];
        if (!FOLDERS.includes(top)) return next();
        const file = path.join(repo, url);
        if (!file.startsWith(repo + path.sep)) return next();
        let target = file;
        if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
          // The archive stores extensionless API responses as <name>.json or <name>/index.json variants.
          const alt = [file + '.json', path.join(file, 'index.json')].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
          if (!alt) return next();
          target = alt;
        }
        res.setHeader('Content-Type', MIME[path.extname(target)] || 'application/octet-stream');
        fs.createReadStream(target).pipe(res);
      });
    },
  };
}
