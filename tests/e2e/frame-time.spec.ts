// Frame time while scrubbing with all 12 cats (07 §4: 60 fps, no long task over 50 ms), measured on
// the GPU when the machine has one: headless Chromium otherwise draws WebGL with SwiftShader, a
// software renderer, the worst case. The renderer used is recorded with the numbers. The 60 fps budget is
// for a mid-range laptop (07 §4), so it is checked only on a hardware renderer: in software (CI's runners
// have no GPU) the test records the numbers and checks the console alone (Tagir, 2026-11-26).
// M8.6: the alpha scene on both of its backends, WebGPU (Google Chrome: Playwright's own Chromium has no
// WebGPU device on Windows) and WebGL2 (`?flag.forceWebGL=1`), each in the morning (dry, 10:40) and at
// dusk (in the rain, 19:50) with every effect on; playing up to dusk takes in the first rain.
import { test } from '@playwright/test';
import { GPU_ARGS, measure } from './frames';

test.use({ launchOptions: { args: GPU_ARGS } });

test('frame time while scrubbing with all 12 cats (07 §4), WebGL2 (?flag.forceWebGL=1)', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await measure(page, '&flag.forceWebGL=1', 'WebGL2');
});
