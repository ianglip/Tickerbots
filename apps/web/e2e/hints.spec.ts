/**
 * A campaign level's hints, tried with a real mouse and keyboard: off until they are switched on, read
 * on the player's own bot with nothing locked or dimmed, free to pass a step over or to wander off and
 * come back, and careful with a bot the player built before switching them on. In the pit a hint sets
 * the scene its words describe when the player arrives at it, and holds them to none of it.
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

/** What these tests read of the game's own state, as the dev server's page hands it out (main.tsx). */
interface Kept {
  /** The locked lesson being played, or null. */
  walk: unknown;
  /** The slots that hold a playbook. */
  drafts: string[];
  /** How many versions are saved, by slot. */
  versions: Record<string, number>;
  /** The option: hints on every level not switched by hand. */
  levelHints: boolean;
  hintsAt: Record<string, unknown>;
  /** Stars earned, by level. */
  stars: Record<string, number>;
  /** What is held of the pit's results: 'auto' whenever no locked lesson holds them. */
  resultsHold: string;
}

const kept = (page: Page): Promise<Kept> =>
  page.evaluate(() => {
    const s = (
      window as unknown as {
        tickerbots: {
          useStore: {
            getState(): {
              walk: unknown;
              drafts: Record<string, unknown>;
              versions: Record<string, unknown[]>;
              prefs: { levelHints: boolean };
              hintsAt: Record<string, unknown>;
              progress: Record<string, boolean[]>;
              resultsHold: string;
            };
          };
        };
      }
    ).tickerbots.useStore.getState();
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

test('hints are off by default, and the option switches them on for every level', async ({
  page,
  context,
}) => {
  await mockServer(context);
  await openLevel(page, 'L2');
  // Off: the level is as it always was, with a switch in its mission bar.
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.coach, .coach-scene, .coach-ring')).toHaveCount(0);
  expect(await kept(page)).toMatchObject({ levelHints: false, hintsAt: {} });

  // The options hold the default for every level.
  await page.getByRole('button', { name: 'Options' }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  const every = options.getByRole('switch', { name: 'Hints on campaign levels' });
  await expect(every).toHaveAttribute('aria-checked', 'false');
  // The row about market words is another thing, and keeps its own name.
  await expect(options.getByRole('switch', { name: 'Explain market words' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await every.click();
  await expect(every).toHaveAttribute('aria-checked', 'true');
  await options.getByRole('button', { name: 'Resume' }).click();

  // This level's hints open with their introduction, over the level.
  const intro = page.getByRole('dialog', { name: 'Taking pays the spread' });
  await expect(intro).toBeVisible();
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await intro.getByRole('button', { name: 'Open the workshop' }).click();
  await expect(strip(page)).toContainText('Hint 2 of 17');

  // The level's own switch overrides the option, for this level only.
  await hintsSwitch(page).click();
  await expect(strip(page)).toHaveCount(0);
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await toLevel(page, 3);
  await expect(strip(page)).toContainText('A maker quotes both sides');
  await toLevel(page, 2);
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.coach')).toHaveCount(0);
  // The first level has no hints: the tutorial is played there.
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
  await page.keyboard.press('Escape');
  await page
    .getByRole('tab', { name: /^Maker/ })
    .or(run)
    .first()
    .hover();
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
  // Another level has hints of its own, off until they are switched on there.
  await toLevel(page, 4);
  await expect(page.locator('.coach')).toHaveCount(0);
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await toLevel(page, 3);
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-skew');
  // The place is saved with the game.
  await page.waitForTimeout(500);
  await page.reload();
  await menu(page)
    .getByRole('button', { name: /^Campaign/ })
    .click();
  await page.keyboard.press('Enter');
  await expect(strip(page)).toHaveAttribute('data-step', 'qs-skew');
  await expect(strip(page)).toContainText('Hint 5 of 16');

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

test('switching hints on over a changed bot asks once, and saves the bot as a version', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await mockServer(context);
  await openLevel(page, 'L2');
  // The player's own work: one of the starter's three tickets is gone.
  await expect(tickets(page)).toHaveCount(3);
  await tickets(page).last().click();
  await page.keyboard.press('Delete');
  await expect(tickets(page)).toHaveCount(2);

  await hintsSwitch(page).click();
  const ask = page.getByRole('alertdialog', { name: 'The hints build their own bot' });
  await expect(ask).toBeVisible();
  // Until it is answered no hint is shown, and the board is not touched.
  await expect(page.locator('.coach, .coach-scene')).toHaveCount(0);
  await expect(tickets(page)).toHaveCount(2);
  expect((await kept(page)).versions).toEqual({});
  // "Not now" switches them off again, and asks again the next time. So does Esc, which opens nothing else.
  await ask.getByRole('button', { name: 'Not now' }).click();
  await expect(ask).toHaveCount(0);
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await hintsSwitch(page).click();
  await expect(ask).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('dialog', { name: 'Options' })).toHaveCount(0);
  await hintsSwitch(page).click();

  // Start from the starter: the bot is saved as a version, the starter is on the board, and the hints begin.
  await ask.getByRole('button', { name: 'Start from the starter' }).click();
  await expect(ask).toHaveCount(0);
  const intro = page.getByRole('dialog', { name: 'Taking pays the spread' });
  await intro.getByRole('button', { name: 'Open the workshop' }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'ow-churn');
  await expect(tickets(page)).toHaveCount(3);
  expect((await kept(page)).versions).toEqual({ L2: 1 });
  await page.locator('.board-menu-btn').click();
  await page.getByRole('menuitem', { name: 'Load a version' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Version 1, 2 tickets' })).toBeVisible();
  await page.keyboard.press('Escape');
  // Undo brings the player's bot back, and redo the starter.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(tickets(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(tickets(page)).toHaveCount(3);

  // It asks once: switched off and on again, the hints are simply where they were.
  await hintsSwitch(page).click();
  await expect(strip(page)).toHaveCount(0);
  await tickets(page).last().click();
  await page.keyboard.press('Delete');
  await hintsSwitch(page).click();
  await expect(ask).toHaveCount(0);
  await expect(strip(page)).toHaveAttribute('data-step', 'ow-churn');

  // Another level, and the other answer: keep the bot and read along.
  await toLevel(page, 4);
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add condition: Position' }).click();
  await expect(tickets(page)).toHaveCount(2);
  await hintsSwitch(page).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Keep my bot and read along' }).click();
  await page
    .getByRole('dialog', { name: 'Quotes go stale' })
    .getByRole('button', { name: 'Open the workshop' })
    .click();
  await expect(strip(page)).toHaveAttribute('data-step', 'sq-larry');
  await expect(tickets(page)).toHaveCount(2);
  expect((await kept(page)).versions.L4).toBeUndefined();

  // A step whose control this bot does not have: the strip offers the fund the hints have built by
  // then, and saves the player's bot as a version before it puts that on the board.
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
  expect((await spaceNow(page, 'stale-quotes', 'sq-how')).fresh).toBe(false);
  await again.click();
  await expect.poll(async () => (await spaceNow(page, 'stale-quotes', 'sq-how')).fresh).toBe(true);
  expect((await kept(page)).versions.L4).toBe(1);
  // Now the step can be shown, on the board the hints expect.
  await strip(page).getByRole('button', { name: 'Show me' }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'sq-flow', { timeout: 20_000 });
});

test('a step on another tab of the fund says so, and offers the way to it', async ({ page, context }) => {
  await mockServer(context);
  await openHints(page, 'read-wire');
  await page
    .getByRole('dialog', { name: 'News moves prices' })
    .getByRole('button', { name: 'Open the workshop' })
    .click();
  // Nothing was built here, so nothing was asked and nothing was saved aside.
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect((await kept(page)).versions).toEqual({});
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
  await page.getByRole('button', { name: 'Options' }).click();
  await expect(page.getByRole('dialog', { name: 'Options' })).toHaveAttribute('data-docked', 'true');
  await expect(strip(page)).toBeVisible();
  await strip(page).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'rw-preview');
});

test('on a level with a fund the question says what is saved, and what is not', async ({ page, context }) => {
  await mockServer(context);
  await openLevel(page, 'L7');
  // The player's own work here is outside any playbook: another trade type.
  const margin = page.locator('.trade-type').getByRole('button', { name: 'Margin', exact: true });
  await margin.click();
  await expect(margin).toHaveAttribute('aria-pressed', 'true');
  await hintsSwitch(page).click();
  const ask = page.getByRole('alertdialog', { name: 'The hints build their own fund' });
  // Versions keep playbooks: the question does not promise more than that.
  await expect(ask).toContainText('Your bot is saved as a version first, and Undo brings it back.');
  await expect(ask).toContainText('Your news desk and trade types are replaced too, and are not saved.');
  await ask.getByRole('button', { name: 'Keep my fund and read along' }).click();
  await expect(strip(page)).toHaveAttribute('data-step', 'si-type');
  await expect(margin).toHaveAttribute('aria-pressed', 'true');
  // The second step asks for Margin, which this fund has already: it shows as done, and waits for Next.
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
  // Level 3 with the fund its hints have built by "Run the session", and the hints at that step.
  const walk = MARKS['quote-sides']!;
  const built = walk.funds[walk.steps['qs-run']!]!;
  await openLevel(page, 'L3', {
    drafts: built.drafts,
    setups: built.setups,
    hintsAt: { L3: { on: true, begun: true, step: 12 } },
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
  // session and the results back as the step begins, and leaves the fund alone.
  const again = strip(page).getByRole('button', { name: 'Start this step again' });
  await expect(again).toBeVisible({ timeout: 15_000 });
  await again.click();
  await expect(results).toBeVisible();
  expect((await kept(page)).versions).toEqual({ L3: 1 });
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
  await strip(page).getByRole('button', { name: 'Switch hints off' }).click();
  await expect(page.locator('.coach')).toHaveCount(0);
  await expect(clock).toHaveText(was!);
  expect((await kept(page)).resultsHold).toBe('auto');
  expect(await dimTraces(page)).toEqual([]);
});

test('a run with hints on is an ordinary campaign run: it earns the level its stars', async ({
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
  await page.getByRole('button', { name: 'Open the workshop' }).click();
  await expect(strip(page)).toBeVisible();

  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(page.getByRole('region', { name: 'Standings at this moment' })).toBeVisible();
  // The hints ride along into the level's pit, and lock nothing there either.
  await expect(strip(page)).toBeVisible();
  await page.getByRole('button', { name: '1000×' }).click();
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await kept(page)).stars.L2 ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
  // The next level is open now, as after any run that earns a star.
  await expect(page.getByRole('button', { name: /^Next: / })).toBeVisible();

  // Read to the end, the strip says so, and offers the hints again.
  await strip(page)
    .getByRole('button', { name: /Orders that wait/ })
    .click();
  await page
    .getByRole('dialog', { name: 'Steps of these hints' })
    .getByRole('button', { name: /Spread earned, and picked off/ })
    .click();
  await strip(page).getByRole('button', { name: 'Finish' }).click();
  await expect(strip(page)).toContainText('Those are the hints for this level.');
  await strip(page).getByRole('button', { name: 'Switch hints off' }).click();
  await expect(page.locator('.coach')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible();
});
