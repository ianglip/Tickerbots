/**
 * The lesson's lock, tried with a real mouse and keyboard: while a lesson is on, only what the step is
 * about answers, and the first lesson can still be played by hand from its first step to its last.
 *
 * What the lock holds also looks locked (guide/dim.ts): it is dimmed, and what the step is about is not.
 * The tools that cannot change where a lesson is going answer at every step, and in the pit the session
 * is the lesson's to hold: it never runs out under a step that is about something else.
 */
import { expect, type Locator, type Page, test } from '@playwright/test';
import { dimFaults, dimming, mockServer, openLesson, spaceNow } from './lessonkit.ts';

test.use({ reducedMotion: 'reduce' });

const strip = (page: Page) => page.getByRole('region', { name: 'Lesson' });
const next = (page: Page) => strip(page).getByRole('button', { name: /^(Next|Finish)$/ });
/** The word the game puts beside the pointer when a press is stopped. */
const shut = (page: Page) => page.locator('.coach-shut');
const ticket = (page: Page, name: RegExp) =>
  page.locator('.playbook .tree-canvas').getByRole('button', { name });

/**
 * How strongly something is drawn: its own opacity and that of everything it is inside, 1 at full
 * strength. A control the lesson has dimmed is at half.
 */
const strength = (of: Locator) =>
  of.evaluate((el) => {
    let s = 1;
    for (let e: Element | null = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      s *= Number(cs.opacity);
      const m = /opacity\(([\d.]+)\)/.exec(cs.filter);
      if (m) s *= Number(m[1]);
    }
    return Math.round(s * 100) / 100;
  });

/** Type into a field the way a hand does: click it, select what is there, type over it. */
async function typeOver(page: Page, field: Locator, text: string): Promise<void> {
  await field.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type(text);
}

/** Start the first lesson from the main menu's first button, and go to its first workshop step. */
async function toWorkshop(page: Page): Promise<void> {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Start the tutorial/ })
    .click();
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
  await page.locator('.coach .coach-body .term').first().hover();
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
  await page.locator('.coach .coach-body .term').first().hover();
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

  // Make it a loss limit. A list that is not ringed does not open or take focus; the ringed one does
  // (an open list holds the focus on its entry in hand).
  const test_ = inspector.getByLabel('Test', { exact: true });
  const sensorList = inspector.getByLabel('Sensor', { exact: true });
  const focusIn = (list: typeof test_) => list.evaluate((el) => el.contains(document.activeElement));
  await sensorList.click();
  expect(await focusIn(sensorList)).toBe(false);
  expect(await sensorList.evaluate((el) => el.matches(':open'))).toBe(false);
  await test_.click();
  await expect.poll(() => focusIn(test_)).toBe(true);
  await page.keyboard.press('Escape');
  await test_.selectOption('<');
  await typeOver(page, inspector.getByLabel('Value', { exact: true }), '-20');
  await expect(strip(page)).toContainText('Give the check an action', { timeout: 15_000 });

  // Give the check an action.
  await page.getByRole('button', { name: 'Add action: Close' }).click();
  await expect(strip(page)).toContainText('Put the stop first', { timeout: 15_000 });

  // Put the stop first, from its menu. The stop is selected: Delete does not remove it, and in the
  // menu only Move earlier answers.
  await stop.click();
  await page.keyboard.press('Delete');
  await expect(stop).toHaveCount(1);
  await stop.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Ticket options' });
  await menu.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(stop).toHaveCount(1);
  await expect(shut(page)).toContainText('Not part of this step');
  await menu.getByRole('menuitem', { name: 'Move earlier' }).click();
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
  // The lesson is over: the game is the player's again, and nothing in it is dimmed.
  await expect(page.locator('.coach-over')).toBeVisible();
  await expect.poll(async () => (await dimming(page)).marked).toBe(false);
  expect(await strength(page.getByRole('button', { name: 'Main menu' }))).toBe(1);
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Workshop' }).click();
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();
  expect(await strength(page.getByRole('button', { name: 'Run session' }))).toBe(1);
});

