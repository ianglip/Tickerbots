/**
 * The Live screen's price board: a tile's card of numbers, and a stock's day below the board in panels
 * the player arranges. The game server is the lessons' stand-in (lessonkit.ts): two minutes of the feed
 * and a made-up recorded day.
 */
import { expect, type Page, test } from '@playwright/test';
import { mockServer, openLesson } from './lessonkit.ts';
import { openWithSave } from './seed.ts';

test.beforeEach(async ({ context }) => mockServer(context));

async function openLive(page: Page): Promise<void> {
  await openWithSave(page, { drafts: {}, versions: {}, setups: {}, progress: {}, tutorialSeen: true });
  await page.waitForFunction(() => 'tickerbots' in window);
  await page.evaluate(() =>
    (
      window as unknown as { tickerbots: { useStore: { getState(): { go(s: string): void } } } }
    ).tickerbots.useStore
      .getState()
      .go('live'),
  );
  await expect(page.locator('.pulse-cell')).toHaveCount(5);
}

const tile = (page: Page, sym: string) => page.locator(`.pulse-cell[aria-label^="${sym} "]`);
const panels = (page: Page) => page.locator('#market-detail .mk-panel');

test('a tile gives a card of its numbers, and a click opens its day', async ({ page }) => {
  await openLive(page);
  await tile(page, 'SPY').hover();
  const card = page.locator('.tip-card');
  await expect(card).toContainText('SPY: a fund of the 500 biggest US companies');
  await expect(card).toContainText('Since Monday’s close');
  await expect(card).toContainText('Best bid and offer');

  await tile(page, 'SPY').click();
  await expect(tile(page, 'SPY')).toHaveAttribute('aria-expanded', 'true');
  const day = page.locator('#market-detail');
  await expect(day.getByRole('heading', { name: 'SPY' })).toBeVisible();
  await expect(panels(page)).toHaveCount(8);
  await expect(day.locator('[data-panel="news"]')).toContainText('SPY shares rise after the open');
  // SPY is held against the Nasdaq-100 fund; every other stock against SPY.
  await expect(day.locator('[data-panel="market"]')).toContainText('QQQ');

  await tile(page, 'SPY').click();
  await expect(day).toHaveCount(0);
});

test('the panels are moved, resized, hidden and brought back, and the layout is kept', async ({ page }) => {
  await openLive(page);
  await tile(page, 'NVDA').click();
  await expect(panels(page)).toHaveCount(8);

  const price = page.locator('[data-panel="price"]');
  await expect(price).toHaveAttribute('data-size', 'big');
  await price.locator('.mk-size').click();
  await expect(price).toHaveAttribute('data-size', 'full');

  await page.locator('[data-panel="spread"] .mk-hide').click();
  await expect(panels(page)).toHaveCount(7);
  await page.getByRole('button', { name: 'Panels' }).click();
  await page.getByRole('checkbox', { name: 'Spread through the day' }).check();
  await expect(panels(page)).toHaveCount(8);
  await page.getByRole('button', { name: 'Panels' }).click();

  // Carry the biggest moves to the front by its grip.
  const from = (await page.locator('[data-panel="moves"] .mk-grip').boundingBox())!;
  const to = (await page.locator('[data-panel="price"] .mk-grip').boundingBox())!;
  await page.mouse.move(from.x + 5, from.y + 5);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + 10, { steps: 4 });
  await page.mouse.move(to.x + 10, to.y + 10, { steps: 12 });
  await page.mouse.up();
  await expect(panels(page).first()).toHaveAttribute('data-panel', 'moves');

  // The layout is a setting: it is there after a reload.
  await page.waitForTimeout(600);
  await page.reload();
  await page.waitForFunction(() => 'tickerbots' in window);
  await page.evaluate(() =>
    (
      window as unknown as { tickerbots: { useStore: { getState(): { go(s: string): void } } } }
    ).tickerbots.useStore
      .getState()
      .go('live'),
  );
  await tile(page, 'NVDA').click();
  await expect(panels(page).first()).toHaveAttribute('data-panel', 'moves');
  await expect(page.locator('[data-panel="price"]')).toHaveAttribute('data-size', 'full');

  await page.getByRole('button', { name: 'Panels' }).click();
  await page.getByRole('button', { name: 'Reset the layout' }).click();
  await expect(panels(page).first()).toHaveAttribute('data-panel', 'price');
  await expect(page.locator('[data-panel="price"]')).toHaveAttribute('data-size', 'big');
});

test('the lesson on the Live screen opens a day, changes a panel and closes it', async ({ page }) => {
  await openLesson(page, 'go-live', 7);
  const coach = page.locator('.coach');
  for (const step of ['gl-prices', 'gl-panels', 'gl-close-detail']) {
    await expect(coach).toHaveAttribute('data-step', step, { timeout: 15_000 });
    await coach.getByRole('button', { name: 'Show me' }).click();
  }
  await expect(coach).toHaveAttribute('data-step', 'gl-practice', { timeout: 15_000 });
  await expect(page.locator('#market-detail')).toHaveCount(0);
});
