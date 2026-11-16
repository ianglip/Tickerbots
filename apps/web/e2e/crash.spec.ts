/**
 * The game never dies silently. When drawing throws, or the game fails while it starts, the player gets
 * a plain screen that says so, with the error's own words, a way to load the game again, a copy of the
 * saved game in a file, and a way to start again empty that asks first. An error that is not fatal, a
 * promise nobody caught, leaves the game on screen.
 */
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { openWithSave } from './seed.ts';

const SAVE = {
  drafts: {},
  versions: {},
  setups: {},
  progress: { L1: [true, true, false] },
  tutorialSeen: true,
  musicMuted: true,
};

interface Hook {
  tickerbots: { crash(message: string): void };
}

const crash = (page: Page) => page.getByRole('main', { name: 'The game has stopped' });

/** Open the game on a saved game, at the Academy, and make it throw while drawing. */
async function crashed(page: Page, message: string): Promise<void> {
  await openWithSave(page, SAVE);
  await page.goto('/academy');
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await page.evaluate((m) => (window as unknown as Hook).tickerbots.crash(m), message);
  await expect(crash(page)).toBeVisible();
}

/** What the browser holds under the saved game's key. */
function kept(page: Page): Promise<Record<string, unknown> | undefined> {
  return page.evaluate(
    () =>
      new Promise<Record<string, unknown> | undefined>((done, fail) => {
        const open = indexedDB.open('keyval-store');
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction('keyval').objectStore('keyval').get('tickerbots/v1');
          get.onsuccess = () => {
            open.result.close();
            done(get.result as Record<string, unknown> | undefined);
          };
          get.onerror = () => fail(get.error);
        };
      }),
  );
}

test('when drawing throws, the crash screen says what happened and how to go on', async ({ page }) => {
  await crashed(page, 'A ticket of a kind the board cannot draw');

  // One sentence on what happened, the error's own words small, and which copy of the game this is.
  await expect(crash(page).getByRole('heading', { level: 1 })).toHaveText('The game has stopped');
  await expect(crash(page)).toContainText(
    'The game ran into an error while it was drawing the screen, and cannot carry on from here.',
  );
  await expect(crash(page).locator('.crash-error')).toContainText(
    'Error: A ticket of a kind the board cannot draw',
  );
  await expect(crash(page).locator('.crash-build')).toHaveText(
    /^(Version [0-9a-f]{7,} of \d+ \w+ \d{4}|A development copy of the game)$/,
  );
  // The game itself is off the screen: nothing of it is left to press.
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toHaveCount(0);
  await expect(page.locator('.topbar')).toHaveCount(0);
  // The three things that help, and nothing is dimmed or locked.
  for (const name of [
    'Reload the game',
    /^Save a copy of my game to a file/,
    /^Start again with an empty game/,
  ]) {
    await expect(crash(page).getByRole('button', { name })).toBeEnabled();
  }
  // It fits a small laptop window without a sideways scroll bar.
  await page.setViewportSize({ width: 1366, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(crash(page).getByRole('button', { name: 'Reload the game' })).toBeInViewport();

  // "Reload the game" opens the game again, on the saved game.
  await crash(page).getByRole('button', { name: 'Reload the game' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await expect(crash(page)).toHaveCount(0);
  expect(await page.locator('.star-meter .count').textContent()).toBe('2');
});

test('the crash screen hands over a copy of the saved game as a file', async ({ page }) => {
  await crashed(page, 'Broken while drawing');
  const downloading = page.waitForEvent('download');
  await crash(page)
    .getByRole('button', { name: /^Save a copy of my game to a file/ })
    .click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^tickerbots-game-\d{4}-\d\d-\d\d\.json$/);
  const file = JSON.parse(readFileSync(await download.path(), 'utf8')) as { save: unknown };
  expect(file).toMatchObject({
    app: 'tickerbots',
    kind: 'saved game',
    save: { version: 1, progress: SAVE.progress, musicMuted: true },
  });
  await expect(crash(page)).toContainText(/Saved a copy as tickerbots-game-.*\.json\./);
});

test('starting again with an empty game asks first, then wipes the save and opens the game', async ({
  page,
}) => {
  await crashed(page, 'Broken every time');
  await crash(page)
    .getByRole('button', { name: /^Start again with an empty game/ })
    .click();
  const ask = crash(page).getByRole('alert');
  await expect(ask).toContainText('Wipe the game in this browser?');
  // "Keep my game" changes nothing.
  await ask.getByRole('button', { name: 'Keep my game' }).click();
  await expect(ask).toHaveCount(0);
  expect(await kept(page)).toMatchObject({ progress: SAVE.progress });

  await crash(page)
    .getByRole('button', { name: /^Start again with an empty game/ })
    .click();
  await ask.getByRole('button', { name: 'Wipe it and start again' }).click();
  // The page loads again on an empty game: the Academy, with no stars.
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await expect(crash(page)).toHaveCount(0);
  expect(await page.locator('.star-meter .count').textContent()).toBe('0');
  expect(await kept(page)).toMatchObject({ drafts: {}, progress: {}, version: 1 });
  // The game that was wiped is put aside in the browser, not destroyed.
  const aside = await page.evaluate(
    () =>
      new Promise<{ why: string; save: { progress: unknown } }[]>((done) => {
        const open = indexedDB.open('keyval-store');
        open.onsuccess = () => {
          const get = open.result.transaction('keyval').objectStore('keyval').get('tickerbots/aside');
          get.onsuccess = () => done(get.result as { why: string; save: { progress: unknown } }[]);
        };
      }),
  );
  expect(aside[0]).toMatchObject({ why: 'emptied', save: { progress: SAVE.progress } });
});

test('an error that is not fatal leaves the game on screen', async ({ page }) => {
  const logged: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') logged.push(m.text());
  });
  await openWithSave(page, SAVE);
  await page.goto('/academy');
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await page.evaluate(() => {
    // A promise nobody caught, and a slip in a handler: neither is a failure to draw.
    void Promise.reject(new Error('A promise nobody caught'));
    setTimeout(() => {
      throw new Error('A slip in a timer');
    }, 0);
  });
  await expect.poll(() => logged.join('\n')).toContain('The game carried on after a promise that failed:');
  await expect.poll(() => logged.join('\n')).toContain('The game carried on after an error:');
  // The game is still there and still answers.
  await expect(crash(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Options' }).click();
  await expect(page.getByRole('dialog', { name: 'Options' })).toBeVisible();
});

test('a game that fails while it starts shows the crash screen, not an empty page', async ({ page }) => {
  await openWithSave(page, SAVE);
  // Asked for the pit with no session to show, the game's start puts the workshop's address in the
  // browser's history in its place. Here that throws.
  await page.addInitScript(() => {
    const broken = () => {
      throw new Error('The history would not take an address');
    };
    history.replaceState = broken;
    history.pushState = broken;
  });
  await page.goto('/pit');
  await expect(crash(page)).toBeVisible();
  await expect(crash(page)).toContainText(
    'The game ran into an error while it was starting, and cannot carry on from here.',
  );
  await expect(crash(page).locator('.crash-error')).toContainText('The history would not take an address');
  // The saved game is still in the browser, and a copy of it can be taken away.
  const downloading = page.waitForEvent('download');
  await crash(page)
    .getByRole('button', { name: /^Save a copy of my game to a file/ })
    .click();
  const file = JSON.parse(readFileSync(await (await downloading).path(), 'utf8')) as { save: unknown };
  expect(file.save).toMatchObject({ progress: SAVE.progress });
});
