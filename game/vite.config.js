import { defineConfig } from 'vite';
import { serveArchive } from './vite-plugins/serveArchive.js';

export default defineConfig({
  base: './',
  build: { outDir: '../play', emptyOutDir: true },
  plugins: [serveArchive()],
  server: { port: 5173, strictPort: true },
  test: { include: ['test/unit/**/*.test.js'] },
});
