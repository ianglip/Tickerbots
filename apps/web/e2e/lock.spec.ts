/**
 * The lesson's lock, tried with a real mouse and keyboard: while a lesson is on, only what the step is
 * about answers, and the first lesson can still be played by hand from its first step to its last.
 */
import { expect, type Locator, type Page, test } from '@playwright/test';
import { mockServer, openLesson, spaceNow } from './lessonkit.ts';

test.use({ reducedMotion: 'reduce' });

const strip = (page: Page) => page.getByRole('region', { name: 'Lesson' });
const next = (page: Page) => strip(page).getByRole('button', { name: /^(Next|Finish)$/ });
/** The word the game puts beside the pointer when a press is stopped. */
const shut = (page: Page) => page.locator('.coach-shut');
const ticket = (page: Page, name: RegExp) =>
  page.locator('.playbook .tree-canvas').getByRole('button', { name });

/** Type into a field the way a hand does: click it, select what is there, type over it. */
async function typeOver(page: Page, field: Locator, text: string): Promise<void> {
  await field.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type(text);
}

/** Open the first lesson on its first workshop step. */
async function toWorkshop(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'Bots do the trading' })).toBeVisible();
  await page.getByRole('button', { name: 'Begin' }).click();
  await page.getByRole('button', { name: 'Open the workshop' }).click();
  await expect(strip(page)).toContainText('The playbook');
}

