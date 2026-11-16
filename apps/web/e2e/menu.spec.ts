/**
 * The main menu (screens/Home.tsx): what it offers to do next, and its entries.
 *
 * The tutorial is optional. While it is neither finished nor skipped, the Tutorial entry's row holds a
 * small Skip button after its title, and the gold button above the entries offers the lesson to take,
 * in words that name the tutorial. Once it is skipped or finished the gold area holds two buttons: a
 * campaign goal on the gold plate, and a Competitive build as an outline under it. Tutorial and
 * Campaign are entries whatever the progress.
 */
import { expect, type Locator, type Page, test } from '@playwright/test';
import { LEVELS, levelsOf } from '@tb/content';
import { TUTORIAL } from '../src/guide/walks/index.ts';
import { openWithSave } from './seed.ts';

/** A player who has opened the game before, and done nothing in it. */
const SEEN = { drafts: {}, versions: {}, setups: {}, progress: {}, tutorialSeen: true };
/** Every lesson of the tutorial, finished. */
const FINISHED = Object.fromEntries(TUTORIAL.map((w) => [w.id, { step: w.steps.length - 1, done: true }]));
/** The titles of the menu's entries, top to bottom (the dev server's game has the Test arena). */
const TITLES = ['Tutorial', 'Campaign', 'Competitive', 'Academy', 'Test arena', 'Options'];

const menu = (page: Page) => page.getByRole('navigation', { name: 'Main menu' });
/** The buttons above the entries: what to do next. */
const offers = (page: Page) => menu(page).locator('.home-next').getByRole('button');
const entry = (page: Page, title: string) =>
  menu(page).getByRole('button', { name: new RegExp(`^${title}`) });
const skip = (page: Page) => menu(page).getByRole('button', { name: 'Skip the tutorial', exact: true });
const path = (page: Page) => new URL(page.url()).pathname;
/** The campaign goal's note for a level and one of its stars. */
const goal = (level: number, star: number) =>
  `${LEVELS[level]!.title}. Next star: ${LEVELS[level]!.stars[star]!.label}`;

/** Wait until the menu has stopped sliding in: its parts are then where they stay. */
async function settled(page: Page): Promise<void> {
  await expect(menu(page)).toBeVisible();
  await page.waitForFunction(() =>
    (document.querySelector('.home-menu')?.getAnimations({ subtree: true }) ?? []).every(
      (a) => a.playState !== 'running',
    ),
  );
}

/** Where something is in the window. */
async function box(at: Locator) {
  const b = (await at.boundingBox())!;
  return { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height };
}

/** Whether a control is whole inside the window, with nothing scrolled: above the fold. */
async function inWindow(page: Page, control: Locator): Promise<boolean> {
  const b = await box(control);
  const size = page.viewportSize()!;
  const scrolled = await page.evaluate(
    () => window.scrollY + (document.querySelector('.home')?.scrollTop ?? 0),
  );
  return scrolled === 0 && b.left >= 0 && b.top >= 0 && b.right <= size.width && b.bottom <= size.height;
}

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

test.beforeEach(async ({ context }) => {
  // Nothing here needs the game server or the competitive service.
  await context.route('**/api/**', (route) => route.abort());
});

