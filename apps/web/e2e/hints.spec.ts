/**
 * Hints, tried with a real mouse and keyboard. They are one setting for the whole campaign, off until it
 * is switched on in a level's workshop or in the options. On, they are read on the player's own fund
 * with nothing locked, dimmed or covered, free to pass a step over or to wander off and come back. A
 * level whose board holds something else is asked about once, and whatever the hints replace there is
 * kept whole and put back in one press. In the pit a hint sets the scene its words describe when the
 * player arrives at it, and holds them to none of it.
 *
 * (Every level's hints are played from the first step to the last in lessons.spec.ts, where nothing is
 * dimmed or marked at any step.)
 */
import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { dimTraces, hintsSwitch, mockServer, openHints, openLevel, spaceNow } from './lessonkit.ts';

test.use({ reducedMotion: 'reduce' });

const MARKS = JSON.parse(readFileSync(new URL('../src/guide/marks.json', import.meta.url), 'utf8')) as Record<
  string,
  {
    steps: Record<string, number>;
    funds: { drafts: Record<string, unknown>; setups: Record<string, unknown> }[];
  }
>;

const strip = (page: Page) => page.getByRole('region', { name: 'Hints' });
const next = (page: Page) => strip(page).getByRole('button', { name: /^(Next|Finish)$/ });
const tickets = (page: Page) => page.locator('.playbook .tree-canvas .ticket:not(.root)');
const menu = (page: Page) => page.getByRole('navigation', { name: 'Main menu' });
/** Beside the switch, on a level where hints are on and put away. */
const showHere = (page: Page) => page.getByRole('button', { name: 'Show hints here' });

/** What these tests read of the game's own state, as the dev server's page hands it out (main.tsx). */
interface Kept {
  /** The locked lesson being played, or null. */
  walk: unknown;
  /** The slots that hold a playbook. */
  drafts: string[];
  /** How many versions are saved, by slot. */
  versions: Record<string, number>;
  /** The setting: hints, for every level. */
  levelHints: boolean;
  hintsAt: Record<string, { step?: number; begun?: boolean; away?: boolean; mine?: unknown }>;
  /** Stars earned, by level. */
  stars: Record<string, number>;
  /** What is held of the pit's results: 'auto' whenever no locked lesson holds them. */
  resultsHold: string;
}

interface Game {
  walk: unknown;
  drafts: Record<string, unknown>;
  setups: Record<string, unknown>;
  versions: Record<string, unknown[]>;
  prefs: { levelHints: boolean };
  hintsAt: Kept['hintsAt'];
  progress: Record<string, boolean[]>;
  resultsHold: string;
}
type Hook = { tickerbots: { useStore: { getState(): Game } } };

const kept = (page: Page): Promise<Kept> =>
  page.evaluate(() => {
    const s = (window as unknown as Hook).tickerbots.useStore.getState();
    const count = <T>(rec: Record<string, T>, of: (v: T) => number) =>
      Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, of(v)]));
    return {
      walk: s.walk,
      drafts: Object.keys(s.drafts),
      versions: count(s.versions, (v) => v.length),
      levelHints: s.prefs.levelHints,
      hintsAt: s.hintsAt,
      stars: count(s.progress, (v) => v.filter(Boolean).length),
      resultsHold: s.resultsHold,
    };
  });

/** A level's whole fund as the game keeps it: every bot's playbook, and the trade types and the desk. */
const fundNow = (page: Page, levelId: string): Promise<string> =>
  page.evaluate((level) => {
    const s = (window as unknown as Hook).tickerbots.useStore.getState();
    const own = (rec: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(rec)
          .filter(([k]) => k === level || k.startsWith(`${level}#`))
          .sort(([a], [b]) => a.localeCompare(b)),
      );
    return JSON.stringify({ drafts: own(s.drafts), setups: own(s.setups) });
  }, levelId);

