/**
 * What a screen reader and the keyboard need of every screen: one main region with one heading at its
 * top, a way past the top bar ("Skip to the game"), and the focus at the start of the new screen when
 * the screen changes (ui/focus.ts), unless something took it on purpose: the main menu's first
 * button, a lesson, an open dialog.
 */
import { expect, type Page, test } from '@playwright/test';
import { openWithSave } from './seed.ts';

/** A player with a star on level 1 and nothing built. */
const SEEN = {
  drafts: {},
  versions: {},
  setups: {},
  progress: { L1: [true, false, false] },
  tutorialSeen: true,
  tutorialSkipped: true,
};

const menu = (page: Page) => page.getByRole('navigation', { name: 'Main menu' });
const nav = (page: Page, id: string) => page.locator(`nav.nav [data-nav="${id}"]`);
const skipLink = (page: Page) => page.getByRole('button', { name: 'Skip to the game' });
/** What has the focus: its tag and its words. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    return at ? `${at.tagName.toLowerCase()}: ${(at.textContent ?? '').replace(/\s+/g, ' ').trim()}` : null;
  });
/** Whether the focus is inside the screen's main region. */
const inMain = (page: Page) => page.evaluate(() => document.activeElement?.closest('main') != null);

/** One main region, with one top heading that says where the player is. */
async function expectScreen(page: Page, heading: string): Promise<void> {
  await expect(page.locator('main')).toHaveCount(1);
  await expect(page.locator('main h1')).toHaveCount(1);
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toHaveCount(1);
}

test.beforeEach(async ({ context }) => {
  // Nothing here needs the game server or the competitive service.
  await context.route('**/api/**', (route) => route.abort());
});

test('every screen has one main region, and a heading of its own at the top', async ({ page }) => {
  await openWithSave(page, SEEN);
  await expectScreen(page, 'Tickerbots');

  // The workshop and the pit have no room for a heading: theirs is there for a screen reader only.
  await menu(page).getByRole('button').first().click();
  await expect(page.locator('main.workshop')).toBeVisible();
  await expectScreen(page, 'Workshop');
  await expect(page.getByRole('heading', { level: 2, name: 'Level 1: Ring the Bell' })).toBeVisible();
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(page.locator('main.pit')).toBeVisible();
  await expectScreen(page, 'Pit');

  await nav(page, 'academy').click();
  await expectScreen(page, 'Academy');
  await nav(page, 'live').click();
  await expect(page.locator('main.live')).toBeVisible();
  await expectScreen(page, 'Test arena');
  await expect(page.getByRole('heading', { level: 1, name: 'Test arena' })).toBeVisible();

  // Competitive has its main region too. (Its top heading is still a second-level one.)
  await nav(page, 'ladder').click();
  await expect(page.locator('main')).toHaveCount(1);
  await expect(page.locator('main.ladder')).toBeVisible();
});