test.describe('in a small laptop window', () => {
  test.use({ viewport: { width: 1366, height: 640 } });

  test('Skip is a small button of its own in the Tutorial row, just after the title', async ({ page }) => {
    await page.goto('/');
    await settled(page);
    // The gold button offers the tutorial, and is the only offer.
    await expect(offers(page)).toHaveCount(1);
    await expect(offers(page).first()).toHaveAccessibleName(
      'Start the tutorial Build your first bot in about five minutes',
    );
    await expect(offers(page).first()).toBeFocused();

    // The row is a group of two buttons side by side, the entry and Skip: neither is inside the other.
    const row = menu(page).getByRole('group', { name: 'Tutorial' });
    await expect(row.getByRole('button')).toHaveCount(2);
    await expect(row.getByRole('button').first()).toHaveAccessibleName(
      `Tutorial Lesson 1 of ${TUTORIAL.length}: ${TUTORIAL[0]!.title}`,
    );
    await expect(row.getByRole('button').nth(1)).toHaveAccessibleName('Skip the tutorial');
    await expect(skip(page)).toHaveText('Skip');
    expect(await page.locator('button button').count()).toBe(0);

    // Skip sits in the row, just after the title and before the row's line, above the fold.
    const [whole, title, button, note] = await Promise.all([
      box(row),
      box(row.locator('.home-label')),
      box(skip(page)),
      box(row.locator('.home-note')),
    ]);
    expect(button.left).toBeGreaterThanOrEqual(title.right + 8);
    expect(button.left).toBeLessThanOrEqual(title.right + 32);
    expect(button.right).toBeLessThanOrEqual(note.left - 8);
    expect(button.top).toBeGreaterThanOrEqual(whole.top);
    expect(button.bottom).toBeLessThanOrEqual(whole.bottom);
    expect(await inWindow(page, skip(page))).toBe(true);

    // Up and Down move between the offers and the entries: Skip is not one of them.
    await page.keyboard.press('ArrowDown');
    await expect(entry(page, 'Tutorial')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(entry(page, 'Campaign')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(entry(page, 'Tutorial')).toBeFocused();
    // Right reaches Skip from the Tutorial entry, and Left goes back. The row keeps its look.
    await page.keyboard.press('ArrowRight');
    await expect(skip(page)).toBeFocused();
    await expect(entry(page, 'Tutorial')).toHaveAttribute('data-active', 'true');
    await expect(page.getByRole('tooltip')).toHaveText(
      'Skip the tutorialIts lessons stay here under Tutorial, to take any time.',
    );
    await page.keyboard.press('ArrowLeft');
    await expect(entry(page, 'Tutorial')).toBeFocused();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    // From Skip, Up and Down move on from the Tutorial entry. Tab reaches Skip too.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await expect(entry(page, 'Campaign')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowUp');
    await expect(offers(page).first()).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(entry(page, 'Tutorial')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(skip(page)).toBeFocused();
    // Pointing at Skip shows what it does. The entry itself still opens the Tutorial's list.
    await offers(page).first().hover();
    await skip(page).hover();
    await expect(page.getByRole('tooltip')).toContainText('Skip the tutorial');
    await expect(page.getByRole('tooltip')).toContainText(
      'Its lessons stay here under Tutorial, to take any time.',
    );
    await entry(page, 'Tutorial').click();
    await expect(page.getByRole('region', { name: 'Tutorial' })).toBeVisible();
    expect(path(page)).toBe('/tutorial');
  });

  test('Skip changes the gold area at once, is saved, and does not come back', async ({ page }) => {
    await page.goto('/');
    await settled(page);
    await skip(page).click();

    // Nothing starts. The gold area now offers two things, the first selected, and Skip is gone.
    await expect(offers(page)).toHaveCount(2);
    await expect(offers(page).first()).toHaveAccessibleName(`Play campaign level 1 ${goal(0, 0)}`);
    await expect(offers(page).first()).toBeFocused();
    await expect(offers(page).nth(1)).toHaveAccessibleName(
      'Build a bot for Competitive Enter a bot in an arena and play ranked matches',
    );
    await expect(skip(page)).toHaveCount(0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Lesson' })).toHaveCount(0);
    expect(path(page)).toBe('/');
    // The Tutorial row stays, and says plainly where its lessons stand.
    await expect(menu(page).locator('.home-label')).toHaveText(TITLES);
    await expect(entry(page, 'Tutorial')).toHaveAccessibleName(
      `Tutorial 0 of ${TUTORIAL.length} lessons finished`,
    );
    for (const offer of await offers(page).all()) expect(await inWindow(page, offer)).toBe(true);
    expect(await inWindow(page, entry(page, 'Options'))).toBe(true);

    // It is saved, and a reload keeps it.
    await expect.poll(async () => (await saved(page))?.tutorialSkipped).toBe(true);
    await page.reload();
    await expect(offers(page)).toHaveCount(2);
    await expect(offers(page).first()).toHaveText(/^Play campaign level 1/);
    await expect(offers(page).first()).toBeFocused();
    await expect(skip(page)).toHaveCount(0);

    // The Tutorial still lists every lesson, none of them begun.
    await entry(page, 'Tutorial').click();
    const lessons = page.getByRole('region', { name: 'Tutorial' });
    await expect(lessons.locator('[data-walk]')).toHaveCount(TUTORIAL.length + 2);
    for (const w of TUTORIAL) {
      await expect(lessons.locator(`[data-walk="${w.id}"]`)).toContainText('Not started');
    }
    // Taking a lesson later brings neither Skip nor the tutorial's gold button back.
    await lessons.locator(`[data-walk="${TUTORIAL[0]!.id}"]`).click();
    await expect(page.getByRole('dialog', { name: 'Bots do the trading' })).toBeVisible();
    await page.getByRole('button', { name: 'Begin' }).click();
    await page.getByRole('button', { name: 'Leave lesson' }).click();
    await expect(lessons.locator(`[data-walk="${TUTORIAL[0]!.id}"]`)).toContainText(
      `Stopped at step 2 of ${TUTORIAL[0]!.steps.length}`,
    );
    await expect(offers(page).first()).toHaveText(/^Play campaign level 1/);
    await expect(skip(page)).toHaveCount(0);
  });

  test('Skip from a level past the first leaves the offers as they are, and the focus on Tutorial', async ({
    page,
  }) => {
    // The tutorial unfinished, and the player already on level 2: the gold area offers the campaign.
    await openWithSave(page, {
      ...SEEN,
      progress: { [LEVELS[0]!.id]: [true, false, false] },
      resume: { kind: 'level', id: LEVELS[1]!.id },
    });
    await settled(page);
    await expect(offers(page)).toHaveCount(2);
    await expect(offers(page).first()).toHaveAccessibleName(`Play campaign level 2 ${goal(1, 0)}`);
    // The tutorial can still be skipped, which only takes it off the menu's mind.
    await expect(entry(page, 'Tutorial')).toContainText(`Lesson 1 of ${TUTORIAL.length}`);
    await skip(page).click();
    await expect(skip(page)).toHaveCount(0);
    await expect(entry(page, 'Tutorial')).toBeFocused();
    await expect(entry(page, 'Tutorial')).toContainText(`0 of ${TUTORIAL.length} lessons finished`);
    await expect(offers(page).first()).toHaveAccessibleName(`Play campaign level 2 ${goal(1, 0)}`);
  });

  test('Tutorial and Campaign are entries of the menu whatever the progress', async ({ page }) => {
    const part = { [TUTORIAL[0]!.id]: { step: 4, done: false } };
    const every = Object.fromEntries(LEVELS.map((l) => [l.id, [true, true, true]]));
    const states: [string, Record<string, unknown>, string, boolean][] = [
      ['a fresh profile', {}, `Lesson 1 of ${TUTORIAL.length}: ${TUTORIAL[0]!.title}`, true],
      [
        'in the middle of a lesson',
        { walks: part },
        `Lesson 1 of ${TUTORIAL.length}: ${TUTORIAL[0]!.title}`,
        true,
      ],
      ['after Skip', { tutorialSkipped: true }, `0 of ${TUTORIAL.length} lessons finished`, false],
      [
        'after Skip, with a lesson left part-way',
        { tutorialSkipped: true, walks: part },
        `0 of ${TUTORIAL.length} lessons finished`,
        false,
      ],
      ['the tutorial finished', { walks: FINISHED }, `All ${TUTORIAL.length} lessons finished`, false],
      [
        'everything finished',
        { walks: FINISHED, progress: every, resume: { kind: 'level', id: LEVELS.at(-1)!.id } },
        `All ${TUTORIAL.length} lessons finished`,
        false,
      ],
    ];
    for (const [name, save, note, skippable] of states) {
      await openWithSave(page, { ...SEEN, ...save });
      await expect(menu(page).locator('.home-label'), name).toHaveText(TITLES);
      await expect(entry(page, 'Tutorial'), name).toBeEnabled();
      await expect(entry(page, 'Tutorial'), name).toHaveAccessibleName(`Tutorial ${note}`);
      await expect(entry(page, 'Campaign'), name).toBeEnabled();
      await expect(entry(page, 'Campaign'), name).toContainText(`of ${levelsOf('stocks').length * 3} stars`);
      await expect(skip(page), name).toHaveCount(skippable ? 1 : 0);
      // Each opens its list beside the menu.
      await entry(page, 'Tutorial').click();
      await expect(page.getByRole('region', { name: 'Tutorial' }), name).toBeVisible();
      await entry(page, 'Campaign').click();
      await expect(page.getByRole('region', { name: 'Campaign' }), name).toBeVisible();
    }
  });

  test('while it offers a lesson, the gold button’s words name the tutorial', async ({ page }) => {
    // Nothing started.
    await openWithSave(page, SEEN);
    await expect(offers(page)).toHaveCount(1);
    await expect(offers(page).first()).toHaveAccessibleName(
      'Start the tutorial Build your first bot in about five minutes',
    );
    // A lesson finished and the next not begun.
    const one = { [TUTORIAL[0]!.id]: { step: TUTORIAL[0]!.steps.length - 1, done: true } };
    await openWithSave(page, { ...SEEN, walks: one });
    await expect(offers(page)).toHaveCount(1);
    await expect(offers(page).first()).toHaveAccessibleName(
      `Start tutorial lesson 2 ${TUTORIAL[1]!.title}: about five minutes`,
    );
    // A lesson put down part-way: the note says which lesson, and the step.
    await openWithSave(page, { ...SEEN, walks: { ...one, [TUTORIAL[1]!.id]: { step: 2, done: false } } });
    await expect(offers(page)).toHaveCount(1);
    await expect(offers(page).first()).toHaveAccessibleName(
      `Carry on with the tutorial Lesson 2 of ${TUTORIAL.length}, ${TUTORIAL[1]!.title}: step 3 of ${TUTORIAL[1]!.steps.length}`,
    );
    await expect(offers(page).first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('region', { name: 'Lesson' })).toBeVisible();
    expect(path(page)).toBe('/workshop');
  });

  for (const [name, save] of [
    ['after Skip', { tutorialSkipped: true }],
    ['with the tutorial finished', { walks: FINISHED }],
  ] as const) {
    test(`${name}, the gold area offers a campaign goal and a Competitive build`, async ({ page }) => {
      await openWithSave(page, { ...SEEN, ...save });
      await settled(page);
      // Two buttons, one above the other, both above the fold, the first selected.
      await expect(offers(page)).toHaveCount(2);
      const [campaign, competitive] = [offers(page).first(), offers(page).nth(1)];
      await expect(campaign).toHaveAccessibleName(`Play campaign level 1 ${goal(0, 0)}`);
      await expect(competitive).toHaveAccessibleName(
        'Build a bot for Competitive Enter a bot in an arena and play ranked matches',
      );
      await expect(campaign).toBeFocused();
      expect(await inWindow(page, campaign)).toBe(true);
      expect(await inWindow(page, competitive)).toBe(true);
      expect(await inWindow(page, entry(page, 'Options'))).toBe(true);
      const [a, b] = [
        await box(campaign.locator('.home-cta-go')),
        await box(competitive.locator('.home-cta-go')),
      ];
      expect(b.top).toBeGreaterThanOrEqual(a.bottom);
      expect(Math.abs(a.left - b.left)).toBeLessThanOrEqual(1);
      // The first is the gold plate. The second is the same shape as a gold outline, with no fill.
      const look = (at: Locator) =>
        at.locator('.home-cta-go').evaluate((el) => {
          const cs = getComputedStyle(el);
          return {
            fill: cs.backgroundColor,
            cut: cs.clipPath !== 'none',
            line: parseFloat(cs.borderTopWidth),
          };
        });
      expect(await look(campaign)).toMatchObject({ fill: 'rgb(255, 200, 74)', cut: true, line: 0 });
      const second = await look(competitive);
      expect(second.cut).toBe(false);
      expect(second.line).toBeGreaterThan(0);
      expect(second.fill).not.toMatch(/^rgb\(/);

      // They are the first two things in the menu's key order; the entries follow.
      await page.keyboard.press('ArrowDown');
      await expect(competitive).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(entry(page, 'Tutorial')).toBeFocused();
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowUp');
      await expect(campaign).toBeFocused();
      await page.keyboard.press('ArrowUp');
      await expect(entry(page, 'Options')).toBeFocused();
      await page.keyboard.press('Home');
      await expect(campaign).toBeFocused();

      // Enter on the first plays the level it names.
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { name: `Level 1: ${LEVELS[0]!.title}` })).toBeVisible();
      expect(path(page)).toBe('/workshop');
      // The second opens Competitive.
      await page.getByRole('button', { name: 'Main menu' }).click();
      await offers(page).nth(1).click();
      await expect(page.locator('nav.nav [aria-current="page"]')).toHaveText('Competitive');
      expect(path(page)).toBe('/competitive');
    });
  }

  test('the campaign goal is the level last played while it has a star to earn, else the first open one that has', async ({
    page,
  }) => {
    const base = { ...SEEN, tutorialSkipped: true };
    const [l1, l2, l3] = [LEVELS[0]!.id, LEVELS[1]!.id, LEVELS[2]!.id];
    // The level last played, and the next star to earn there, in the star's own words.
    await openWithSave(page, { ...base, progress: { [l1]: [true, false, false] } });
    await expect(offers(page).first()).toHaveAccessibleName(`Play campaign level 1 ${goal(0, 1)}`);
    await expect(offers(page).first()).toContainText(/\. Next star: \S/);
    await openWithSave(page, {
      ...base,
      progress: { [l1]: [true, true, false], [l2]: [true, false, true] },
      resume: { kind: 'level', id: l2 },
    });
    await expect(offers(page).first()).toHaveAccessibleName(`Play campaign level 2 ${goal(1, 1)}`);
    // Every star earned there: the first open level that still has one. Here that is level 1's third.
    await openWithSave(page, {
      ...base,
      progress: { [l1]: [true, true, false], [l2]: [true, true, true] },
      resume: { kind: 'level', id: l2 },
    });
    await expect(offers(page).first()).toHaveAccessibleName(`Play campaign level 1 ${goal(0, 2)}`);
    // And here the level that the last one opened.
    await openWithSave(page, {
      ...base,
      progress: { [l1]: [true, true, true], [l2]: [true, true, true] },
      resume: { kind: 'level', id: l2 },
    });
    await expect(offers(page).first()).toHaveAccessibleName(`Play campaign level 3 ${goal(2, 0)}`);
    await offers(page).first().click();
    await expect(page.getByRole('heading', { name: `Level 3: ${LEVELS[2]!.title}` })).toBeVisible();
    expect(l3).toBe(LEVELS[2]!.id);
    // Every star of every level: any level may be played again, and the button plays the last one.
    await openWithSave(page, {
      ...base,
      progress: Object.fromEntries(LEVELS.map((l) => [l.id, [true, true, true]])),
      resume: { kind: 'level', id: l2 },
    });
    await expect(offers(page).first()).toHaveAccessibleName(
      'Play campaign level 2 Every star is earned. Play any level again.',
    );
    await offers(page).first().click();
    await expect(page.getByRole('heading', { name: `Level 2: ${LEVELS[1]!.title}` })).toBeVisible();
  });

  test('the Competitive offer carries on with a bot the game already knows of, and asks the service nothing', async ({
    page,
  }) => {
    const asked: string[] = [];
    page.on('request', (r) => {
      if (new URL(r.url()).pathname.startsWith('/api/')) asked.push(r.url());
    });
    await openWithSave(page, { ...SEEN, tutorialSkipped: true });
    await settled(page);
    await expect(offers(page).nth(1)).toHaveText(/^Build a bot for Competitive/);
    // What the store keeps from a visit to Competitive: a bot in two arenas, the second entered later.
    await page.evaluate(
      ([first, second]) => {
        const mine = (rating: number, enteredAt: number) => ({
          rating,
          rank: 3,
          played: 4,
          won: 2,
          lost: 1,
          drawn: 1,
          tickets: 5,
          enteredAt,
        });
        const { useStore } = (
          window as unknown as { tickerbots: { useStore: { setState(patch: unknown): void } } }
        ).tickerbots;
        useStore.setState({
          ladder: {
            me: { id: 'p1', name: 'Night Owl' },
            arenas: [
              { levelId: first, entrants: 6, rows: [], mine: mine(1188.2, 1_000) },
              { levelId: second, entrants: 9, rows: [], mine: mine(1211.6, 2_000) },
            ],
            overall: [],
            recent: [],
          },
        });
      },
      [LEVELS[0]!.id, LEVELS[1]!.id] as const,
    );
    const competitive = offers(page).nth(1);
    await expect(competitive).toHaveAccessibleName(
      `Carry on with your Competitive bot ${LEVELS[1]!.title} arena: rating 1,212`,
    );
    expect(await inWindow(page, competitive)).toBe(true);
    expect(await inWindow(page, entry(page, 'Options'))).toBe(true);
    // The menu itself asked the service nothing.
    expect(asked).toEqual([]);
    // It opens Competitive on that arena.
    await competitive.click();
    await expect(page.locator('nav.nav [aria-current="page"]')).toHaveText('Competitive');
    expect(
      await page.evaluate(
        () =>
          (
            window as unknown as { tickerbots: { useStore: { getState(): { arenaId: string | null } } } }
          ).tickerbots.useStore.getState().arenaId,
      ),
    ).toBe(LEVELS[1]!.id);
  });

  test('Competitive’s note is two words, and Options is its title alone', async ({ page }) => {
    await openWithSave(page, SEEN);
    await settled(page);
    await expect(entry(page, 'Competitive')).toHaveAccessibleName('Competitive Ranked matches');
    await expect(entry(page, 'Competitive').locator('.home-note')).toHaveText('Ranked matches');
    await expect(entry(page, 'Options')).toHaveAccessibleName('Options');
    await expect(entry(page, 'Options').locator('.home-note')).toHaveCount(0);
    // Its title is in line with the others.
    const lefts = await menu(page)
      .locator('.home-item .home-label')
      .evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().left)));
    expect(new Set(lefts).size).toBe(1);
    await entry(page, 'Options').click();
    await expect(page.getByRole('dialog', { name: 'Options' })).toBeVisible();
  });

  test('the Campaign list switches between the stock and the coin campaigns, and the menu follows', async ({
    page,
  }) => {
    await openWithSave(page, { ...SEEN, tutorialSkipped: true, progress: { L1: [true, false, false] } });
    await settled(page);
    await expect(entry(page, 'Campaign').locator('.home-note')).toHaveText('Stocks, 1 of 30 stars');
    await expect(offers(page).first()).toContainText('Play campaign level 1');

    await entry(page, 'Campaign').click();
    const list = page.getByRole('region', { name: 'Campaign' });
    const market = list.getByRole('group', { name: 'Market' });
    await expect(market.getByRole('button', { name: 'Stocks' })).toHaveAttribute('aria-pressed', 'true');
    await expect(list.locator('.home-level')).toHaveCount(10);

    await market.getByRole('button', { name: 'Crypto' }).click();
    await expect(market.getByRole('button', { name: 'Crypto' })).toHaveAttribute('aria-pressed', 'true');
    await expect(list.locator('.home-level')).toHaveCount(6);
    await expect(list.locator('.home-level').first()).toContainText('Never Closes');
    await expect(list.locator('.home-level').nth(1)).toBeDisabled();
    await expect(list.locator('.home-panel-count')).toHaveText('0 of 18 stars');
    await expect(entry(page, 'Campaign').locator('.home-note')).toHaveText('Crypto, 0 of 18 stars');
    // The campaign goal is the coin campaign's, and the tutorial, a stock level's, is not offered.
    await expect(offers(page).first()).toContainText('Play crypto level 1');
    await expect(offers(page).first()).toContainText('Never Closes. Next star:');

    // It is kept: the game opens on the coin campaign again.
    await page.waitForTimeout(500);
    await page.reload();
    await settled(page);
    await expect(entry(page, 'Campaign').locator('.home-note')).toHaveText('Crypto, 0 of 18 stars');
    await offers(page).first().click();
    await expect(page.getByRole('heading', { name: /Never Closes/ })).toBeVisible();
  });
});

