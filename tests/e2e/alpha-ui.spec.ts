// The alpha interface (M8.7): the journal drawer and its debug tabs, cards in a fan, tooltips for text
// that is cut off, the keys N and backquote, reduced motion. The layout at both sizes and every text
// size is viewer.spec's. Screenshots for the handoff go to test-results/m87-*.png.
import { expect, test, type Page } from '@playwright/test';
import { openGame, playTo, resumed, unfocus, watchConsole } from './helpers';

/** Every card in hand (the Player tab's button), then the drawer closed. */
async function allCards(page: Page): Promise<void> {
  await unfocus(page);
  await page.keyboard.press('`');
  await page.getByTestId('debug-tab-player').click();
  await page.getByTestId('debug-unlockCards').click();
  await expect(page.locator('.hand .card')).toHaveCount(9);
  await page.getByTestId('drawer-close').click();
  await expect(page.getByTestId('drawer')).toHaveCount(0);
}

async function textSize(page: Page, size: 100 | 125 | 150): Promise<void> {
  await page.getByTestId('settings-open').click();
  await page.getByTestId(`text-${size}`).click();
  await page.getByTestId('settings-close').click();
}

/** Whether the element on top at the centre of the selector's box belongs to it. */
const onTop = (page: Page, selector: string): Promise<boolean> =>
  page.evaluate<boolean>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return top !== null && el.contains(top);
  })()`);

test('the drawer: Journal by N, the debug tabs only with debug, widest it leaves every control free', async ({
  page,
}) => {
  test.setTimeout(3 * 60_000);
  const errors = watchConsole(page);
  await openGame(page);
  await playTo(page, 30);
  await page.screenshot({ path: 'test-results/m87-closed-1280x720.png' });

  // N opens it on Journal; no debug tabs without debug
  await expect(page.getByTestId('drawer')).toHaveCount(0);
  await unfocus(page);
  await page.keyboard.press('n');
  await expect(page.getByTestId('drawer')).toHaveAttribute('data-tab', 'journal');
  for (const id of ['journal-hooks', 'journal-stories', 'line-log'])
    await expect(page.getByTestId(id)).toBeAttached();
  await expect(page.locator('[data-testid^="debug-tab-"]')).toHaveCount(0);
  await expect(page.getByTestId('journal-open')).toHaveAttribute('aria-expanded', 'true');
  await page.screenshot({ path: 'test-results/m87-journal-1280x720.png' });
  await page.keyboard.press('n');
  await expect(page.getByTestId('drawer')).toHaveCount(0);

  // the backquote turns debug on and opens the drawer on Tuning, at 480 px
  await page.keyboard.press('`');
  await expect(page.getByTestId('drawer')).toHaveAttribute('data-tab', 'Tuning');
  await expect(page.getByTestId('debug-tab-tuning')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('debug')).toBeVisible();
  expect(Math.round((await page.getByTestId('drawer').boundingBox())?.width ?? 0)).toBe(480);
  await page.screenshot({ path: 'test-results/m87-debug-480.png' });
  // switching tabs never closes it; N goes to Journal, the backquote back to the last debug tab
  await page.getByTestId('debug-tab-wave').click();
  await unfocus(page);
  await page.keyboard.press('n');
  await expect(page.getByTestId('drawer')).toHaveAttribute('data-tab', 'journal');
  await page.keyboard.press('`');
  await expect(page.getByTestId('drawer')).toHaveAttribute('data-tab', 'Wave');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('drawer')).toHaveCount(0);

  // at its widest (60% of the window) the pills, the charge card, the hand and the timeline stay free
  await allCards(page);
  await page.keyboard.press('n');
  await page.getByTestId('drawer-resize').focus();
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('drawer-resize')).toHaveAttribute('aria-valuenow', '768');
  for (const sel of [
    '[data-testid="town"]',
    '[data-testid="journal-open"]',
    '[data-testid="settings-open"]',
    '[data-testid="charge-card"]',
    '[data-testid="play"]',
    '[data-testid="card-loud_bang"]', // the top of the fan
  ])
    expect(await onTop(page, sel), sel).toBe(true);
  const drawer = await page.getByTestId('drawer').boundingBox();
  const timeline = await page.getByTestId('timeline').boundingBox();
  if (!drawer || !timeline) throw new Error('missing layout area');
  expect(drawer.y + drawer.height).toBeLessThanOrEqual(timeline.y);
  // no card, turned in the fan, reaches under the drawer or the timeline
  for (const card of await page.locator('.hand .cards li').all()) {
    const b = await card.boundingBox();
    if (!b) throw new Error('a card without a box');
    expect(b.x + b.width).toBeLessThanOrEqual(drawer.x);
    expect(b.y + b.height).toBeLessThanOrEqual(timeline.y);
  }
  // follow keeps Marti in the free width
  await page.waitForTimeout(800);
  expect(Number(await page.getByTestId('cat-marti').getAttribute('data-x'))).toBeLessThan(drawer.x);
  await page.screenshot({ path: 'test-results/m87-widest.png' });
  // a card and the play button still work
  await page.getByTestId('card-loud_bang').click();
  await expect(page.getByTestId('card-loud_bang')).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: 'test-results/m87-held-1280x720.png' });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('card-loud_bang')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('play').click();
  await expect(page.getByTestId('speed')).toHaveAttribute('data-dir', 'fwd');
  await page.getByTestId('play').click();
  expect(errors).toEqual([]);
});

