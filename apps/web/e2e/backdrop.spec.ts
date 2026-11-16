/**
 * The pit behind the main menu: real sessions that play by themselves, as a picture. Nothing in it
 * answers the pointer or the keys, the menu in front works as it always did, and the Options setting
 * holds it still or takes it away.
 */
import { expect, type Page, test } from '@playwright/test';
import { openWithSave } from './seed.ts';

/** The names a fund in the campaign's own pit goes by. None of them belongs behind the menu. */
const NOT_PLAYERS = [
  'You',
  'Last run',
  'Starter bot',
  'Lazy Larry',
  'Quick Quinn',
  'Panic Pam',
  'Maya',
  'Penny Pete',
  'Sly Sam',
  'Wide Wade',
  'Noisy Ned',
  'Momentum Mo',
  'Headline Hank',
];

test.beforeEach(async ({ context }) => {
  // The menu asks the game server for nothing, and nothing here may reach one.
  await context.route('**/api/**', (route) => route.abort());
});

async function openMenu(page: Page, backdrop?: 'animated' | 'still' | 'off'): Promise<void> {
  await openWithSave(page, {
    drafts: {},
    versions: {},
    setups: {},
    progress: {},
    tutorialSeen: true,
    ...(backdrop ? { prefs: { backdrop, hints: true } } : {}),
  });
  await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeVisible();
}

/** What the picture shows right now: the session clock and every lane's P&L. */
const moment = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.backdrop .bd-clock, .backdrop .lane-pnl')]
      .map((el) => el.textContent)
      .join(' | '),
  );

/** Count every message the page sends a worker, from before the game starts. */
async function countWorkerPosts(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    const w = window as unknown as { workerPosts: number };
    w.workerPosts = 0;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      w.workerPosts += 1;
      return (post as (...a: unknown[]) => void).apply(this, args);
    } as typeof post;
  });
  return () => page.evaluate(() => (window as unknown as { workerPosts: number }).workerPosts);
}

test('a session plays behind the menu, under players’ names', async ({ page }) => {
  await openMenu(page);
  const pit = page.locator('.backdrop');
  await expect(pit.locator('.bd-clock')).toBeVisible();
  await expect(pit).toHaveAttribute('data-mode', 'moving');

  // It is the pit: lanes, the price chart, the ladder, the tape, the decision tree and the standings.
  for (const panel of ['.floor', '.chart-cell', '.ladder', '.tape', '.trace-pane', '.standings']) {
    await expect(pit.locator(panel), panel).toHaveCount(1);
  }
  await expect(pit.locator('.bd-title')).toHaveText(/^Level \d+: /);
  await expect(pit.locator('.bd-day')).toHaveText(/^[A-Z]+ practice day$/);
  await expect(pit.locator('.bd-speed')).toHaveText('180×');

  // It moves: within a second the clock, or somebody's P&L, has changed.
  const was = await moment(page);
  await expect.poll(() => moment(page), { timeout: 1_000, intervals: [50] }).not.toBe(was);

  // 180 times real time is 36 ticks of five seconds each second: three seconds of watching is about
  // nine minutes of session, whatever the machine is busy with.
  const seconds = async () => {
    const [m, s] = ((await pit.locator('.bd-clock').textContent()) ?? '')
      .split(' / ')[0]!
      .split(':')
      .map(Number);
    return m! * 60 + s!;
  };
  const t0 = await seconds();
  const at = Date.now();
  await page.waitForTimeout(3_000);
  const played = (await seconds()) - t0;
  const watched = (Date.now() - at) / 1000;
  expect(played).toBeGreaterThan(watched * 180 * 0.7);
  expect(played).toBeLessThan(watched * 180 * 1.3 + 60);

  // Every fund has a player's name: nobody is "You", and no house trader keeps its own.
  const names = await pit.locator('.lane-name').allTextContents();
  expect(names.length).toBeGreaterThanOrEqual(2);
  expect(new Set(names).size).toBe(names.length);
  for (const name of names) expect(NOT_PLAYERS).not.toContain(name);
  expect(await pit.locator('.race-name').allTextContents()).toEqual(expect.arrayContaining(names));
  await expect(pit.locator('.lane.pace')).toHaveCount(0);
  await expect(pit.locator('.hud-you .hud-label')).toHaveText(`${names[0]}’s P&L`);
  // The one line that speaks to "your bot" (the decision's caption) is left out of the picture.
  await expect(pit.getByText(/\byou\b|\byour\b/i).filter({ visible: true })).toHaveCount(0);
});