for (const [width, height] of [
  [1366, 640],
  [1440, 900],
  [1920, 1080],
] as const) {
  test.describe(`in a ${width} by ${height} window`, () => {
    test.use({ viewport: { width, height } });

    test('titles stand clear of their notes, Skip fits after "Tutorial", and the menu is above the fold', async ({
      page,
    }) => {
      for (const save of [SEEN, { ...SEEN, tutorialSkipped: true }]) {
        await openWithSave(page, save);
        await settled(page);
        // The title's own words, not its box: the longest title is the one that matters.
        const rows = await menu(page)
          .locator('.home-item')
          .evaluateAll((all) =>
            all.map((el) => {
              const words = document.createRange();
              words.selectNodeContents(el.querySelector('.home-label')!);
              const note = el.querySelector('.home-note');
              return {
                title: el.querySelector('.home-label')!.textContent,
                right: words.getBoundingClientRect().right,
                note: note ? note.getBoundingClientRect().left : null,
              };
            }),
          );
        expect(rows.map((r) => r.title)).toEqual(TITLES);
        for (const r of rows) {
          if (r.note !== null) expect(r.note - r.right, r.title!).toBeGreaterThanOrEqual(40);
        }
        // The notes start in one column.
        expect(new Set(rows.filter((r) => r.note !== null).map((r) => Math.round(r.note!))).size).toBe(1);
        if (await skip(page).count()) {
          const [button, note] = [await box(skip(page)), rows[0]!.note!];
          expect(button.left).toBeGreaterThanOrEqual(rows[0]!.right + 8);
          expect(button.right).toBeLessThanOrEqual(note - 8);
        }
        // Every offer and every entry is above the fold, clear of the foot.
        const foot = await box(page.locator('.home-foot'));
        for (const control of [...(await offers(page).all()), entry(page, 'Options')]) {
          expect(await inWindow(page, control)).toBe(true);
          expect((await box(control)).bottom).toBeLessThanOrEqual(foot.top);
        }
      }
    });
  });
}
