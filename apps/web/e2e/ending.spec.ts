/**
 * A campaign's ending: the results of its last level say that the campaign is finished, once that
 * level has a star, and point on to Competitive and to the other campaign while it has a star to earn.
 * No other level's results do.
 */
import { expect, type Page, test } from '@playwright/test';
import { LEVELS, type LevelDef, levelsOf } from '@tb/content';
import { mockServer } from './lessonkit.ts';
import { openWithSave } from './seed.ts';

const STOCKS = levelsOf('stocks');
const COINS = levelsOf('crypto');
const last = STOCKS.at(-1)!;
/** A saved game with `n` stars on every level. */
const stars = (n: number) => Object.fromEntries(LEVELS.map((l) => [l.id, [n > 0, n > 1, n > 2]]));

/** Open the game on a level the player last had open, run its session and go to the closing bell. */
async function play(page: Page, levelId: string, progress: Record<string, boolean[]>): Promise<void> {
  const coin = levelId.startsWith('C');
  await openWithSave(page, {
    drafts: {},
    versions: {},
    setups: {},
    progress,
    tutorialSeen: true,
    resume: { kind: 'level', id: levelId },
    ...(coin ? { prefs: { campaign: 'crypto' } } : {}),
  });
  const list: LevelDef[] = coin ? COINS : STOCKS;
  const k = list.findIndex((l) => l.id === levelId);
  // The main menu's first button plays the level last open.
  const next = page.getByRole('navigation', { name: 'Main menu' }).getByRole('button').first();
  await expect(next).toHaveText(new RegExp(`^Play ${coin ? 'crypto' : 'campaign'} level ${k + 1}\\D`));
  await next.click();
  await expect(
    page.getByRole('heading', { name: `${coin ? 'Crypto level' : 'Level'} ${k + 1}: ${list[k]!.title}` }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Run session' }).click();
  await page.getByRole('button', { name: '1000×' }).click();
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible({ timeout: 45_000 });
}

test.beforeEach(async ({ context }) => {
  await mockServer(context);
});

test('the last level’s results say the campaign is finished, and lead to Competitive', async ({ page }) => {
  await play(page, last.id, stars(1));
  const results = page.getByRole('region', { name: 'Results' });
  await expect(results.locator('.res-finished')).toHaveText(
    'You have finished the campaign: this was its last level. In Competitive the fund you built for a level plays ranked matches against other players’ bots.',
  );
  // There is no level to go on to: the way on is Competitive.
  await expect(results.getByRole('button', { name: /^Next: / })).toHaveCount(0);
  // The coin campaign has stars to earn, and the results lead there too.
  await expect(results.getByRole('button', { name: 'Play crypto level 1' })).toBeVisible();
  await results.getByRole('button', { name: 'Go to Competitive' }).click();
  await expect(page.locator('nav.nav [aria-current="page"]')).toHaveText('Competitive');
});

test('with every star of every level, the last level’s results say so', async ({ page }) => {
  await play(page, last.id, stars(3));
  const results = page.getByRole('region', { name: 'Results' });
  await expect(results.locator('.res-finished')).toContainText(
    'You have finished the campaign, with every star of every level.',
  );
  // Every star of the coin campaign is earned too: nothing there to lead to.
  await expect(results.getByRole('button', { name: /^Play crypto level/ })).toHaveCount(0);
});

test('the coin campaign’s last level says it is finished, and leads to the stocks', async ({ page }) => {
  const progress = Object.fromEntries(COINS.map((l) => [l.id, [true, false, false]]));
  await play(page, COINS.at(-1)!.id, progress);
  const results = page.getByRole('region', { name: 'Results' });
  await expect(results.locator('.res-finished')).toHaveText(
    'You have finished the crypto campaign: this was its last level. In Competitive the fund you built for a level plays ranked matches against other players’ bots.',
  );
  await expect(results.getByRole('button', { name: 'Go to Competitive' })).toBeVisible();
  await results.getByRole('button', { name: 'Play campaign level 1' }).click();
  await expect(page.getByRole('heading', { name: `Level 1: ${STOCKS[0]!.title}` })).toBeVisible();
});

test('a level before the last says nothing of an ending, and offers the next level', async ({ page }) => {
  const before = STOCKS.at(-2)!;
  await play(page, before.id, stars(3));
  const results = page.getByRole('region', { name: 'Results' });
  await expect(results.locator('.res-finished')).toHaveCount(0);
  await expect(results.getByRole('button', { name: 'Go to Competitive' })).toHaveCount(0);
  await expect(results.getByRole('button', { name: /^Play crypto level/ })).toHaveCount(0);
  await expect(results.getByRole('button', { name: `Next: ${last.title}` })).toBeVisible();
});
