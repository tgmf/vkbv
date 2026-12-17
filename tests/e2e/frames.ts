// Frame timing for frame-time.spec.ts and frame-time-webgpu.spec.ts (07 §4, M8.6).
import { expect, test, type Page } from '@playwright/test';
import { isBrowserNote } from './helpers';

export const GPU_ARGS = ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'];

const tick = async (page: Page) =>
  Number(await page.getByTestId('playhead').getAttribute('data-tick'));

/** Times every frame and every long task from now on. */
const startTiming = (page: Page) =>
  page.evaluate(`(() => {
    window.__frames = [];
    window.__long = [];
    if (PerformanceObserver.supportedEntryTypes.includes('longtask'))
      new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(e.duration)))
        .observe({ type: 'longtask', buffered: false });
    let last = performance.now();
    const step = (now) => {
      window.__frames.push(now - last);
      last = now;
      if (window.__frames.length < 2000) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  })()`);

const timing = (page: Page) =>
  page.evaluate<{ frames: number[]; long: number[] }>(
    '({ frames: window.__frames, long: window.__long })',
  );

/** Plays forward fast to `to`, then the shuttle back and forward at 64 ticks/s over the played stretch. */
async function scrub(page: Page, to: number): Promise<{ frames: number[]; long: number[] }> {
  await page.keyboard.press('Space');
  await page.keyboard.press('l');
  await expect.poll(() => tick(page), { timeout: 120_000 }).toBeGreaterThanOrEqual(to);
  await page.keyboard.press('k');
  await startTiming(page);
  for (let i = 0; i < 3; i++) await page.keyboard.press('j');
  await page.waitForTimeout(3000);
  await page.keyboard.press('k');
  for (let i = 0; i < 3; i++) await page.keyboard.press('l');
  await page.waitForTimeout(2500);
  await page.keyboard.press('k');
  return timing(page);
}

function summary(renderer: string, frames: number[], long: number[]) {
  const sorted = frames.slice(5).sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  return {
    median: at(0.5),
    text:
      `${renderer}: frames ${sorted.length}, median ${at(0.5).toFixed(1)} ms, ` +
      `p95 ${at(0.95).toFixed(1)} ms, max ${at(1).toFixed(1)} ms; long tasks ${long.length} ` +
      `(longest ${Math.max(0, ...long).toFixed(0)} ms)`,
  };
}

export async function measure(page: Page, query: string, label: string) {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    if (isBrowserNote(m.text())) return;
    if (m.location().url.endsWith('/favicon.ico')) return; // Google Chrome asks the server's root
    errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`./?dev=1&seed=49598663${query}`);
  const scene = page.getByTestId('scene');
  await expect(scene).toHaveAttribute('data-tick', '0', { timeout: 30_000 });
  const renderer = `${await scene.getAttribute('data-backend')}, ${await scene.getAttribute('data-gpu')}`;
  const software = /SwiftShader|llvmpipe|software/i.test(renderer);
  // QUESTION(M8-2): Playwright's WebKit on Windows is not Safari, and it masks its renderer as "Apple
  // GPU", so hardware cannot be told from software there: it is recorded, not judged, like software
  const unknown =
    /unknown/.test(renderer) || (/Apple GPU/.test(renderer) && process.platform !== 'darwin');
  await page.getByTestId('town').click();

  // the morning, dry: every fogged cat has ghosts in town at 10:40
  const morning = await scrub(page, 300);
  const dry = summary(renderer, morning.frames, morning.long);
  const draws = `${await scene.getAttribute('data-draw-calls')} draw calls, ${await scene.getAttribute('data-triangles')} triangles`;
  // dusk in the rain; playing there takes in the first rain
  await page.keyboard.press('Space');
  await page.keyboard.press('l');
  await startTiming(page);
  await expect.poll(() => tick(page), { timeout: 120_000 }).toBeGreaterThanOrEqual(850);
  await page.keyboard.press('k');
  const play = await timing(page);
  const rainOn = await scene.getAttribute('data-rain');
  const dusk = await scrub(page, 850);
  const wet = summary(renderer, dusk.frames, dusk.long);
  const through = summary(renderer, play.frames, play.long);

  for (const [name, s] of [
    ['morning, dry', dry],
    ['playing 10:40 to 19:50 (the first rain)', through],
    ['dusk, in the rain', wet],
  ] as const) {
    test.info().annotations.push({ type: `frame time, ${label}, ${name}`, description: s.text });
    console.log(`frame time, ${label}, ${name}: ${s.text}`);
  }
  console.log(`  ${label}: ${draws} (morning); rain streaks at dusk: ${rainOn}`);
  if (!software && !unknown) {
    expect(dry.median).toBeLessThan(20); // 60 fps
    expect(wet.median).toBeLessThan(20);
  }
  expect(errors).toEqual([]);
}
