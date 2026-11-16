/**
 * Competitive play, from the main menu to a ranked match watched in the pit, against a stand-in for
 * the service that plays real matches (ladderkit.ts). And the screen with no service behind it.
 */
import { expect, type Locator, type Page, test } from '@playwright/test';
import { LEVEL_BY_ID, starterLoadout } from '@tb/content';
import { ladderService, mockLadder } from './ladderkit.ts';
import { mockServer } from './lessonkit.ts';
import { openWithSave } from './seed.ts';

/** The parts of the screen a lesson may point at: each is there whatever state the screen is in. */
const REGIONS = [
  'ladder-head',
  'ladder-account',
  'ladder-arenas',
  'ladder-entry',
  'ladder-result',
  'ladder-table',
  'ladder-overall',
  'ladder-recent',
];

const OUTCOME = /You beat \S+|\S+ beat you|A draw with \S+/;

/** A returning player with nothing built, on the main menu; then into Competitive from it. */
async function openCompetitive(page: Page, saved: Record<string, unknown> = {}): Promise<void> {
  await openWithSave(page, {
    drafts: {},
    versions: {},
    setups: {},
    progress: {},
    tutorialSeen: true,
    ...saved,
  });
  const entry = page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Competitive/ });
  await expect(entry).toContainText('Ranked matches against other players’ bots');
  await entry.click();
  await expect(page.getByRole('heading', { level: 2, name: 'Competitive' })).toBeVisible();
}

async function expectRegions(page: Page): Promise<void> {
  for (const name of REGIONS) await expect(page.locator(`main.ladder .${name}`)).toHaveCount(1);
  await expect(page.locator('main.ladder .ladder-arena')).toHaveCount(10);
  await expect(page.locator('main.ladder .ladder-play')).toHaveCount(1);
  // In this game "the ladder" is the price ladder: this screen never says the word.
  await expect(page.locator('main.ladder')).not.toContainText(/ladder/i);
}

const textOf = async (at: Locator): Promise<string> => ((await at.textContent()) ?? '').trim();

/** Leave the screen and come back: it asks the service where things stand every time it opens. */
async function reopen(page: Page): Promise<void> {
  await page.locator('.nav [data-nav="academy"]').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await page.locator('.nav [data-nav="ladder"]').click();
  await expect(page.getByRole('heading', { level: 2, name: 'Competitive' })).toBeVisible();
}

/** Take a callsign. Returns the sign-in code, which the screen shows once. */
async function join(page: Page, name: string): Promise<string> {
  await page.getByLabel('Choose a callsign').fill(name);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  const account = page.locator('.ladder-account');
  await expect(account).toContainText('Playing as');
  await expect(account.locator('.ladder-callsign')).toHaveText(name);
  const code = await textOf(account.locator('[data-code]'));
  expect(code.length).toBeGreaterThan(8);
  await expect(account).toContainText('This code is shown once.');
  await expect(account).toContainText('the only way to use this callsign in another browser');
  return code;
}

/** What the game keeps of the campaign, read from its own store (the dev server hands it out). */
async function campaign(page: Page): Promise<{ progress: unknown; runStars: unknown; ranked: boolean }> {
  return page.evaluate(() => {
    const s = (
      window as unknown as {
        tickerbots: { useStore: { getState(): { progress: unknown; runStars: unknown; ranked: unknown } } };
      }
    ).tickerbots.useStore.getState();
    return { progress: s.progress, runStars: s.runStars, ranked: s.ranked !== null };
  });
}

