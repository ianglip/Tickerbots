/**
 * Chapter 2 through the real screens: the second tour, the news desk, trade types, two bots on the
 * radio, and a language-model reader. Saved progress is seeded so each test opens on its level. The
 * language model is a stand-in: every call to the game server is answered here, and no key exists.
 */
import { readFileSync } from 'node:fs';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';

const RADIO_FUND = JSON.parse(readFileSync(new URL('./fixtures/l9-radio.json', import.meta.url), 'utf8')) as {
  scalper: unknown;
  maker: unknown;
};

const ONE_STAR = [true, false, false];

interface Seed {
  level: string;
  /** Leave the second tour to open by itself. */
  tour?: boolean;
  drafts?: Record<string, unknown>;
  setups?: Record<string, unknown>;
}

/** Open the game on a level, with the levels before it already passed. */
async function openLevel(page: Page, seed: Seed): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    async ({ seed, star }) => {
      const progress: Record<string, boolean[]> = {};
      for (let n = 1; n <= 10; n++) progress[`L${n}`] = star;
      const saved = {
        drafts: seed.drafts ?? {},
        versions: {},
        setups: seed.setups ?? {},
        progress,
        tutorialSeen: true,
        wireTourSeen: !seed.tour,
        resume: { kind: 'level', id: seed.level },
      };
      // A new browser profile has no saved game: write one before the game reads it.
      await new Promise<void>((done, fail) => {
        const open = indexedDB.open('keyval-store');
        open.onupgradeneeded = () => open.result.createObjectStore('keyval');
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('keyval', 'readwrite');
          tx.objectStore('keyval').put(saved, 'tickerbots/v1');
          tx.oncomplete = () => {
            open.result.close();
            done();
          };
          tx.onerror = () => fail(tx.error);
        };
      });
    },
    { seed, star: ONE_STAR },
  );
  await page.reload();
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Continue/ })
    .click();
}

/** Run the session and play it to the end at top speed. */
async function runToTheEnd(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(page.getByRole('region', { name: 'Standings at this moment' })).toBeVisible();
  await page.getByRole('button', { name: '1000×' }).click();
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible({ timeout: 30_000 });
}

test('the first level with news opens a tour of the news desk, trade types and the radio', async ({
  page,
}) => {
  await openLevel(page, { level: 'L6', tour: true });
  await expect(page.getByRole('dialog', { name: 'News moves prices' })).toBeVisible();
  await page.getByRole('button', { name: 'Show me' }).click();
  for (const title of [
    'You run a fund now',
    'A reader, in four steps',
    'Choose who reads',
    'Check its work',
    'Every bot has a trade type',
    'Signals are parts',
    'Bots talk on the radio',
  ]) {
    await expect(page.getByRole('dialog', { name: title })).toBeVisible();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
  }
  await expect(page.getByRole('dialog', { name: 'Run it and watch the news land' })).toBeVisible();
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // It ends on the level, with the bot's board showing, and does not open again.
  await expect(page.getByRole('heading', { name: 'Level 6: Read the Wire' })).toBeVisible();
  await expect(page.getByRole('tab', { name: /^Scalper/ })).toHaveAttribute('aria-selected', 'true');
  await page.waitForTimeout(500);
  await page.reload();
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Continue/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Level 6: Read the Wire' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // The fund bar brings it back.
  await page.getByRole('button', { name: 'Take the tour' }).click();
  await expect(page.getByRole('dialog', { name: 'News moves prices' })).toBeVisible();
});

