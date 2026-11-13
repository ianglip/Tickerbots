/**
 * Slips in a lesson, tried with a real mouse and keyboard: what a step asks for cannot be done in the
 * wrong place or with the wrong setting, whatever was changed can be put back, and going back to a
 * step never holds the player there.
 *
 *  - A list the step asks for a choice from offers that choice only, and takes it while the list's
 *    own card is still showing, or from the open list under the pointer.
 *  - A ticket lands only where the step says: anywhere else it goes back, and a clicked part is not
 *    added somewhere the step did not mean.
 *  - A key that acts on a ticket answers only while that ticket is the selected one.
 *  - A step that has had the board changed under it can be started again.
 *  - Back never locks: Next answers on a step the player has been past, and a step found done on the
 *    way back answers on what it used, so a setting made there can be put right.
 */
import { expect, type Locator, type Page, test } from '@playwright/test';
import { mockServer, openLesson } from './lessonkit.ts';

test.use({ reducedMotion: 'reduce' });

const strip = (page: Page) => page.getByRole('region', { name: 'Lesson' });
const next = (page: Page) => strip(page).getByRole('button', { name: /^(Next|Finish)$/ });
const back = (page: Page) => strip(page).getByRole('button', { name: 'Back', exact: true });
const again = (page: Page) => strip(page).getByRole('button', { name: 'Start this step again' });
const shut = (page: Page) => page.locator('.coach-shut');
const ticket = (page: Page, name: RegExp) =>
  page.locator('.playbook .tree-canvas').getByRole('button', { name });
/** Every ticket on the board but Start. */
const tickets = (page: Page) => page.locator('.playbook .tree-canvas .ticket:not(.root)');

async function typeOver(page: Page, field: Locator, text: string): Promise<void> {
  await field.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type(text);
}

/**
 * Choose from a list the way a browser does when a choice is clicked in the open list: it says
 * `input`, lets the page answer, and only then says `change`. (Playwright's own selectOption says
 * both in one breath, which hides a page that undoes the choice in between.)
 */