test('at the closing bell the final standings show, then the next session starts', async ({ page }) => {
  // The order is seeded by the clock: this moment's first session is a short one.
  await page.clock.setFixedTime(new Date(32));
  await openMenu(page);
  const pit = page.locator('.backdrop');
  await expect(pit.locator('.bd-title')).toBeVisible();
  const first = await pit.locator('.bd-title').textContent();

  const final = pit.locator('.bd-final');
  await expect(final).toBeVisible({ timeout: 35_000 });
  await expect(final).toContainText('Closing bell');
  await expect(final).toContainText('practice day');
  // Best first, the winner marked, and the same numbers the lanes ended on.
  const rows = await final.locator('.bd-final-row').evaluateAll((list) =>
    list.map((li) => ({
      name: li.querySelector('.bd-final-name')?.textContent ?? '',
      pnl: Number(
        (li.querySelector('.bd-final-pnl')?.textContent ?? '').replace('−', '-').replace(/[+$,]/g, ''),
      ),
      won: li.querySelector('.bd-final-won') !== null,
    })),
  );
  expect(rows.length).toBeGreaterThanOrEqual(2);
  expect(rows.map((r) => r.won)).toEqual(rows.map((_, k) => k === 0));
  expect(rows.map((r) => r.pnl)).toEqual([...rows.map((r) => r.pnl)].sort((a, b) => b - a));
  const lanes = await pit.locator('.battle').evaluate((el) => {
    const names = [...el.querySelectorAll('.lane-name')].map((n) => n.textContent ?? '');
    const pnls = [...el.querySelectorAll('.lane-pnl')].map((n) => n.textContent ?? '');
    return names.map((name, k) => `${name} ${pnls[k]}`).sort();
  });
  const money = (v: number) =>
    v === 0 ? '$0' : `${v > 0 ? '+' : '−'}$${Math.abs(v).toLocaleString('en-US')}`;
  expect(rows.map((r) => `${r.name} ${money(r.pnl)}`).sort()).toEqual(lanes);
  const shownAt = Date.now();

  // About four seconds later the next session is playing: another level, from its opening bell.
  await expect(final).toBeHidden({ timeout: 8_000 });
  expect(Date.now() - shownAt).toBeGreaterThan(2_500);
  await expect(pit.locator('.bd-title')).not.toHaveText(first ?? '');
  await expect(pit.locator('.bd-clock')).toHaveText(/^[0-2]:\d\d \/ /);
});

test('it is a picture: the pointer, the keys and screen readers pass it by', async ({ page }) => {
  await openMenu(page);
  const pit = page.locator('.backdrop');
  await expect(pit.locator('.hud-you')).toBeVisible();
  await expect(pit).toHaveAttribute('aria-hidden', 'true');
  expect(await pit.evaluate((el) => (el as HTMLElement).inert)).toBe(true);

  // Its panels hold buttons in the real pit. Here none of them is anything to a screen reader.
  expect(await pit.locator('button').count()).toBeGreaterThan(3);
  await expect(page.getByRole('region', { name: 'Standings at this moment' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /P&L/ })).toHaveCount(0);

  // Nothing in it is under the pointer: whatever is pointed at there is the menu's own page.
  const spots = await pit.evaluate((el) =>
    [...el.querySelectorAll('.hud-stat, .chart-canvas canvas, .lane, .race-row, .ticket, .term')]
      .map((n) => n.getBoundingClientRect())
      .filter((r) => r.width > 4 && r.right < window.innerWidth && r.bottom < window.innerHeight)
      .map((r) => ({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) })),
  );
  expect(spots.length).toBeGreaterThan(8);
  const hit = await page.evaluate(
    (list) => list.filter((p) => document.elementFromPoint(p.x, p.y)?.closest('.backdrop')).length,
    spots,
  );
  expect(hit).toBe(0);
  // Pointing and clicking there opens no card, moves no playhead and leaves the menu where it was.
  for (const spot of spots.slice(0, 6)) {
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.click(spot.x, spot.y);
  }
  await page.waitForTimeout(400);
  await expect(page.locator('.tip-card')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeVisible();
  const was = await moment(page);
  await expect.poll(() => moment(page), { timeout: 1_000, intervals: [50] }).not.toBe(was);

  // Tab goes round the menu and never into the picture.
  for (let k = 0; k < 24; k++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.closest('.backdrop') !== null)).toBe(false);
  }
});

