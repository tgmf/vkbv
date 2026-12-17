// The rules of 2026-12-16 in the browser (M8.4), in the debug mode on seed 49598663 (requested seed 1,
// vetted; the rain starts at 664): pins ahead of the edge wait in the stack and playback fires them; a
// unique card is withdrawn and moved, by hand and by Delete; a withdrawn lure's cost returns over playback
// as afterglow, never from scrubbing. M8.4.1: no fray; Marti on the beach after the boat sailed gets
// the `boat_gone` hint and no upturned boat. Screenshots: test-results/m84-*.png, m841-*.png.
import { expect, test, type Page } from '@playwright/test';
import { charge, goTo, landEdit, playTo, playhead, tickXY, watchConsole } from './helpers';

const SEED = 49598663;

async function openDev(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`./?dev=1&seed=${SEED}`);
  await expect(page.locator('html')).toHaveAttribute('data-sim', 'ready');
  await expect(page.getByTestId('scene')).toHaveAttribute('data-tick', '0', { timeout: 30_000 });
  await expect(page.getByTestId('playhead')).toHaveAttribute('data-streamed', '');
}

const afterglow = async (page: Page) =>
  Number(await page.getByTestId('afterglow').getAttribute('data-afterglow'));

test('pins ahead of the edge wait in the stack; playback fires them at their ticks', async ({
  page,
}) => {
  test.setTimeout(5 * 60_000);
  const errors = watchConsole(page);
  await openDev(page);
  // road_both's five pins, the edge at 0: every one waits ahead
  await page.getByTestId('pinset').selectOption('road_both');
  const stack = page.getByTestId('ahead');
  await expect(stack).toHaveAttribute('data-count', '5');
  await expect(page.locator('[data-testid^="pin-"]')).toHaveCount(0);
  await stack.focus();
  await expect(page.getByTestId('ahead-road_both.4')).toBeVisible();
  await page.screenshot({ path: 'test-results/m84-ahead.png' });
  // playback reaches tea_break (180) and box (200): they leave the stack, land on the bar and fire
  await playTo(page, 205);
  await expect(stack).toHaveAttribute('data-count', '3');
  for (const id of ['road_both.3', 'road_both.4']) {
    const pin = page.getByTestId(`pin-${id}`);
    await expect(pin).toBeVisible();
    await expect(pin).toHaveAttribute('data-fill', 'full');
  }
  await page.screenshot({ path: 'test-results/m84-ahead-fired.png' });
  expect(errors).toEqual([]);
});