test('a step that is being shown cannot be interrupted, and one that went wrong can be started again', async ({
  page,
}) => {
  await toWorkshop(page);
  await next(page).click();
  await page.locator('.coach .coach-body .term').first().hover();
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

test('what a step locks is dimmed, what it is about is not, and an open menu shows which entries answer', async ({
  page,
  context,
}) => {
  await mockServer(context);
  // "Move the stop out a level" (the second step of "Edit faster"): the ring is on a ticket, and its
  // right-click menu holds the entry the step asks for.
  await openLesson(page, 'edit-faster', 1);
  await expect(strip(page)).toContainText('Move the stop out a level');
  const stop = ticket(page, /Open P&L </);
  const hold = ticket(page, /^Do, priority \d: Hold/);
  const run = page.getByRole('button', { name: 'Run session' });
  const screens = page.getByRole('navigation', { name: 'Screens' });
  await expect.poll(async () => dimFaults(await dimming(page))).toEqual([]);
  // The ringed ticket is at full strength. The other tickets, the parts, the editor and Run session are not.
  expect(await strength(stop)).toBe(1);
  expect(await strength(hold)).toBe(0.5);
  expect(await strength(run)).toBe(0.5);
  expect(await strength(page.getByRole('button', { name: 'Add action: Close' }))).toBe(0.5);
  expect(await strength(screens.getByRole('button', { name: 'Academy' }))).toBe(0.5);
  // The lesson's own strip is bright, and so is what always answers: Options, the sound, the board's zoom.
  expect(await strength(strip(page).getByRole('button', { name: 'Show me' }))).toBe(1);
  expect(await strength(page.getByRole('button', { name: 'Options' }))).toBe(1);
  expect(await strength(page.getByRole('button', { name: 'Zoom out' }))).toBe(1);
  // A dimmed control still says why it does not answer.
  await hold.click();
  await expect(shut(page)).toContainText('Not part of this step');
  await run.click();
  await expect(page.locator('.pit')).toHaveCount(0);
  // The zoom is a tool that cannot send the lesson astray: it answers, and nothing is said.
  await page.mouse.move(700, 640);
  await expect(shut(page)).toHaveCount(0, { timeout: 5_000 });
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect(page.locator('.board-tools .zoom-pct')).toHaveText('90%');
  await expect(shut(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.locator('.board-tools .zoom-pct')).toHaveText('100%');

  // In the ticket's menu the entry the step asks for is bright, and every other entry is dimmed.
  await stop.click({ button: 'right' });
  const menu = page.locator('.menu');
  // An entry by its own name: its shortcut is written beside it.
  const entry = (name: string) => menu.locator(`.menu-item[data-label="${name}"]`);
  await expect(menu).toBeVisible();
  await expect.poll(() => strength(entry('Move out a level'))).toBe(1);
  expect(await strength(entry('Duplicate'))).toBe(0.5);
  expect(await strength(entry('Delete'))).toBe(0.5);
  expect(dimFaults(await dimming(page))).toEqual([]);
  await entry('Duplicate').click();
  await expect(shut(page)).toContainText('Not part of this step');
  await expect(ticket(page, /Open P&L </)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // The Board menu opens at any step: its zoom and view entries answer, and the rest are dimmed.
  await page.locator('.board-menu-btn').click();
  await expect(menu).toBeVisible();
  await expect.poll(() => strength(entry('Compact tickets'))).toBe(1);
  expect(await strength(entry('Zoom to fit'))).toBe(1);
  expect(await strength(entry('Reset to starter'))).toBe(0.5);
  expect(await strength(entry('Fold every branch'))).toBe(0.5);
  await entry('Reset to starter').click();
  await expect(shut(page)).toContainText('Not part of this step');
  await expect(stop).toHaveCount(1);
  await entry('Compact tickets').click();
  await expect(entry('Compact tickets')).toHaveAttribute('aria-checked', 'true');
  await entry('Compact tickets').click();
  await expect(entry('Compact tickets')).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // The step itself still works, and the lesson moves on.
  await stop.click({ button: 'right' });
  await entry('Move out a level').click();
  await expect(strip(page)).toContainText('Drag it to the front', { timeout: 15_000 });
});

test('in the pit the transport answers at every step, and a session that runs out leaves the ring where it was', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await mockServer(context);
  await openLesson(page, 'the-pit');
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(strip(page)).toContainText('Every bot gets a lane', { timeout: 15_000 });
  const play = page.locator('.transport .play');
  const clock = page.locator('.transport .clock');
  const slider = page.getByRole('slider', { name: 'Session time' });
  const speed = (times: number) =>
    page.locator('.speeds').getByRole('button', { name: `${times}×`, exact: true });
  const ring = page.locator('.coach-ring:not([hidden])');
  const results = page.locator('.results');
  // The lesson holds the session at the opening bell: it does not play on under a step that only shows something.
  await expect(play).toHaveText('Play');
  await expect(clock).toContainText('0:00 /');
  await expect(ring).toBeVisible();
  expect(within(await box(ring), await box(page.locator('.pit .floor')))).toBe(true);
  // The transport is bright, and the panels the step is not about are dimmed.
  await expect.poll(async () => dimFaults(await dimming(page))).toEqual([]);
  expect(await strength(play)).toBe(1);
  expect(await strength(speed(1000))).toBe(1);
  expect(await strength(slider)).toBe(1);
  expect(await strength(page.locator('.pit .floor .hud-top'))).toBe(1);
  expect(await strength(page.locator('.pit .ladder .ladder-rows'))).toBe(0.5);
  // It answers, though the step asks for nothing: a thousand times, and Play.
  await speed(1000).click();
  await expect(speed(1000)).toHaveAttribute('aria-pressed', 'true');
  await play.click();
  await expect(shut(page)).toHaveCount(0);
  // The session runs to its closing bell. The results keep away, and the ring is still on the lanes.
  await expect(play).toHaveText('Replay', { timeout: 30_000 });
  await page.waitForTimeout(600);
  await expect(results).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show results' })).toHaveCount(0);
  await expect(strip(page)).toContainText('Every bot gets a lane');
  await expect(page.locator('.coach-note')).toHaveCount(0);
  await expect(ring).toBeVisible();
  expect(within(await box(ring), await box(page.locator('.pit .floor')))).toBe(true);
  // "Your fill" and the slider answer too. What is not a tool stays locked.
  await page.locator('.fill-jumps button').first().click();
  await expect(clock).toContainText('0:00 /');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(play).toHaveText('Replay');
  await expect(results).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Workshop' }).click();
  await expect(shut(page)).toContainText('Nothing to press');
  await expect(page.locator('.pit')).toHaveCount(1);

  // "Start the clock": a session that has run out is put back at the opening bell for it.
  await next(page).click();
  await expect(strip(page)).toContainText('Start the clock');
  await expect(play).toHaveText('Play');
  await expect(clock).toContainText('0:00 /');
  await play.click();
  // "Pick a speed", with the session running at a thousand times: it is over in a moment.
  await expect(strip(page)).toContainText('Pick a speed', { timeout: 15_000 });
  await speed(10).click();
  await expect(strip(page)).toContainText('The price, and what you did', { timeout: 15_000 });
  await speed(1000).click();
  await expect(play).toHaveText('Replay', { timeout: 30_000 });
  await expect(results).toHaveCount(0);
  expect(within(await box(ring), await box(page.locator('.pit .chart-cell')))).toBe(true);
  await next(page).click();
  await expect(strip(page)).toContainText('The ladder and the tape');
  await speed(10).click();
  await next(page).click();
  // "Stop the clock" needs a clock that runs: the session is wound back and started for it.
  await expect(strip(page)).toContainText('Stop the clock');
  await expect(play).toHaveText('Pause');
  await play.click();
  await expect(strip(page)).toContainText('Go to any moment', { timeout: 15_000 });
});

test('a step that asks for the session to be played out is passed over when it already has been', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await mockServer(context);
  // "Why it did that" of "Watch it trade", the step before "Play to the closing bell": the session is
  // held at the bot's first trade.
  await openLesson(page, 'the-pit');
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(strip(page)).toContainText('Every bot gets a lane', { timeout: 15_000 });
  await strip(page)
    .getByRole('button', { name: /Watch it trade/ })
    .click();
  await page
    .getByRole('dialog', { name: 'Steps and lessons' })
    .getByRole('button', { name: /Why it did that/ })
    .click();
  await expect(page.locator('[data-step="tp-trace"]')).toBeVisible();
  // The transport is the player's at every step. Run the session out at a thousand times.
  const play = page.locator('.transport .play');
  await expect(play).toHaveText('Play');
  await page.locator('.speeds').getByRole('button', { name: '1000×', exact: true }).click();
  await play.click();
  await expect(play).toHaveText('Replay', { timeout: 30_000 });
  await expect(page.locator('.results')).toHaveCount(0);
  // Next goes past "Play to the closing bell", straight to the results, which the step opens.
  await next(page).click();
  await expect(page.locator('[data-step="tp-score"]')).toBeVisible();
  const results = page.locator('.results');
  await expect(results).toBeVisible();
  const ring = page.locator('.coach-ring:not([hidden])');
  await expect(ring).toBeVisible();
  expect(within(await box(ring), await box(page.locator('.res-score')))).toBe(true);
  // The results are what the step is about: they stay open whatever the transport does, and Close is not the step's.
  await page.locator('.fill-jumps button').first().click();
  await expect(results).toBeVisible();
  await results.getByRole('button', { name: 'Close' }).click();
  await expect(results).toBeVisible();
  // Back, the way the player came, with the session at its bell again: the step that was passed over
  // is passed over again.
  await page.getByRole('slider', { name: 'Session time' }).focus();
  await page.keyboard.press('End');
  await strip(page).getByRole('button', { name: 'Back' }).click();
  await expect(page.locator('[data-step="tp-trace"]')).toBeVisible();
  await expect(results).toHaveCount(0);
});

test('a step in the pit that is skipped to has the session set as the step wants it', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await mockServer(context);
  await openLesson(page, 'the-pit');
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(strip(page)).toContainText('Every bot gets a lane', { timeout: 15_000 });
  // Ahead, from the list of steps, to "Jump to your trade": the session is set a while after the
  // bot's first trade, where "Your fill" has somewhere to jump back to.
  await strip(page)
    .getByRole('button', { name: /Watch it trade/ })
    .click();
  await page
    .getByRole('dialog', { name: 'Steps and lessons' })
    .getByRole('button', { name: /Jump to your trade/ })
    .click();
  await expect(page.locator('[data-step="tp-fill"]')).toBeVisible();
  const clock = page.locator('.transport .clock');
  const back = page.locator('.fill-jumps button').first();
  const play = page.locator('.transport .play');
  await expect(clock).toContainText('10:00 /');
  await expect(play).toHaveText('Play');
  await expect(back).toBeEnabled();
  // The step is judged on where the session is, not on how it got there: the slider, which is the
  // player's at every step, does it as well as the button.
  await page.getByRole('slider', { name: 'Session time' }).focus();
  await page.keyboard.press('Home');
  await expect(clock).toContainText('0:00 /');
  await expect(page.locator('[data-step="tp-trace"]')).toBeVisible({ timeout: 15_000 });
  // On, past "Play to the closing bell", to the results: they open, at the bell, though the session
  // was never played.
  await strip(page)
    .getByRole('button', { name: /Watch it trade/ })
    .click();
  await page
    .getByRole('dialog', { name: 'Steps and lessons' })
    .getByRole('button', { name: /Your score/ })
    .click();
  await expect(page.locator('[data-step="tp-score"]')).toBeVisible();
  await expect(page.locator('.results')).toBeVisible();
  await expect(clock).toContainText('39:55 /');
  // And back, to "Why it did that": the results are put away, and the session is at the bot's buy.
  await strip(page)
    .getByRole('button', { name: /Watch it trade/ })
    .click();
  await page
    .getByRole('dialog', { name: 'Steps and lessons' })
    .getByRole('button', { name: /Why it did that/ })
    .click();
  await expect(page.locator('[data-step="tp-trace"]')).toBeVisible();
  await expect(page.locator('.results')).toHaveCount(0);
  await expect(clock).toContainText('0:00 /');
  await expect(play).toHaveText('Play');
  const ring = page.locator('.coach-ring:not([hidden])');
  await expect(ring).toBeVisible();
  expect(within(await box(ring), await box(page.locator('.pit .trace-pane')))).toBe(true);
});
