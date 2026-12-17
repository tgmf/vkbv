// The loop (M8.4, 07 §4): ten edits in a row at 08:00–10:00 after the day was played to 12:00, in the
// debug mode on seed 4 (`?dev=1&seed=4`: the same world as a new game, every card unlocked through the
// Player tab). The `recompute` messages the page posts are counted at the worker's door; the Perf tab
// gives each edit's re-run (ticks, worker time, time per tick) and the main thread's time applying its
// streamed patches. On Chromium a CPU profile of the edits is saved as well. Chromium draws on the GPU
// when the machine has one, as a player's browser does (frame-time.spec.ts): headless Chromium otherwise
// draws WebGL in software, on the same cores as the worker. The numbers go to
// test-results/loop-<browser>.json for the handoff.
import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { edge, goTo, landEdit, playTo, watchConsole } from './helpers';

test.use({
  launchOptions: { args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] },
});

const NOON = 380; // 12:00
/** Ten edits: cards on Marti at 08:00–10:00 (ticks 140–260), two pins withdrawn. */
const EDITS: ({ card: string; tick: number } | { withdrawAt: number })[] = [
  { card: 'something_shiny', tick: 140 },
  { card: 'tea_break', tick: 155 },
  { card: 'sudden_flea', tick: 170 },
  { card: 'box', tick: 185 },
  { card: 'wet_paw', tick: 200 },
  { card: 'irresistible_junk', tick: 215 },
  { card: 'empty_teapot', tick: 230 },
  { withdrawAt: 140 },
  { card: 'something_shiny', tick: 245 },
  { withdrawAt: 155 },
];

interface PerfRow {
  kind: string;
  tick: number;
  requests: number;
  ticks: number | null;
  workerMs: number | null;
  msPerTick: number | null;
  firstMs: number | null;
  patches: number;
  patchMs: number;
  patchMaxMs: number;
  copyMs: number;
  syncMs: number;
  frameMs: number;
  renderMs: number;
  frameMaxMs: number;
  frames: number;
}

/** Counts the `recompute` messages the page sends to its worker (an init script, run in the page). */
const COUNT_RECOMPUTES = `(() => {
  window.__recomputes = 0;
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (msg, ...rest) {
    if (msg && msg.kind === 'recompute') window.__recomputes += 1;
    return post.call(this, msg, ...rest);
  };
})()`;
const recomputes = (page: Page) => page.evaluate<number>('window.__recomputes');

async function perfRows(page: Page): Promise<PerfRow[]> {
  await page.getByTestId('debug-tab-perf').click();
  await page.waitForTimeout(700); // the tab reads the controller twice a second
  const rows: PerfRow[] = [];
  for (const el of await page.getByTestId('perf-action').all())
    rows.push(JSON.parse((await el.getAttribute('data-perf')) ?? '{}') as PerfRow);
  return rows.reverse(); // oldest first
}

test('ten edits at 08:00–10:00: one recompute each, the main thread per patch, timings', async ({
  page,
  browserName,
}) => {
  test.setTimeout(20 * 60_000);
  const errors = watchConsole(page);
  await page.addInitScript({ content: COUNT_RECOMPUTES });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('./?dev=1&seed=4');
  await expect(page.locator('html')).toHaveAttribute('data-sim', 'ready');
  await expect(page.getByTestId('playhead')).toHaveAttribute('data-streamed', '', {
    timeout: 60_000,
  });
  const renderer = await page.evaluate<string>(
    `(() => { const gl = document.createElement('canvas').getContext('webgl2');
      const r = gl.getParameter(gl.RENDERER);
      if (!/WebKit WebGL/.test(r)) return r;
      const e = gl.getExtension('WEBGL_debug_renderer_info');
      return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; })()`,
  );
  await page.getByTestId('debug-tab-player').click();
  await page.getByTestId('debug-unlockCards').click();
  await playTo(page, NOON);

  const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  if (cdp) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
  }
  const before = await recomputes(page);
  const done: string[] = [];
  for (const e of EDITS) {
    if ('card' in e) {
      await goTo(page, Math.min(e.tick, await edge(page)));
      await page.getByTestId(`card-${e.card}`).click();
      await expect(page.getByTestId(`card-${e.card}`)).toHaveAttribute('aria-pressed', 'true');
      await page.getByTestId('cat-marti').focus();
      await page.keyboard.press('Enter');
      done.push(`${e.card}@${await page.getByTestId('playhead').getAttribute('data-tick')}`);
    } else {
      const pin = page.locator(`[data-testid^="pin-"][data-tick="${e.withdrawAt}"]`).first();
      await pin.focus();
      await page.keyboard.press('Delete');
      done.push(`withdraw@${e.withdrawAt}`);
    }
    await landEdit(page);
    await page.waitForTimeout(500); // a re-run a commit might still send would be counted
  }
  const sent = (await recomputes(page)) - before;
  let profile: unknown = null;
  if (cdp) profile = (await cdp.send('Profiler.stop')).profile;

  const rows = (await perfRows(page)).filter((r) => r.kind !== 'day').slice(-EDITS.length);
  const observes = await page.getByTestId('perf-observes').textContent();
  await page.screenshot({ path: `test-results/loop-perf-${browserName}.png` });
  // the profile's heaviest functions by self time (the bundle is minified: names are a hint only)
  const top = profile ? heaviest(profile as CpuProfile) : [];
  if (profile) writeFileSync('test-results/loop.cpuprofile', JSON.stringify(profile));
  writeFileSync(
    `test-results/loop-${browserName}.json`,
    JSON.stringify({ renderer, edits: done, recomputesSent: sent, observes, rows, top }, null, 1),
  );

  expect(done).toHaveLength(EDITS.length);
  expect(sent).toBe(EDITS.length);
  for (const r of rows) expect(r.requests).toBe(1);
  if (browserName === 'chromium') {
    // the 4 ms is for a laptop's GPU (07 §4): in software WebGL (CI's runners) it is recorded, not
    // judged, as frame-time.spec.ts does (Tagir, 2026-12-17)
    const software = /SwiftShader|llvmpipe|software/i.test(renderer);
    const patchMs = 4; // budgets.patchMs (07 §4)
    if (!software) for (const r of rows) expect(r.patchMaxMs).toBeLessThanOrEqual(patchMs);
    const per = (r: PerfRow) => r.patchMs / Math.max(1, r.patches);
    const first = rows[0];
    const last = rows[rows.length - 1];
    if (first && last) expect(per(last)).toBeLessThanOrEqual(1.5 * Math.max(per(first), 0.5));
  }
  expect(errors).toEqual([]);
});

interface CpuProfile {
  nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }[];
  samples: number[];
  timeDeltas: number[];
}

/** Self time per function (ms), the 25 heaviest. */
function heaviest(p: CpuProfile): { fn: string; ms: number }[] {
  const byId: Record<number, string> = {};
  for (const n of p.nodes) {
    const f = n.callFrame;
    const file = f.url.split('/').pop() ?? '';
    byId[n.id] = `${f.functionName || '(anonymous)'} ${file}:${f.lineNumber}`;
  }
  const self: Record<string, number> = {};
  p.samples.forEach((id, i) => {
    const k = byId[id] ?? '?';
    self[k] = (self[k] ?? 0) + (p.timeDeltas[i] ?? 0) / 1000;
  });
  return Object.entries(self)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
    .map(([fn, ms]) => ({ fn, ms: Math.round(ms) }));
}
