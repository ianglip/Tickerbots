/**
 * What the tests that play the hands-on lessons and the levels' hints share: the lists of both, a
 * stand-in for the game server, a saved game that opens on a lesson or on a level with its hints on,
 * and the fund held against its mark.
 */
import { readFileSync } from 'node:fs';
import { type BrowserContext, expect, type Page, type WebSocketRoute } from '@playwright/test';
import { CONTROL, EXPLAIN, OWN, TOOLS } from '../src/guide/lock.ts';
import { openWithSave } from './seed.ts';

/** The locked lessons, as the main menu's Tutorial lists them: its four, then the tours of a screen. */
export const LESSONS = ['first-bot', 'the-pit', 'edit-faster', 'your-board', 'go-live', 'compete'];

/** The hints of the campaign's levels, by the level they are read on. */
export const HINTS: Record<string, string> = {
  'orders-wait': 'L2',
  'quote-sides': 'L3',
  'stale-quotes': 'L4',
  'chance-memory': 'L5',
  'read-wire': 'L6',
  'short-it': 'L7',
  'second-opinion': 'L8',
  'two-bots': 'L9',
  'own-model': 'L10',
  'never-closes': 'C1',
  leverage: 'C2',
  funding: 'C3',
  'cash-carry': 'C4',
  cascade: 'C5',
  'the-exchange': 'C6',
};

/** Every walk the game has, in the order it lists them (guide/walks). */
export const WALKS = [...LESSONS.slice(0, 4), ...Object.keys(HINTS), ...LESSONS.slice(4)];

const SNAPSHOT = readFileSync(new URL('./fixtures/live-snapshot.json', import.meta.url), 'utf8');
/** A stand-in for the game server: language models that answer at once, and a practice session on tap. */
/** The feed's symbols in these tests, and a price for each to wander around. */
const FEED = ['SPY', 'AAPL', 'MSFT', 'NVDA', 'TSLA'];
const BASE: Record<string, number> = {
  SPY: 7_500_000,
  AAPL: 3_500_000,
  MSFT: 5_300_000,
  NVDA: 1_690_000,
  TSLA: 3_800_000,
};
const wave = (k: number, i: number) => Math.round(Math.sin(i / 7 + k) * 400 + Math.cos(i / 31 + k * 2) * 900);

/** Two minutes of the feed's per-second prices, at the close of a recorded day: the price board's tiles. */
const PULSES = JSON.stringify({
  type: 'pulses',
  feed: {
    kind: 'iex',
    date: '2026-11-10',
    symbols: FEED,
    open: '09:30',
    close: '16:00',
    status: 'stopped',
    sealed: 4680,
    sessionTicks: 4680,
  },
  pulses: Array.from({ length: 120 }, (_, i) => ({
    sec: 1_794_344_280 + i,
    rows: FEED.map((sym, k) => {
      const last = BASE[sym]! + wave(k, i);
      return {
        sym,
        last,
        bid: last - 50,
        ask: last + 50,
        vol: (i * 37 + k * 11) % 400,
        trades: (i + k) % 5,
        quotes: 3,
      };
    }),
  })),
});

/** A symbol's recorded day, the way the game server answers /api/market/symbol/:sym. */
function marketDay(sym: string) {
  const k = FEED.indexOf(sym);
  const m = Array.from({ length: 390 }, (_, i) => i);
  const c = m.map((i) => BASE[sym]! + wave(k, i) * 3);
  const v = m.map((i) => 2_000 + ((i * 53 + k * 7) % 900));
  const summary = {
    sym,
    date: '2026-11-10',
    open: c[0]!,
    high: Math.max(...c),
    low: Math.min(...c),
    last: c.at(-1)!,
    vwap: Math.round(c.reduce((a, x) => a + x, 0) / c.length),
    volume: v.reduce((a, x) => a + x, 0),
    trades: 9_000,
    prevClose: BASE[sym]! + 5_000,
    prevDate: '2026-11-09',
    spreadBp: 1.2,
    moveBp: 4.5,
    minutes: 390,
    lastMinute: 389,
  };
  return {
    summary,
    bars: {
      m,
      o: c,
      h: c.map((x) => x + 300),
      l: c.map((x) => x - 300),
      c,
      vwap: c,
      v,
      n: v.map(() => 20),
      spread: m.map(() => 100),
    },
    news: [
      {
        id: `${sym}-1`,
        at: '2026-11-10T15:02:00.000Z',
        headline: `${sym} shares rise after the open`,
        summary: 'A made-up story for the tests.',
        source: 'test wire',
        url: '',
        also: [],
      },
    ],
    newsFrom: 'archive',
  };
}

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
  await context.route('**/api/market/summary', (route) =>
    route.fulfill({ json: { date: '2026-11-10', symbols: FEED.map((s) => marketDay(s).summary) } }),
  );
  await context.route('**/api/market/symbol/*', (route) => {
    const sym = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop() ?? '');
    return FEED.includes(sym)
      ? route.fulfill({ json: marketDay(sym) })
      : route.fulfill({ status: 404, json: {} });
  });
  // The session socket (the dev server's own reload socket has another address). It opens with the
  // feed's last two minutes, as the server's does after the day was recorded.
  await context.routeWebSocket(/\/ws$/, (ws) => {
    sockets.add(ws);
    ws.send(PULSES);
    if (state.started) ws.send(SNAPSHOT);
    ws.onClose(() => sockets.delete(ws));
  });
}