test('join with a callsign, enter a bot, play a ranked match, sign out and back in with the code', async ({
  page,
  context,
}) => {
  await mockServer(context);
  await mockLadder(context);
  await openCompetitive(page);
  await expectRegions(page);

  // Signed out: the tables are there to read, and nothing can be entered or played.
  const table = page.locator('.ladder-table');
  await expect(table.locator('tbody tr')).toHaveCount(4);
  await expect(table.getByRole('button', { name: 'House bot' })).toHaveCount(4);
  await expect(page.locator('.ladder-arena[data-level="L1"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.ladder-entry')).toContainText('Buy and hold');
  await expect(page.locator('.ladder-entry')).toContainText('2 of 6 slots');
  await expect(page.getByRole('button', { name: 'Enter this bot' })).toBeDisabled();
  await expect(page.locator('.ladder-play')).toBeDisabled();
  await expect(page.locator('.ladder-entry')).toContainText('Join with a callsign first.');

  // The callsign is checked as it is typed, with the rules' own words.
  const field = page.getByLabel('Choose a callsign');
  const joinButton = page.getByRole('button', { name: 'Join', exact: true });
  await expect(joinButton).toBeDisabled();
  await field.fill('ab');
  await expect(page.locator('.ladder-hint')).toHaveText('A callsign has 3 to 16 characters.');
  await expect(joinButton).toBeDisabled();
  await field.fill('mara_k');
  await expect(page.locator('.ladder-hint')).toHaveText('That callsign is taken. Choose another.');
  await field.fill('Test Pilot');
  await expect(page.locator('.ladder-hint')).toHaveText('Other players will see you as Test Pilot.');

  // Joining shows the sign-in code once.
  const code = await join(page, 'Test Pilot');
  await page.getByRole('button', { name: 'I have kept it' }).click();
  await expect(page.locator('[data-code]')).toHaveCount(0);
  await expect(page.locator('main.ladder')).not.toContainText(code);

  // Enter the bot on the board: it joins the arena's table and the overall one.
  await expect(page.locator('.ladder-entry')).toContainText('You have nothing entered here yet.');
  await expect(page.locator('.ladder-play')).toBeDisabled();
  await page.getByRole('button', { name: 'Enter this bot' }).click();
  const mine = table.locator('tr[data-you]');
  await expect(mine).toContainText('Test Pilot');
  await expect(mine.locator('td').nth(1)).toHaveText('1,200');
  await expect(mine.locator('td').nth(2)).toHaveText('0');
  await expect(table.locator('tbody tr')).toHaveCount(5);
  await expect(page.locator('.ladder-entry')).toContainText('It is the bot on your board.');
  await expect(page.locator('.ladder-overall tr[data-you]')).toContainText('Test Pilot');
  await expect(page.locator('.ladder-arena[data-level="L1"] [data-mine]')).toContainText('of 5');

  // Play: the result names the winner, shows both scores and ratings, and lists the six runs.
  await expect(page.locator('.ladder-result')).toContainText('You have not played a match in this visit.');
  await page.locator('.ladder-play').click();
  const result = page.locator('.ladder-result');
  await expect(result.locator('.ladder-outcome')).toContainText(OUTCOME);
  await expect(result).toContainText('Your score');
  await expect(result).toContainText('Your rating');
  await expect(result.locator('tbody tr')).toHaveCount(6);
  await expect(result.locator('tfoot')).toContainText('All six runs');
  for (const day of [1, 2, 3])
    await expect(result.getByRole('button', { name: `Watch day ${day} in the pit` })).toBeEnabled();
  // Both tables moved: a match played in the arena, and the same rating on the overall table.
  await expect(mine.locator('td').nth(2)).toHaveText('1');
  const rating = await textOf(mine.locator('td').nth(1));
  await expect(page.locator('.ladder-overall tr[data-you] td').last()).toHaveText(rating);
  await expect(
    table
      .locator('tbody tr')
      .filter({ hasText: /House bot/ })
      .locator('td:nth-child(4)'),
  ).toContainText(['1']);
  const recent = page.locator('.ladder-recent li');
  await expect(recent).toHaveCount(1);
  await expect(recent).toContainText(
    /You played \S+ in Ring the Bell: (you won|you lost|a draw), (0|[+−]\d+)/,
  );
  await expectRegions(page);

  // A new sign-in code is asked for twice over: once to say what it does, once to do it.
  await page.getByRole('button', { name: 'New sign-in code' }).click();
  await expect(page.locator('.ladder-account')).toContainText('stops working at once');
  await page.getByRole('button', { name: 'Make a new code' }).click();
  const fresh = await textOf(page.locator('[data-code]'));
  expect(fresh).not.toBe(code);

  // Sign out, and the old code no longer opens the callsign. The new one does.
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out now' }).click();
  await expect(page.getByLabel('Choose a callsign')).toBeVisible();
  await expect(page.locator('.ladder-result')).toContainText('You have not played a match in this visit.');
  await expect(table.locator('tr[data-you]')).toHaveCount(0);
  await expect(table.locator('tbody tr')).toHaveCount(5);
  // The callsign is taken now, and the service says so.
  await page.getByLabel('Choose a callsign').fill('test pilot');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.locator('.ladder-account').getByRole('alert')).toHaveText(
    'That callsign is taken. Choose another.',
  );
  await page.getByRole('button', { name: 'I have a sign-in code' }).click();
  await page.getByLabel('Your sign-in code').fill(code);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('.ladder-account').getByRole('alert')).toContainText('sign-in code');
  await page.getByLabel('Your sign-in code').fill(fresh);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('.ladder-callsign')).toHaveText('Test Pilot');
  await expect(page.locator('[data-code]')).toHaveCount(0);
  await expect(table.locator('tr[data-you]')).toContainText('Test Pilot');
  await expect(page.locator('.ladder-recent li')).toHaveCount(1);
});