test('the menu answers the keys at once while the pit plays', async ({ page }) => {
  await openMenu(page);
  await expect(page.locator('.backdrop .bd-clock')).toBeVisible();
  const menu = page.getByRole('navigation', { name: 'Main menu' });
  // The menu opens on the button above its entries: the thing to do next.
  const next = menu.getByRole('button').first();
  await expect(next).toBeFocused();
  await expect(next).toContainText('Start the tutorial');

  // Down the menu and back: each press has moved the selection by the time the key is up.
  const labels = await menu.locator('.home-label').allTextContents();
  const selected = () =>
    page.evaluate(() => document.activeElement?.querySelector('.home-label')?.textContent);
  for (const label of labels) {
    await page.keyboard.press('ArrowDown');
    expect(await selected()).toBe(label);
  }
  await page.keyboard.press('ArrowDown');
  await expect(next).toBeFocused();
  await page.keyboard.press('End');
  expect(await selected()).toBe(labels.at(-1));
  await page.keyboard.press('Home');
  await expect(next).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  expect(await selected()).toBe('Campaign');

  // The page's own handling of a key takes a few milliseconds, pit or no pit.
  const slowest = await page.evaluate(async () => {
    let worst = 0;
    for (let k = 0; k < 20; k++) {
      const t0 = performance.now();
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      );
      worst = Math.max(worst, performance.now() - t0);
      await new Promise((r) => setTimeout(r, 40));
    }
    return worst;
  });
  expect(slowest).toBeLessThan(50);
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');

  // Enter opens the campaign's levels over the picture; Esc puts them away; Enter starts a level.
  await page.keyboard.press('Enter');
  const campaign = page.getByRole('region', { name: 'Campaign' });
  await expect(campaign).toBeVisible();
  await expect(campaign.getByRole('button', { name: /Ring the Bell/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(campaign).toBeHidden();
  await expect(menu.getByRole('button', { name: /^Campaign/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();
  // Off the menu there is no picture, and nobody plays sessions for it.
  await expect(page.locator('.backdrop')).toHaveCount(0);
});

test('"Still" holds one moment of one session, and asks the worker for no more', async ({ page }) => {
  const posts = await countWorkerPosts(page);
  await openMenu(page, 'still');
  const pit = page.locator('.backdrop');
  await expect(pit.locator('.bd-clock')).toBeVisible();
  await expect(pit).toHaveAttribute('data-mode', 'still');
  await expect(pit.locator('.bd-final')).toHaveCount(0);
  // The moment is mid-session: there is a session to look at.
  await expect(pit.locator('.bd-clock')).not.toHaveText(/^0:00 /);
  expect(await pit.locator('.lane-name').count()).toBeGreaterThanOrEqual(2);

  await page.waitForTimeout(300);
  const was = await moment(page);
  const asked = await posts();
  expect(asked).toBeGreaterThan(0);
  await page.waitForTimeout(1_500);
  expect(await moment(page)).toBe(was);
  expect(await posts()).toBe(asked);
});

test('reduced motion shows the still picture', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openMenu(page, 'animated');
  const pit = page.locator('.backdrop');
  await expect(pit.locator('.bd-clock')).toBeVisible();
  await expect(pit).toHaveAttribute('data-mode', 'still');
  const was = await moment(page);
  await page.waitForTimeout(1_000);
  expect(await moment(page)).toBe(was);
});

test('"Off" leaves the menu on the plain floor, and Options changes it there and then', async ({ page }) => {
  const posts = await countWorkerPosts(page);
  await openMenu(page, 'off');
  await page.waitForTimeout(500);
  await expect(page.locator('.backdrop')).toHaveCount(0);
  await expect(page.locator('.lane, .standings, .bd-frame')).toHaveCount(0);
  // With no picture no session is worked out.
  expect(await posts()).toBe(0);

  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Options/ })
    .click();
  const options = page.locator('.options');
  const pick = (label: string) => options.locator('.opt-seg label', { hasText: label }).click();
  await pick('Moving');
  const pit = page.locator('.backdrop');
  await expect(pit).toHaveAttribute('data-mode', 'moving');
  await expect(pit.locator('.bd-clock')).toBeVisible();
  const was = await moment(page);
  await expect.poll(() => moment(page), { timeout: 1_000, intervals: [50] }).not.toBe(was);

  await pick('Still');
  await expect(pit).toHaveAttribute('data-mode', 'still');
  await expect(pit.locator('.bd-title')).toHaveText('Level 4: Sniper');
  // The moving session may have been this same level, and its title is then already there: wait for
  // the picture to stop before taking the moment it is held at.
  await expect
    .poll(
      async () => {
        const before = await moment(page);
        await page.waitForTimeout(300);
        return (await moment(page)) === before;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  const held = await moment(page);
  await page.waitForTimeout(800);
  expect(await moment(page)).toBe(held);

  await pick('Off');
  await expect(pit).toHaveCount(0);
});

test('a hidden tab plays nothing', async ({ page }) => {
  await openMenu(page);
  const pit = page.locator('.backdrop');
  await expect(pit.locator('.bd-clock')).toBeVisible();
  const hide = (hidden: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await hide(true);
  await page.waitForTimeout(200);
  const was = await moment(page);
  await page.waitForTimeout(1_000);
  expect(await moment(page)).toBe(was);
  // Back in view it carries on from where it stopped, not from where it would have got to.
  await hide(false);
  await expect.poll(() => moment(page), { timeout: 1_000, intervals: [50] }).not.toBe(was);
});
