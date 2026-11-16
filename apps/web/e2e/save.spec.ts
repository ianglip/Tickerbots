/**
 * A saved game is safe: one that cannot be read never stops the game from starting. It is put aside,
 * the game starts empty, and the player is told once. A save with one bad part loads the rest.
 */
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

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
