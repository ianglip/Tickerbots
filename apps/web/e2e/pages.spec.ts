/**
 * The game's pages (src/pages.ts): each has an address, a title and a description of its own, and the
 * file an address is answered with already says them. The address follows the screen, so the
 * browser's Back, Forward and reload work. An address with no page gets the "page not found" page.
 * And the main menu opens on a button that says the one thing to do next.
 */
import { expect, type Page, test } from '@playwright/test';
import { TUTORIAL } from '../src/guide/walks/index.ts';
import { NOT_FOUND, PAGES, PREVIEW, pageAt } from '../src/pages.ts';
import { openWithSave } from './seed.ts';

/** A player who has opened the game before, and done nothing in it. */
const SEEN = { drafts: {}, versions: {}, setups: {}, progress: {}, tutorialSeen: true };

const menu = (page: Page) => page.getByRole('navigation', { name: 'Main menu' });
/** The main menu's first button, the thing to do next, and the Skip beside it in the same gold plate. */
const first = (page: Page) => menu(page).getByRole('button').first();
const skip = (page: Page) => menu(page).getByRole('button', { name: 'Skip the tutorial', exact: true });
/** What the game has saved in this browser. */
const saved = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Record<string, unknown> | undefined>((done, fail) => {
        const open = indexedDB.open('keyval-store');
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction('keyval').objectStore('keyval').get('tickerbots/v1');
          get.onsuccess = () => {
            open.result.close();
            done(get.result);
          };
          get.onerror = () => fail(get.error);
        };
      }),
  );
const path = (page: Page) => new URL(page.url()).pathname;
const described = (page: Page) =>
  page.evaluate(() => document.querySelector('meta[name="description"]')?.getAttribute('content'));
/** The screen the top bar says the player is on. */
const tab = (page: Page) => page.locator('nav.nav [aria-current="page"]');

/** Whether a control is whole inside the window, with no scrolling: above the fold. */
async function inWindow(page: Page, control: ReturnType<Page['locator']>): Promise<boolean> {
  const box = await control.boundingBox();
  const size = page.viewportSize();
  if (!box || !size) return false;
  const scrolled = await page.evaluate(
    () => window.scrollY + (document.querySelector('.home')?.scrollTop ?? 0),
  );
  return (
    scrolled === 0 &&
    box.x >= 0 &&
    box.y >= 0 &&
    box.x + box.width <= size.width &&
    box.y + box.height <= size.height
  );
}

test.beforeEach(async ({ context }) => {
  // Nothing here needs the game server or the competitive service.
  await context.route('**/api/**', (route) => route.abort());
});

test('every address is answered with its own title, description and preview tags', async ({ request }) => {
  for (const page of PAGES) {
    const res = await request.get(page.path, { headers: { accept: 'text/html' } });
    expect(res.status(), page.path).toBe(200);
    const html = await res.text();
    expect(html, page.path).toContain(`<title>${page.title}</title>`);
    expect(html, page.path).toContain(`<meta name="description" content="${page.description}" />`);
    expect(html, page.path).toContain(`<meta property="og:title" content="${page.title}" />`);
    expect(html, page.path).toContain(`<meta property="og:url" content="${page.path}" />`);
    expect(html, page.path).toContain(`<meta property="og:image" content="${PREVIEW.path}" />`);
    // One title and one description, whatever else the file holds.
    expect(html.match(/<title>/g), page.path).toHaveLength(1);
    expect(html.match(/<meta name="description"/g), page.path).toHaveLength(1);
  }
  // The icons and the preview picture are files of the site.
  for (const file of [
    '/favicon.ico',
    '/favicon.svg',
    '/apple-touch-icon.png',
    '/site.webmanifest',
    PREVIEW.path,
  ]) {
    expect((await request.get(file)).status(), file).toBe(200);
  }
});