test('the pin keeps the journal open across a reload', async ({ page }) => {
  test.setTimeout(3 * 60_000);
  const errors = watchConsole(page);
  await openGame(page);
  await playTo(page, 10);
  await page.getByTestId('journal-open').click();
  await page.getByTestId('drawer-pin').click();
  await expect(page.getByTestId('drawer-pin')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(300);
  await page.reload();
  await resumed(page);
  await expect(page.getByTestId('drawer')).toHaveAttribute('data-tab', 'journal');
  await page.getByTestId('drawer-pin').click();
  await page.getByTestId('drawer-close').click();
  await page.reload();
  await resumed(page);
  await expect(page.getByTestId('drawer')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('keys 1 to 9 hold cards and lift them; Tab reaches the pills, the drawer and the charge card', async ({
  page,
}) => {
  test.setTimeout(3 * 60_000);
  const errors = watchConsole(page);
  await openGame(page);
  await allCards(page);
  await page.keyboard.press('4');
  const fourth = page.locator('.hand .card').nth(3);
  await expect(fourth).toHaveAttribute('aria-pressed', 'true');
  await expect(fourth.locator('xpath=..')).toHaveAttribute('data-lifted', 'true');
  await expect(page.locator('.hand .lifted .card-face')).toHaveAttribute('data-held', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('.hand .card[aria-pressed="true"]')).toHaveCount(0);

  await page.keyboard.press('n');
  await unfocus(page);
  const visited = new Set<string>();
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    const id = await page.evaluate<string>(
      `document.activeElement?.getAttribute('data-testid') ?? ''`,
    );
    if (id) visited.add(id);
  }
  for (const id of [
    'follow',
    'journal-open',
    'locale-en',
    'settings-open',
    'drawer-tab-journal',
    'drawer-pin',
    'drawer-close',
    'drawer-resize',
    'power-lure',
    'power-gaze',
    'card-something_shiny',
    'play',
  ])
    expect([...visited], id).toContain(id);
  expect(errors).toEqual([]);
});

/** The hand cards whose name is cut off, and those whose name fits. */
const names = (page: Page) =>
  page.evaluate<{ cut: string[]; fits: string[] }>(`(() => {
    const out = { cut: [], fits: [] };
    for (const b of document.querySelectorAll('.hand .card')) {
      const n = b.querySelector('.name');
      (n.dataset.cut === 'true' ? out.cut : out.fits).push(b.dataset.testid);
    }
    return out;
  })()`);

async function tooltips(page: Page, label: string): Promise<void> {
  await page.waitForTimeout(300); // the names are measured on the next frame
  const { cut, fits } = await names(page);
  expect(cut.length, `${label}: a card name cut off`).toBeGreaterThan(0);
  const card = page.getByTestId(cut[0] ?? '');
  await card.focus();
  const tip = page.getByRole('tooltip');
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText((await card.locator('.name').textContent()) ?? '');
  expect(await card.getAttribute('aria-describedby')).toContain(await tip.getAttribute('id'));
  await page.screenshot({ path: `test-results/m87-tooltip-${label}.png` });
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  if (fits.length > 0) {
    await page.getByTestId(fits[0] ?? '').focus();
    await page.waitForTimeout(400);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  }
  await unfocus(page);
}

test('a card name cut off shows in full in a tooltip; one that fits gets none (150% text, Russian)', async ({
  page,
}) => {
  test.setTimeout(3 * 60_000);
  const errors = watchConsole(page);
  await openGame(page);
  await allCards(page);
  await tooltips(page, 'en-100');
  expect((await names(page)).fits.length, 'a card name that fits').toBeGreaterThan(0);
  await textSize(page, 150);
  await tooltips(page, 'en-150');
  await page.screenshot({ path: 'test-results/m87-text-150-1280x720.png' });
  await textSize(page, 100);
  await page.getByTestId('locale-ru').click();
  await tooltips(page, 'ru-100');
  await page.getByTestId('locale-en').click();
  // hovering lifts a card and shows its whole face above the fan
  await page.getByTestId('card-box').hover();
  await expect(page.locator('.hand .lifted .card-face')).toHaveAttribute('data-card', 'box');
  expect(errors).toEqual([]);
});

test('at 1024×640 and 150% text the pills keep their names, the drawer and the cards stay usable', async ({
  page,
}) => {
  test.setTimeout(3 * 60_000);
  const errors = watchConsole(page);
  await openGame(page);
  await page.setViewportSize({ width: 1024, height: 640 });
  await allCards(page);
  await textSize(page, 150);
  await page.screenshot({ path: 'test-results/m87-closed-1024x640-150.png' });
  for (const id of ['follow', 'journal-open', 'settings-open'])
    await expect(page.getByTestId(id)).toHaveAccessibleName(/\S/);
  await unfocus(page);
  await page.keyboard.press('n');
  await page.screenshot({ path: 'test-results/m87-journal-1024x640-150.png' });
  await page.keyboard.press('2');
  await page.screenshot({ path: 'test-results/m87-held-1024x640-150.png' });
  await page.keyboard.press('Escape');
  await page.keyboard.press('`');
  await page.screenshot({ path: 'test-results/m87-debug-1024x640-150.png' });
  expect(await onTop(page, '[data-testid="charge-card"]')).toBe(true);
  expect(await onTop(page, '[data-testid="play"]')).toBe(true);
  expect(errors).toEqual([]);
});

test('reduced motion: no fan or lift animation, the journal pulse is a still outline', async ({
  page,
}) => {
  test.setTimeout(3 * 60_000);
  const errors = watchConsole(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openGame(page);
  await allCards(page);
  const running = () =>
    page.evaluate<number>(
      `document.getAnimations().filter((a) => a.playState === 'running' &&
        Number(a.effect?.getTiming().duration) > 1).length`,
    );
  await page.getByTestId('card-box').hover();
  expect(await running()).toBe(0);
  await page.keyboard.press('5');
  expect(await running()).toBe(0);
  await page.keyboard.press('Escape');
  // the `notready` hint pulses the journal button: with reduced motion, a still outline
  const pulse = await page.evaluate<{ animation: string; outline: string }>(`(() => {
    const b = document.querySelector('[data-testid="journal-open"]');
    b.setAttribute('data-pulse', 'true');
    const cs = getComputedStyle(b);
    return { animation: cs.animationName, outline: cs.outlineStyle };
  })()`);
  expect(pulse).toEqual({ animation: 'none', outline: 'solid' });
  expect(errors).toEqual([]);
});