test('the join step says what is kept, and a bot is withdrawn and a callsign deleted only after asking', async ({
  page,
  context,
  browser,
}) => {
  // Two players of one service: this page's, and another in a browser of their own.
  const service = ladderService();
  await mockServer(context);
  await mockLadder(context, service);
  await openCompetitive(page);
  const account = page.locator('.ladder-account');
  const entry = page.locator('.ladder-entry');
  const table = page.locator('.ladder-table');

  // What competitive play keeps is said before a callsign is chosen.
  const keeps = account.getByRole('button', { name: 'What this keeps' });
  await keeps.hover();
  const card = page.getByRole('tooltip');
  await expect(card).toContainText('keeps your callsign, the bots you enter, and their ratings and matches');
  await expect(card).toContainText('signed in for 180 days');
  await expect(card).toContainText('kept only as hashes');
  await expect(card.locator('.tip-rows div')).toHaveText([
    /Email address\s*Never asked for/,
    /Password\s*There is none/,
    /Network address\s*Not kept/,
  ]);
  await expect(card).toContainText('Delete this callsign removes all of it');
  await expect(card).not.toContainText(/ladder/i);
  await page.mouse.move(0, 0);
  await expect(card).toHaveCount(0);
  // The keyboard opens the same card.
  await keeps.focus();
  await expect(card).toContainText('Network address');
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  await join(page, 'Short Stay');
  await page.getByRole('button', { name: 'I have kept it' }).click();
  await expect(account.getByRole('button', { name: 'What this keeps' })).toBeVisible();
  await expect(entry.getByRole('button', { name: 'Withdraw this bot' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Enter this bot' }).click();
  await expect(table.locator('tr[data-you]')).toContainText('Short Stay');

  // The other player enters a bot and plays: the service matches a person before a house bot.
  const theirs = await browser.newContext();
  const other = await theirs.newPage();
  await mockServer(theirs);
  await mockLadder(theirs, service);
  await openCompetitive(other);
  await join(other, 'Long Stay');
  await other.getByRole('button', { name: 'Enter this bot' }).click();
  await other.locator('.ladder-play').click();
  await expect(other.locator('.ladder-result .ladder-outcome')).toContainText('Short Stay');
  await expect(other.locator('.ladder-recent li')).toContainText(/You played Short Stay in Ring the Bell/);

  // Back on this page the match shows, as one played against this player's bot.
  await reopen(page);
  await expect(page.locator('.ladder-recent li')).toContainText(/Long Stay played your bot in Ring the Bell/);
  await expect(table.locator('tr[data-you] td').nth(2)).toHaveText('1');
  await page.locator('.ladder-play').click();
  await expect(page.locator('.ladder-result .ladder-outcome')).toContainText(OUTCOME);
  await expect(page.locator('.ladder-recent li')).toHaveCount(2);

  // Withdrawing asks first, and says what cannot be undone. "Leave it entered" changes nothing.
  await entry.getByRole('button', { name: 'Withdraw this bot' }).click();
  await expect(entry.locator('.ladder-ask')).toContainText('removes its rating and its record here');
  await expect(entry.locator('.ladder-ask')).toContainText('starts again at 1,200');
  await expect(entry.locator('.ladder-ask')).toContainText('This cannot be undone.');
  await entry.getByRole('button', { name: 'Leave it entered' }).click();
  await expect(entry.locator('.ladder-ask')).toHaveCount(0);
  await expect(table.locator('tr[data-you]')).toHaveCount(1);
  // Choosing another arena puts the question away too.
  await entry.getByRole('button', { name: 'Withdraw this bot' }).click();
  await page.locator('.ladder-arena[data-level="L2"]').click();
  await expect(entry.locator('.ladder-ask')).toHaveCount(0);
  await page.locator('.ladder-arena[data-level="L1"]').click();
  await expect(entry.locator('.ladder-ask')).toHaveCount(0);

  await entry.getByRole('button', { name: 'Withdraw this bot' }).click();
  await entry.getByRole('button', { name: 'Yes, withdraw it' }).click();
  await expect(table.locator('tr[data-you]')).toHaveCount(0);
  await expect(table.locator('tbody tr')).toHaveCount(5);
  await expect(entry).toContainText('You have nothing entered here yet.');
  await expect(entry.getByRole('button', { name: 'Withdraw this bot' })).toHaveCount(0);
  await expect(page.locator('.ladder-play')).toBeDisabled();
  await expect(page.locator('.ladder-arena[data-level="L1"] [data-mine]')).toHaveCount(0);
  await expect(page.locator('.ladder-overall tr[data-you]')).toHaveCount(0);
  // Its matches are no longer this player's, and the one on show is put away.
  await expect(page.locator('.ladder-recent li')).toHaveCount(0);
  await expect(page.locator('.ladder-result')).toContainText('You have not played a match in this visit.');
  await expect(account.locator('.ladder-callsign')).toHaveText('Short Stay');

  // The other player keeps the match and what it did to their rating, against a withdrawn bot.
  await reopen(other);
  await expect(other.locator('.ladder-recent .ladder-match-text')).toHaveText([
    /^You played a withdrawn bot in Ring the Bell: (you won|you lost|a draw), (0|[+−]\d+)$/,
  ]);
  await expect(other.locator('.ladder-recent')).not.toContainText('Short Stay');
  await expect(other.locator('.ladder-table tr[data-you] td').nth(2)).toHaveText('1');
  await expect(other.locator('.ladder-table')).not.toContainText('Short Stay');

  // A bot entered again starts at the starting rating, with no matches.
  await page.getByRole('button', { name: 'Enter this bot' }).click();
  await expect(table.locator('tr[data-you] td').nth(1)).toHaveText('1,200');
  await expect(table.locator('tr[data-you] td').nth(2)).toHaveText('0');

  // Deleting the callsign asks first too. "Keep my callsign" changes nothing.
  await account.getByRole('button', { name: 'Delete this callsign' }).click();
  await expect(account.locator('.ladder-ask')).toContainText(
    'Deleting Short Stay removes the callsign, its sign-in code, every bot you have entered',
  );
  await expect(account.locator('.ladder-ask')).toContainText('This cannot be undone.');
  await account.getByRole('button', { name: 'Keep my callsign' }).click();
  await expect(account.locator('.ladder-callsign')).toHaveText('Short Stay');
  await expect(table.locator('tr[data-you]')).toHaveCount(1);

  await account.getByRole('button', { name: 'Delete this callsign' }).click();
  await account.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(page.getByLabel('Choose a callsign')).toBeVisible();
  await expect(account.getByRole('status').last()).toHaveText(
    'Short Stay has been deleted, with its bots, its ratings and its sign-in code.',
  );
  await expect(table.locator('tr[data-you]')).toHaveCount(0);
  await expect(table).not.toContainText('Short Stay');
  await expect(page.locator('.ladder-overall')).not.toContainText('Short Stay');
  await expect(page.locator('.ladder-play')).toBeDisabled();
  await expectRegions(page);
  // The browser is signed out, and the service deletes nothing for a browser that is.
  const answer = await page.evaluate(async () => {
    const res = await fetch('/api/ladder/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Long Stay' }),
    });
    return res.status;
  });
  expect(answer).toBe(401);
  await reopen(other);
  await expect(other.locator('.ladder-callsign')).toHaveText('Long Stay');
  await expect(other.locator('.ladder-table tr[data-you] td').nth(2)).toHaveText('1');

  // The callsign is free again, and whoever takes it starts with nothing of the old one's.
  await join(page, 'Short Stay');
  await expect(account.getByRole('status')).toHaveCount(0);
  await expect(entry).toContainText('You have nothing entered here yet.');
  await expect(page.locator('.ladder-recent')).toContainText('No matches yet.');
  await theirs.close();
});

