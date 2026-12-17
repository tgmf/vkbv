// Frame time while scrubbing on the WebGPU backend (07 §4, M8.6), in Google Chrome: Playwright's own
// Chromium has no WebGPU device on Windows (no D3D12 shader compiler). Chromium only; where Chrome has no
// WebGPU adapter three.js falls back to WebGL2 and the backend recorded says so.
import { test } from '@playwright/test';
import { GPU_ARGS, measure } from './frames';

test.skip(({ browserName }) => browserName !== 'chromium', 'WebGPU through Google Chrome');
test.use({ channel: 'chrome', launchOptions: { args: GPU_ARGS } });

test('frame time while scrubbing with all 12 cats (07 §4), WebGPU', async ({ page }) => {
  test.setTimeout(240_000);
  await measure(page, '', 'WebGPU');
});