test('while a step only shows something, nothing but the lesson answers', async ({ page }) => {
  await toWorkshop(page);
  // The rest of the game is there to look at, and none of it can be pressed.
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(shut(page)).toContainText('Nothing to press');
  await expect(page.locator('.pit')).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Academy' }).click();
  await page.getByRole('button', { name: 'Main menu' }).click();
  await ticket(page, /^Do, priority 1: Take/).click();
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();
  await expect(strip(page)).toContainText('The playbook');
  await expect(page.getByText('2 of 6 slots')).toBeVisible();
  await expect(
    page.locator('.playbook .ticket[aria-pressed="true"], .playbook .ticket.selected'),
  ).toHaveCount(0);
  // Words still explain themselves, and the options still open for the sound.
  await page.locator('.playbook-head .hint .term').first().hover();
  await expect(page.locator('.tip-card')).toBeVisible();
  await page.getByRole('button', { name: 'Options' }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await expect(options).toBeVisible();
  // In the options the sound is free; the way out of the lesson is the strip's own button.
  await options.getByRole('button', { name: 'Main menu' }).click();
  await options.getByRole('switch', { name: 'Explain market words' }).click();
  await expect(options.getByRole('switch', { name: 'Explain market words' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await options.getByRole('switch', { name: 'Music' }).click();
  await expect(options.getByRole('switch', { name: 'Music' })).toHaveAttribute('aria-checked', 'false');
  await options.getByRole('button', { name: 'Resume' }).click();
  await expect(options).toHaveCount(0);
  await expect(strip(page)).toContainText('The playbook');
});

test('the first lesson is played by hand, and only the ringed control answers at each step', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await toWorkshop(page);
  const position = ticket(page, /^If, priority \d: Position = 0%/);
  const take = ticket(page, /^Do, priority \d: Take/);
  const start = page.getByRole('button', { name: 'Start', exact: true });
  const inspector = page.locator('.inspector');
  const openPl = page.getByRole('button', { name: 'Add condition: Open P&L' });
  const stop = ticket(page, /Open P&L/);

  await next(page).click();
  // Point at a word for its meaning: pointing is all it asks.
  await expect(strip(page)).toContainText('Point at a word for its meaning');
  await page.locator('.playbook-head .hint .term').first().hover();
  await expect(strip(page)).toContainText('Hear a step read aloud', { timeout: 15_000 });
  await page.mouse.move(700, 500);
  await next(page).click();

  // Pick a ticket: the ring is on the check, so the action beside it does not answer.
  await expect(strip(page)).toContainText('Pick a ticket');
  await take.click();
  await expect(shut(page)).toContainText('Not part of this step');
  await expect(inspector.getByLabel('size', { exact: true })).toHaveCount(0);
  // The ringed ticket can be pressed. It cannot be carried off, and a right-click opens no menu.
  const box = (await position.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 14);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 260, { steps: 10 });
  await page.mouse.up();
  await expect(ticket(page, /loose/)).toHaveCount(0);
  await position.click({ button: 'right' });
  await expect(page.locator('.menu')).toHaveCount(0);
  await position.click();
  await expect(strip(page)).toContainText('The ticket editor', { timeout: 15_000 });
  await next(page).click();

  // Buy a smaller position.
  await expect(strip(page)).toContainText('Buy a smaller position');
  await take.click();
  await typeOver(page, inspector.getByLabel('size', { exact: true }), '5');
  await expect(strip(page)).toContainText('Add a loss check', { timeout: 15_000 });

  // Add a loss check: Start first. The part does not answer until Start is selected, and a
  // double click adds one ticket, not two.
  await openPl.click();
  await expect(stop).toHaveCount(0);
  await start.click();
  await openPl.dblclick();
  await expect(strip(page)).toContainText('Make it a loss limit', { timeout: 15_000 });
  await expect(stop).toHaveCount(1);

  // Make it a loss limit. A list that is not ringed does not take focus; the ringed one does.
  const test_ = inspector.getByLabel('Test', { exact: true });
  await inspector.getByLabel('Sensor', { exact: true }).click();
  await expect(inspector.getByLabel('Sensor', { exact: true })).not.toBeFocused();
  await test_.click();
  await expect(test_).toBeFocused();
  await page.keyboard.press('Escape');
  await test_.selectOption('<');
  await typeOver(page, inspector.getByLabel('Value', { exact: true }), '-20');
  await expect(strip(page)).toContainText('Give the check an action', { timeout: 15_000 });

  // Give the check an action.
  await page.getByRole('button', { name: 'Add action: Close' }).click();
  await expect(strip(page)).toContainText('Put the stop first', { timeout: 15_000 });

  // Put the stop first. The stop is selected: Delete does not remove it.
  await stop.click();
  await page.keyboard.press('Delete');
  await expect(stop).toHaveCount(1);
  await inspector.getByRole('button', { name: 'Move earlier' }).click();
  await expect(strip(page)).toContainText('Buy once, at the bell', { timeout: 15_000 });

  // Buy once, at the bell.
  await position.click();
  const sensor = inspector.getByLabel('Sensor', { exact: true });
  await sensor.click();
  await page.keyboard.press('Escape');
  await sensor.selectOption('clock');
  await expect(strip(page)).toContainText('Leave yourself a note', { timeout: 15_000 });

  // Leave yourself a note: the step is done after a few letters, and the rest can still be typed.
  await ticket(page, /Clock/).click();
  const note = inspector.getByLabel('Note', { exact: true });
  await typeOver(page, note, 'buy at the bell');
  await expect(note).toHaveValue('buy at the bell');
  await expect(strip(page)).toContainText('Three stars', { timeout: 15_000 });
  await next(page).click();
  await next(page).click();
  await expect(strip(page)).toContainText('The analyst tests every edit');
  await next(page).click();

  // Run the session.
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(strip(page)).toContainText('Your bot is trading', { timeout: 15_000 });

  await next(page).click();
  // The lesson is over: the game is the player's again.
  await expect(page.locator('.coach-over')).toBeVisible();
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Workshop' }).click();
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();
});

test('a step that is being shown cannot be interrupted, and one that went wrong can be started again', async ({
  page,
}) => {
  await toWorkshop(page);
  await next(page).click();
  await page.locator('.playbook-head .hint .term').first().hover();
  await expect(strip(page)).toContainText('Hear a step read aloud', { timeout: 15_000 });
  await next(page).click();
  await ticket(page, /^If, priority 1: Position = 0%/).click();
  await expect(strip(page)).toContainText('The ticket editor', { timeout: 15_000 });
  await next(page).click();
  await expect(strip(page)).toContainText('Buy a smaller position');
  // While the ghost works, a hand on the board changes nothing.
  await strip(page).getByRole('button', { name: 'Show me' }).click();
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(shut(page)).toContainText('being shown');
  await expect(strip(page)).toContainText('Add a loss check', { timeout: 15_000 });
  await expect(page.locator('.pit')).toHaveCount(0);
});

/** Where something is on screen. */
const box = async (of: Locator) => (await of.boundingBox())!;
/** Whether one box lies inside another, give or take the ring's own margin. */
const within = (a: { x: number; y: number; width: number; height: number }, b: typeof a, slack = 8) =>
  a.x >= b.x - slack &&
  a.y >= b.y - slack &&
  a.x + a.width <= b.x + b.width + slack &&
  a.y + a.height <= b.y + b.height + slack;

test('the ring is drawn on an entry of an open menu and never across the menu from behind', async ({
  page,
  context,
}) => {
  await mockServer(context);
  // "Move out a level", in the right-click menu of a ticket (the second step of "Edit faster").
  await openLesson(page, 'edit-faster', 1);
  await expect(strip(page)).toContainText('Move the stop out a level');
  const ring = page.locator('.coach-ring:not([hidden])');
  const stop = ticket(page, /Open P&L </);
  await expect(ring).toBeVisible();
  expect(within(await box(ring), await box(stop))).toBe(true);
  await stop.click({ button: 'right' });
  const menu = page.locator('.menu');
  await expect(menu).toBeVisible();
  // The ring has moved to the entry, inside the menu; nothing of it is left on the board behind.
  await expect(ring).toHaveAttribute('data-over', '');
  await expect.poll(async () => within(await box(ring), await box(menu))).toBe(true);
  await expect(ring).toHaveCount(1);
});

test('a long menu shows every entry, and in a small window scrolls to the one the step is about', async ({
  page,
  context,
}) => {
  await mockServer(context);
  // "Reset to starter" is the last entry of the Board menu (a step of "Board tools").
  const id = 'your-board';
  const at = 11;
  await openLesson(page, id, at);
  await expect(page.locator('[data-step="yb-reset"]')).toBeVisible();
  await page.locator('.board-menu-btn').click();
  const menu = page.locator('.menu');
  const entry = menu.getByRole('menuitem', { name: 'Reset to starter' });
  const ring = page.locator('.coach-ring:not([hidden])');
  await expect(entry).toBeVisible();
  // At the size the game is made for, the whole menu is on screen: nothing to scroll.
  expect(await menu.evaluate((m) => m.scrollHeight <= m.clientHeight)).toBe(true);
  await expect.poll(async () => within(await box(ring), await box(entry))).toBe(true);
  await page.keyboard.press('Escape');
  // In a short window the menu has to scroll: it scrolls to the ringed entry by itself.
  await page.setViewportSize({ width: 1440, height: 560 });
  await page.locator('.board-menu-btn').click();
  await expect(menu).toBeVisible();
  expect(await menu.evaluate((m) => m.scrollHeight > m.clientHeight)).toBe(true);
  await expect.poll(async () => within(await box(entry), await box(menu), 2), { timeout: 10_000 }).toBe(true);
  await expect.poll(async () => within(await box(ring), await box(menu))).toBe(true);
  await entry.click();
  await expect(page.locator('[data-step="yb-use"]')).toBeVisible({ timeout: 15_000 });
});

test('the lesson’s name lists every step and every lesson: back, ahead, and on to another lesson', async ({
  page,
  context,
}) => {
  await mockServer(context);
  // On the opening card the count line opens the list, over the card.
  await openLesson(page, 'first-bot');
  const scene = page.getByRole('dialog', { name: 'Bots do the trading' });
  await scene.getByRole('button', { name: /Your first bot, step 1 of 19/ }).click();
  const map = page.getByRole('dialog', { name: 'Steps and lessons' });
  await expect(map).toBeVisible();
  await expect(map.locator('[aria-current="step"]')).toContainText('Bots do the trading');
  // Esc puts it away, and opens nothing else.
  await page.keyboard.press('Escape');
  await expect(map).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Options' })).toHaveCount(0);

  // Ahead, past steps never done: the step opens with the bot the lesson has built by then.
  await scene.getByRole('button', { name: /step 1 of 19/ }).click();
  await map.getByRole('button', { name: /Put the stop first/ }).click();
  await expect(page.locator('[data-step="fb-stop-first"]')).toBeVisible();
  await expect.poll(async () => (await spaceNow(page, 'first-bot', 'fb-stop-first')).fresh).toBe(true);
  // The step is locked as usual, and the list still opens from the strip.
  const open = strip(page).getByRole('button', { name: /Your first bot/ });
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(shut(page)).toBeVisible();
  await open.click();
  await expect(map).toBeVisible();
  // In the workshop Esc would open the options: with the list open, it only closes the list.
  await page.keyboard.press('Escape');
  await expect(map).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Options' })).toHaveCount(0);
  await open.click();
  await expect(map).toBeVisible();
  // A press anywhere else puts it away: here, on the far side of the board, clear of the list.
  await page.mouse.click(1400, 700);
  await expect(map).toHaveCount(0);

  // Back, to a step already passed.
  await open.click();
  await map.getByRole('button', { name: /Buy a smaller position/ }).click();
  await expect(page.locator('[data-step="fb-size"]')).toBeVisible();
  await expect.poll(async () => (await spaceNow(page, 'first-bot', 'fb-size')).fresh).toBe(true);

  // Another lesson: it starts, and this one keeps the furthest step reached.
  await open.click();
  await map.getByRole('button', { name: /Edit faster/ }).click();
  await expect(strip(page).getByRole('button', { name: /Edit faster/ })).toBeVisible();
  await strip(page)
    .getByRole('button', { name: /Edit faster/ })
    .click();
  await expect(map.getByRole('button', { name: /Your first bot/ })).toContainText('Carry on at step 12');
  await expect(map.getByRole('button', { name: /Edit faster/ })).toBeDisabled();
});
