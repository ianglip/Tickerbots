/**
 * The pit on a coin level: prices and sizes said as a coin's, the funding readout and its payments,
 * the room a perpetual has before a forced close, the band of a wave of forced closes, and the results'
 * Funding line. A stock level's pit stays as it was.
 */
import { expect, type Page, test } from '@playwright/test';
import { openWithSave } from './seed.ts';

/** C3's fund that earns every star (packages/content/test/cryptoFunds.ts, c3Short): short while longs pay. */
const C3_SHORT = {
  v: 1,
  id: 'c3-short',
  name: 'Be paid the funding',
  cls: 'scalper',
  root: 'root',
  nodes: {
    root: { kind: 'root', ch: ['n1', 'n4'] },
    n1: { kind: 'if', s: { id: 'funding' }, op: '>', rhs: { c: '5' }, ch: ['n2'] },
    n2: { kind: 'if', s: { id: 'position' }, op: '>', rhs: { c: '-100' }, ch: ['n3'] },
    n3: { kind: 'act', a: 'take', p: { side: 'sell', size: '25' } },
    n4: { kind: 'if', s: { id: 'funding' }, op: '<', rhs: { c: '0' }, ch: ['n5'] },
    n5: { kind: 'if', s: { id: 'position' }, op: '!=', rhs: { c: '0' }, ch: ['n6'] },
    n6: { kind: 'act', a: 'close', p: { pct: '100', mode: 'take' } },
  },
};

const ONE_STAR = [true, false, false];

/** Words a coin level never says: it has no shares and no closing bell. */
const STOCK_WORDS = /\bshares\b|closing bell/i;

/**
 * Open the game with every level before `level` passed, open the level in the workshop and run it. The
 * main menu's campaign list is not the way in here: the store opens the level, as a player's click does.
 */
async function runLevel(page: Page, level: string, saved: Record<string, unknown> = {}): Promise<void> {
  const progress: Record<string, boolean[]> = {};
  for (let n = 1; n <= 10; n++) progress[`L${n}`] = ONE_STAR;
  for (let n = 1; n <= 6; n++) progress[`C${n}`] = ONE_STAR;
  await openWithSave(page, { drafts: {}, versions: {}, setups: {}, progress, tutorialSeen: true, ...saved });
  await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeVisible();
  await page.evaluate((id) => {
    const game = (
      window as unknown as { tickerbots: { useStore: { getState(): { openLevel(id: string): void } } } }
    ).tickerbots;
    game.useStore.getState().openLevel(id);
  }, level);
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(page.getByRole('region', { name: 'Standings at this moment' })).toBeVisible();
}

/** Hold the session at a tick, as the slider does. */
async function holdAt(page: Page, tick: number): Promise<void> {
  const slider = page.getByRole('slider', { name: 'Session time' });
  await slider.fill(String(tick));
  await expect(slider).toHaveValue(String(tick));
}

async function toTheEnd(page: Page): Promise<void> {
  await page.getByRole('button', { name: '1000×' }).click();
  await page.locator('.transport .play').click();
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible({ timeout: 30_000 });
}

const hud = (page: Page) => page.locator('.floor');
const feed = (page: Page) => page.locator('.tape');

test('a coin level that pays funding shows the rate, each payment and the Funding line', async ({ page }) => {
  await runLevel(page, 'C3', {
    drafts: { C3: C3_SHORT },
    setups: { C3: { accounts: ['perp'], dials: [{ leverage: 5, margin: 'isolated' }] } },
  });
  // Mid-session: the funding rate, who pays it and when, beside the price of one coin.
  await holdAt(page, 250);
  const funding = hud(page).locator('.hud-funding');
  await expect(funding).toContainText('Funding in 49 ticks');
  await expect(funding).toContainText(/\d\.\d\d%/);
  await expect(funding).toContainText('longs pay shorts');
  await expect(hud(page).locator('.hud-price')).toHaveText(/^1\d\d\.\d\d$/);
  // The bot is short on a perpetual: its setting, its margin and the room before a forced close.
  const leverage = hud(page).locator('.hud-perp');
  await expect(leverage).toContainText('of 5× allowed, isolated');
  await expect(leverage).toContainText(/room \d+\.\d%/);
  await expect(hud(page).locator('.hud-posval')).toHaveText(/^−[\d,]+ SOL short$/);
  // Each payment the fund was paid is a line in the feed.
  await expect(feed(page).getByRole('tab', { name: 'Feed' })).toHaveAttribute('aria-selected', 'true');
  await expect(feed(page).locator('.wire-row.funding').first()).toHaveText(
    /^\d+:\d\dFundingYour scalper was paid \$[\d,]+$/,
  );
  await expect(feed(page)).toContainText('Practice day: funding follows a script');
  await expect(page.locator('body')).not.toContainText(STOCK_WORDS);

  await toTheEnd(page);
  const results = page.getByRole('region', { name: 'Results' });
  await expect(results).toContainText('Crypto level 3: session over');
  const bridge = results.locator('.res-bridge');
  await expect(bridge.getByRole('button', { name: 'Funding', exact: true })).toBeVisible();
  await expect(bridge).toContainText(/Funding\+\$[\d,]+/);
  await expect(bridge).toContainText(
    'On practice days the funding rate follows the day’s script. A real market makes no such promise.',
  );
  // The fund's report: the trade type with its settings, and what each bot was paid in funding.
  const fund = results.locator('.res-fund');
  await expect(fund).toContainText('Perpetual, 5× isolated');
  await expect(fund.getByRole('button', { name: 'Funding', exact: true })).toBeVisible();
  await expect(results.getByRole('button', { name: /^Next: / })).toHaveText('Next: Cash and Carry');
  await expect(results).not.toContainText(STOCK_WORDS);
});