/** A saved game with a star on every level, so that all of them are open, and nothing built. */
function unlocked(): Record<string, unknown> {
  const progress: Record<string, boolean[]> = {};
  for (let n = 1; n <= 10; n++) progress[`L${n}`] = [true, false, false];
  return { drafts: {}, versions: {}, setups: {}, progress, tutorialSeen: true };
}

/**
 * Open the game on a saved game and start a locked lesson from the main menu's Tutorial: from its
 * first step, or picked up at the later one it was left at.
 */
export async function openLesson(page: Page, id: string, step = 0): Promise<void> {
  await openWithSave(page, {
    ...unlocked(),
    walks: step > 0 ? { [id]: { step, done: false } } : {},
  });
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Tutorial/ })
    .click();
  await page.locator(`.home-panel [data-walk="${id}"]`).click();
}

/**
 * Open the game on a saved game, and a level of the campaign from the main menu. A level of the coin
 * campaign is opened by the store, as a click on it does: every coin level is open too.
 */
export async function openLevel(
  page: Page,
  levelId: string,
  saved: Record<string, unknown> = {},
): Promise<void> {
  if (levelId.startsWith('C')) {
    const base = unlocked();
    const progress = { ...(base.progress as object) } as Record<string, boolean[]>;
    for (let n = 1; n <= 6; n++) progress[`C${n}`] = [true, false, false];
    await openWithSave(page, { ...base, progress, ...saved });
    await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeVisible();
    await page.evaluate((id) => {
      const game = (
        window as unknown as { tickerbots: { useStore: { getState(): { openLevel(id: string): void } } } }
      ).tickerbots;
      game.useStore.getState().openLevel(id);
    }, levelId);
    await expect(page.locator('.workshop')).toBeVisible();
    return;
  }
  await openWithSave(page, { ...unlocked(), ...saved });
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Campaign/ })
    .click();
  await page
    .getByRole('region', { name: 'Campaign' })
    .locator('.home-level')
    .nth(Number(levelId.slice(1)) - 1)
    .click();
  await expect(page.locator('.workshop')).toBeVisible();
}

/** The workshop's switch for the level's hints. */
export const hintsSwitch = (page: Page) => page.getByRole('switch', { name: 'Hints', exact: true });

/** Open a level from the campaign with nothing built on it, and switch its hints on. */
export async function openHints(page: Page, id: string): Promise<void> {
  await openLevel(page, HINTS[id]!);
  await expect(hintsSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await hintsSwitch(page).click();
}

/** A lesson's save space as marks.ts keeps it: its bots' playbooks and its setups, by slot. */
export interface Mark {
  drafts: Record<string, unknown>;
  setups: Record<string, unknown>;
}

/**
 * What the lesson's fund is right now, the way marks.ts keeps it, and whether its mark says the same.
 * A locked lesson keeps its fund in a save space of its own; a level's hints are read on the campaign's
 * own fund for that level.
 */
export async function spaceNow(
  page: Page,
  id: string,
  step: string,
): Promise<{ mark: Mark; fresh: boolean }> {
  return page.evaluate(
    ([walk, at, level]) => {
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
            .filter(([k]) => (level ? k === level || k.startsWith(`${level}#`) : k.startsWith(space)))
            .map(([k, v]) => [level ? k : k.slice(space.length), v]),
        );
      const mark = { drafts: cut(s.drafts), setups: cut(s.setups) };
      const kept = markOf(walk, at);
      const empty = Object.keys(mark.drafts).length + Object.keys(mark.setups).length === 0;
      return { mark, fresh: kept === null ? empty : matches(kept, mark.drafts, mark.setups) };
    },
    [id, step, HINTS[id] ?? null] as const,
  );
}

