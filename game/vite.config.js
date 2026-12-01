import { defineConfig } from 'vite';
import { serveArchive } from './vite-plugins/serveArchive.js';
import { emitSW } from './vite-plugins/emitSW.js';
import { CONFIG } from './src/config.js';

export default defineConfig({
  base: './',
  build: { outDir: '../play', emptyOutDir: true },
  plugins: [serveArchive(), emitSW({ tileCap: CONFIG.pwa.tileCacheMaxEntries })],
  server: { port: 5173, strictPort: true },
  test: { include: ['test/unit/**/*.test.js'] },
});
