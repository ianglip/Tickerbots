import { expect, type Page, test } from '@playwright/test';

const menu = (page: Page) => page.getByRole('navigation', { name: 'Main menu' });

/**
 * A new player's first visit: the main menu, with nothing opened by itself. (The lessons themselves
 * are played in lessons.spec.ts.)
 */
async function freshStart(page: Page): Promise<void> {
  // Every test has a browser profile of its own, so this is a first visit.
  await page.goto('/');
  await expect(menu(page)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** A first visit, and the first lesson started from the main menu's first button. */
async function firstLesson(page: Page): Promise<void> {
  await freshStart(page);
  const next = menu(page).getByRole('button', { name: /^Start the tutorial/ });
  await expect(next).toBeFocused();
  await next.click();
  await expect(page.getByRole('dialog', { name: 'Bots do the trading' })).toBeVisible();
}

/** From the main menu into the Academy's front page. */
async function toAcademy(page: Page): Promise<void> {
  await menu(page)
    .getByRole('button', { name: /^Academy/ })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
}

test('build a bot, run a session, inspect a decision, see the debrief', async ({ page }) => {
  await freshStart(page);

  // The campaign's levels are a list beside the main menu, and are played in the workshop.
  await menu(page)
    .getByRole('button', { name: /^Campaign/ })
    .click();
  await page
    .getByRole('region', { name: 'Campaign' })
    .getByRole('button', { name: /Ring the Bell/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();
  // The first level has no hints: it is the tutorial's.
  await expect(page.getByRole('switch', { name: 'Hints', exact: true })).toHaveCount(0);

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

test('the main menu starts the first lesson, and the Tutorial picks it up where it was put down', async ({
  page,
}) => {
  await firstLesson(page);
  await page.getByRole('button', { name: 'Begin' }).click();
  await expect(page.getByRole('dialog', { name: 'A real stock, and rival bots' })).toBeVisible();
  // Leaving lands on the main menu, with the Tutorial's list open on the lesson to pick up.
  await page.getByRole('button', { name: 'Leave lesson' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const first = page.getByRole('region', { name: 'Tutorial' }).locator('[data-walk="first-bot"]');
  await expect(first).toContainText('Stopped at step 2 of 19');
  await expect(first).toBeFocused();
  // Saving is debounced by a moment.
  await page.waitForTimeout(500);
  await page.goto('/');
  // The game opens on the main menu, with no lesson over it and no list open.
  await expect(menu(page)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Tutorial' })).toHaveCount(0);
  // The menu's entries, in order: there is no "Continue", and Tutorial says where the player is.
  await expect(menu(page).locator('.home-label')).toHaveText([
    'Tutorial',
    'Campaign',
    'Competitive',
    'Academy',
    'Test arena',
    'Options',
  ]);
  // The menu opens on the button above its entries, the thing to do next: here, the lesson put down.
  const next = menu(page).getByRole('button', { name: /^Carry on with the tutorial/ });
  await expect(next).toBeFocused();
  await expect(next).toContainText('Lesson 1 of 4, Your first bot: step 2 of 19');
  const tutorial = menu(page).getByRole('button', { name: /^Tutorial/ });
  await expect(tutorial).toContainText('Lesson 1 of 4: Your first bot');
  // Pointing at an entry selects it, as in any game menu.
  const campaign = menu(page).getByRole('button', { name: /^Campaign/ });
  await campaign.hover();
  await expect(campaign).toBeFocused();
  await tutorial.hover();
  await expect(tutorial).toBeFocused();
  // Enter opens the list on the lesson to carry on with, and Enter again carries on.
  await page.keyboard.press('Enter');
  await expect(first).toBeFocused();
  await expect(first).toContainText('Carry on');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'A real stock, and rival bots' })).toBeVisible();
  // The lesson is played on the workshop, with a strip of its own under the top bar.
  await page.getByRole('button', { name: 'Open the workshop' }).click();
  const strip = page.getByRole('region', { name: 'Lesson' });
  await expect(strip).toContainText('The playbook');
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();
  // A step that asks for something can be shown: the ghost does it, and the lesson moves on.
  await strip.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(strip).toContainText('Point at a word for its meaning');
  await strip.getByRole('button', { name: 'Show me' }).click();
  await expect(strip).toContainText('Hear a step read aloud', { timeout: 15_000 });
  await strip.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(strip).toContainText('Pick a ticket');
  // Or done by hand: selecting the ticket is all the step asks.
  await page.getByRole('button', { name: /^If, priority 1: Position = 0%/ }).click();
  await expect(strip).toContainText('The ticket editor', { timeout: 15_000 });
  // What is built in a lesson stays in the lesson: the campaign's level 1 is untouched by it.
  await strip.getByRole('button', { name: 'Next', exact: true }).click();
  await strip.getByRole('button', { name: 'Show me' }).click();
  await expect(strip).toContainText('Add a loss check', { timeout: 15_000 });
  await expect(page.getByText('Take: buy 5% at the Street')).toBeVisible();
  await strip.getByRole('button', { name: 'Leave lesson' }).click();
  await expect(
    page.getByRole('region', { name: 'Tutorial' }).locator('[data-walk="first-bot"]'),
  ).toContainText('Stopped at step 9 of 19');
  await menu(page)
    .getByRole('button', { name: /^Campaign/ })
    .click();
  await page
    .getByRole('region', { name: 'Campaign' })
    .getByRole('button', { name: /Ring the Bell/ })
    .click();
  await expect(page.getByRole('region', { name: 'Lesson' })).toHaveCount(0);
  await expect(page.getByText('2 of 100 slots')).toBeVisible();
  // On its own level the workshop offers the lesson again, and picks it up at the same step.
  await page.getByRole('button', { name: 'Lesson: Your first bot' }).click();
  await expect(page.getByRole('region', { name: 'Lesson' })).toContainText('Add a loss check');
});

test('an Academy lab re-tests the bot as you move a knob and counts the settings you try', async ({
  page,
}) => {
  await freshStart(page);
  await expect(menu(page).getByRole('button', { name: /^Academy/ })).toContainText('0 of 20 labs passed');
  await toAcademy(page);
  // The front page is the library of labs, by chapter. It lists no lessons, and nothing is locked.
  await expect(page.locator('[data-lab]')).toHaveCount(20);
  await expect(page.locator('[data-lab]:disabled')).toHaveCount(0);
  await expect(page.locator('[data-walk]')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Chapter 5: News, borrowing and teamwork' })).toBeVisible();
  // The lab to take next is the page's one call to action, and is marked in its chapter.
  await expect(page.locator('[data-lab][data-next]')).toHaveAttribute('data-lab', 'a01');
  await expect(page.locator('.hub-next')).toContainText('Mark to market');
  // Under a chapter's labs, a quiet line names the levels where the same ideas are played with hints.
  const played = page.getByRole('region', { name: 'Chapter 3: Signals and edge' }).locator('.hub-played');
  await expect(played).toContainText('Played in the campaign, with hints');
  // A level that is not open yet cannot be gone to from here.
  await expect(played.getByRole('button', { name: 'Level 4: Sniper' })).toBeDisabled();
  // The coin chapter names the levels of the crypto campaign where its ideas are played with hints.
  const coins = page.getByRole('region', { name: 'Chapter 6: Coin markets' }).locator('.hub-played');
  await expect(coins).toContainText('Played in the campaign, with hints');
  await expect(coins.getByRole('button')).toHaveText([
    'Crypto level 1: Never Closes',
    'Crypto level 2: Leverage',
    'Crypto level 3: Funding',
    'Crypto level 4: Cash and Carry',
    'Crypto level 5: Cascade',
    'Crypto level 6: The Exchange',
  ]);
  await expect(coins.getByRole('button', { name: 'Crypto level 2: Leverage' })).toHaveAttribute(
    'title',
    'Needs a star in crypto level 1',
  );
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
  await page.getByRole('button', { name: 'All labs' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  // The lab that was opened has moved on, and the page says how far.
  await expect(page.locator('[data-lab="a01"]')).toHaveAttribute('data-state', 'going');
  // The first chapter is played hands-on in the tutorial, and the page points there.
  await page.getByRole('button', { name: 'Open the tutorial' }).click();
  await expect(page.getByRole('region', { name: 'Tutorial' })).toBeVisible();
});

test('pointing at a market word explains it, and the option turns the words back into plain text', async ({
  page,
}) => {
  await freshStart(page);
  await toAcademy(page);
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
  await firstLesson(page);
  const scene = page.getByRole('dialog', { name: 'Bots do the trading' });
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