test('a wave of forced closes is a band on the chart, and closes a bot at 20× by force', async ({ page }) => {
  await runLevel(page, 'C5');
  // Before the wave: nothing marked.
  await holdAt(page, 140);
  const chart = page.getByRole('region', { name: 'Price chart' });
  await expect(chart.locator('.wave-label')).toHaveCount(0);
  await expect(hud(page).locator('.hud-price')).toHaveText(/^0\.2\d{4}$/);
  // In the first wave: the band's label, with its card, and the wave in the feed.
  await holdAt(page, 160);
  const label = chart.locator('.wave-label');
  await expect(label).toHaveText('Forced selling');
  await label.hover();
  await expect(page.locator('.tip-card')).toContainText('Wave of forced closes');
  await expect(feed(page)).toContainText('Forced selling starts: longs are being closed by force');
  // The starter's long at 20× is closed by force in the wave: the HUD and the feed say so, in coins.
  await holdAt(page, 200);
  await expect(hud(page).locator('.hud-perp')).toContainText('1 forced close, 20× allowed, isolated');
  await expect(feed(page).locator('.wire-row.close')).toHaveText(
    /Forced closeScalper: [\d,]+ DOGE closed at \$0\.2\d{4}$/,
  );
  await expect(feed(page)).toContainText('Forced selling stops after 20 ticks');
  await expect(feed(page)).toContainText('Practice day: funding and waves follow a script');
  await expect(page.locator('body')).not.toContainText(STOCK_WORDS);

  await toTheEnd(page);
  const results = page.getByRole('region', { name: 'Results' });
  await expect(results).toContainText('Crypto level 5: session over');
  await expect(results).not.toContainText(STOCK_WORDS);
});

test('a bitcoin pit reads the price of one coin, and a spot bot has no funding to read', async ({ page }) => {
  await runLevel(page, 'C1');
  await holdAt(page, 100);
  await expect(hud(page).locator('.hud-price')).toHaveText(/^9\d,\d{3}$/);
  await expect(hud(page).locator('.hud-posval')).toHaveText(/^\+[\d.]+ BTC long$/);
  await expect(hud(page).locator('.hud-funding')).toHaveCount(0);
  await expect(page.locator('.tape-rows .t-fill').first()).toHaveText(/^[\d.]+ @ 9\d,\d{3}$/);
  await expect(page.locator('body')).not.toContainText(STOCK_WORDS);
});

test('a stock level’s pit is as it was: no funding, prices in cents, shares', async ({ page }) => {
  await runLevel(page, 'L3');
  await holdAt(page, 200);
  await expect(hud(page).locator('.hud-funding')).toHaveCount(0);
  await expect(hud(page).locator('.hud-price')).toHaveText(/^\d{3}\.\d\d$/);
  await expect(hud(page).locator('.hud-posval')).toHaveText(/^(Flat|[+−][\d,]+ sh (long|short))$/);
  await expect(page.getByRole('region', { name: 'Price chart' }).locator('.wave-label')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Price chart' })).not.toContainText('Funding payment');
  await toTheEnd(page);
  const results = page.getByRole('region', { name: 'Results' });
  await expect(results).toContainText('Level 3: session over');
  await expect(results.locator('.res-bridge')).not.toContainText('Funding');
});

test('the pit behind the main menu plays the coin campaign when the game is on it', async ({
  page,
  context,
}) => {
  await context.route('**/api/**', (route) => route.abort());
  for (const backdrop of ['animated', 'still']) {
    await openWithSave(page, {
      drafts: {},
      versions: {},
      setups: {},
      progress: {},
      tutorialSeen: true,
      prefs: { backdrop, hints: true, campaign: 'crypto' },
    });
    await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeVisible();
    await expect(page.locator('.backdrop .bd-title')).toHaveText(/^Crypto level \d: /, { timeout: 30_000 });
    await expect(page.locator('.backdrop .hud-price')).toHaveText(/^[\d,]+\.?\d*$/);
  }
});
