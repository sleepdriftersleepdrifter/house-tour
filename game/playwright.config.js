import { defineConfig, devices } from '@playwright/test';

// `npm run check:ci` sets SKIP_SLOW=1 to leave out @slow tests. The filter has to live in each project: a project's own
// grepInvert replaces the CLI's --grep-invert instead of adding to it, so `--grep-invert @slow` did nothing here.
const skipSlow = process.env.SKIP_SLOW ? [/@slow/] : [];

// The specs that load the production build from a static server (see the desktop-prod project).
const PROD_SPECS = /P5\.[35]-.*\.spec\.js/;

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
    { name: 'desktop', testIgnore: PROD_SPECS, grepInvert: [/@mobile|@serial/, ...skipSlow], use: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 } },
    // The production-build specs load the full game at desktop size under software GL. Two of those pages at once on a
    // 4-core CI runner starve each other until a screenshot or `ready` never comes back, so they run one at a time.
    { name: 'desktop-prod', testMatch: PROD_SPECS, workers: 1, grepInvert: [/@mobile|@serial/, ...skipSlow], use: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 } },
    { name: 'mobile', grepInvert: [/@desktop|@serial/, ...skipSlow], use: { ...devices['Pixel 7'] } },
    // Landscape only runs layout-dependent tests; @portrait marks the ones where orientation doesn't matter.
    { name: 'mobile-landscape', grepInvert: [/@desktop|@portrait|@serial/, ...skipSlow], use: { ...devices['Pixel 7 landscape'] } },
    // Wall-clock latency tests (@serial, desktop viewport) wait for every other project, so no other worker is
    // competing for the CPU while they time something. Software GL makes them 2x slower otherwise.
    { name: 'desktop-serial', grep: /@serial/, grepInvert: skipSlow, dependencies: ['desktop', 'desktop-prod', 'mobile', 'mobile-landscape'], use: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 } },
  ],
  webServer: { command: 'npm run dev', url: 'http://localhost:5173', reuseExistingServer: true },
});