test('the news desk shows what each change does to the day’s news', async ({ page }) => {
  await openLevel(page, { level: 'L6' });
  await page.getByRole('tab', { name: /^News desk/ }).click();
  const desk = page.getByRole('region', { name: 'Your news desk' });
  await expect(desk).toBeVisible();
  const good = desk.getByRole('row', { name: /reports record orders/ });
  const bad = desk.getByRole('row', { name: /downgrades Nova Robotics/ });
  // "Any news" raises a signal for every item and never takes a side.
  await expect(good.getByRole('button', { name: /^A\s*0$/ })).toBeVisible();
  // A word counter tells good from bad.
  await desk.getByLabel('Model', { exact: true }).selectOption('lexicon');
  await expect(good).toContainText('+50');
  await expect(bad).toContainText('−50');
  await expect(desk.getByText(/Arrives 1 tick after the item, for \$1 an item/)).toBeVisible();
  // A word filter throws an item away before the model is paid to read it.
  await desk.getByLabel('Drop items with any of these words').fill('record');
  await expect(good).toContainText('filtered out');
  // A threshold drops readings that take no side.
  await desk.getByLabel('Only if the score is at least').fill('20');
  await expect(desk.getByRole('row', { name: /shareholder meeting/ })).toContainText('too weak');
  // The analyst re-measures the whole fund with the new desk.
  await expect(page.getByRole('status').filter({ hasText: /Measuring|thing|All clear/ })).toBeVisible();
  // The starter desk comes back in one press.
  await desk.getByRole('button', { name: 'Starter desk' }).click();
  await expect(desk.getByLabel('Model', { exact: true })).toHaveValue('alert');
});

test('a trade type changes what a bot may do, and the debrief accounts for it', async ({ page }) => {
  await openLevel(page, { level: 'L7' });
  const cash = page.getByRole('button', { name: 'Cash only', exact: true });
  const margin = page.getByRole('button', { name: 'Margin', exact: true });
  await expect(cash).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Up to 1×, long only')).toBeVisible();
  await margin.click();
  await expect(margin).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Up to 2×, long or short')).toBeVisible();
  await expect(page.getByRole('tab', { name: /^Scalper/ })).toContainText('Shares on margin');

  // Teach the bot to sell bad news short: a check on the signal, and a sell under it.
  await page.getByRole('button', { name: /^If, priority 1: Signal age/ }).click();
  await page.getByRole('button', { name: 'Add condition: News signal' }).click();
  await page.getByLabel('Test', { exact: true }).selectOption('<');
  // A check can weigh one reading against another, times a factor, or against a plain number.
  await page.getByLabel('Against', { exact: true }).selectOption('reading');
  await expect(page.getByLabel('Reading', { exact: true })).toBeVisible();
  await page.getByLabel('Times', { exact: true }).fill('2');
  await expect(page.getByRole('button', { name: /News signal \(A\) < .+ × 2/ })).toBeVisible();
  await page.getByLabel('Against', { exact: true }).selectOption('number');
  await page.getByLabel('Value', { exact: true }).fill('-20');
  await page.getByRole('button', { name: 'Add action: Take' }).click();
  await page.getByLabel('side', { exact: true }).selectOption('sell');
  await page.getByLabel('size', { exact: true }).fill('100');
  await expect(page.getByRole('button', { name: /Take: sell 100% at the Street/ })).toBeVisible();

  await runToTheEnd(page);
  const fund = page.getByRole('region', { name: 'Your fund' });
  await expect(fund.getByRole('row', { name: /^Scalper/ })).toContainText('Shares on margin');
  await expect(fund.getByRole('columnheader', { name: 'Forced closes' })).toBeVisible();
  // The desk is marked against what the news really did.
  await expect(fund.getByRole('row', { name: /^Word counter/ })).toBeVisible();
  await fund.getByText(/See what each story about NOVR did to the price/).click();
  await expect(fund.getByText(/^(Up|Down) \d+\.\d%$/).first()).toBeVisible();
});

