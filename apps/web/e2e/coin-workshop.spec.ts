/**
 * The workshop on a coin level: a bot's trade type is Spot or Perpetual, and a perpetual has its own
 * leverage setting and margin mode beside it, kept with the fund. A stock level's fund bar is as it was.
 */
import { expect, type Page, test } from '@playwright/test';
import { openWithSave } from './seed.ts';

async function openLevel(page: Page, id: string): Promise<void> {
  await page.waitForFunction(() => 'tickerbots' in window);
  await page.evaluate(
    (lv) =>
      (
        window as unknown as { tickerbots: { useStore: { getState(): { openLevel(id: string): void } } } }
      ).tickerbots.useStore
        .getState()
        .openLevel(lv),
    id,
  );
}

const SAVE = {
  drafts: {},
  versions: {},
  setups: {},
  progress: { L1: [true, true, true] },
  tutorialSeen: true,
};

test('a perpetual’s leverage and margin are chosen in the fund bar, kept, and run', async ({ page }) => {
  await openWithSave(page, SAVE);
  await openLevel(page, 'C2');
  const bar = page.locator('.trade-type');
  await expect(bar.getByRole('button', { name: 'Perpetual', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(bar.getByRole('button', { name: 'Spot', exact: true })).toBeVisible();

  const leverage = page.getByRole('group', { name: 'Leverage for the Scalper' });
  const margin = page.getByRole('group', { name: 'Margin for the Scalper' });
  // The level allows up to 20×, and the starter is on 20× isolated.
  await expect(leverage.getByRole('button')).toHaveText(['1×', '2×', '3×', '5×', '10×', '20×']);
  await expect(leverage.getByRole('button', { name: '20×' })).toHaveAttribute('aria-pressed', 'true');
  await expect(margin.getByRole('button', { name: 'Isolated' })).toHaveAttribute('aria-pressed', 'true');
  const note = bar.locator('.trade-type-note');
  await expect(note).toHaveText(
    'Up to 20×, long or short. A move of about 4.5% against a position closes it by force.',
  );

  await leverage.getByRole('button', { name: '5×' }).click();
  await expect(leverage.getByRole('button', { name: '5×' })).toHaveAttribute('aria-pressed', 'true');
  await expect(note).toHaveText(
    'Up to 5×, long or short. A move of about 19.5% against a position closes it by force.',
  );
  await margin.getByRole('button', { name: 'Cross' }).click();
  await expect(note).toHaveText(
    'Up to 5×, long or short. At full size, a move of about 19.5% against it closes it by force, and takes the account with it.',
  );
  // The analyst measures the fund as it now stands.
  await expect(
    page.getByRole('region', { name: 'Impact' }).getByText(/Better by|Worse by|Too close/),
  ).toBeVisible({
    timeout: 20_000,
  });

  // Spot has no settings of its own.
  await bar.getByRole('button', { name: 'Spot', exact: true }).click();
  await expect(leverage).toHaveCount(0);
  await expect(note).toHaveText('Up to 1×, long only. Never closed by force.');
  await bar.getByRole('button', { name: 'Perpetual', exact: true }).click();
  await expect(leverage.getByRole('button', { name: '5×' })).toHaveAttribute('aria-pressed', 'true');

  // The choices are kept with the save.
  await page.waitForTimeout(600);
  await page.reload();
  await openLevel(page, 'C2');
  await expect(leverage.getByRole('button', { name: '5×' })).toHaveAttribute('aria-pressed', 'true');
  await expect(margin.getByRole('button', { name: 'Cross' })).toHaveAttribute('aria-pressed', 'true');

  // And the session runs with them.
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(page.getByRole('region', { name: 'Standings at this moment' })).toBeVisible({
    timeout: 30_000,
  });
});

test('the mission bar names the coin and forecasts the coin stars', async ({ page }) => {
  await openWithSave(page, SAVE);
  await openLevel(page, 'C2');
  await expect(page.locator('.mission-tags .chip-tag').first()).toHaveText('ETH practice day');
  // The starter is closed by force on the practice days: the third star is off track.
  const goals = page.getByRole('list', { name: 'Stars for this level' }).getByRole('listitem');
  await expect(goals.nth(2).getByRole('img')).toHaveAttribute('aria-label', 'off track', { timeout: 20_000 });
  await page.locator('.mission-tags .chip-tag').first().hover();
  await expect(page.getByText(/^A practice coin market modelled on Ether on 5 August 2024/)).toBeVisible();
});

test('each bot of a coin fund has settings of its own', async ({ page }) => {
  await openWithSave(page, SAVE);
  await openLevel(page, 'C4');
  const bar = page.locator('.trade-type');
  // The Coin bot is on spot only.
  await expect(bar.getByRole('button')).toHaveText(['Trade type', 'Spot']);
  await expect(bar.locator('.trade-type-note')).toHaveText('Up to 1×, long only. Never closed by force.');
  await page.getByRole('tab', { name: /Perpetual/ }).click();
  const leverage = page.getByRole('group', { name: 'Leverage for the Perpetual' });
  await expect(leverage.getByRole('button', { name: '20×' })).toHaveAttribute('aria-pressed', 'true');
  await leverage.getByRole('button', { name: '3×' }).click();
  await expect(bar.locator('.trade-type-note')).toContainText('Up to 3×, long or short.');
  await page.getByRole('tab', { name: /Coin/ }).click();
  await expect(page.getByRole('group', { name: 'Leverage for the Coin' })).toHaveCount(0);
  await page.getByRole('tab', { name: /Perpetual/ }).click();
  await expect(leverage.getByRole('button', { name: '3×' })).toHaveAttribute('aria-pressed', 'true');
});

test('a stock level’s trade types are as they were', async ({ page }) => {
  await openWithSave(page, SAVE);
  await openLevel(page, 'L7');
  const bar = page.locator('.trade-type');
  await expect(bar).not.toHaveAttribute('data-dials');
  await expect(bar.getByRole('button')).toHaveText(['Trade type', 'Cash only', 'Margin', 'Futures']);
  await expect(bar.locator('.trade-type-note')).toHaveText('Up to 1×, long only');
  await expect(page.getByRole('group', { name: /^Leverage for/ })).toHaveCount(0);
  await bar.getByRole('button', { name: 'Futures', exact: true }).click();
  await expect(bar.locator('.trade-type-note')).toHaveText('Up to 20×, long or short');
});

/** Add a Post ticket at Start and select it. */
async function addPost(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add action: Post' }).click();
}

test('the ticket editor counts in coins and price steps on a coin level', async ({ page }) => {
  await openWithSave(page, SAVE);
  await openLevel(page, 'C1');
  await addPost(page);
  const editor = page.locator('.inspector');
  await expect(editor.getByLabel('distance behind real price', { exact: true })).toHaveValue('1');
  await expect(editor.locator('.unit')).toContainText(['steps']);
  await editor.getByLabel('size in', { exact: true }).selectOption({ label: 'BTC' });
  await editor.getByLabel('size', { exact: true }).fill('0.25');
  await expect(page.getByRole('button', { name: /Post: buy 0\.25 BTC, 1 step behind real/ })).toBeVisible();
  // The first coin level does not offer the reduce-only setting yet.
  await expect(editor.getByLabel('the order may', { exact: true })).toHaveCount(0);

  await openLevel(page, 'C2');
  await addPost(page);
  const only = editor.getByLabel('the order may', { exact: true });
  await expect(only).toHaveValue('any');
  await only.selectOption('reduce');
  await expect(
    page.getByRole('button', { name: /Post: buy 20%, 1 step behind real, reduce only/ }),
  ).toBeVisible();

  // A stock level's Post is as it was: cents, and no reduce-only setting.
  await openLevel(page, 'L7');
  await addPost(page);
  await expect(page.getByRole('button', { name: /Post: buy 20%, 1¢ behind real/ })).toBeVisible();
  await expect(editor.getByLabel('the order may', { exact: true })).toHaveCount(0);
  await expect(editor.getByLabel('size in', { exact: true }).locator('option')).toHaveText([
    'percent of your cap',
    'shares',
  ]);
});
