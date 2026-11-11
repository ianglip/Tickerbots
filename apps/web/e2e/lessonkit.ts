/**
 * What the tests that play the hands-on lessons share: the list of lessons, a stand-in for the game
 * server, a saved game that opens on a lesson, and the lesson's fund held against its mark.
 */
import { readFileSync } from 'node:fs';
import type { BrowserContext, Page, WebSocketRoute } from '@playwright/test';
import { openWithSave } from './seed.ts';

/** Every lesson, in the Academy's order. lessons.spec.ts holds this list against the game's own. */
export const LESSONS = [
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
/** A stand-in for the game server: language models that answer at once, and a practice session on tap. */
export async function mockServer(context: BrowserContext): Promise<void> {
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

/**
 * Open the game with a saved game in which this lesson is the one to continue, and continue it: from
 * its first step, or picked up at a later one.
 */
export async function openLesson(page: Page, id: string, step = 0): Promise<void> {
  const progress: Record<string, boolean[]> = {};
  for (let n = 1; n <= 10; n++) progress[`L${n}`] = [true, false, false];
  await openWithSave(page, {
    drafts: {},
    versions: {},
    setups: {},
    progress,
    tutorialSeen: true,
    walks: step > 0 ? { [id]: { step, done: false } } : {},
    resume: { kind: 'walk', id, step },
  });
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Continue/ })
    .click();
}

/** A lesson's save space as marks.ts keeps it: its bots' playbooks and its setups, by slot. */
export interface Mark {
  drafts: Record<string, unknown>;
  setups: Record<string, unknown>;
}

/** What the lesson's save space holds right now, the way marks.ts keeps it, and whether its mark says the same. */
export async function spaceNow(
  page: Page,
  id: string,
  step: string,
): Promise<{ mark: Mark; fresh: boolean }> {
  return page.evaluate(
    ([walk, at]) => {
      // The game's own store and marks, as the dev server's page hands them out (main.tsx).
      const { useStore, markOf, matches } = (
        window as unknown as {
          tickerbots: {
            useStore: { getState(): { drafts: Record<string, unknown>; setups: Record<string, unknown> } };
            markOf(walk: string, step: string): Mark | null;
            matches(mark: Mark, drafts: unknown, setups: unknown): boolean;
          };
        }
      ).tickerbots;
      const s = useStore.getState();
      const space = `@${walk}/`;
      const cut = (rec: Record<string, unknown>) =>
        Object.fromEntries(
          Object.entries(rec)
            .filter(([k]) => k.startsWith(space))
            .map(([k, v]) => [k.slice(space.length), v]),
        );
      const mark = { drafts: cut(s.drafts), setups: cut(s.setups) };
      const kept = markOf(walk, at);
      const empty = Object.keys(mark.drafts).length + Object.keys(mark.setups).length === 0;
      return { mark, fresh: kept === null ? empty : matches(kept, mark.drafts, mark.setups) };
    },
    [id, step] as const,
  );
}