test('the address and the title follow the screens, and Back, Forward and reload keep to them', async ({
  page,
}) => {
  await openWithSave(page, SEEN);
  await expect(menu(page)).toBeVisible();
  await expect(page).toHaveTitle(pageAt('/')!.title);

  // A list beside the menu has an address, and takes the menu's place in the history.
  await menu(page)
    .getByRole('button', { name: /^Campaign/ })
    .click();
  await expect(page.getByRole('region', { name: 'Campaign' })).toBeVisible();
  expect(path(page)).toBe('/campaign');
  await expect(page).toHaveTitle('Campaign | Tickerbots');
  expect(await described(page)).toBe(pageAt('/campaign')!.description);

  // A level is played in the workshop.
  await page.keyboard.press('Enter');
  await expect(tab(page)).toHaveText('Workshop');
  expect(path(page)).toBe('/workshop');
  await expect(page).toHaveTitle('Workshop | Tickerbots');

  await page.locator('nav.nav [data-nav="academy"]').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  expect(path(page)).toBe('/academy');
  await expect(page).toHaveTitle('Academy | Tickerbots');
  expect(await described(page)).toBe(pageAt('/academy')!.description);

  // Back goes to the screen before, and from the workshop to the menu with its list still open.
  await page.goBack();
  await expect(tab(page)).toHaveText('Workshop');
  await expect(page).toHaveTitle('Workshop | Tickerbots');
  await page.goBack();
  await expect(page.getByRole('region', { name: 'Campaign' })).toBeVisible();
  expect(path(page)).toBe('/campaign');
  await page.goForward();
  await expect(tab(page)).toHaveText('Workshop');
  expect(path(page)).toBe('/workshop');

  // A reload opens the page of the address: the workshop, on the level in play.
  await page.waitForTimeout(500);
  await page.reload();
  await expect(tab(page)).toHaveText('Workshop');
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();

  // The way back to the menu is a visit like any other.
  await page.getByRole('button', { name: 'Main menu' }).click();
  await expect(menu(page)).toBeVisible();
  expect(path(page)).toBe('/');
  await expect(page).toHaveTitle(pageAt('/')!.title);
});

test('an address opens its own page', async ({ page }) => {
  await openWithSave(page, SEEN);
  await page.goto('/competitive');
  await expect(tab(page)).toHaveText('Competitive');
  await expect(page).toHaveTitle('Competitive | Tickerbots');

  await page.goto('/tutorial');
  await expect(page.getByRole('region', { name: 'Tutorial' })).toBeVisible();
  await expect(page).toHaveTitle('Tutorial | Tickerbots');

  // A slash at the end is the same page.
  await page.goto('/academy/');
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();

  // The pit has nothing to show until a session has been run: its address opens the workshop.
  await page.goto('/pit');
  await expect(tab(page)).toHaveText('Workshop');
  expect(path(page)).toBe('/workshop');
});

test('a first visit to another address opens that page, and the menu offers the tutorial', async ({
  page,
}) => {
  await page.goto('/academy');
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Main menu' }).click();
  const next = menu(page).getByRole('button', { name: /^Start the tutorial/ });
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Bots do the trading' })).toBeVisible();
  expect(path(page)).toBe('/workshop');
});

test('Back puts a lesson down, as "Leave lesson" does', async ({ page }) => {
  // A first visit to the front page shows the main menu, and nothing opens by itself. Its first button
  // is selected, so Enter starts the first lesson, in the workshop.
  await page.goto('/');
  await expect(first(page)).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(path(page)).toBe('/');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Bots do the trading' })).toBeVisible();
  expect(path(page)).toBe('/workshop');
  await page.getByRole('button', { name: 'Begin' }).click();
  await expect(page.getByRole('dialog', { name: 'A real stock, and rival bots' })).toBeVisible();

  await page.goBack();
  await expect(menu(page)).toBeVisible();
  expect(path(page)).toBe('/');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Lesson' })).toHaveCount(0);
  // The lesson is where it was put down.
  await expect(first(page)).toHaveAccessibleName('Carry on with lesson 1 Your first bot: step 2 of 19');
});

