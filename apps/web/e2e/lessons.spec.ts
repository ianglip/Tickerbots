/**
 * Every hands-on lesson, played from its first step to its last by the game's own "Show me".
 *
 * A step that asks for something is done by the ghost on the real controls, and counts only when the
 * step's own checks hold; a step that only shows something is passed with Next. So a lesson that goes
 * through here can be finished by a player who follows it, and by one who asks to be shown every step.
 *
 * Nothing here reaches the game server: its routes and its socket are stood in for, so no language model
 * is asked anything and no bot is locked in for a real session. The dev server's voice lab is shut out
 * too, so a line that has not been recorded yet is never sent to be spoken.
 *
 * LESSON_SHOTS=<folder> saves, under <folder>/<lesson>/, a picture of every step, a report.txt with the
 * height of the strip and the place of the ring at each step, and the saved game the lesson leaves
 * (LESSON_SHOTS=1 uses test-results/lessons, which the next run of any test clears).
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { type BrowserContext, expect, type Page, test, type WebSocketRoute } from '@playwright/test';
import { openWithSave } from './seed.ts';

/** Every lesson, in the Academy's order. The first test holds this list against the game's own. */
const LESSONS = [
  'first-bot',
  'the-pit',
  'edit-faster',
  'your-board',
  'orders-wait',
  'quote-sides',
  'stale-quotes',
  'chance-memory',
  'read-wire',
  'short-it',
  'second-opinion',
  'two-bots',
  'own-model',
  'go-live',
];

const SNAPSHOT = readFileSync(new URL('./fixtures/live-snapshot.json', import.meta.url), 'utf8');
const SHOTS = !process.env.LESSON_SHOTS
  ? null
  : process.env.LESSON_SHOTS === '1'
    ? 'test-results/lessons'
    : process.env.LESSON_SHOTS;

// The ghost glides and presses at once, so a lesson plays in seconds.
test.use({ reducedMotion: 'reduce' });

/** A stand-in for the game server: language models that answer at once, and a practice session on tap. */
async function mockServer(context: BrowserContext): Promise<void> {
  const state: { entry: unknown; started: boolean } = { entry: null, started: false };
  const sockets = new Set<WebSocketRoute>();
  const provider = (id: string, name: string, model: string) => ({
    id,
    name,
    models: [model],
    houseModels: [model],
    defaultModel: model,
    house: true,
    own: { set: false },
  });
  // Anything not answered below never leaves the browser.
  await context.route('**/api/**', (route) => route.abort());
  // Nor does the dev server's voice lab record a line that has no clip yet: the narrator falls back to
  // the committed recordings.
  await context.route('**/voice-lab/**', (route) => route.abort());
  await context.route('**/api/ai/providers', (route) =>
    route.fulfill({
      json: {
        providers: [
          provider('anthropic', 'Anthropic', 'test-small'),
          provider('openai', 'OpenAI', 'test-mini'),
        ],
        house: { cap: 5000, used: 12 },
      },
    }),
  );
  await context.route('**/api/ai/test', (route) =>
    route.fulfill({ json: { ok: true, ms: 420, model: 'test-small' } }),
  );
  await context.route('**/api/desk/read', (route) => {
    const body = route.request().postDataJSON() as { items: { id: string; text: string }[] };
    const results = body.items.map((item) => {
      const up = /record|wins|raises|beats|upgrades|approval|ahead of plan/i.test(item.text);
      const down = /cuts|loses|recall|lawsuit|downgrades|misses|warns|delay/i.test(item.text);
      return { id: item.id, score: up ? 80 : down ? -80 : 0, conf: 90, cached: false };
    });
    return route.fulfill({ json: { results, errors: [] } });
  });
  await context.route('**/api/status', (route) =>
    route.fulfill({
      json: {
        keys: false,
        entry: state.entry,
        universe: ['SPY', 'AAPL', 'MSFT', 'NVDA', 'TSLA'],
        feed: null,
      },
    }),
  );
  await context.route('**/api/live/entry', (route) => {
    state.entry = route.request().postDataJSON();
    return route.fulfill({ json: { ok: true } });
  });
  await context.route('**/api/live/start', (route) => {
    state.started = true;
    for (const ws of sockets) ws.send(SNAPSHOT);
    return route.fulfill({ json: { meta: JSON.parse(SNAPSHOT).meta } });
  });
  // The session socket (the dev server's own reload socket has another address).
  await context.routeWebSocket(/\/ws$/, (ws) => {
    sockets.add(ws);
    if (state.started) ws.send(SNAPSHOT);
    ws.onClose(() => sockets.delete(ws));
  });
}

/** Open the game with a saved game in which this lesson is the one to continue. */
async function openLesson(page: Page, id: string): Promise<void> {
  const progress: Record<string, boolean[]> = {};
  for (let n = 1; n <= 10; n++) progress[`L${n}`] = [true, false, false];
  await openWithSave(page, {
    drafts: {},
    versions: {},
    setups: {},
    progress,
    tutorialSeen: true,
    resume: { kind: 'walk', id, step: 0 },
  });
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Continue/ })
    .click();
}

