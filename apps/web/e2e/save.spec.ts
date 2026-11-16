/**
 * A saved game is safe: one that cannot be read never stops the game from starting. It is put aside,
 * the game starts empty, and the player is told once. A save with one bad part loads the rest.
 *
 * And saving never fails quietly: a change made just before the page goes is written, a browser that
 * refuses to store the game is said, and a second tab does not write over the first one's newer game.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { dimFaults, dimming } from './lessonkit.ts';

/**
 * Put anything at all where the game keeps its save, then open the game at `path`. It is written from
 * an empty page of the same site, before the game has run (see seed.ts).
 */
async function openOn(page: Page, kept: unknown, path = '/academy'): Promise<void> {
  await page.route('**/__empty', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Empty</title>' }),
  );
  await page.goto('/__empty');
  await page.evaluate(async (value) => {
    await new Promise<void>((done, fail) => {
      const open = indexedDB.open('keyval-store');
      open.onupgradeneeded = () => open.result.createObjectStore('keyval');
      open.onerror = () => fail(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('keyval', 'readwrite');
        tx.objectStore('keyval').put(value, 'tickerbots/v1');
        tx.oncomplete = () => {
          open.result.close();
          done();
        };
        tx.onerror = () => fail(tx.error);
      };
    });
  }, kept);
  await page.unroute('**/__empty');
  await page.goto(path);
}

/** What the browser holds under one of the game's keys. */
function keptAt(page: Page, key: string): Promise<unknown> {
  return page.evaluate(
    (k) =>
      new Promise<unknown>((done, fail) => {
        const open = indexedDB.open('keyval-store');
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction('keyval').objectStore('keyval').get(k);
          get.onsuccess = () => {
            open.result.close();
            done(get.result);
          };
          get.onerror = () => fail(get.error);
        };
      }),
    key,
  );
}

const notice = (page: Page) => page.getByRole('complementary', { name: 'About your saved game' });

/** A real playbook for the first level: the one its first lesson has built by its last step. */
function builtBot(): Record<string, unknown> {
  const marks = JSON.parse(
    readFileSync(new URL('../src/guide/marks.json', import.meta.url), 'utf8'),
  ) as Record<string, { funds: { drafts: Record<string, Record<string, unknown>> }[] }>;
  const pb = marks['first-bot']!.funds.at(-1)!.drafts.L1;
  if (!pb) throw new Error('the first lesson builds no bot on level 1');
  return pb;
}