/** What the lesson's dimming shows on the page right now (guide/dim.ts, styles/coach.css). */
export interface Dimming {
  /** The step's kind, as the strip says it; null when no step is open. */
  kind: string | null;
  /** Whether a ring is on screen, and whether what it is on is at full strength. */
  ring: 'none' | 'bright' | 'dim';
  /** How many controls the step does not let through. */
  locked: number;
  /** Those of them that are not dimmed, by name: there should be none. */
  undimmed: string[];
  /** What should be bright and is dimmed: what the step is about, a free tool, the lesson's own strip. */
  wrong: string[];
  /** How strongly the top bar's way to the main menu is drawn: 1 at full strength. It is never part of a step. */
  wordmark: number;
  /** The page is marked as dimmed, or still carries marks of what is bright. */
  marked: boolean;
}

/** Read the dimming off the page. */
export async function dimming(page: Page): Promise<Dimming> {
  return page.evaluate(
    ([control, explain, own, tools]) => {
      const name = (el: Element) => {
        const cls =
          typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
        const says = (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
        return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${says.slice(0, 30)}"`;
      };
      // A dimmed thing says so to everything inside it (coach.css).
      const dimmed = (el: Element) => getComputedStyle(el).getPropertyValue('--lesson-dimmed').trim() === '1';
      // How strongly something is drawn: its own opacity and that of everything it is inside.
      const strength = (el: Element | null) => {
        let s = 1;
        for (let e = el; e; e = e.parentElement) {
          const cs = getComputedStyle(e);
          s *= Number(cs.opacity);
          const m = /opacity\(([\d.]+)\)/.exec(cs.filter);
          if (m) s *= Number(m[1]);
        }
        return s;
      };
      let ring: 'none' | 'bright' | 'dim' = 'none';
      const mark = document.querySelector<HTMLElement>('.coach-ring:not([hidden])');
      if (mark) {
        const r = mark.getBoundingClientRect();
        const under = document
          .elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)
          .find((el) => !el.closest('.coach-ring, .ghost-layer, .coach-shut'));
        if (under) ring = dimmed(under) ? 'dim' : 'bright';
      }
      const locked = [...document.querySelectorAll<HTMLElement>(control)].filter(
        (el) =>
          !el.closest(own) &&
          !el.matches(explain) &&
          !el.closest(tools) &&
          !el.closest('[data-lit]') &&
          !el.hasAttribute('data-lit-in') &&
          !(el as HTMLButtonElement).disabled,
      );
      const bright = [...document.querySelectorAll(`[data-lit], ${own}, ${tools}`)];
      const root = document.documentElement;
      return {
        kind: document.querySelector('[data-step]')?.getAttribute('data-kind') ?? null,
        ring,
        locked: locked.length,
        undimmed: locked.filter((el) => !dimmed(el)).map(name),
        wrong: bright.filter(dimmed).map(name),
        wordmark: strength(document.querySelector('.topbar .wordmark')),
        marked:
          root.hasAttribute('data-lesson-dim') ||
          document.querySelector('[data-lit], [data-lit-in]') !== null,
      };
    },
    [CONTROL, EXPLAIN, OWN, TOOLS] as const,
  );
}

/**
 * What is wrong with the dimming while a step is open: an empty list when what the step is about is at
 * full strength and everything the lock holds looks locked.
 */
export function dimFaults(d: Dimming): string[] {
  const out: string[] = [];
  if (d.ring === 'dim') out.push('the ring is on something dimmed');
  for (const el of d.wrong) out.push(`bright by rights, and dimmed: ${el}`);
  for (const el of d.undimmed) out.push(`locked, and not dimmed: ${el}`);
  // The way to the main menu is in the top bar on every screen a step plays on, and no step lets it through.
  if (d.wordmark > 0.6) out.push(`the main menu button is drawn at ${d.wordmark} of full strength`);
  if (d.kind === 'do' && d.locked === 0) out.push('a step that asks for something has nothing locked');
  return out;
}

/**
 * What a level's hints must never do to the page, and a lesson that is over must have undone: an empty
 * list when nothing is dimmed (no control anywhere, and so no panel either, since a dimmed thing says so
 * to everything inside it), nothing is marked as bright, and the page is not marked as holding a lesson.
 */
export async function dimTraces(page: Page): Promise<string[]> {
  return page.evaluate((control) => {
    const out: string[] = [];
    const root = document.documentElement;
    for (const attr of ['data-lesson', 'data-lesson-dim', 'data-lesson-shut'])
      if (root.hasAttribute(attr)) out.push(`the page is marked ${attr}`);
    const marked = document.querySelectorAll('[data-lit], [data-lit-in]').length;
    if (marked > 0) out.push(`${marked} things are marked as bright`);
    for (const el of document.querySelectorAll(`${control}, .wordmark`)) {
      if (getComputedStyle(el).getPropertyValue('--lesson-dimmed').trim() !== '1') continue;
      const says = (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
      out.push(`dimmed: ${el.tagName.toLowerCase()} "${says.slice(0, 30)}"`);
    }
    return out;
  }, CONTROL);
}