test('a day of a ranked match plays in the pit with the match as its debrief, and earns no stars', async ({
  page,
  context,
}) => {
  await mockServer(context);
  await mockLadder(context);
  await openCompetitive(page);
  await join(page, 'Pit Watcher');
  await page.getByRole('button', { name: 'Enter this bot' }).click();
  await page.locator('.ladder-play').click();
  const outcome = (await textOf(page.locator('.ladder-result .ladder-outcome'))).replace(
    /\s*House bot\s*/,
    '',
  );
  expect(outcome).toMatch(OUTCOME);
  const before = await campaign(page);

  // Day 1 in the pit: the line over the lanes says what is playing, and the other bot has a lane.
  await page.getByRole('button', { name: 'Watch day 1 in the pit' }).click();
  await expect(page.locator('.floor-note')).toHaveText(/^Ranked match: you against \S+, day 1 of 3$/);
  const them = (await textOf(page.locator('.floor-note'))).replace(/^.*against (\S+),.*$/, '$1');
  await expect(page.locator('.lane-name').filter({ hasText: them })).toHaveCount(1);
  await page.getByRole('button', { name: '1000×' }).click();

  // The closing bell: the match, in place of the level's stars.
  const debrief = page.getByRole('region', { name: 'Match result' });
  await expect(debrief).toBeVisible({ timeout: 30_000 });
  await expect(debrief.getByRole('heading', { level: 2 })).toHaveText(outcome);
  await expect(debrief).toContainText('Ranked match in Ring the Bell: day 1 of 3');
  await expect(debrief).toContainText('Your rating in this arena');
  await expect(debrief).toContainText('This day, as you watched it');
  await expect(debrief).toContainText('The whole match, all 6 runs');
  await expect(debrief.locator('.match-runs tbody tr')).toHaveCount(6);
  await expect(debrief.locator('.match-runs tr[data-shown]')).toHaveCount(1);
  await expect(debrief).not.toContainText(/ladder/i);
  await expect(page.getByRole('region', { name: 'Results' })).toHaveCount(0);
  await expect(page.locator('.res-stars, .star-goals, .res-days')).toHaveCount(0);
  await expect(debrief).not.toContainText('hidden days');
  // The day's own scores are the ones the match was scored with.
  const scores = await debrief.locator('.match-scores tbody tr').first().locator('td').allTextContents();
  const shown = await debrief.locator('.match-runs tr[data-shown] td').allTextContents();
  expect(scores).toEqual(shown.slice(1));

  // Another day from the debrief, then back to the screen, which still has the match.
  await debrief.getByRole('button', { name: 'Watch day 3' }).click();
  await expect(page.locator('.floor-note')).toHaveText(/day 3 of 3$/);
  await page.getByRole('button', { name: '1000×' }).click();
  await expect(debrief).toContainText('day 3 of 3', { timeout: 30_000 });
  await debrief.getByRole('button', { name: 'Back to Competitive' }).click();
  await expect(page.locator('.ladder-result .ladder-outcome')).toContainText(outcome);
  // No stars were checked or given, and the campaign is as it was.
  const after = await campaign(page);
  expect(after.progress).toEqual(before.progress);
  expect(after.runStars).toBeNull();
  expect(after.ranked).toBe(true);

  // An ordinary run from the workshop is an ordinary run again: no line, and the level's stars.
  await page.locator('.ladder-edit').click();
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(page.getByRole('region', { name: 'Standings at this moment' })).toBeVisible();
  await expect(page.locator('.floor-note')).toHaveCount(0);
  expect((await campaign(page)).ranked).toBe(false);
  await page.getByRole('button', { name: '1000×' }).click();
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.res-stars')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Match result' })).toHaveCount(0);
});