/** Play the open lesson to its end: "Show me" where a step asks for something, Next where it does not. */
async function playThrough(page: Page, id: string): Promise<string[]> {
  const played: string[] = [];
  const over = page.locator('.coach-over');
  const at = page.locator('[data-step]');
  if (SHOTS) mkdirSync(`${SHOTS}/${id}`, { recursive: true });
  for (let n = 0; n < 80; n++) {
    await expect(at.or(over).first()).toBeVisible({ timeout: 15_000 });
    if (await over.count()) break;
    const step = (await at.getAttribute('data-step'))!;
    played.push(step);
    const show = page.locator('.coach-show');
    const next = page.locator('.coach-next');
    if (SHOTS) {
      // The ring and the strip as the player sees them, before anything moves: a picture, and a line
      // in report.txt saying how tall the strip is and where the ring is.
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${SHOTS}/${id}/${String(n + 1).padStart(2, '0')}-${step}.png` });
      const seen = await page.evaluate(() => {
        const strip = document.querySelector('.coach');
        const ring = document.querySelector<HTMLElement>('.coach-ring');
        const r = ring && !ring.hidden ? ring.getBoundingClientRect() : null;
        const box = r ? [r.left, r.top, r.width, r.height].map(Math.round).join(',') : 'none';
        const inside = !r || (r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth);
        const note = document.querySelector('.coach-note')?.textContent ?? '';
        return `strip ${strip ? Math.round(strip.getBoundingClientRect().height) : 0}px, ring ${box}${inside ? '' : ' OFF SCREEN'}${note ? `, note: ${note}` : ''}`;
      });
      appendFileSync(`${SHOTS}/${id}/report.txt`, `${step}: ${seen}\n`);
    }
    if ((await show.count()) > 0) await show.click();
    else {
      // A step that only shows something, or one that was already done on arrival.
      await expect(next, `step ${step} has nothing to press`).toBeEnabled({ timeout: 10_000 });
      await next.click();
    }
    // The step is finished when another one, or the end of the lesson, has taken its place.
    const moved = async () =>
      (await over.count()) > 0 ||
      (await at.getAttribute('data-step', { timeout: 2_000 }).catch(() => null)) !== step;
    try {
      await expect.poll(moved, { timeout: 60_000 }).toBe(true);
    } catch {
      // Say what the step was still waiting for.
      const strip = await page
        .locator('.coach-step')
        .textContent({ timeout: 1_000 })
        .catch(() => '');
      throw new Error(
        `Step ${step} of "${id}" was never finished. The strip said: ${(strip ?? '').replace(/\s+/g, ' ')}`,
      );
    }
  }
  await expect(over).toBeVisible();
  if (SHOTS) {
    // The saved game the lesson leaves, for checking what its finished fund is worth.
    await page.waitForTimeout(400);
    const saved = await page.evaluate(
      () =>
        new Promise<unknown>((done) => {
          const open = indexedDB.open('keyval-store');
          open.onsuccess = () => {
            const get = open.result.transaction('keyval').objectStore('keyval').get('tickerbots/v1');
            get.onsuccess = () => done(get.result);
          };
        }),
    );
    writeFileSync(`${SHOTS}/${id}/saved.json`, JSON.stringify(saved));
  }
  return played;
}

test('the Academy lists every lesson in its unit, and opens one on the screen it is played on', async ({
  page,
  context,
}) => {
  await mockServer(context);
  await openLesson(page, LESSONS[0]!);
  await page.getByRole('button', { name: 'Leave lesson' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  // The list played below is the list the game has: a lesson added to one is added to the other.
  const listed = await page
    .locator('[data-walk]')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-walk')));
  expect(listed).toEqual(LESSONS);
  // Nothing is locked, and the one to take next is marked.
  await expect(page.locator('[data-walk]:disabled')).toHaveCount(0);
  await expect(page.locator('[data-walk][data-next]')).toHaveAttribute('data-walk', LESSONS[0]!);
  await expect(page.getByRole('region', { name: 'Unit 6: Going live' })).toBeVisible();
  // A lesson on a later level opens there, whatever the campaign has unlocked.
  await page.locator('[data-walk="orders-wait"]').click();
  await expect(page.locator('[data-step]')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Level 2: Spread Bites' })).toBeVisible();
  // Put down, it keeps its place: the main menu offers it again.
  await page.getByRole('button', { name: 'Leave lesson' }).click();
  await page.getByRole('button', { name: 'Main menu' }).click();
  const menu = page.getByRole('navigation', { name: 'Main menu' });
  await expect(menu.getByRole('button', { name: /^Continue/ })).toContainText('Lesson: Orders that wait');
  await expect(page.locator('.coach')).toHaveCount(0);
});

for (const id of LESSONS) {
  test(`the lesson "${id}" can be played from its first step to its last`, async ({ page, context }) => {
    test.setTimeout(300_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await mockServer(context);
    await openLesson(page, id);
    const played = await playThrough(page, id);
    expect(played.length).toBeGreaterThan(5);
    // Every step was reached once, in order: nothing looped and nothing was passed over twice.
    expect(new Set(played).size).toBe(played.length);
    expect(errors).toEqual([]);
    // Finishing hands the game back: the strip closes, and the lesson is not what "Continue" resumes.
    await page.locator('.coach-over').getByRole('button', { name: 'Back to the Academy' }).click();
    await expect(page.locator('.coach')).toHaveCount(0);
  });
}