test('two bots share what one of them knows over the radio', async ({ page }) => {
  await openLevel(page, {
    level: 'L9',
    drafts: { L9: RADIO_FUND.scalper, 'L9#1': RADIO_FUND.maker },
  });
  // Each bot has its own board. The Maker has no line to the news desk, only to the radio.
  await expect(page.getByRole('button', { name: /Say News signal \(A\) on radio channel 1/ })).toBeVisible();
  await page.getByRole('tab', { name: /^Maker/ }).click();
  await expect(page.getByRole('button', { name: /Heard on radio \(channel 1\) > 20/ })).toBeVisible();
  await expect(
    page.getByRole('button', { name: /^Locked: News signal\. This bot has no line/ }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add logic: Say on radio' })).toBeVisible();

  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(page.getByRole('region', { name: 'Standings at this moment' })).toBeVisible();
  // The pit follows the bot whose board was open, and can follow the other.
  const follow = page.getByRole('group', { name: 'Which bot to follow' });
  await expect(follow.getByRole('button', { name: 'Maker' })).toHaveAttribute('aria-pressed', 'true');
  await follow.getByRole('button', { name: 'Scalper' }).click();
  await expect(follow.getByRole('button', { name: 'Scalper' })).toHaveAttribute('aria-pressed', 'true');
  // By the end the news feed holds headlines, the desk's calls and the Scalper's words.
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('slider', { name: 'Session time' }).fill('70');
  const feed = page.getByRole('region', { name: 'News and radio, latest first' });
  await expect(feed.getByText(/Scalper says/)).toBeVisible();
  await expect(feed.getByText('Radio 1')).toBeVisible();
  await page.getByRole('tab', { name: 'Trades' }).click();
  await expect(page.getByRole('region', { name: 'Tape, latest trades first' })).toBeVisible();

  await page.getByRole('button', { name: /Play|Replay/ }).click();
  await page.getByRole('button', { name: '1000×' }).click();
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('3 of 3 stars')).toBeVisible({ timeout: 30_000 });
  const fund = page.getByRole('region', { name: 'Your fund' });
  await expect(fund.getByRole('row', { name: /^Scalper/ })).toBeVisible();
  await expect(fund.getByRole('row', { name: /^Maker/ })).toBeVisible();
});

/** A stand-in language model: good words score high, bad words low, and it counts what it was asked. */
async function mockReader(context: BrowserContext): Promise<{ read: number; online: boolean }> {
  const state = { read: 0, online: true };
  const provider = {
    id: 'openai',
    name: 'OpenAI',
    models: ['test-small'],
    houseModels: ['test-small'],
    defaultModel: 'test-small',
    house: true,
    own: { set: false },
  };
  await context.route('**/api/ai/providers', (route) =>
    state.online
      ? route.fulfill({ json: { providers: [provider], house: { cap: 5000, used: state.read } } })
      : route.abort(),
  );
  await context.route('**/api/desk/read', async (route) => {
    if (!state.online) return route.abort();
    const body = route.request().postDataJSON() as { items: { id: string; text: string }[] };
    state.read += body.items.length;
    const results = body.items.map((item) => {
      const up = /record|wins|raises|beats|upgrades|approval|ahead of plan/i.test(item.text);
      const down = /cuts|loses|recall|lawsuit|downgrades|misses|warns|delay/i.test(item.text);
      return { id: item.id, score: up ? 80 : down ? -80 : 0, conf: 90, cached: false };
    });
    return route.fulfill({ json: { results, errors: [] } });
  });
  return state;
}

const LLM_DESK = {
  readers: [
    {
      id: 'r1',
      name: 'Language model',
      source: 'wire',
      part: 'headline',
      symbolOnly: true,
      include: [],
      exclude: [],
      dedupe: 80,
      model: 'llm',
      llm: { provider: 'openai', key: 'house' },
      minConf: 0,
      minScore: 20,
      channel: 0,
    },
  ],
};

test('a language model takes over a reader at the minimum score it had', async ({ page, context }) => {
  await mockReader(context);
  await openLevel(page, { level: 'L10' });
  await page.getByRole('tab', { name: /^News desk/ }).click();
  const desk = page.getByRole('region', { name: 'Your news desk' });
  // The starter reader is the classifier, and sends on readings of 20 or more.
  const least = desk.getByLabel('Only if the score is at least');
  await expect(least).toHaveValue('20');
  await desk.getByLabel('Model', { exact: true }).selectOption('llm');
  await expect(desk.getByLabel('Provider')).toHaveValue('openai');
  // A language model scores news on the same scale, so the threshold stays where it was...
  await expect(least).toHaveValue('20');
  // ...and the note says what leaves the computer, with no advice to lower it.
  await expect(
    desk.getByText(/is sent to OpenAI to be read\. Prices never leave this computer\./),
  ).toBeVisible();
  await expect(desk.getByText(/minimum score low/)).toHaveCount(0);
});

test('a language model reads the news through the game server, and says so when it cannot', async ({
  page,
  context,
}) => {
  const server = await mockReader(context);
  await openLevel(page, { level: 'L10', setups: { L10: { accounts: [], desk: LLM_DESK } } });
  await page.getByRole('tab', { name: /^News desk/ }).click();
  const desk = page.getByRole('region', { name: 'Your news desk' });
  // The reader names its provider, its key and its model, and says what leaves the computer.
  await expect(desk.getByLabel('Provider')).toHaveValue('openai');
  await expect(desk.getByRole('button', { name: 'House key' })).toHaveAttribute('aria-pressed', 'true');
  await expect(
    desk.getByText(/is sent to OpenAI to be read\. Prices never leave this computer/),
  ).toBeVisible();
  await expect(desk.getByText(/wait for a language model/)).toBeVisible();

  await page.getByRole('button', { name: 'Run session' }).click();
  await expect(page.getByRole('region', { name: 'Standings at this moment' })).toBeVisible({
    timeout: 30_000,
  });
  expect(server.read).toBeGreaterThan(0);
  await page.getByRole('button', { name: '1000×' }).click();
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible({ timeout: 30_000 });
  const fund = page.getByRole('region', { name: 'Your fund' });
  await expect(fund.getByRole('row', { name: /^Language model/ })).toBeVisible();
  await expect(fund.getByText(/went unread by a language model/)).toHaveCount(0);

  // Typing instructions asks the model nothing: a change counts once the field is left.
  await page.getByRole('button', { name: 'Edit playbook' }).click();
  await page.getByRole('tab', { name: /^News desk/ }).click();
  await expect(page.getByRole('status').filter({ hasText: /thing|All clear/ })).toBeVisible({
    timeout: 30_000,
  });
  const asked = server.read;
  await desk.getByLabel('Extra instructions (optional)').fill('Read every item twice.');
  await page.waitForTimeout(700);
  expect(server.read).toBe(asked);
  // With the server gone, the changed reader has nothing to read with: the debrief says so.
  server.online = false;
  await page.getByRole('button', { name: /Run session|Reading the news/ }).click();
  await expect(page.getByRole('region', { name: 'Standings at this moment' })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole('button', { name: '1000×' }).click();
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/went unread by a language model/)).toBeVisible();
  await expect(page.getByText(/The game server is not running/)).toBeVisible();
});

test('the last level offers the house fund as a worked example to load and take apart', async ({ page }) => {
  await openLevel(page, { level: 'L10' });
  const example = page.getByRole('region', { name: 'A worked example' });
  await expect(example.getByRole('heading', { name: 'The Newsroom' })).toBeVisible();
  // It replaces the player's fund, so it asks first, and backing out changes nothing.
  await example.getByRole('button', { name: 'Load it to take apart' }).click();
  await example.getByRole('button', { name: 'Keep mine' }).click();
  await expect(page.getByRole('tab', { name: /^News desk/ })).toContainText('1 reader');
  await example.getByRole('button', { name: 'Load it to take apart' }).click();
  await example.getByRole('button', { name: 'Replace my fund' }).click();
  await expect(page.getByRole('tab', { name: /^Scalper/ })).toContainText('Futures');
  await expect(page.getByRole('tab', { name: /^Maker/ })).toContainText('Shares on margin');
  await expect(page.getByRole('tab', { name: /^News desk/ })).toContainText('3 readers');
  await expect(page.getByText('28 of 32 slots')).toBeVisible();
  // The forecast for all three stars turns good once the fund is measured.
  await expect(page.locator('.goals .goal-good')).toHaveCount(3, { timeout: 20_000 });
});