test('the arenas listed are the campaign the game is on, and the switch over them changes it', async ({
  page,
  context,
}) => {
  await mockServer(context);
  await mockLadder(context);
  await openCompetitive(page);
  const arenas = page.locator('main.ladder .ladder-arena');
  const market = page.getByRole('group', { name: 'Campaign' });
  await expect(market.getByRole('button', { name: 'Stocks' })).toHaveAttribute('aria-pressed', 'true');
  await expect(arenas).toHaveCount(10);
  await expect(arenas.first()).toHaveAttribute('data-level', 'L1');

  await market.getByRole('button', { name: 'Crypto' }).click();
  await expect(arenas).toHaveCount(6);
  await expect(arenas.first()).toHaveAttribute('data-level', 'C1');
  await expect(arenas.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.ladder-entry h3')).toHaveText('Crypto arena 1: Never Closes');
  await expect(page.locator('.ladder-arena[data-level="C3"]')).toContainText('Funding');
  // The choice is the game's: it is kept, and the screen opens on it again.
  const campaign = () =>
    page.evaluate(
      () =>
        (
          window as unknown as { tickerbots: { useStore: { getState(): { prefs: { campaign: string } } } } }
        ).tickerbots.useStore.getState().prefs.campaign,
    );
  expect(await campaign()).toBe('crypto');
  // The game saves a moment after a change.
  await page.waitForTimeout(500);
  await page.reload();
  await expect(arenas).toHaveCount(6);
  await market.getByRole('button', { name: 'Stocks' }).click();
  await expect(arenas).toHaveCount(10);
  await expect(page.locator('.ladder-entry h3')).toHaveText('Arena 1: Ring the Bell');
});

test('a bot over the arena’s slot limit is refused, with the reasons listed', async ({ page, context }) => {
  await mockServer(context);
  await mockLadder(context);
  // The workshop lets a bot grow to 100 tickets. Level 1's arena takes 6.
  const fund = structuredClone(starterLoadout(LEVEL_BY_ID.get('L1')!));
  const pb = fund.bots[0]!.playbook;
  for (let k = 0; k < 7; k++) {
    pb.nodes[`x${k}`] = { kind: 'act', a: 'hold', p: {} } as (typeof pb.nodes)[string];
    (pb.nodes[pb.root] as { ch: string[] }).ch.push(`x${k}`);
  }
  await openCompetitive(page, { drafts: { L1: pb } });
  await join(page, 'Big Builder');

  // The screen says so before anything is sent.
  const entry = page.locator('.ladder-entry');
  await expect(entry).toContainText('9 of 6 slots');
  await expect(entry.locator('.ladder-problems')).toContainText('This bot cannot be entered yet:');
  await expect(entry.locator('.ladder-problems li')).toHaveText([
    'This bot uses 9 slots. This arena allows 6 for each bot.',
  ]);
  await expect(page.getByRole('button', { name: 'Enter this bot' })).toBeDisabled();
  await expect(page.locator('.ladder-play')).toBeDisabled();

  // The service refuses it too, whatever the page thinks.
  const answer = await page.evaluate(
    async (body) => {
      const res = await fetch('/api/ladder/enter', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: (await res.json()) as { error?: string; problems?: string[] } };
    },
    { levelId: 'L1', fund },
  );
  expect(answer.status).toBe(400);
  expect(answer.body.error).toBeTruthy();
  expect(answer.body.problems?.length).toBeGreaterThan(0);

  // And when the service refuses a bot the page let through, its reasons are shown beside the button.
  await page.locator('.ladder-arena[data-level="L2"]').click();
  await expect(entry).toContainText('Arena 2: Spread Bites');
  await page.route(
    '**/api/ladder/enter',
    (route) =>
      route.fulfill({
        status: 400,
        json: {
          error: 'That bot cannot be entered in this arena.',
          problems: ["12 nodes is over this format's budget of 8"],
        },
      }),
    { times: 1 },
  );
  await page.getByRole('button', { name: 'Enter this bot' }).click();
  const refused = entry.getByRole('alert');
  await expect(refused).toContainText('That bot cannot be entered in this arena.');
  await expect(refused.locator('li')).toHaveText([
    'This bot uses 12 slots. This arena allows 8 for each bot.',
  ]);
  await expect(page.locator('.ladder-play')).toBeDisabled();
  // Without the refusal the same press enters it, and the reasons are put away.
  await page.getByRole('button', { name: 'Enter this bot' }).click();
  await expect(page.locator('.ladder-table tr[data-you]')).toContainText('Big Builder');
  await expect(entry.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.ladder-play')).toBeEnabled();

  // "Edit in the workshop" opens the arena's level, whatever the campaign has unlocked.
  await page.locator('.ladder-edit').click();
  await expect(page.getByRole('heading', { name: 'Level 2: Spread Bites' })).toBeVisible();
});

test('with the service out of reach the screen says so, keeps every part, and tries again when asked', async ({
  page,
  context,
}) => {
  // The game server's stand-in refuses every call it does not answer: there is no competitive service.
  await mockServer(context);
  await openCompetitive(page);
  const offline = page.locator('.ladder-offline');
  await expect(offline).toContainText('Competitive play cannot be reached right now.');
  await expect(offline).toContainText('npm run dev:alpha');
  await expectRegions(page);
  for (const name of ['ladder-table', 'ladder-overall', 'ladder-recent'])
    await expect(page.locator(`.${name}`)).toContainText('There is nothing to show.');
  await expect(page.locator('.ladder-arena[data-level="L4"]')).toContainText('No table');
  await page.getByLabel('Choose a callsign').fill('Test Pilot');
  await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeDisabled();
  await expect(page.locator('.ladder-play')).toBeDisabled();
  // The arenas can still be looked through, and the workshop reached.
  await page.locator('.ladder-arena[data-level="L4"]').click();
  await expect(page.locator('.ladder-entry')).toContainText('Arena 4: Sniper');

  // The service comes up: "Try again" finds it.
  await mockLadder(context);
  await offline.getByRole('button', { name: 'Try again' }).click();
  await expect(offline).toHaveCount(0);
  await expect(page.locator('.ladder-table tbody tr')).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeEnabled();
});

test('the top bar reaches Competitive, and the tutorial is on the main menu and in the options', async ({
  page,
  context,
}) => {
  await mockServer(context);
  await mockLadder(context);
  await openCompetitive(page);
  // The main menu has no "How to play" and no "Continue": the tutorial is its first entry, under the
  // button for the thing to do next, and the options' "How to play" row opens the same list.
  await page.getByRole('button', { name: 'Main menu' }).click();
  const menu = page.getByRole('navigation', { name: 'Main menu' });
  await expect(menu.getByRole('button', { name: /How to play|Continue/ })).toHaveCount(0);
  await expect(menu.getByRole('button').first()).toContainText('Start the tutorial');
  await expect(menu.locator('.home-item').first()).toContainText('Tutorial');
  await menu.getByRole('button', { name: /^Options/ }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await expect(options).toContainText('How to play');
  await options.getByRole('button', { name: 'Open the tutorial' }).click();
  await expect(options).toHaveCount(0);
  const tutorial = page.getByRole('region', { name: 'Tutorial' });
  // The tour of this screen is listed there, under the tutorial's four lessons.
  await expect(tutorial.locator('[data-walk]')).toHaveCount(6);
  await expect(tutorial.locator('[data-walk="compete"]')).toContainText('Play a ranked match');
  await menu.getByRole('button', { name: /^Academy/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await page.locator('.nav [data-nav="ladder"]').click();
  await expect(page.getByRole('heading', { level: 2, name: 'Competitive' })).toBeVisible();
  // The arena that opens is the level open in the workshop.
  await page.getByRole('button', { name: 'Workshop', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();
  await page.locator('.nav [data-nav="ladder"]').click();
  await expect(page.locator('.ladder-arena[data-level="L1"]')).toHaveAttribute('aria-pressed', 'true');
  // Pointing at "House bot" says what one is.
  await page.locator('.ladder-table').getByRole('button', { name: 'House bot' }).first().hover();
  await expect(page.getByRole('tooltip')).toContainText('A bot the game enters itself');
});
