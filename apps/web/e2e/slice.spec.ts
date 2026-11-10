import { expect, type Page, test } from '@playwright/test';

/**
 * A new player's first visit: the first lesson opens by itself. Put it down, which lands on the
 * Academy's front page. (The lessons themselves are played in lessons.spec.ts.)
 */
async function freshStart(page: Page): Promise<void> {
  // Every test has a browser profile of its own, so this is a first visit.
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'You never press buy' })).toBeVisible();
  await page.getByRole('button', { name: 'Leave lesson' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
}

test('build a bot, run a session, inspect a decision, see the debrief', async ({ page }) => {
  await freshStart(page);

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
  await expect(page.getByText('3 of 100 slots').or(page.getByText('4 of 100 slots'))).toBeVisible();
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

test('the first lesson opens once, and the main menu picks it up where it was put down', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'You never press buy' })).toBeVisible();
  await page.getByRole('button', { name: 'Begin' }).click();
  await expect(page.getByRole('dialog', { name: 'Real prices, one shared pit' })).toBeVisible();
  // Leaving lands on the Academy, where that lesson is the one to pick up.
  await page.getByRole('button', { name: 'Leave lesson' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue at step 2' })).toBeVisible();
  // Saving is debounced by a moment.
  await page.waitForTimeout(500);
  await page.reload();
  // After the first visit the game opens on the main menu, with no lesson over it.
  const menu = page.getByRole('navigation', { name: 'Main menu' });
  await expect(menu).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const resume = menu.getByRole('button', { name: /^Continue/ });
  await expect(resume).toContainText('Lesson: Your first bot, step 2 of');
  await resume.click();
  await expect(page.getByRole('dialog', { name: 'Real prices, one shared pit' })).toBeVisible();
  // The lesson is played on the workshop, with a strip of its own under the top bar.
  await page.getByRole('button', { name: 'Open the workshop' }).click();
  const strip = page.getByRole('region', { name: 'Lesson' });
  await expect(strip).toContainText('Your bot is a playbook');
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();
  // A step that asks for something can be shown: the ghost does it, and the lesson moves on.
  await strip.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(strip).toContainText('Words that explain themselves');
  await strip.getByRole('button', { name: 'Show me' }).click();
  await expect(strip).toContainText('Hear a step read aloud', { timeout: 15_000 });
  await strip.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(strip).toContainText('Pick a ticket');
  // Or done by hand: selecting the ticket is all the step asks.
  await page.getByRole('button', { name: /^If, priority 1: Position = 0%/ }).click();
  await expect(strip).toContainText('A ticket is a sentence', { timeout: 15_000 });
  // What is built in a lesson stays in the lesson: the campaign's level 1 is untouched by it.
  await strip.getByRole('button', { name: 'Next', exact: true }).click();
  await strip.getByRole('button', { name: 'Show me' }).click();
  await expect(strip).toContainText('Add a rule for bad days', { timeout: 15_000 });
  await expect(page.getByText('Take: buy 5% at the Street')).toBeVisible();
  await strip.getByRole('button', { name: 'Leave lesson' }).click();
  await page.getByRole('button', { name: 'Workshop', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Lesson' })).toHaveCount(0);
  await expect(page.getByText('2 of 100 slots')).toBeVisible();
});

test('an Academy lab re-tests the bot as you move a knob and counts the settings you try', async ({
  page,
}) => {
  await freshStart(page);
  // The front page lists every unit; a lab opens from it, and nothing is locked.
  await expect(page.locator('[data-lab]')).toHaveCount(17);
  await expect(page.locator('[data-lab]:disabled')).toHaveCount(0);
  await page.locator('[data-lab="a01"]').click();
  await expect(page.getByRole('navigation', { name: 'Labs' })).toBeVisible();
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
  // The way back to the front page is at the top of the list of labs.
  await page.getByRole('button', { name: 'All units' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
});

test('pointing at a market word explains it, and the option turns the words back into plain text', async ({
  page,
}) => {
  await freshStart(page);
  await page.locator('[data-lab="a01"]').click();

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

test('nothing is read aloud until the speaker is pressed, and a second press stops it', async ({ page }) => {
  await page.goto('/');
  const scene = page.getByRole('dialog', { name: 'You never press buy' });
  await expect(scene).toBeVisible();
  // The lesson does not talk on its own, and there is no switch for a voice any more.
  await expect(page.getByRole('button', { name: /AI voice/ })).toHaveCount(0);
  const speaker = scene.getByRole('button', { name: 'Read aloud' });
  await speaker.hover();
  await expect(scene.getByRole('tooltip')).toContainText('Read aloud');
  await expect(scene.getByRole('tooltip')).toContainText('AI-generated voice');
  await speaker.click();
  const stop = scene.getByRole('button', { name: 'Stop reading' });
  await expect(stop).toBeVisible({ timeout: 10_000 });
  await stop.click();
  await expect(scene.getByRole('button', { name: 'Read aloud' })).toBeVisible();
});
