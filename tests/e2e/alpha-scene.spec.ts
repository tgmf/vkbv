// The alpha scene (M8.6): screenshots of noon, the lantern in the fog zoomed out, dusk in the rain, night
// and the lure, into test-results/ for the handoff; the backend and GPU the canvas reports; and
// reduced motion: no rain streaks, and a paused world that does not move (no bounce, squash, wave,
// ghost shimmer or wobbling fog edge).
import { expect, test, type Page } from '@playwright/test';
import { landEdit, openGame, playTo, unfocus, watchConsole, zoomOut } from './helpers';

const scene = (page: Page) => page.getByTestId('scene');

test('the alpha scene: noon, the lantern in the fog, dusk in the rain, night', async ({ page }) => {
  test.setTimeout(10 * 60_000);
  const errors = watchConsole(page);
  await openGame(page);
  await expect(scene(page)).toHaveAttribute('data-backend', /^(webgpu|webgl2)$/);
  const backend = await scene(page).getAttribute('data-backend');
  const gpu = await scene(page).getAttribute('data-gpu');
  test.info().annotations.push({ type: 'renderer', description: `${backend}, ${gpu}` });
  console.log(`alpha scene: ${backend}, ${gpu}`);

  await playTo(page, 380); // 12:00
  await expect(scene(page)).toHaveAttribute('data-rain', 'off');
  expect(Number(await page.getByTestId('cat-gavrila').getAttribute('data-ghosts'))).toBeGreaterThan(
    0,
  );
  await page.screenshot({ path: 'test-results/alpha-01-noon.png' });
  await zoomOut(page);
  await page.screenshot({ path: 'test-results/alpha-02-lantern-fog-ghosts.png' });

  await playTo(page, 850); // 19:50, in the rain
  await expect(scene(page)).not.toHaveAttribute('data-rain', 'off');
  await page.screenshot({ path: 'test-results/alpha-03-dusk-rain.png' });

  await playTo(page, 1010); // 22:30
  await page.screenshot({ path: 'test-results/alpha-04-night.png' });
  expect(errors).toEqual([]);
});

// the lure leads Marti to the meeting, which ends the day before dusk: a day of its own
test('the alpha scene: the lure', async ({ page }) => {
  test.setTimeout(10 * 60_000);
  const errors = watchConsole(page);
  await openGame(page);
  // at the front door at 17:35 (as assist.spec)
  await playTo(page, 715);
  await page.getByTestId('power-lure').click();
  await page.getByTestId('place-flat.door').focus();
  await page.keyboard.press('Enter');
  await landEdit(page);
  await unfocus(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('playhead')).toHaveAttribute('data-tick', '716');
  await page.screenshot({ path: 'test-results/alpha-05-lure.png' });
  expect(errors).toEqual([]);
});

test('reduced motion: no streaks, and a paused world stands still', async ({ page }) => {
  test.setTimeout(10 * 60_000);
  const errors = watchConsole(page);
  await openGame(page);
  await playTo(page, 850); // in the rain
  await expect(scene(page)).not.toHaveAttribute('data-rain', 'off');
  // with motion, the paused world still moves (the sea, the streaks, the ghosts' shimmer)
  const a = await scene(page).screenshot();
  await page.waitForTimeout(400);
  expect((await scene(page).screenshot()).equals(a)).toBe(false);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(scene(page)).toHaveAttribute('data-rain', 'off');
  await expect(scene(page)).toHaveAttribute('data-pulse', 'off');
  await page.waitForTimeout(400); // a settle or a stop squash still running ends
  const b = await scene(page).screenshot();
  await page.waitForTimeout(400);
  expect((await scene(page).screenshot()).equals(b)).toBe(true);
  await page.screenshot({ path: 'test-results/alpha-06-reduced-motion.png' });
  expect(errors).toEqual([]);
});
