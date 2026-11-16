/**
 * The simulation worker failing never leaves the player waiting. Its script is kept from loading, as
 * it is for a page left open across an update: the Run button comes back with a sentence, the lab says
 * its test could not be run and offers to try again, and once the script can be had the next press
 * starts a fresh worker and works.
 */
import { expect, type Page, test } from '@playwright/test';
import { openWithSave } from './seed.ts';

const SAVE = { drafts: {}, versions: {}, setups: {}, progress: {}, tutorialSeen: true };
const NOT_STARTED = 'The part of the game that plays sessions could not be started.';

/** Keep the worker's script from loading until `unblock` is called. `tries` counts the times it was asked for. */
async function blockWorker(page: Page): Promise<{ unblock(): Promise<void>; tries(): number }> {
  const script = /\/sim\/worker\.ts/;
  let asked = 0;
  await page.route(script, (route) => {
    asked += 1;
    return route.abort();
  });
  return { unblock: () => page.unroute(script), tries: () => asked };
}

test('a session that cannot be run says so, and Run session tries again', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openWithSave(page, SAVE);
  const { unblock } = await blockWorker(page);
  await page.goto('/workshop');
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();

  const run = page.getByRole('button', { name: 'Run session' });
  await run.click();
  // The button is not left on "Running the session…": it comes back, with why.
  const said = page.getByRole('alert').filter({ hasText: 'The session could not be run.' });
  await expect(said).toContainText(NOT_STARTED);
  await expect(said).toContainText('Press Run session to try again.');
  await expect(run).toBeEnabled();
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();

  // The script can be had again: the next press starts a fresh worker, and the session runs.
  await unblock();
  await run.click();
  await expect(page.getByRole('region', { name: 'Standings at this moment' })).toBeVisible();
  // Its stars are checked on the hidden days by the same fresh worker.
  await page.getByRole('button', { name: '1000×' }).click();
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/^\d of 3 stars$/)).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

test('a lab whose test cannot be run says so, and tries again when asked', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openWithSave(page, SAVE);
  const { unblock, tries } = await blockWorker(page);
  await page.goto('/academy');
  await page.getByRole('button', { name: 'Open the lab' }).click();
  await expect(page.getByRole('navigation', { name: 'Labs' })).toBeVisible();
  // A lab may ask for a prediction before it tests anything: commit to any answer.
  const predict = page.getByRole('heading', { name: 'Before you run it' });
  if (await predict.isVisible().catch(() => false)) await page.locator('.ac-options .btn').first().click();

  const failed = page.getByRole('alert').filter({ hasText: 'This setting could not be tested.' });
  await expect(failed).toContainText(NOT_STARTED);
  // It does not go on saying that it is testing.
  await expect(page.getByText(/^Testing on \d+ hidden days…$/)).toHaveCount(0);

  // Still out of reach: trying again starts another worker, which fails as the first did, and says so again.
  const before = tries();
  await failed.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(tries).toBeGreaterThan(before);
  await expect(failed).toContainText(NOT_STARTED);

  await unblock();
  await failed.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText(/^Tested on \d+ hidden days\. /)).toBeVisible({ timeout: 30_000 });
  await expect(failed).toHaveCount(0);
  expect(errors).toEqual([]);
});