test('a unique card is withdrawn and moved, by hand and by Delete', async ({ page }) => {
  test.setTimeout(5 * 60_000);
  const errors = watchConsole(page);
  await openDev(page);
  await page.getByTestId('debug-tab-player').click();
  await page.getByTestId('debug-unlockCards').click();
  await playTo(page, 60);
  const play = async () => {
    await page.getByTestId('card-loud_bang').click();
    await expect(page.getByTestId('card-loud_bang')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('place-flat.study').focus();
    await page.keyboard.press('Enter');
    await landEdit(page);
  };
  const pin = page.locator('[data-testid^="pin-"][data-unique="true"]');

  await play();
  await expect(pin).toHaveCount(1);
  await expect(pin).toHaveAttribute('data-tick', '60');
  await expect(page.getByTestId('card-loud_bang')).toHaveCount(0); // pinned
  await page.screenshot({ path: 'test-results/m84-unique-pinned.png' });

  // moved by hand: dragged from 60 to 40
  const box = await pin.boundingBox();
  if (!box) throw new Error('no pin');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const [x40, y] = await tickXY(page, 40);
  await page.mouse.move(x40, y, { steps: 8 });
  await page.mouse.up();
  await landEdit(page);
  await expect(pin).toHaveAttribute('data-tick', '40');

  // withdrawn by Delete: back in the hand
  await pin.focus();
  await page.keyboard.press('Delete');
  await landEdit(page);
  await expect(pin).toHaveCount(0);
  await expect(page.getByTestId('card-loud_bang')).toBeVisible();

  // played again, withdrawn by hand (its ×): back in the hand again, never discarded
  await goTo(page, 60);
  await play();
  await expect(pin).toHaveCount(1);
  await pin.hover();
  await page.locator('[data-testid^="withdraw-"]').dispatchEvent('pointerdown');
  await landEdit(page);
  await expect(pin).toHaveCount(0);
  await expect(page.getByTestId('card-loud_bang')).toBeVisible();
  await page.screenshot({ path: 'test-results/m84-unique-back.png' });
  expect(errors).toEqual([]);
});

test('a withdrawn lure’s cost returns over playback as afterglow, never from scrubbing', async ({
  page,
}) => {
  test.setTimeout(8 * 60_000);
  const errors = watchConsole(page);
  await openDev(page);
  await playTo(page, 680); // the rain started at 664: the charge floor pays for the lure
  expect(await charge(page)).toBeGreaterThanOrEqual(100);
  const start = await charge(page);
  // the lure's button pulses (it is the lure's moment, assist mode): it never stands still for a click
  await page.getByTestId('power-lure').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('power-lure')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('place-flat.door').focus();
  await page.keyboard.press('Enter');
  await landEdit(page);
  expect(await charge(page)).toBe(start - 100);

  const lure = page.locator('[data-testid^="pin-"][data-tick="680"]');
  await lure.focus();
  await page.keyboard.press('Delete');
  await landEdit(page);
  // the cost is not refunded: 800‰ of it is afterglow (charge.afterglowReturnPerMille)
  expect(await charge(page)).toBe(start - 100);
  expect(await afterglow(page)).toBe(80);
  // the debug tabs' drawer: hidden for the pictures
  await page.addStyleTag({ content: '[data-testid="drawer"] { display: none; }' });
  if (await page.getByTestId('hint-dismiss').isVisible())
    await page.getByTestId('hint-dismiss').click();
  await page.screenshot({ path: 'test-results/m84-afterglow.png' });
  await page
    .getByTestId('charge-card')
    .screenshot({ path: 'test-results/m84-afterglow-panel.png' });

  // scrubbing back returns nothing
  await page.mouse.click(...(await tickXY(page, 650)));
  await expect.poll(() => playhead(page)).toBeLessThanOrEqual(652);
  const at = await playhead(page);
  expect([await charge(page), await afterglow(page)]).toEqual([start - 100, 80]);
  // ten ticks of playback return 2 each (charge.afterglowPerTick)
  await goTo(page, at + 10);
  expect([await charge(page), await afterglow(page)]).toEqual([start - 80, 60]);
  await page
    .getByTestId('charge-card')
    .screenshot({ path: 'test-results/m84-afterglow-returned.png' });
  expect(errors).toEqual([]);
});

test('the boat has gone: Marti on the beach after it sailed (late_lure, Q-1216-6)', async ({
  page,
}) => {
  test.setTimeout(10 * 60_000);
  const errors = watchConsole(page);
  await openDev(page);
  await page.getByTestId('pinset').selectOption('late_lure');
  // golden late_lure.s1: the boat sails at 1123 and Marti, lured late, sees the empty beach at 1123
  await playTo(page, 1135);
  await expect(page.getByTestId('hint')).toHaveAttribute('data-hint', 'boat_gone', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('object-upturned_boat')).toHaveAttribute('data-visible', '0');
  await expect(page.getByTestId('strike')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/m841-boat-gone.png' });
  // shown once: it does not come back after a scroll back and replay
  await page.getByTestId('hint-dismiss').click();
  await goTo(page, 1100);
  await playTo(page, 1135);
  // (another hint may come up meanwhile, such as the timed `inspect`)
  await expect(page.locator('[data-testid="hint"][data-hint="boat_gone"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