test('a save that cannot be read is put aside, the game starts empty, and the player is told once', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const broken = { hello: 'this was a saved game once', drafts: 'no longer' };
  await openOn(page, broken);

  // The game is there, and empty.
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await expect(notice(page)).toContainText(
    'The saved game in this browser could not be read, so the game has started empty.',
  );
  await expect(notice(page)).toContainText('That saved game is kept in this browser as it was found.');
  expect(await page.locator('.star-meter .count').textContent()).toBe('0');

  // What was there is kept as it was, under another key, and the empty game has taken its place.
  const aside = (await keptAt(page, 'tickerbots/aside')) as { why: string; save: unknown }[];
  expect(aside).toHaveLength(1);
  expect(aside[0]).toMatchObject({ why: 'unreadable', save: broken });
  await expect
    .poll(async () => (await keptAt(page, 'tickerbots/v1')) as object)
    .toMatchObject({ version: 1 });

  // The save that was put aside can be had as a file, exactly as it was found.
  const downloading = page.waitForEvent('download');
  await notice(page).getByRole('button', { name: 'Save it to a file' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^tickerbots-game-as-found-\d{4}-\d\d-\d\d\.json$/);
  const found = JSON.parse(readFileSync(await download.path(), 'utf8')) as { save: unknown };
  expect(found).toMatchObject({ app: 'tickerbots', kind: 'saved game', save: broken });
  await expect(notice(page)).toContainText(/Saved it as tickerbots-game-as-found-.*\.json\./);

  // Told once: the notice is put away with Close, and the next visit says nothing.
  await notice(page).getByRole('button', { name: 'Close' }).click();
  await expect(notice(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a save with one bad playbook loads the rest and says what was left out', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const mine = { ...builtBot(), name: 'Kept through it' };
  await openOn(
    page,
    {
      drafts: {
        L1: mine,
        // A ticket of a kind this game has never had: drawing it would have broken the board.
        L2: { ...mine, nodes: { n0: { kind: 'loop', ch: [] } }, root: 'n0' },
      },
      versions: {},
      setups: {},
      progress: { L1: [true, false, false] },
      tutorialSeen: true,
    },
    '/workshop',
  );

  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();
  await expect(notice(page)).toContainText(
    'Part of your saved game could not be read and was left out: 1 playbook. The rest loaded as it was.',
  );
  // The good bot and the star are there.
  await expect(page.getByText('Kept through it').first()).toBeVisible();
  expect(await page.locator('.star-meter .count').textContent()).toBe('1');
  const aside = (await keptAt(page, 'tickerbots/aside')) as { why: string; save: { drafts: object } }[];
  expect(aside[0]!.why).toBe('dropped');
  expect(Object.keys(aside[0]!.save.drafts)).toEqual(['L1', 'L2']);
  expect(errors).toEqual([]);
});

const SEEN = { drafts: {}, versions: {}, setups: {}, progress: {}, tutorialSeen: true };

interface Hook {
  tickerbots: {
    useStore: {
      getState(): {
        musicMuted: boolean;
        setMusicMuted(muted: boolean): void;
        saving: { failed: string | null; held: string | null };
      };
    };
  };
}

const muted = (page: Page) =>
  page.evaluate(() => (window as unknown as Hook).tickerbots.useStore.getState().musicMuted);

test('a change made just before the page goes is saved', async ({ page }) => {
  await openOn(page, SEEN);
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  expect(await muted(page)).toBe(false);
  // The game waits a quarter of a second before it writes a change. The page is gone before that.
  await page
    .evaluate(() => {
      (window as unknown as Hook).tickerbots.useStore.getState().setMusicMuted(true);
      window.location.reload();
    })
    .catch(() => {
      // The page went while the call was still out: that is the point.
    });
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await expect.poll(() => muted(page)).toBe(true);
  expect(await keptAt(page, 'tickerbots/v1')).toMatchObject({ musicMuted: true, version: 1 });
});

test('a browser that will not store the game is said, in the strip and in the options', async ({ page }) => {
  // The browser's store takes nothing while the page says so.
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    const page = window as unknown as { refuse: boolean };
    page.refuse = true;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
      if (page.refuse) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await page.goto('/academy');
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await expect(notice(page)).toHaveCount(0);

  await page.getByRole('button', { name: 'Options' }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await expect(options.getByText('Saved in this browser, on this device.')).toBeVisible();
  await options.getByRole('switch', { name: 'Music', exact: true }).click();
  await expect(options.getByText('Not being saved: this browser would not store the game.')).toBeVisible();
  await options.getByRole('button', { name: 'Resume' }).click();

  await expect(notice(page)).toContainText(
    'Your game could not be saved in this browser: The quota has been exceeded. Until it can be, what you do here is gone when this page closes.',
  );
  // Still refused: trying again leaves the notice where it is.
  await notice(page).getByRole('button', { name: 'Try again' }).click();
  await expect(notice(page)).toBeVisible();
  expect(await keptAt(page, 'tickerbots/v1')).toBeUndefined();

  // The store works again: trying again saves the game, and the notice goes.
  await page.evaluate(() => {
    (window as unknown as { refuse: boolean }).refuse = false;
  });
  await notice(page).getByRole('button', { name: 'Try again' }).click();
  await expect(notice(page)).toHaveCount(0);
  expect(await keptAt(page, 'tickerbots/v1')).toMatchObject({ musicMuted: true, version: 1 });
  await page.getByRole('button', { name: 'Options' }).click();
  await expect(options.getByText('Saved in this browser, on this device.')).toBeVisible();
});

test('a second tab does not write over the first one’s newer game', async ({ page, context }) => {
  await openOn(page, SEEN);
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  const second = await context.newPage();
  await second.goto('/academy');
  await expect(second.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  await expect(notice(second)).toHaveCount(0);

  // The second tab saves a change. The first is told at once, and stops saving.
  await second.getByRole('button', { name: 'Options' }).click();
  const options = second.getByRole('dialog', { name: 'Options' });
  await options.getByRole('switch', { name: 'Music', exact: true }).click();
  await options.getByRole('button', { name: 'Resume' }).click();
  await expect(notice(page)).toContainText(
    'A newer game was saved in another tab or window. What you do in this one is not being saved.',
  );
  await expect(notice(second)).toHaveCount(0);
  await page.evaluate(() => (window as unknown as Hook).tickerbots.useStore.getState().setMusicMuted(false));
  await page.waitForTimeout(400);
  expect(await keptAt(page, 'tickerbots/v1')).toMatchObject({ musicMuted: true });

  // "Load the newer game" opens the first tab on what the second saved.
  await notice(page).getByRole('button', { name: 'Load the newer game' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await expect.poll(() => muted(page)).toBe(true);
  await expect(notice(page)).toHaveCount(0);

  // The other way round: the first tab saves, the second is told, and chooses to keep its own game.
  await page.evaluate(() => (window as unknown as Hook).tickerbots.useStore.getState().setMusicMuted(false));
  await expect(notice(second)).toContainText('A newer game was saved in another tab or window.');
  expect(await muted(second)).toBe(true);
  await notice(second).getByRole('button', { name: 'Keep this game instead' }).click();
  await expect(notice(second)).toHaveCount(0);
  await expect
    .poll(async () => (await keptAt(second, 'tickerbots/v1')) as object)
    .toMatchObject({ musicMuted: true });
  // The first tab's game was put aside, not thrown away, and the first tab is the one held now.
  const aside = (await keptAt(second, 'tickerbots/aside')) as {
    why: string;
    save: { musicMuted: boolean };
  }[];
  expect(aside[0]).toMatchObject({ why: 'replaced', save: { musicMuted: false } });
  await expect(notice(page)).toContainText('A newer game was saved in another tab or window.');
});

test('a copy of the game is saved to a file, and loaded back after asking', async ({ page }, testInfo) => {
  const mine = { ...builtBot(), name: 'Carried over' };
  await openOn(
    page,
    { ...SEEN, drafts: { L1: mine }, progress: { L1: [true, true, false] }, musicMuted: true },
    '/workshop',
  );
  await expect(page.getByText('Carried over').first()).toBeVisible();
  const options = page.getByRole('dialog', { name: 'Options' });

  // Save a copy: one JSON file with the whole game and its version in it.
  await page.getByRole('button', { name: 'Options' }).click();
  const downloading = page.waitForEvent('download');
  await options.getByRole('button', { name: 'Save a copy to a file' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^tickerbots-game-\d{4}-\d\d-\d\d\.json$/);
  await expect(options.getByText(/^Saved a copy as tickerbots-game-.*\.json\.$/)).toBeVisible();
  const path = testInfo.outputPath('copy.json');
  await download.saveAs(path);
  const file = JSON.parse(readFileSync(path, 'utf8')) as {
    app: string;
    kind: string;
    save: { version: number; drafts: Record<string, { name: string }>; progress: object };
  };
  expect(file).toMatchObject({ app: 'tickerbots', kind: 'saved game' });
  expect(file.save).toMatchObject({ version: 1, musicMuted: true, progress: { L1: [true, true, false] } });
  expect(file.save.drafts.L1!.name).toBe('Carried over');

  // Start over, so that the game in the browser is not the one in the file.
  await options.getByRole('button', { name: 'Reset progress' }).click();
  await options.getByRole('button', { name: 'Wipe progress' }).click();
  await expect(options.getByText('Progress wiped. You are starting fresh.')).toBeVisible();
  expect(await page.locator('.star-meter .count').count()).toBe(0);

  // A file that is no copy of the game is refused in a sentence, and nothing changes.
  const other = testInfo.outputPath('other.json');
  writeFileSync(other, JSON.stringify({ name: 'something else' }));
  let choosing = page.waitForEvent('filechooser');
  await options.getByRole('button', { name: 'Load a copy from a file' }).click();
  await (await choosing).setFiles(other);
  await expect(options.getByText('That file is not a copy of a Tickerbots game.')).toBeVisible();

  // The copy: the game says what is in it and asks first. "Keep mine" changes nothing.
  choosing = page.waitForEvent('filechooser');
  await options.getByRole('button', { name: 'Load a copy from a file' }).click();
  await (await choosing).setFiles(path);
  const ask = options.getByRole('alert');
  await expect(ask).toContainText('Replace your game with this copy?');
  await expect(ask).toContainText(/The copy was made on \d+ \w+ \d{4}\. It holds 1 bot and 2 stars\./);
  await ask.getByRole('button', { name: 'Keep mine' }).click();
  await expect(ask).toHaveCount(0);
  expect((await keptAt(page, 'tickerbots/v1')) as object).toMatchObject({ drafts: {}, progress: {} });

  // "Replace my game" puts the copy in place and loads the page again on it.
  choosing = page.waitForEvent('filechooser');
  await options.getByRole('button', { name: 'Load a copy from a file' }).click();
  await (await choosing).setFiles(path);
  await ask.getByRole('button', { name: 'Replace my game' }).click();
  await expect(notice(page)).toContainText(
    'Your game was loaded from the file, and is saved in this browser now.',
  );
  // The game that was replaced was put aside, and the notice is said once.
  const aside = (await keptAt(page, 'tickerbots/aside')) as { why: string }[];
  expect(aside[0]!.why).toBe('replaced');
  await page.goto('/workshop');
  await expect(page.getByText('Carried over').first()).toBeVisible();
  expect(await page.locator('.star-meter .count').textContent()).toBe('2');
  expect(await muted(page)).toBe(true);
  await expect(notice(page)).toHaveCount(0);
});

test('the strip about the saved game answers while a lesson holds the rest of the game', async ({ page }) => {
  await page.context().route('**/api/**', (route) => route.abort());
  await page.context().route('**/voice-lab/**', (route) => route.abort());
  // A save with one bad playbook: it loads, and the strip says what was left out.
  await openOn(
    page,
    { ...SEEN, drafts: { L3: { v: 1, id: 'x', name: 'Broken', cls: 'scalper', root: 'n0', nodes: {} } } },
    '/tutorial',
  );
  await expect(notice(page)).toContainText('Part of your saved game could not be read');
  // Start the first lesson, and go on to a step that holds the game.
  await page.locator('.home-panel [data-walk="first-bot"]').click();
  await page.getByRole('button', { name: 'Begin' }).click();
  await page.getByRole('button', { name: 'Open the workshop' }).click();
  await expect(page.locator('.coach')).toContainText('The playbook');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-lesson-dim')))
    .toBe(true);

  // The strip is neither dimmed nor locked: it is the player's to answer whatever the lesson is doing.
  await expect(notice(page)).toBeVisible();
  expect(dimFaults(await dimming(page))).toEqual([]);
  expect(
    await notice(page).evaluate((el) => getComputedStyle(el).getPropertyValue('--lesson-dimmed').trim()),
  ).not.toBe('1');
  await notice(page).getByRole('button', { name: 'Close' }).click();
  await expect(notice(page)).toHaveCount(0);
  // And the lesson is where it was, still holding the rest: Run session does not answer.
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(page.locator('.pit')).toHaveCount(0);
  await expect(page.locator('.coach')).toContainText('The playbook');
  expect(dimFaults(await dimming(page))).toEqual([]);
});
