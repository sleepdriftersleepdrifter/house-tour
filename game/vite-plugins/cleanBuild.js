// Build only: the build goes to the repo root (the site root on Pages), next to the archive and the sources, so Vite's
// emptyOutDir can't be used. Instead, remove exactly what a previous build wrote, so stale hashed bundles don't pile up.
import fs from 'node:fs';
import path from 'node:path';

// Also the list the P5.3 size check and test/e2e/prodServer.js use.
export const BUILD_ENTRIES = ['index.html', 'assets', 'data', 'icons', 'play', 'manifest.webmanifest', 'sw.js'];

export function cleanBuild() {
  let outDir;
  return {
    name: 'clean-build',
    apply: 'build',
    configResolved(c) { outDir = path.resolve(c.root, c.build.outDir); },
    buildStart() {
      for (const e of BUILD_ENTRIES) fs.rmSync(path.join(outDir, e), { recursive: true, force: true });
    },
  };
}
