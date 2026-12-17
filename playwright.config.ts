import { defineConfig, devices } from '@playwright/test';

// The production build is served under a sub-path to prove it runs from any folder (M0 acceptance).
export const SUB_PATH = '/some/sub/path/';
const PORT = 4318;

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  // three at a time locally: more starve the pages that vet live and play the day (M7 handoff; Tagir,
  // M8-1). CI keeps Playwright's default (half the runner's cores: 2 on GitHub's 4): three pages drawing
  // in SwiftShader, each with its simulation worker, timed out there
  ...(process.env['CI'] ? {} : { workers: 3 }),
  use: { baseURL: `http://localhost:${PORT}${SUB_PATH}` },
  // CI runs Chromium only (07 §7); all three engines run locally before release (02 §1)
  projects: [
    // M8.6: Chromium draws on the GPU when the machine has one. The alpha scene in software
    // (SwiftShader, headless Chromium's default) takes 0.15–0.6 s a frame at 1280×720, too slow for the
    // tests that play the day (docs/handoff/M8.6.md); CI's runners have no GPU and stay in software
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] },
      },
    },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: `npx tsx tests/e2e/serve.ts ${PORT} ${SUB_PATH}`,
    url: `http://localhost:${PORT}${SUB_PATH}`,
    reuseExistingServer: false,
  },
});