/** From any screen with a top bar, to a level of the campaign through the main menu. */
async function toLevel(page: Page, n: number): Promise<void> {
  await page.getByRole('button', { name: 'Main menu' }).click();
  await menu(page)
    .getByRole('button', { name: /^Campaign/ })
    .click();
  await page
    .getByRole('region', { name: 'Campaign' })
    .locator('.home-level')
    .nth(n - 1)
    .click();
  await expect(page.locator('.workshop')).toBeVisible();
}

/** How much of something shows through: its own opacity times that of everything it sits in. */
const shows = (of: Locator) =>
  of.evaluate((el) => {
    let seen = 1;
    for (let at: Element | null = el; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      seen *= Number(style.opacity);
      if (style.pointerEvents === 'none' || (style.filter !== 'none' && style.filter !== '')) seen = 0;
    }
    return seen;
  });

test('hints are one switch for the whole campaign, off by default, in the workshop and in the options', async ({
  page,
  context,
}) => {
  await mockServer(context);
  await openLevel(page, 'L2');
  // Off: the level is as it always was, with a switch in its mission bar.
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.coach, .coach-scene, .coach-ring')).toHaveCount(0);
  expect(await kept(page)).toMatchObject({ levelHints: false, hintsAt: {} });
  // The row in the options is the same switch.
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  const row = options.getByRole('switch', { name: 'Hints on campaign levels' });
  await expect(row).toHaveAttribute('aria-checked', 'false');
  // The row about market words is another thing, and keeps its own name.
  await expect(options.getByRole('switch', { name: 'Explain market words' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await options.getByRole('button', { name: 'Resume' }).click();

  // Switched on in the workshop. The level's board is its starter, so the hints simply begin.
  await hintsSwitch(page).click();
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await expect(strip(page)).toHaveAttribute('data-step', 'ow-toll');
  // Their opening is a step on the strip like any other: no card, and nothing covers the workshop.
  await expect(strip(page)).toHaveAttribute('data-kind', 'scene');
  await expect(strip(page)).toContainText('Taking pays the spread');
  await expect(strip(page)).toContainText('Hint 1 of 17');
  await expect(page.locator('.coach-scene')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run session' })).toBeVisible();
  await expect(tickets(page)).toHaveCount(3);
  await tickets(page).first().click();
  await expect(page.locator('.inspector').getByLabel('Sensor', { exact: true })).toBeVisible();
  await next(page).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'ow-churn');
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  await expect(row).toHaveAttribute('aria-checked', 'true');
  await options.getByRole('button', { name: 'Resume' }).click();

  // They are on at the next level too, which begins its own without being asked.
  await toLevel(page, 3);
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-maker');
  // "Hints off" on the strip is the same switch again: off here, and off everywhere.
  await strip(page).getByRole('button', { name: 'Hints off' }).click();
  await expect(page.locator('.coach')).toHaveCount(0);
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await toLevel(page, 2);
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.coach')).toHaveCount(0);
  // Switched on in the options, each level is where the player left it.
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  await row.click();
  await expect(row).toHaveAttribute('aria-checked', 'true');
  await options.getByRole('button', { name: /^(Resume|Done)$/ }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'ow-churn');
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'true');
  // The first level has no hints, and so no switch: the tutorial is played there.
  await toLevel(page, 1);
  await expect(hintsSwitch(page)).toHaveCount(0);
  await expect(page.locator('.coach')).toHaveCount(0);
});

test('with hints on nothing is locked or dimmed, Next passes a step over, and the place is kept', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await mockServer(context);
  await openHints(page, 'quote-sides');
  await expect(strip(page)).toContainText('Hint 1 of 16');
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-maker');
  // The workshop is the campaign's own: its slot limit, not a lesson's.
  await expect(page.getByText('1 of 100 slots')).toBeVisible();
  await next(page).click();
  await next(page).click();

  // A step that asks for something. It is not done, and Next answers all the same.
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-size');
  await expect(strip(page).getByRole('list', { name: 'What this step needs' })).toContainText('not yet');
  await expect(page.locator('.coach-ring:not([hidden])')).toBeVisible();
  await expect(next(page)).toBeEnabled();
  await next(page).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-width');
  // Back answers too.
  await strip(page).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-size');

  // Nothing is dimmed, and the pointer does not say that anything is shut.
  const run = page.getByRole('button', { name: 'Run session' });
  const hold = page.getByRole('button', { name: 'Add action: Hold' });
  const academy = page.locator('.nav [data-nav="academy"]');
  const board = page.locator('.board-menu-btn');
  expect(await dimTraces(page)).toEqual([]);
  for (const control of [run, hold, academy, board, tickets(page).first(), hintsSwitch(page)]) {
    expect(await shows(control)).toBe(1);
    await control.hover();
    await page.waitForTimeout(60);
    await expect(page.locator('html')).not.toHaveAttribute('data-lesson-shut');
    // A hand, or the grip of something that can be carried: never the plain arrow of a locked control.
    expect(await control.evaluate((el) => getComputedStyle(el).cursor)).toMatch(/^(pointer|grab)$/);
  }

  // Nothing is locked: anything else on the level answers. A part is added, a menu opens, a key works.
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await hold.click();
  await expect(tickets(page)).toHaveCount(2);
  await expect(page.locator('.coach-shut')).toHaveCount(0);
  await tickets(page).first().click({ button: 'right' });
  await expect(page.locator('.menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect(tickets(page)).toHaveCount(1);
  await board.click();
  await expect(page.locator('.menu')).toBeVisible();
  // Nothing of the player's was replaced here, so the Board menu has no fund to put back.
  await expect(page.getByRole('menuitem', { name: /^Put my .* back$/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await run.hover();
  // With a menu opened and a ticket changed, still nothing is dimmed and nothing is marked as bright.
  expect(await dimTraces(page)).toEqual([]);
  // What was built is the campaign's own bot for this level: there is no lesson, and no lesson's space.
  expect(await kept(page)).toMatchObject({ walk: null, drafts: ['L3'] });

  // Done by hand, the step is ticked and the next one comes by itself.
  await tickets(page).first().click();
  const size = page.locator('.inspector').getByLabel('size', { exact: true });
  await size.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('3');
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-width', { timeout: 15_000 });
  // And "Show me" does a step on the real controls.
  await strip(page).getByRole('button', { name: 'Show me' }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-skew', { timeout: 15_000 });

  // Wandering off puts the strip away; coming back finds the same step, and the bot as it was left.
  await academy.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await expect(page.locator('.coach')).toHaveCount(0);
  await page.locator('.nav [data-nav="ladder"]').click();
  await expect(page.locator('.coach')).toHaveCount(0);
  await page.locator('.nav [data-nav="workshop"]').click();
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-skew');
  await expect(tickets(page).first()).toContainText('1.5× Street width');
  // Another level has its own place in its own hints, and this one keeps its place meanwhile.
  await toLevel(page, 4);
  await expect(strip(page)).toHaveAttribute('data-step', 'sq-idea');
  await toLevel(page, 3);
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-skew');
  // The place, and the switch, are saved with the game.
  await page.waitForTimeout(500);
  await page.reload();
  await menu(page)
    .getByRole('button', { name: /^Campaign/ })
    .click();
  await page.keyboard.press('Enter');
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-skew');
  await expect(strip(page)).toContainText('Hint 5 of 16');
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'true');

  // The list of steps moves the strip, and only the strip: the board stays the player's own.
  await strip(page)
    .getByRole('button', { name: /Quote both sides/ })
    .click();
  const steps = page.getByRole('dialog', { name: 'Steps of these hints' });
  await expect(steps.getByRole('button')).toHaveCount(16);
  await steps.getByRole('button', { name: /Watch the inventory/ }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-watch');
  await expect(tickets(page)).toHaveCount(1);
  // A step about the pit, before any session has run: the strip says so, and stays where the player is.
  await expect(strip(page)).toContainText('This step is in the pit. Run a session to see it.');
  await expect(page.locator('.workshop')).toBeVisible();
  await expect(page.locator('.coach-ring:not([hidden])')).toHaveCount(0);
});

test('a board that holds something else is asked about once on its level, and "Not now" only puts the strip away there', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await mockServer(context);
  // Level 4 holds a bot of the player's own already: a few steps' worth of its hints' build.
  const theirs = MARKS['stale-quotes']!;
  const own = theirs.funds[2]!;
  await openLevel(page, 'L2', { drafts: own.drafts });
  // The player's own work on level 2: one of the starter's three tickets is gone.
  await expect(tickets(page)).toHaveCount(3);
  await tickets(page).last().click();
  await page.keyboard.press('Delete');
  await expect(tickets(page)).toHaveCount(2);
  const mine = await fundNow(page, 'L2');

  await hintsSwitch(page).click();
  const ask = page.getByRole('alertdialog', { name: 'The hints build their own bot' });
  await expect(ask).toBeVisible();
  await expect(ask).toContainText(
    'Your own bot is kept whole, and “Put my bot back” brings it back in one press.',
  );
  // Until it is answered no hint is shown, and the board is not touched.
  await expect(page.locator('.coach, .coach-scene')).toHaveCount(0);
  await expect(tickets(page)).toHaveCount(2);
  expect((await kept(page)).versions).toEqual({});
  // "Not now" leaves the switch on, for every level, and keeps the strip away on this one. The way
  // back is beside the switch.
  await ask.getByRole('button', { name: 'Not now' }).click();
  await expect(ask).toHaveCount(0);
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.coach')).toHaveCount(0);
  await expect(showHere(page)).toBeVisible();
  expect(await kept(page)).toMatchObject({ levelHints: true, hintsAt: { L2: { away: true } } });
  // It is not asked again by coming back to the level.
  await toLevel(page, 3);
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-maker');
  await expect(showHere(page)).toHaveCount(0);
  await toLevel(page, 2);
  await expect(ask).toHaveCount(0);
  await expect(page.locator('.coach')).toHaveCount(0);
  // "Show hints here" asks again. Esc answers "Not now" too, and opens nothing else.
  await showHere(page).click();
  await expect(ask).toBeVisible();
  await expect(showHere(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Options' })).toHaveCount(0);
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await expect(showHere(page)).toBeVisible();
  // So does pressing the switch off and on again on this level: the player has asked for hints here.
  await hintsSwitch(page).click();
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(showHere(page)).toHaveCount(0);
  await hintsSwitch(page).click();
  await expect(ask).toBeVisible();

  // Start from the starter: the starter is on the board, the hints begin, and the player's bot is kept.
  await ask.getByRole('button', { name: 'Start from the starter' }).click();
  await expect(ask).toHaveCount(0);
  await expect(strip(page)).toHaveAttribute('data-step', 'ow-toll');
  await expect(tickets(page)).toHaveCount(3);
  expect((await kept(page)).versions).toEqual({ L2: 1 });
  const back = strip(page).getByRole('button', { name: 'Put my bot back' });
  await expect(back).toBeVisible();
  // The Board menu offers it too, and holds the bot as a version as before.
  await page.locator('.board-menu-btn').click();
  await expect(page.getByRole('menuitem', { name: 'Put my bot back' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Load a version' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Version 1, 2 tickets' })).toBeVisible();
  await page.keyboard.press('Escape');
  // Undo brings the player's bot back, and then there is nothing to put back. Redo, and there is.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(tickets(page)).toHaveCount(2);
  await expect(back).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(tickets(page)).toHaveCount(3);
  await expect(back).toBeVisible();
  // One press on the strip, and the bot is as it was.
  await back.click();
  await expect(tickets(page)).toHaveCount(2);
  expect(await fundNow(page, 'L2')).toBe(mine);
  await expect(back).toHaveCount(0);
  expect((await kept(page)).hintsAt.L2?.mine).toBeUndefined();
  // The hints are where they were: the player reads along with their own bot now.
  await expect(strip(page)).toHaveAttribute('data-step', 'ow-toll');

  // It was asked once. Switched off and on again, the hints are simply where they were.
  await strip(page).getByRole('button', { name: 'Hints off' }).click();
  await expect(strip(page)).toHaveCount(0);
  await hintsSwitch(page).click();
  await expect(ask).toHaveCount(0);
  await expect(strip(page)).toHaveAttribute('data-step', 'ow-toll');

  // Arriving on a level whose board holds something else, with hints on: it is asked there, unprompted.
  await toLevel(page, 4);
  const asked = page.getByRole('alertdialog');
  await expect(asked).toBeVisible();
  await expect(page.locator('.coach')).toHaveCount(0);
  const before = await fundNow(page, 'L4');
  // The other answer: keep the bot and read along.
  await asked.getByRole('button', { name: 'Keep my bot and read along' }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'sq-idea');
  expect(await fundNow(page, 'L4')).toBe(before);
  expect((await kept(page)).versions.L4).toBeUndefined();
  await expect(strip(page).getByRole('button', { name: 'Put my bot back' })).toHaveCount(0);

  // A step whose control this bot does not have: the strip offers the fund the hints have built by
  // then. It keeps the player's bot before it puts that on the board, and saves it as a version.
  await strip(page)
    .getByRole('button', { name: /Hunt stale quotes/ })
    .click();
  await page
    .getByRole('dialog', { name: 'Steps of these hints' })
    .getByRole('button', { name: /Exit by posting/ })
    .click();
  await expect(strip(page)).toHaveAttribute('data-step', 'sq-how');
  const again = strip(page).getByRole('button', { name: 'Start this step again' });
  await expect(again).toBeVisible({ timeout: 15_000 });
  await expect(again).toHaveAttribute('title', /The bot you had before the hints is kept/);
  expect((await spaceNow(page, 'stale-quotes', 'sq-how')).fresh).toBe(false);
  await again.click();
  await expect.poll(async () => (await spaceNow(page, 'stale-quotes', 'sq-how')).fresh).toBe(true);
  expect((await kept(page)).versions.L4).toBe(1);
  // Now the step can be shown, on the board the hints expect.
  await strip(page).getByRole('button', { name: 'Show me' }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'sq-flow', { timeout: 20_000 });
  // And the bot the player came with is still one press away.
  await strip(page).getByRole('button', { name: 'Put my bot back' }).click();
  expect(await fundNow(page, 'L4')).toBe(before);
});

test('the whole fund the hints replace is kept, across a reload, and put back as it was', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await mockServer(context);
  await openLevel(page, 'L7');
  // A fund of the player's own on a level with trade types and a news desk: another trade type, a
  // ticket less on the bot, and two things changed on the desk's reader.
  const margin = page.locator('.trade-type').getByRole('button', { name: 'Margin', exact: true });
  const cash = page.locator('.trade-type').getByRole('button', { name: 'Cash only', exact: true });
  await margin.click();
  await expect(margin).toHaveAttribute('aria-pressed', 'true');
  const count = await tickets(page).count();
  await tickets(page).last().click();
  await page.keyboard.press('Delete');
  await expect(tickets(page)).toHaveCount(count - 1);
  await page.getByRole('tab', { name: /^News desk/ }).click();
  const floor = page.locator('.reader').first().getByLabel('Only if the score is at least');
  const words = page.locator('.reader').first().getByLabel('Also count as bad words');
  await floor.fill('35');
  await floor.blur();
  await expect(floor).toHaveValue('35');
  await words.fill('meeting');
  await words.blur();
  await expect(words).toHaveValue('meeting');
  const mine = await fundNow(page, 'L7');
  expect(JSON.parse(mine).setups.L7.accounts).toEqual(['margin']);
  expect(mine).toContain('meeting');

  // Hints on: the board holds something else, so the question. It promises the whole fund back.
  await hintsSwitch(page).click();
  const ask = page.getByRole('alertdialog', { name: 'The hints build their own fund' });
  await expect(ask).toContainText(
    'Your own fund is kept whole, and “Put my fund back” brings it back in one press.',
  );
  await expect(ask).not.toContainText('not saved');
  await ask.getByRole('button', { name: 'Start from the starter' }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'si-type');
  // The hints' fund is on the level: the starter's bot, its trade type and its desk.
  expect(await fundNow(page, 'L7')).not.toBe(mine);
  expect((await spaceNow(page, 'short-it', 'si-type')).fresh).toBe(true);
  // The player was on the news desk, and is left there: the first step is on the bot's board.
  await expect(strip(page)).toContainText('This step is on another tab of your fund.');
  await strip(page).getByRole('button', { name: 'Take me to it' }).click();
  await expect(cash).toHaveAttribute('aria-pressed', 'true');
  await expect(tickets(page)).toHaveCount(count);
  const back = strip(page).getByRole('button', { name: 'Put my fund back' });
  await expect(back).toBeVisible();
  // The bot is saved as a version as well, as before.
  expect((await kept(page)).versions).toEqual({ L7: 1 });
  // Following the hints on, the kept fund stays the player's own.
  await next(page).click();
  await strip(page).getByRole('button', { name: 'Show me' }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'si-bad', { timeout: 15_000 });

  // It is kept with the saved game: after a reload it is still there to put back.
  await page.waitForTimeout(500);
  await page.reload();
  await menu(page)
    .getByRole('button', { name: /^Campaign/ })
    .click();
  await page.keyboard.press('Enter');
  await expect(strip(page)).toHaveAttribute('data-step', 'si-bad');
  await expect(back).toBeVisible();
  // With hints off the strip is gone, and the Board menu still offers it.
  await strip(page).getByRole('button', { name: 'Hints off' }).click();
  await expect(page.locator('.coach')).toHaveCount(0);
  await page.locator('.board-menu-btn').click();
  await page.getByRole('menuitem', { name: 'Put my fund back' }).click();

  // Everything is as it was: the bot, the trade type and the desk.
  expect(await fundNow(page, 'L7')).toBe(mine);
  await expect(margin).toHaveAttribute('aria-pressed', 'true');
  await expect(tickets(page)).toHaveCount(count - 1);
  await page.getByRole('tab', { name: /^News desk/ }).click();
  await expect(floor).toHaveValue('35');
  await expect(words).toHaveValue('meeting');
  // And there is nothing left to put back.
  await page.getByRole('tab', { name: /^Scalper/ }).click();
  await page.locator('.board-menu-btn').click();
  await expect(page.getByRole('menuitem', { name: 'Put my fund back' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  expect((await kept(page)).hintsAt.L7?.mine).toBeUndefined();
});

test('a step on another tab of the fund says so, and offers the way to it', async ({ page, context }) => {
  await mockServer(context);
  await openHints(page, 'read-wire');
  // The opening is on the strip, over a workshop that is all there.
  await expect(strip(page)).toHaveAttribute('data-step', 'rw-news');
  await expect(page.locator('.coach-scene')).toHaveCount(0);
  // Nothing was built here, so nothing was asked and nothing was kept or saved aside.
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(await kept(page)).toMatchObject({ versions: {}, hintsAt: { L6: { begun: true } } });
  expect((await kept(page)).hintsAt.L6?.mine).toBeUndefined();
  // Choosing a step about the news desk goes to the desk.
  await strip(page)
    .getByRole('button', { name: /Read the wire/ })
    .click();
  await page
    .getByRole('dialog', { name: 'Steps of these hints' })
    .getByRole('button', { name: /A model that takes a side/ })
    .click();
  await expect(strip(page)).toHaveAttribute('data-step', 'rw-model');
  const desk = page.getByRole('tab', { name: /^News desk/ });
  await expect(desk).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.coach-ring:not([hidden])')).toBeVisible();
  // The player may go to the bot's board all the same: nothing is ringed there, and the strip says where the step is.
  await page.getByRole('tab', { name: /^Scalper/ }).click();
  await expect(strip(page)).toContainText('This step is on another tab of your fund.');
  await expect(page.locator('.coach-ring:not([hidden])')).toHaveCount(0);
  await strip(page).getByRole('button', { name: 'Take me to it' }).click();
  await expect(desk).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.coach-ring:not([hidden])')).toBeVisible();
  // The options open beside the strip, as they do in a lesson, so both stay in reach.
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Options' })).toHaveAttribute('data-docked', 'true');
  await expect(strip(page)).toBeVisible();
  await strip(page).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'rw-preview');
});

test('a step that the player’s fund has done already shows as done, and waits for Next', async ({
  page,
  context,
}) => {
  await mockServer(context);
  await openLevel(page, 'L7');
  const margin = page.locator('.trade-type').getByRole('button', { name: 'Margin', exact: true });
  await margin.click();
  await hintsSwitch(page).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Keep my fund and read along' }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'si-type');
  await expect(margin).toHaveAttribute('aria-pressed', 'true');
  // The second step asks for Margin, which this fund has already.
  await next(page).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'si-margin');
  await expect(strip(page)).toHaveAttribute('data-done', 'true');
  await expect(strip(page).getByRole('button', { name: 'Show me' })).toHaveCount(0);
  await page.waitForTimeout(1_500);
  await expect(strip(page)).toHaveAttribute('data-step', 'si-margin');
});

test('in the pit a hint sets its scene when the player arrives at it, and holds them to none of it', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await mockServer(context);
  // Level 3 with the fund its hints have built by "Run the session", hints on, and at that step.
  const walk = MARKS['quote-sides']!;
  const built = walk.funds[walk.steps['qs-run']!]!;
  await openLevel(page, 'L3', {
    drafts: built.drafts,
    setups: built.setups,
    prefs: { levelHints: true },
    hintsAt: { L3: { begun: true, step: 12 } },
  });
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-run');
  await page.getByRole('button', { name: 'Run session' }).click();
  // "Watch the inventory": the session plays, as the step says it does.
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-watch', { timeout: 15_000 });
  const play = page.locator('.transport .play');
  const results = page.locator('.results');
  const ring = page.locator('.coach-ring:not([hidden])');
  await expect(play).toHaveText('Pause');
  await expect(ring).toBeVisible();
  expect(await dimTraces(page)).toEqual([]);
  // The session is the player's to run out. A lesson keeps the results away under a step like this one.
  // Hints hold nothing: the results open at the bell, as after any run.
  await page.locator('.speeds').getByRole('button', { name: '1000×', exact: true }).click();
  await expect(play).toHaveText('Replay', { timeout: 30_000 });
  await expect(results).toBeVisible();
  expect((await kept(page)).resultsHold).toBe('auto');
  // Close and Show results are the player's too.
  await results.getByRole('button', { name: 'Close' }).click();
  await expect(results).toHaveCount(0);
  await page.getByRole('button', { name: 'Show results' }).click();
  await expect(results).toBeVisible();
  await results.getByRole('button', { name: 'Close' }).click();
  await expect(results).toHaveCount(0);

  // Next passes over "Play to the closing bell", which is done already, to the step about the results.
  // Arriving there sets its scene: the results are up, and the ring is on the score.
  await next(page).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-stars');
  await expect(results).toBeVisible();
  await expect(ring).toBeVisible();
  const inside = async (a: Locator, b: Locator) => {
    const [x, y] = [(await a.boundingBox())!, (await b.boundingBox())!];
    return x.x >= y.x - 8 && x.y >= y.y - 8 && x.x + x.width <= y.x + y.width + 8;
  };
  expect(await inside(ring, page.locator('.res-score'))).toBe(true);
  // The step does not hold them open, as a lesson's would: Close puts them away.
  await results.getByRole('button', { name: 'Close' }).click();
  await expect(results).toHaveCount(0);
  // (Running the session saved a version of the bot, as every run does: nothing has since.)
  expect(await kept(page)).toMatchObject({ resultsHold: 'auto', versions: { L3: 1 } });
  // With nothing left to ring, the strip offers to start the step again. In the pit that puts the
  // session and the results back as the step begins, and leaves the fund alone: nothing is replaced,
  // so nothing is kept.
  const again = strip(page).getByRole('button', { name: 'Start this step again' });
  await expect(again).toBeVisible({ timeout: 15_000 });
  await again.click();
  await expect(results).toBeVisible();
  expect((await kept(page)).versions).toEqual({ L3: 1 });
  expect((await kept(page)).hintsAt.L3?.mine).toBeUndefined();
  expect((await spaceNow(page, 'quote-sides', 'qs-run')).fresh).toBe(true);

  // Back, past the step that is done, to "Watch the inventory": arriving sets its scene again, and
  // the session plays from the opening bell.
  await strip(page).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-watch');
  await expect(results).toHaveCount(0);
  await expect(play).toHaveText(/Pause|Replay/);
  await page.getByRole('button', { name: 'Pause' }).or(play).first().click();

  // Hints that come back on screen leave the pit as the player has it: no scene is set again.
  await page.locator('.speeds').getByRole('button', { name: '60×', exact: true }).click();
  await page.getByRole('slider', { name: 'Session time' }).fill('300');
  const clock = page.locator('.transport .clock');
  const was = await clock.textContent();
  await page.locator('.nav [data-nav="academy"]').click();
  await expect(page.locator('.coach')).toHaveCount(0);
  expect((await kept(page)).resultsHold).toBe('auto');
  await page.locator('.nav [data-nav="arena"]').click();
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-watch');
  await expect(clock).toHaveText(was!);
  await expect(play).toHaveText('Play');
  // Switched off in the pit, they leave it as it is, and nothing is held or marked.
  await strip(page).getByRole('button', { name: 'Hints off' }).click();
  await expect(page.locator('.coach')).toHaveCount(0);
  await expect(clock).toHaveText(was!);
  expect(await kept(page)).toMatchObject({ resultsHold: 'auto', levelHints: false });
  expect(await dimTraces(page)).toEqual([]);
});

test('a run with hints on is an ordinary campaign run, and "Done" puts a level’s hints away', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await mockServer(context);
  // A player who has a star on level 1 only, and on level 2 the bot its hints end with.
  const built = MARKS['orders-wait']!.funds.at(-1)!.drafts;
  await openLevel(page, 'L2', { progress: { L1: [true, false, false] }, drafts: built });
  await hintsSwitch(page).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Keep my bot and read along' }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'ow-toll');

  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(page.getByRole('region', { name: 'Standings at this moment' })).toBeVisible();
  // The hints ride along into the level's pit, and lock nothing there either.
  await expect(strip(page)).toBeVisible();
  await page.getByRole('button', { name: '1000×' }).click();
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await kept(page)).stars.L2 ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
  // The next level is open now, as after any run that earns a star.
  await expect(page.getByRole('button', { name: /^Next: / })).toBeVisible();

  // Read to the end, the strip says so. "Done" puts it away on this level, and leaves hints on.
  await strip(page)
    .getByRole('button', { name: /Orders that wait/ })
    .click();
  await page
    .getByRole('dialog', { name: 'Steps of these hints' })
    .getByRole('button', { name: /Spread earned, and picked off/ })
    .click();
  await strip(page).getByRole('button', { name: 'Finish' }).click();
  await expect(strip(page)).toContainText('Those are the hints for this level.');
  await strip(page).getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.coach')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible();
  expect(await kept(page)).toMatchObject({ levelHints: true, hintsAt: { L2: { away: true } } });
  // The next level's hints begin by themselves.
  await page.getByRole('button', { name: /^Next: / }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-maker');
  // Back on level 2 the switch is on, the strip is away, and "Show hints here" starts them over: the
  // board holds the bot they ended with, so it asks.
  await toLevel(page, 2);
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.coach')).toHaveCount(0);
  await showHere(page).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Start from the starter' }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'ow-toll');
  await expect(strip(page).getByRole('button', { name: 'Put my bot back' })).toBeVisible();
});
