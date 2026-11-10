import { expect, test } from '@playwright/test';

test('build a bot, run a session, inspect a decision, see the debrief', async ({ page }) => {
  await page.goto('/');
  // Fresh storage for a deterministic start.
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  await page.reload();

  // First visit: the tutorial opens by itself and walks the workshop to the end.
  await expect(page.getByRole('dialog', { name: 'You never press buy' })).toBeVisible();
  await page.getByRole('button', { name: 'Show me' }).click();
  for (const title of [
    'Real prices, one shared pit',
    'Your bot is a playbook',
    'Parts are your loadout',
    'Three stars a level',
    'The analyst tests every edit',
    'Run it and watch the battle',
    'Then go live',
  ]) {
    await expect(page.getByRole('dialog', { name: title })).toBeVisible();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
  }
  await expect(page.getByRole('dialog', { name: 'Start in the Academy' })).toBeVisible();
  await page.getByRole('button', { name: 'Start lesson 1' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Lessons' })).toBeVisible();

  // The campaign levels live in the workshop.
  await page.getByRole('button', { name: 'Workshop', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();

  // Add a stop: select Start, add "Open P&L", make it "is below -20".
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add condition: Open P&L' }).click();
  await page.getByLabel('Test', { exact: true }).selectOption('<');
  const value = page.getByLabel('Value', { exact: true });
  await value.fill('-20');
  await page.getByRole('button', { name: 'Add action: Close' }).click();
  await expect(page.getByText('3 of 6 slots').or(page.getByText('4 of 6 slots'))).toBeVisible();
  await expect(page.getByRole('button', { name: /If, priority 2: Open P&L < -20bp/ })).toBeVisible();

  // Run the session and watch it at top speed.
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(page.getByRole('region', { name: 'Standings at this moment' })).toBeVisible();
  await page.getByRole('button', { name: '1000×' }).click();

  // Scrub to the opening bell: the trace shows the decision that bought, lit up.
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('slider', { name: 'Session time' }).fill('0');
  await expect(page.getByText(/^At 0:00 your bot did this: /)).toBeVisible();
  await expect(page.getByRole('button', { name: /Take: buy 25% at the Street, ran$/ })).toHaveCount(1);
  await expect(page.getByRole('button', { name: /Open P&L < -20bp, not reached$/ })).toHaveCount(1);
  // Jump between your fills from the end of the session backwards.
  await page.getByRole('slider', { name: 'Session time' }).fill('479');
  await page.getByRole('button', { name: '◀ your fill' }).click();
  await expect(page.getByText(/^At \d+:\d\d your bot /)).toBeVisible();

  // Play to the end: the debrief explains the score and the stars.
  await page.getByRole('button', { name: /Play|Replay/ }).click();
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Where your P&L came from')).toBeVisible();
  await expect(page.getByText(/earned|not yet/).first()).toBeVisible({ timeout: 30_000 });
});

test('the tutorial can be skipped, and stays closed after a reload', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'You never press buy' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip tutorial' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Skipping lands on the main menu.
  const menu = page.getByRole('navigation', { name: 'Main menu' });
  await expect(menu).toBeVisible();
  // Saving is debounced by a moment.
  await page.waitForTimeout(500);
  await page.reload();
  await expect(menu).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // The menu brings it back.
  await menu.getByRole('button', { name: /^How to play/ }).click();
  await expect(page.getByRole('dialog', { name: 'You never press buy' })).toBeVisible();
});

test('an Academy lab re-tests the bot as you move a knob and counts the settings you try', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  await page.reload();
  await page.getByRole('button', { name: 'Skip tutorial' }).click();
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Academy/ })
    .click();
  const status = page.getByRole('status').filter({ hasText: /hidden days/ });
  // A lesson may ask for a prediction first: commit to any answer.
  const predict = page.getByRole('heading', { name: 'Before you run it' });
  if (await predict.isVisible().catch(() => false)) {
    await page.locator('.ac-options .btn').first().click();
  }
  await expect(status).toContainText('1 setting tried', { timeout: 15_000 });
  const knob = page.locator('.ac-knob input[type=range]').first();
  const min = Number(await knob.getAttribute('min'));
  await knob.fill(String(min));
  await expect(status).toContainText('2 settings tried', { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Understanding run' })).toBeVisible();
});

test('pointing at a market word explains it, and the option turns the words back into plain text', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  await page.reload();
  await page.getByRole('button', { name: 'Skip tutorial' }).click();
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Academy/ })
    .click();

  // Hover: the card says what the word means. Moving away puts it down again.
  const word = page.getByRole('heading', { level: 1 }).getByRole('button', { name: 'Mark to market' });
  await word.hover();
  await expect(page.getByRole('tooltip')).toContainText('Marking to market');
  await page.mouse.move(0, 0);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  // The keyboard reaches it too, and Esc closes the card without opening the options.
  await word.focus();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Options, Display: switch the explanations off.
  await page.keyboard.press('Escape');
  const options = page.getByRole('dialog', { name: 'Options' });
  await expect(options).toBeVisible();
  await options.getByRole('switch', { name: 'Explain market words' }).click();
  await expect(page.locator('.term')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Mark to market' })).toBeVisible();
});