test('"Skip to the game" is the first stop for Tab, and goes past the top bar to the screen', async ({
  page,
}) => {
  await openWithSave(page, { ...SEEN, resume: { kind: 'level', id: 'L1' } });
  // Opened at its own address, the workshop starts with the focus on nothing.
  await page.goto('/workshop');
  await expect(page.locator('main.workshop')).toBeVisible();
  // Out of sight until Tab reaches it.
  expect((await skipLink(page).boundingBox())!.y).toBeLessThan(0);
  await page.keyboard.press('Tab');
  await expect(skipLink(page)).toBeFocused();
  const box = (await skipLink(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  // The top bar comes next for Tab...
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Main menu' })).toBeFocused();
  // ...and the link goes past it: to the screen's heading, and from there Tab goes on into the screen.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  expect(await focused(page)).toBe('h1: Workshop');
  expect((await skipLink(page).boundingBox())!.y).toBeLessThan(0);
  await page.keyboard.press('Tab');
  expect(await inMain(page)).toBe(true);
  expect(await focused(page)).not.toBe('h1: Workshop');
  // It moved the focus and nothing else: the address is the workshop's, with no visit added.
  expect(new URL(page.url()).pathname + new URL(page.url()).hash).toBe('/workshop');

  // It is there on the main menu too, before the menu.
  await page.getByRole('button', { name: 'Main menu' }).click();
  await expect(menu(page).getByRole('button').first()).toBeFocused();
  await skipLink(page).focus();
  await page.keyboard.press('Enter');
  expect(await focused(page)).toBe('h1: Tickerbots');
});

test('when the screen changes, the focus goes to the new screen’s heading', async ({ page }) => {
  await openWithSave(page, SEEN);
  // The main menu selects its own first button, and keeps it.
  await expect(menu(page).getByRole('button').first()).toBeFocused();

  // Into the workshop, by the keyboard.
  await page.keyboard.press('Enter');
  await expect(page.locator('main.workshop')).toBeVisible();
  expect(await focused(page)).toBe('h1: Workshop');
  // The top bar's button stays on the page, and the focus still goes to the screen it opened.
  await nav(page, 'academy').click();
  await expect.poll(() => focused(page)).toBe('h1: Academy');
  await nav(page, 'ladder').click();
  await expect.poll(() => focused(page)).toBe('h2: Competitive');
  await nav(page, 'workshop').click();
  await expect.poll(() => focused(page)).toBe('h1: Workshop');
  // A run goes to the pit: the button that started it is gone.
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(page.locator('main.pit')).toBeVisible();
  await expect.poll(() => focused(page)).toBe('h1: Pit');
  // The browser's Back changes the screen as any button does.
  await page.goBack();
  await expect(page.locator('main.workshop')).toBeVisible();
  await expect.poll(() => focused(page)).toBe('h1: Workshop');
  // A heading never becomes a stop of its own: Tab goes on into the screen.
  await page.keyboard.press('Tab');
  expect(await inMain(page)).toBe(true);
  expect(await focused(page)).not.toBe('h1: Workshop');
  // Back on the main menu, the menu's first button has the focus again.
  await page.getByRole('button', { name: 'Main menu' }).click();
  await expect(menu(page).getByRole('button').first()).toBeFocused();
});

test('the focus is left with a lesson and with an open dialog', async ({ page }) => {
  await openWithSave(page, { ...SEEN, tutorialSkipped: false });
  // A lesson opens in the workshop: the screen changes, and the focus is not sent to its heading.
  await menu(page)
    .getByRole('button', { name: /^Start the tutorial/ })
    .click();
  await expect(page.getByRole('dialog', { name: 'Bots do the trading' })).toBeVisible();
  await expect(page.locator('main.workshop')).toBeVisible();
  expect(await focused(page)).not.toBe('h1: Workshop');
  await page.getByRole('button', { name: 'Begin' }).click();
  await page.getByRole('button', { name: 'Open the workshop' }).click();
  await expect(page.getByRole('region', { name: 'Lesson' })).toBeVisible();
  expect(await focused(page)).not.toBe('h1: Workshop');
  // The skip link answers while a lesson is on: it changes nothing a step is about.
  await skipLink(page).focus();
  await page.keyboard.press('Enter');
  expect(await focused(page)).toBe('h1: Workshop');
  await expect(page.getByRole('region', { name: 'Lesson' })).toContainText('The playbook');
  // Leaving the lesson lands on the Tutorial's list, on the lesson that was left.
  await page.getByRole('button', { name: 'Leave lesson' }).click();
  await expect(page.locator('[data-walk="first-bot"]')).toBeFocused();

  // From the options, "Open the tutorial" goes to that list too, and the list keeps the focus.
  await menu(page)
    .getByRole('button', { name: /^Academy/ })
    .click();
  await expect.poll(() => focused(page)).toBe('h1: Academy');
  await page.getByRole('button', { name: 'Options' }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await expect(options).toBeVisible();
  await options.getByRole('button', { name: 'Open the tutorial' }).click();
  await expect(page.getByRole('region', { name: 'Tutorial' })).toBeVisible();
  await expect(page.locator('[data-walk="first-bot"]')).toBeFocused();
});
