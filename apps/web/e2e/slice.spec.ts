import { expect, test } from '@playwright/test';

test('build a bot, run a session, inspect a decision, see the debrief', async ({ page }) => {
  await page.goto('/');
  // Fresh storage for a deterministic start.
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  await page.reload();

  // The stage select opens on level 1; its briefing's Play button starts it.
  await expect(page.getByRole('tab', { name: /Level 1: Ring the Bell/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('button', { name: /^Play level 1, Ring the Bell/ }).click();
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
  await expect(page.getByText("Your bot's decision at 0:00")).toBeVisible();
  await expect(page.getByRole('button', { name: /Take: buy 25% at the Street, ran$/ })).toHaveCount(1);
  await expect(page.getByRole('button', { name: /Open P&L < -20bp, not reached$/ })).toHaveCount(1);
  // Jump between your fills from the end of the session backwards.
  await page.getByRole('slider', { name: 'Session time' }).fill('479');
  await page.getByRole('button', { name: '◀ your fill' }).click();
  await expect(page.getByText(/Your bot's decision at \d+:\d\d/)).toBeVisible();

  // Play to the end: the debrief explains the score and the stars.
  await page.getByRole('button', { name: /Play|Replay/ }).click();
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Where your P&L came from')).toBeVisible();
  await expect(page.getByText(/earned|not yet/).first()).toBeVisible({ timeout: 30_000 });
});