test('an address with no page gets the "page not found" page', async ({ page }) => {
  await openWithSave(page, SEEN);
  const res = await page.goto('/no-such-page');
  expect(res?.status()).toBe(404);
  await expect(page).toHaveTitle(NOT_FOUND.title);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('There is no page at this address');

  // It lists the main menu's pages, each a plain link, and nothing of it runs the game.
  const links = page.getByRole('navigation', { name: 'Pages of the game' }).getByRole('link');
  await expect(links.locator('.home-label')).toHaveText([
    'Tutorial',
    'Campaign',
    'Competitive',
    'Academy',
    'Test arena',
  ]);
  for (const href of await links.evaluateAll((all) => all.map((a) => a.getAttribute('href')!))) {
    expect(pageAt(href), href).not.toBeNull();
  }
  expect(await page.locator('script[src*="main"]').count()).toBe(0);
  expect(await page.locator('#root').count()).toBe(0);

  // Its main button is above the fold and leads to the main menu.
  const home = page.getByRole('link', { name: 'Go to the main menu' });
  expect(await inWindow(page, home)).toBe(true);
  await home.click();
  await expect(menu(page)).toBeVisible();
  expect(path(page)).toBe('/');

  // A deeper address that is no page is the same.
  expect((await page.goto('/academy/no-such-lab'))?.status()).toBe(404);
  await page.getByRole('link', { name: /^Academy/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
});

test.describe('in a small laptop window', () => {
  test.use({ viewport: { width: 1366, height: 640 } });

  test('a first visit shows the main menu, with the way in and Skip above the fold', async ({ page }) => {
    await page.goto('/');
    await expect(menu(page)).toBeVisible();
    // Nothing opens by itself: the tutorial is offered, selected, and can be skipped.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Lesson' })).toHaveCount(0);
    expect(path(page)).toBe('/');
    const next = first(page);
    await expect(next).toHaveText('Start the tutorial');
    await expect(next).toBeFocused();
    expect(await inWindow(page, next)).toBe(true);
    await expect(skip(page)).toHaveText('Skip');
    expect(await inWindow(page, skip(page))).toBe(true);
    expect(await inWindow(page, menu(page).getByRole('button', { name: /^Options/ }))).toBe(true);
    // Enter starts the tutorial.
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Bots do the trading' })).toBeVisible();
    const begin = page.getByRole('button', { name: 'Begin' });
    expect(await inWindow(page, begin)).toBe(true);
  });

  test('Skip is a button of its own inside the gold plate, and skipping offers the campaign', async ({
    page,
  }) => {
    await page.goto('/');
    const next = first(page);
    await expect(next).toHaveText('Start the tutorial');

    // The plate is a group of two buttons, neither inside the other, and Skip is at its right end.
    const plate = menu(page).getByRole('group', { name: 'Next thing to do' });
    await expect(plate.getByRole('button')).toHaveCount(2);
    expect(await page.locator('button button').count()).toBe(0);
    await expect(plate.getByRole('button').nth(1)).toHaveAccessibleName('Skip the tutorial');
    // The three are measured in one go: the plate slides in as the menu opens.
    const [p, n, k] = await plate.evaluate((el) =>
      [el, el.children[0]!, el.children[1]!].map((x) => {
        const r = x.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      }),
    );
    expect(k!.left).toBeGreaterThanOrEqual(n!.right - 1);
    expect(Math.abs(k!.right - p!.right)).toBeLessThanOrEqual(1);
    expect(k!.top).toBeGreaterThanOrEqual(p!.top - 1);
    expect(k!.bottom).toBeLessThanOrEqual(p!.bottom + 1);
    expect(await inWindow(page, skip(page))).toBe(true);

    // Right reaches Skip from the first button and Left goes back; Tab reaches it too. Up and Down
    // treat the plate as the menu's first item.
    await page.keyboard.press('ArrowRight');
    await expect(skip(page)).toBeFocused();
    await expect(page.getByRole('tooltip')).toHaveText(
      'Skip the tutorialYou can take its lessons any time from Tutorial below.',
    );
    await page.keyboard.press('ArrowLeft');
    await expect(next).toBeFocused();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(skip(page)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu(page).getByRole('button', { name: /^Tutorial/ })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(next).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowUp');
    await expect(menu(page).getByRole('button', { name: /^Options/ })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(next).toBeFocused();
    // Pointing at Skip shows what it does.
    await skip(page).hover();
    await expect(page.getByRole('tooltip')).toContainText('Skip the tutorial');
    await expect(page.getByRole('tooltip')).toContainText(
      'You can take its lessons any time from Tutorial below.',
    );

    // Skipping starts nothing. The first button offers the campaign, keeps the focus, and Skip is gone.
    await skip(page).click();
    await expect(next).toHaveText('Play level 1');
    await expect(next).toHaveAccessibleName('Play level 1 Ring the Bell: 0 of 3 stars');
    await expect(next).toBeFocused();
    await expect(skip(page)).toHaveCount(0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(path(page)).toBe('/');
    expect(await inWindow(page, next)).toBe(true);

    // It is saved, and a reload keeps it.
    await expect.poll(async () => (await saved(page))?.tutorialSkipped).toBe(true);
    await page.reload();
    await expect(first(page)).toHaveText('Play level 1');
    await expect(first(page)).toBeFocused();
    await expect(skip(page)).toHaveCount(0);

    // The Tutorial still lists every lesson, none of them begun.
    await menu(page)
      .getByRole('button', { name: /^Tutorial/ })
      .click();
    const lessons = page.getByRole('region', { name: 'Tutorial' });
    await expect(lessons.locator('[data-walk]')).toHaveCount(TUTORIAL.length + 2);
    for (const w of TUTORIAL) {
      await expect(lessons.locator(`[data-walk="${w.id}"]`)).toContainText('Not started');
    }
    // Taking a lesson later does not bring Skip back: the first button stays on the campaign.
    await lessons.locator(`[data-walk="${TUTORIAL[0]!.id}"]`).click();
    await expect(page.getByRole('dialog', { name: 'Bots do the trading' })).toBeVisible();
    await page.getByRole('button', { name: 'Begin' }).click();
    await page.getByRole('button', { name: 'Leave lesson' }).click();
    await expect(lessons.locator(`[data-walk="${TUTORIAL[0]!.id}"]`)).toContainText(
      'Stopped at step 2 of 19',
    );
    await expect(first(page)).toHaveText('Play level 1');
    await expect(skip(page)).toHaveCount(0);
    await first(page).click();
    await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();
  });

  test('Skip stays beside a lesson that was put down, until the tutorial is finished', async ({ page }) => {
    // A lesson left part-way: the first button carries on with it, and Skip is still offered.
    await openWithSave(page, { ...SEEN, walks: { [TUTORIAL[0]!.id]: { step: 4, done: false } } });
    await expect(first(page)).toHaveText('Carry on with lesson 1');
    await expect(skip(page)).toBeVisible();
    expect(await inWindow(page, skip(page))).toBe(true);

    // The tutorial finished: there is nothing left to skip.
    const done = Object.fromEntries(TUTORIAL.map((w) => [w.id, { step: w.steps.length - 1, done: true }]));
    await openWithSave(page, { ...SEEN, walks: done });
    await expect(first(page)).toHaveText('Play level 1');
    await expect(skip(page)).toHaveCount(0);

    // Skipped with a lesson left part-way: the lesson is where it was left, under Tutorial.
    await openWithSave(page, {
      ...SEEN,
      tutorialSkipped: true,
      walks: { [TUTORIAL[0]!.id]: { step: 4, done: false } },
    });
    await expect(first(page)).toHaveText('Play level 1');
    await expect(skip(page)).toHaveCount(0);
    await expect(menu(page).getByRole('button', { name: /^Tutorial/ })).toContainText(
      `Lesson 1 of ${TUTORIAL.length}: ${TUTORIAL[0]!.title}`,
    );
    await menu(page)
      .getByRole('button', { name: /^Tutorial/ })
      .click();
    await expect(page.locator(`[data-walk="${TUTORIAL[0]!.id}"]`)).toContainText('Stopped at step 5 of 19');
  });

  test('the main menu opens on the thing to do next, above the fold', async ({ page }) => {
    // Nothing started: the tutorial.
    await openWithSave(page, SEEN);
    let next = menu(page).getByRole('button').first();
    await expect(next).toHaveText(/^Start the tutorial/);
    // The line beside the plate is part of the button's name.
    await expect(next).toHaveAccessibleName('Start the tutorial Build your first bot in about five minutes');
    await expect(menu(page).locator('.home-cta')).toContainText('Build your first bot in about five minutes');
    await expect(next).toBeFocused();
    expect(await inWindow(page, next)).toBe(true);
    // The whole menu fits under it.
    expect(await inWindow(page, menu(page).getByRole('button', { name: /^Options/ }))).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Bots do the trading' })).toBeVisible();

    // A lesson finished and the next not begun.
    const first = TUTORIAL[0]!;
    await openWithSave(page, {
      ...SEEN,
      walks: { [first.id]: { step: first.steps.length - 1, done: true } },
    });
    next = menu(page).getByRole('button').first();
    await expect(next).toHaveText(/^Start lesson 2/);
    await expect(next).toHaveAccessibleName(`Start lesson 2 ${TUTORIAL[1]!.title}: about five minutes`);

    // The tutorial finished: the level in play.
    const done = Object.fromEntries(TUTORIAL.map((w) => [w.id, { step: w.steps.length - 1, done: true }]));
    await openWithSave(page, { ...SEEN, walks: done, progress: { L1: [true, false, false] } });
    next = menu(page).getByRole('button').first();
    await expect(next).toHaveText(/^Play level 1/);
    await expect(next).toHaveAccessibleName('Play level 1 Ring the Bell: 1 of 3 stars');

    // A player who has moved on from the tutorial's level is offered the level they last played.
    await openWithSave(page, {
      ...SEEN,
      progress: { L1: [true, true, false], L2: [true, false, false], L3: [true, false, false] },
      resume: { kind: 'level', id: 'L4' },
    });
    next = menu(page).getByRole('button').first();
    await expect(next).toHaveText(/^Play level 4/);
    await expect(next).toHaveAccessibleName('Play level 4 Sniper: 0 of 3 stars');
    expect(await inWindow(page, next)).toBe(true);
    await next.click();
    await expect(page.getByRole('heading', { name: 'Level 4: Sniper' })).toBeVisible();
    expect(path(page)).toBe('/workshop');
  });
});
