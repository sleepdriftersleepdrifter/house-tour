import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './test/e2e',
  outputDir: './test-results',
  reporter: 'line',
  use: {
    baseURL: 'http://localhost:5173',
    launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] },
    trace: 'off',
  },
  projects: [
    { name: 'desktop', grepInvert: /@mobile/, use: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 } },
    { name: 'mobile', grepInvert: /@desktop/, use: { ...devices['Pixel 7'] } },
    // Landscape only runs layout-dependent tests; @portrait marks the ones where orientation doesn't matter.
    { name: 'mobile-landscape', grepInvert: /@desktop|@portrait/, use: { ...devices['Pixel 7 landscape'] } },
  ],
  webServer: { command: 'npm run dev', url: 'http://localhost:5173', reuseExistingServer: true },
});
