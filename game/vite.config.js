import { defineConfig } from 'vite';
import { serveArchive } from './vite-plugins/serveArchive.js';
import { emitSW } from './vite-plugins/emitSW.js';
import { cleanBuild } from './vite-plugins/cleanBuild.js';
import { CONFIG } from './src/config.js';

export default defineConfig({
  base: './',
  // The build is the site: it goes to the repo root, next to the archive (cleanBuild removes the previous build's files).
  build: { outDir: '..', emptyOutDir: false },
  plugins: [cleanBuild(), serveArchive(), emitSW({ tileCap: CONFIG.pwa.tileCacheMaxEntries })],
  server: { port: 5173, strictPort: true },
  test: { include: ['test/unit/**/*.test.js'] },
});
