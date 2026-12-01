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
    { name: 'desktop', grepInvert: /@mobile|@serial/, use: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 } },
    { name: 'mobile', grepInvert: /@desktop|@serial/, use: { ...devices['Pixel 7'] } },
    // Landscape only runs layout-dependent tests; @portrait marks the ones where orientation doesn't matter.
    { name: 'mobile-landscape', grepInvert: /@desktop|@portrait|@serial/, use: { ...devices['Pixel 7 landscape'] } },
    // Wall-clock latency tests (@serial, desktop viewport) wait for every other project, so no other worker is
    // competing for the CPU while they time something. Software GL makes them 2x slower otherwise.
    { name: 'desktop-serial', grep: /@serial/, dependencies: ['desktop', 'mobile', 'mobile-landscape'], use: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 } },
  ],
  webServer: { command: 'npm run dev', url: 'http://localhost:5173', reuseExistingServer: true },
});