async function choose(list: Locator, value: string): Promise<void> {
  await list.evaluate(async (el, v) => {
    const select = el as HTMLSelectElement;
    select.value = v;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((done) => setTimeout(done, 0));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

/** Press on something, carry it to a point, and let go there. */
async function carry(page: Page, from: Locator, to: { x: number; y: number }): Promise<void> {
  const box = (await from.boundingBox())!;
  await page.mouse.move(box.x + 24, box.y + 14);
  await page.mouse.down();
  await page.mouse.move(box.x + 34, box.y + 24, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  // The board follows the pointer a frame behind: give it one before letting go.
  await page.waitForTimeout(120);
  await page.mouse.up();
}

test.beforeEach(async ({ context }) => {
  await mockServer(context);
});

test('a list offers the choice the step asks for, takes it under its own card, and the step can be started again', async ({
  page,
}) => {
  await openLesson(page, 'first-bot', 9);
  await expect(strip(page)).toContainText('Make it a loss limit');
  const inspector = page.locator('.inspector');
  const test_ = inspector.getByLabel('Test', { exact: true });
  const value = inspector.getByLabel('Value', { exact: true });
  await ticket(page, /Open P&L/).click();
  await expect(test_).toHaveValue('>');

  // Only "is below" can be chosen, besides the choice the list is on. Another list is left alone.
  await expect(test_.locator('option[value="<"]')).toBeEnabled();
  await expect(test_.locator('option[value=">"]')).toBeEnabled();
  for (const other of ['>=', '<=', '==', '!='])
    await expect(test_.locator(`option[value="${other}"]`)).toBeDisabled();
  await expect(inspector.getByLabel('Sensor', { exact: true }).locator('option:disabled')).toHaveCount(0);

  // The list's card is showing when the choice is made, as it is under a real pointer: a browser
  // then says the choice twice, and the first telling must be the one that is taken.
  await test_.hover();
  await expect(page.locator('.tip-card')).toBeVisible();
  await choose(test_, '<');
  await expect(test_).toHaveValue('<');
  await expect(ticket(page, /Open P&L < 0bp/)).toHaveCount(1);

  // Something was changed, so the step can be put back as it began. Nothing is offered before that.
  await expect(strip(page)).toContainText('Not what you meant?');
  await typeOver(page, value, '-75');
  await again(page).click();
  await expect(ticket(page, /Open P&L > 0bp/)).toHaveCount(1);
  await expect(strip(page)).not.toContainText('Not what you meant?');
  await expect(next(page)).toBeDisabled();

  // Done properly, it moves on, and every choice of the list is open again.
  await ticket(page, /Open P&L/).click();
  await test_.selectOption('<');
  await typeOver(page, value, '-20');
  await expect(strip(page)).toContainText('Give the check an action', { timeout: 15_000 });
  await expect(test_.locator('option:disabled')).toHaveCount(0);
});

test('a list opens as a card of the game’s own, and a click on a choice in it takes the choice', async ({
  page,
}) => {
  await openLesson(page, 'first-bot', 9);
  await expect(strip(page)).toContainText('Make it a loss limit');
  const test_ = page.locator('.inspector').getByLabel('Test', { exact: true });
  await ticket(page, /Open P&L/).click();
  await test_.hover();
  await expect(page.locator('.tip-card')).toBeVisible();

  // Pressed, the list opens over the game; the card of the field under it steps aside.
  await test_.click();
  await expect.poll(() => test_.evaluate((el) => el.matches(':open'))).toBe(true);
  await expect(page.locator('.tip-card')).toBeHidden();
  const picker = await test_.evaluate((el) => {
    const s = getComputedStyle(el, '::picker(select)');
    return { top: s.borderTopColor, shape: s.getPropertyValue('corner-shape') };
  });
  expect(picker.top).toBe('rgb(245, 184, 46)');
  // Only the step's choice can be taken, with the pointer as with the keys.
  await expect(test_.getByRole('option', { name: 'is at least' })).toBeDisabled();
  await test_.getByRole('option', { name: 'is below' }).click();
  await expect(test_).toHaveValue('<');
  await expect.poll(() => test_.evaluate((el) => el.matches(':open'))).toBe(false);
  await expect(ticket(page, /Open P&L < 0bp/)).toHaveCount(1);
});

test('going back holds nobody, and a step found done on the way back can be put right', async ({ page }) => {
  await openLesson(page, 'first-bot', 9);
  await expect(strip(page)).toContainText('Make it a loss limit');
  const inspector = page.locator('.inspector');
  const value = inspector.getByLabel('Value', { exact: true });
  await ticket(page, /Open P&L/).click();
  await inspector.getByLabel('Test', { exact: true }).selectOption('<');
  await typeOver(page, value, '-20');
  await expect(strip(page)).toContainText('Give the check an action', { timeout: 15_000 });
  // The step in hand is the furthest one: it has to be done.
  await expect(next(page)).toBeDisabled();

  // Back to a step that is done: it waits for Next, and what it used still answers.
  await back(page).click();
  await expect(strip(page)).toContainText('Make it a loss limit');
  await expect(next(page)).toBeEnabled();
  await typeOver(page, value, '-35');
  await expect(ticket(page, /Open P&L < -35bp/)).toHaveCount(1);
  // Undone by the player's own hand, it is theirs to put right: by hand, or by starting it again.
  await expect(next(page)).toBeDisabled();
  await again(page).click();
  await expect(ticket(page, /Open P&L < -20bp/)).toHaveCount(1);
  await expect(next(page)).toBeEnabled();
  // It did not move on by itself: the player came back to look.
  await page.waitForTimeout(1_600);
  await expect(strip(page)).toContainText('Make it a loss limit');

  // Further back, to a step whose check no longer holds (another ticket is selected now): it was
  // done on the way here, so Next answers at once, and so does its own control.
  await back(page).click();
  await expect(strip(page)).toContainText('Add a loss check');
  await back(page).click();
  await expect(strip(page)).toContainText('Buy a smaller position');
  await expect(next(page)).toBeEnabled();
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(shut(page)).toContainText('or press Next');
  await expect(page.locator('.pit')).toHaveCount(0);

  // Forward again without doing anything over, up to the step that was never done.
  await next(page).click();
  await expect(strip(page)).toContainText('Add a loss check');
  await next(page).click();
  await expect(strip(page)).toContainText('Make it a loss limit');
  await next(page).click();
  await expect(strip(page)).toContainText('Give the check an action');
  await expect(next(page)).toBeDisabled();
  await expect(tickets(page)).toHaveCount(3);
});

test('a ticket lands only where the step says, and a clicked part is not added somewhere else', async ({
  page,
}) => {
  await openLesson(page, 'edit-faster', 6);
  await expect(strip(page)).toContainText('Drag a part onto the board');
  const part = page.getByRole('button', { name: 'Add condition: Open P&L' });
  const stop = ticket(page, /Open P&L < -20bp/);
  const clock = ticket(page, /Clock = 0/);
  const before = await tickets(page).count();

  // A click would add the part at the end of Start, where the step does not put it.
  await part.click();
  await expect(shut(page)).toContainText('does not put it there');
  await expect(tickets(page)).toHaveCount(before);

  // Let go in the wrong slot, after the Clock check: the part goes back to the list.
  const far = (await clock.boundingBox())!;
  await carry(page, part, { x: far.x + far.width + 10, y: far.y + far.height / 2 });
  await expect(tickets(page)).toHaveCount(before);
  await expect(shut(page)).toContainText('does not put it there');
  // Squarely on a check, where it would go under it: no.
  await carry(page, part, { x: far.x + far.width / 2, y: far.y + far.height / 2 });
  await expect(tickets(page)).toHaveCount(before);
  // Nothing changed, so there is nothing to start again.
  await expect(strip(page)).not.toContainText('Not what you meant?');

  // In the slot just after the stop it lands, and the step goes on to its value.
  const near = (await stop.boundingBox())!;
  await carry(page, part, { x: near.x + near.width + 10, y: near.y + near.height / 2 });
  await expect(tickets(page)).toHaveCount(before + 1);
  await expect(ticket(page, /priority 2: Open P&L > 0bp/)).toHaveCount(1);
  await typeOver(page, page.locator('.inspector').getByLabel('Value', { exact: true }), '50');
  await expect(strip(page)).toContainText('Copy an action across', { timeout: 15_000 });
});

test('a key that acts on a ticket answers only while that ticket is the selected one', async ({ page }) => {
  await openLesson(page, 'edit-faster', 7);
  await expect(strip(page)).toContainText('Copy an action across');
  const close = ticket(page, /^Do, priority \d: Close/);
  const win = ticket(page, /Open P&L > 50bp/);
  await expect(close).toHaveCount(1);
  await close.click();
  await page.keyboard.press('Control+c');
  await expect(page.locator('.playbook .share-note')).toContainText('Copied');
  // Pasted now, the copy would land beside the Close it was taken from. The key waits for the new check.
  await page.keyboard.press('Control+v');
  await expect(close).toHaveCount(1);
  await expect(shut(page)).toContainText('Not part of this step');
  await win.click();
  await page.keyboard.press('Control+v');
  await expect(close).toHaveCount(2);
  await expect(strip(page)).toContainText('Duplicate a whole rule', { timeout: 15_000 });
});
