/**
 * The hands-on lessons as data: every lesson is well formed, every step can be done and can be shown,
 * between them they teach everything a player can set, and what is built in a lesson stays in the
 * lesson's own save space. The lessons are played for real in apps/web/e2e/lessons.spec.ts.
 */
import { readFileSync } from 'node:fs';
import { LEVEL_BY_ID, starterLoadout, validateLoadout } from '@tb/content';
import { parsePlaybook } from '@tb/playbook';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAPTERS } from '../src/academy/lessons.ts';
import { COVERAGE, type CoverKey } from '../src/guide/coverage.ts';
import { CONTROL, EXPLAIN, keyName, OWN, TOOLS } from '../src/guide/lock.ts';
import { markOf, matches, shapeOf } from '../src/guide/marks.ts';
import { lessonAbout, lessonFor, nextUp, resumeWalk } from '../src/guide/start.ts';
import { nextWalk, UNITS, WALK_BY_ID, WALKS, whereOf } from '../src/guide/walks/index.ts';
import { FIRST_WALK, FIRST_WALK_LEVEL, loadoutOf, slotKey, useStore, walkSpace } from '../src/store.ts';

const steps = WALKS.flatMap((w) => w.steps.map((s) => ({ w, s })));

describe('the lessons', () => {
  it('have ids of their own, and belong to a unit', () => {
    expect(new Set(WALKS.map((w) => w.id)).size).toBe(WALKS.length);
    for (const w of WALKS) {
      expect(w.id, w.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
      expect(
        UNITS.some((u) => u.n === w.unit),
        w.id,
      ).toBe(true);
      expect(w.title.trim(), w.id).not.toBe('');
      expect(w.blurb.trim().endsWith('.'), w.id).toBe(true);
      expect(w.minutes, w.id).toBeGreaterThan(0);
      expect(w.steps.length, w.id).toBeGreaterThanOrEqual(6);
      if (w.levelId !== null) expect(LEVEL_BY_ID.has(w.levelId), w.id).toBe(true);
      // A lesson with no level has to say where it starts.
      else expect(w.steps[0]?.where, w.id).toBeDefined();
    }
    // Units come in the order they are listed, and so do the lessons within them.
    expect(WALKS.map((w) => w.unit)).toEqual([...WALKS.map((w) => w.unit)].sort((a, b) => a - b));
  });

  it('share their first five units with the labs’ chapters', () => {
    for (const c of CHAPTERS) expect(UNITS.find((u) => u.n === c.n)?.title, `unit ${c.n}`).toBe(c.title);
  });

  it('start from a fund their level can run', () => {
    for (const w of WALKS) {
      if (!w.levelId || !w.start) continue;
      const lv = LEVEL_BY_ID.get(w.levelId)!;
      const fund = w.start(lv);
      expect(fund.bots.length, w.id).toBe(starterLoadout(lv).bots.length);
      expect(validateLoadout(lv, fund), w.id).toEqual([]);
    }
  });

  it('give the first one to a new player', () => {
    expect(WALKS[0]?.id).toBe(FIRST_WALK);
    expect(WALKS[0]?.levelId).toBe(FIRST_WALK_LEVEL);
    expect(WALKS[0]?.start).toBeUndefined();
    expect(whereOf(WALKS[0]!, 0).screen).toBe('workshop');
  });

  it('follow one another to the end', () => {
    for (let k = 0; k < WALKS.length; k++) expect(nextWalk(WALKS[k]!.id)).toBe(WALKS[k + 1] ?? null);
    expect(nextWalk('no-such-lesson')).toBeNull();
    expect(nextUp({})).toBe(WALKS[0]);
    expect(nextUp(Object.fromEntries(WALKS.map((w) => [w.id, { done: true }])))).toBeNull();
    // On a level, the lesson offered is the first one there that is not finished.
    const here = WALKS.filter((w) => w.levelId === 'L1');
    expect(lessonFor('L1', {})).toBe(here[0]);
    if (here.length > 1) expect(lessonFor('L1', { [here[0]!.id]: { done: true } })).toBe(here[1]);
    expect(lessonFor('no-such-level', {})).toBeNull();
    // The pit and Live have a lesson about the screen itself, offered until it is finished.
    expect(lessonAbout('arena', {})?.id).toBe('the-pit');
    expect(lessonAbout('arena', { 'the-pit': { done: true } })).toBeNull();
    expect(lessonAbout('live', {})?.id).toBe('go-live');
    expect(lessonAbout('workshop', {})).toBeNull();
  });
});

describe('every step', () => {
  it('has an id of its own, words on screen and a line for the narrator', () => {
    expect(new Set(steps.map(({ s }) => s.id)).size).toBe(steps.length);
    for (const { w, s } of steps) {
      expect(s.id, s.id).toMatch(/^[a-z]{2}-[a-z0-9]+(-[a-z0-9]+)*$/);
      // A lesson's steps share its two letters, so a line can be traced to its lesson.
      expect(s.id.slice(0, 2), s.id).toBe(w.steps[0]!.id.slice(0, 2));
      expect(s.title.trim(), s.id).not.toBe('');
      expect(s.title.length, s.id).toBeLessThanOrEqual(40);
      expect(s.body.length, s.id).toBeGreaterThan(20);
      expect(s.body.length, s.id).toBeLessThanOrEqual(330);
      expect(s.say.trim(), s.id).not.toBe('');
      // Plain sentences: no dashes standing in for commas, no dots standing in for words.
      for (const text of [s.title, s.body, s.say]) expect(text, s.id).not.toMatch(/ — | – |·|\.\.\.|…/);
    }
  });

  it('that asks for something says when it is done, and can be shown', () => {
    for (const { s } of steps) {
      if (s.kind === 'do') {
        expect(s.checks?.length ?? 0, s.id).toBeGreaterThan(0);
        expect(s.auto?.length ?? 0, s.id).toBeGreaterThan(0);
        const labels = s.checks!.map((c) => c.label);
        expect(new Set(labels).size, s.id).toBe(labels.length);
        for (const label of labels) expect(label.trim(), s.id).not.toBe('');
      } else {
        expect(s.checks, s.id).toBeUndefined();
        expect(s.auto, s.id).toBeUndefined();
      }
    }
  });

  it('that asks for something rings the control that answers, and names any other in a way the lock reads', () => {
    for (const { s } of steps) {
      if (s.kind !== 'do') {
        // A step that only shows something lets nothing through: it has no use for extras.
        expect(s.also, s.id).toBeUndefined();
        continue;
      }
      // While the step is open only its ringed control answers, so it has to ring something.
      expect(s.target, s.id).toBeDefined();
      for (const extra of s.also ?? []) {
        const key = extra.startsWith('key:') ? extra.slice(4) : null;
        if (key === null) expect(extra.replace(/^(menu|drag):/, '').trim(), s.id).not.toBe('');
        // A key is written the way the lock names a key press: "Ctrl+Shift+Z", "Delete".
        else expect(key, s.id).toMatch(/^(Ctrl\+)?(Shift\+)?(Alt\+)?([A-Z0-9]|[A-Z][A-Za-z]+)$/);
      }
    }
    // What a step's words point at besides its ring is named the way a ring is, and only on a step
    // that asks for something: a step that only shows something rings what there is to read.
    for (const { s } of steps) {
      if (s.kind !== 'do') expect(s.read, s.id).toBeUndefined();
      for (const at of s.read ?? []) expect(at.trim(), s.id).not.toBe('');
    }
    expect(keyName({ key: 'z', ctrl: true })).toBe('Ctrl+Z');
    expect(keyName({ key: 'Z', ctrl: true, shift: true })).toBe('Ctrl+Shift+Z');
    expect(keyName({ key: 'Delete' })).toBe('Delete');
    expect(keyName({ key: 'ArrowLeft', alt: true })).toBe('Alt+ArrowLeft');
  });

  it('happens somewhere: where it says, or where the step before it was', () => {
    for (const w of WALKS) {
      w.steps.forEach((s, k) => {
        const at = whereOf(w, k);
        expect(at, s.id).toBeDefined();
        if (s.where) expect(at, s.id).toBe(s.where);
        // A lesson played on a level never opens on the pit: nothing has run yet.
        if (k === 0) expect(at.screen, s.id).not.toBe('arena');
      });
    }
  });
});

describe('a step in the pit', () => {
  const pit = WALKS.flatMap((w) =>
    w.steps.map((s, k) => ({ w, s, k })).filter(({ w, k }) => whereOf(w, k).screen === 'arena'),
  );
  /** What a step rings, when that is the same throughout the step. */
  const ring = (s: (typeof pit)[number]['s']) => (typeof s.target === 'string' ? s.target : null);
  const inResults = (at: string) => /(^|@)\.res-/.test(at);

  it('is the only kind of step that sets the session', () => {
    for (const { w, s } of steps) {
      const k = w.steps.indexOf(s);
      if (whereOf(w, k).screen !== 'arena') expect(s.pit, s.id).toBeUndefined();
    }
    expect(pit.length).toBeGreaterThan(30);
  });

  it('keeps the results away from what it rings in the pit, and open over what it rings in them', () => {
    for (const { s } of pit) {
      const at = ring(s);
      if (at === null) continue;
      const results = s.pit?.results ?? 'shut';
      // A step about the results holds them open, or (the step that closes them) puts the session at its bell.
      if (inResults(at))
        expect(results === 'open' || (results === 'auto' && s.pit?.at !== undefined), s.id).toBe(true);
      // Anything else it rings would be under them: they never open over it by themselves.
      else if (!at.startsWith('.nav')) expect(results, s.id).toBe('shut');
    }
  });

  it('that asks for the session to be played out is passed over when it already has been', () => {
    const playedOut = pit.filter(({ s }) => s.checks?.some((c) => c.label === 'Let the session finish'));
    expect(playedOut.length).toBeGreaterThan(8);
    for (const { s } of playedOut) {
      // The results open at the bell, and a session that is over skips the step.
      expect(s.pit?.results, s.id).toBe('auto');
      expect(s.skip, s.id).toBeDefined();
    }
  });

  it('follows Run session at once, so the session begins as that step wants it', () => {
    for (const w of WALKS) {
      w.steps.forEach((s, k) => {
        if (typeof s.target !== 'string' || s.target !== '.run-btn') return;
        expect(whereOf(w, k + 1).screen, s.id).toBe('arena');
      });
    }
  });
});

describe('the lock', () => {
  const css = readFileSync(new URL('../src/styles/coach.css', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  const list = (text: string) => text.split(',').map((x) => x.trim());

  it('dims in the styles exactly the controls it holds', () => {
    // The first `:is(...)` after the dimming's own heading is the list of controls.
    const m = /html\[data-lesson\] :is\(([^)]*)\) \{ :where\(&\) \{ transition: filter/.exec(css);
    expect(m, 'the list of controls in coach.css').not.toBeNull();
    expect(list(m![1]!).sort()).toEqual(list(CONTROL).sort());
  });

  it('never dims the lesson’s own strip and cards, nor what only explains', () => {
    const own = /:is\(([^)]*)\) \* \) \{ filter: var\(--lesson-ctl/.exec(css);
    expect(own, 'the lesson’s own, in coach.css').not.toBeNull();
    expect(list(own![1]!).sort()).toEqual(list(OWN).sort());
    for (const what of list(EXPLAIN)) expect(css, what).toMatch(new RegExp(`:disabled,[^{]*\\${what},`));
  });

  it('frees only tools, by name', () => {
    const tools = list(TOOLS);
    expect(new Set(tools).size).toBe(tools.length);
    // Nothing here edits the fund, changes the screen, or opens or closes the pit’s results.
    for (const t of tools) {
      expect(t, t).not.toMatch(
        /run-btn|\.nav|wordmark|fund-tab|level-menu|res-actions|show-results|fold|Undo|Redo/,
      );
    }
    // The pit’s transport is free: play, the fill jumps, the slider and the speeds.
    for (const part of ['.play', '.fill-jumps', '.scrub', '.speeds']) {
      expect(tools, part).toContain(`.pit .transport ${part}`);
    }
  });
});

describe('marks', () => {
  it('keep the fund every step of a lesson played on a level begins with', () => {
    for (const w of WALKS) {
      for (const st of w.steps) {
        const mark = markOf(w.id, st.id);
        // A lesson with no level builds nothing of its own, and keeps no marks.
        if (w.levelId === null) {
          expect(mark, st.id).toBeNull();
          continue;
        }
        expect(mark, `${st.id} has no mark: write the marks afresh (see e2e/lessons.spec.ts)`).not.toBeNull();
        for (const [slot, pb] of Object.entries(mark!.drafts)) {
          expect(slot.startsWith(w.levelId), st.id).toBe(true);
          expect(() => parsePlaybook(pb), st.id).not.toThrow();
        }
      }
    }
  });

  it('read two bots built alike as the same, whatever their tickets are called', () => {
    const lv = LEVEL_BY_ID.get('L1')!;
    const renamed = JSON.parse(JSON.stringify(lv.starter).replaceAll('"n1"', '"zz"')) as typeof lv.starter;
    expect(shapeOf(renamed)).toBe(shapeOf(lv.starter));
    expect(shapeOf({ ...lv.starter, name: 'Another' })).not.toBe(shapeOf(lv.starter));
  });
});

describe('what the lessons cover', () => {
  it('is only what the list names', () => {
    for (const w of WALKS) for (const key of w.covers) expect(COVERAGE[key], `${w.id}: ${key}`).toBeTruthy();
  });

  it('is everything a player can set or use', () => {
    const taught = new Set<CoverKey>(WALKS.flatMap((w) => w.covers));
    const missing = (Object.keys(COVERAGE) as CoverKey[]).filter((key) => !taught.has(key));
    expect(missing).toEqual([]);
  });
});

describe('a lesson’s save space', () => {
  beforeEach(() => {
    // Saving waits a moment and needs a browser: the clock never gets there.
    vi.useFakeTimers();
    useStore.setState({
      drafts: {},
      versions: {},
      setups: {},
      ran: {},
      folds: {},
      walks: {},
      walk: null,
      resume: null,
      run: null,
      screen: 'home',
      levelId: 'L1',
      bot: 0,
    });
  });
  afterEach(() => vi.useRealTimers());

  const lv = LEVEL_BY_ID.get('L1')!;
  const mine = { ...lv.starter, name: 'Mine' };
  const built = { ...lv.starter, name: 'Built in the lesson' };

  it('keeps what is built in a lesson apart from the campaign', () => {
    const s = () => useStore.getState();
    s().setDraft(mine);
    s().startWalk('first-bot', { screen: 'workshop', levelId: 'L1' });
    expect(s().screen).toBe('workshop');
    expect(s().walk).toEqual({ id: 'first-bot', step: 0 });
    // The lesson's board starts from the level's starter, not from the player's own bot.
    expect(loadoutOf(s(), 'L1', walkSpace('first-bot')).bots[0]!.playbook).toBe(lv.starter);
    s().setDraft(built);
    expect(s().drafts[slotKey('L1', 0)]).toBe(mine);
    expect(s().drafts[slotKey('L1', 0, walkSpace('first-bot'))]).toBe(built);
    // Finishing leaves a bot the player already had alone.
    s().endWalk(true);
    expect(s().walk).toBeNull();
    expect(s().walks['first-bot']?.done).toBe(true);
    expect(s().drafts[slotKey('L1', 0)]).toBe(mine);
  });

  it('hands the finished bot to a player who has none on that level', () => {
    const s = () => useStore.getState();
    s().startWalk('first-bot', { screen: 'workshop', levelId: 'L1' });
    s().setDraft(built);
    s().endWalk(true);
    expect(s().drafts[slotKey('L1', 0)]).toBe(built);
    expect(s().resume).toBeNull();
  });

  it('counts a lesson as finished once its last step is passed, whatever is pressed next', () => {
    const s = () => useStore.getState();
    s().startWalk('first-bot', { screen: 'workshop', levelId: 'L1' });
    s().setDraft(built);
    s().setWalkStep(99);
    s().completeWalk();
    expect(s().walks['first-bot']?.done).toBe(true);
    expect(s().drafts[slotKey('L1', 0)]).toBe(built);
    // The closing strip is still up; going to the main menu from it leaves nothing to continue.
    expect(s().walk?.over).toBe(true);
    s().go('home');
    expect(s().walk).toBeNull();
    expect(s().resume).toBeNull();
  });

  it('keeps the place when the lesson is put down, and clears the board when it is started again', () => {
    const s = () => useStore.getState();
    s().startWalk('first-bot', { screen: 'workshop', levelId: 'L1' });
    s().setDraft(built);
    s().setWalkStep(4);
    // The main menu puts the lesson down.
    s().go('home');
    expect(s().walk).toBeNull();
    expect(s().resume).toEqual({ kind: 'walk', id: 'first-bot', step: 4 });
    expect(s().walks['first-bot']).toEqual({ step: 4, done: false });
    // Picked up, it has the board as it was left.
    s().startWalk('first-bot', { screen: 'workshop', levelId: 'L1' }, 4);
    expect(s().walk).toEqual({ id: 'first-bot', step: 4 });
    expect(s().drafts[slotKey('L1', 0, walkSpace('first-bot'))]).toBe(built);
    // Started again, it is the starter once more.
    s().startWalk('first-bot', { screen: 'workshop', levelId: 'L1' });
    expect(s().drafts[slotKey('L1', 0, walkSpace('first-bot'))]).toBeUndefined();
    expect(WALK_BY_ID.get('first-bot')).toBeDefined();
  });

  it('begins a lesson picked up part-way with the fund the lesson expects there, not with what was left', () => {
    const s = () => useStore.getState();
    const space = walkSpace('first-bot');
    // A player gets the board into a state the lesson never builds, and puts the lesson down.
    s().startWalk('first-bot', { screen: 'workshop', levelId: 'L1' });
    s().setDraft(built);
    s().setWalkStep(12);
    s().go('home');
    // Picked up at that step, the board is the lesson's own: the stop is built, and nothing else.
    resumeWalk('first-bot', 12);
    const step = WALK_BY_ID.get('first-bot')!.steps[12]!;
    const mark = markOf('first-bot', step.id)!;
    expect(s().walk).toEqual({ id: 'first-bot', step: 12 });
    const board = s().drafts[slotKey('L1', 0, space)]!;
    expect(board.name).not.toBe('Built in the lesson');
    expect(shapeOf(board)).toBe(shapeOf(mark.drafts[slotKey('L1', 0)]!));
    expect(matches(mark, { L1: board }, {})).toBe(true);
    expect(matches(mark, { L1: built }, {})).toBe(false);
    // The campaign's own bot on that level is never touched by it.
    expect(s().drafts[slotKey('L1', 0)]).toBeUndefined();
  });

  it('starts from the fund a lesson brings, when it brings one', () => {
    const s = () => useStore.getState();
    const w = WALKS.find((x) => x.start && x.levelId);
    if (!w) return;
    const level = LEVEL_BY_ID.get(w.levelId!)!;
    const fund = w.start!(level);
    s().startWalk(w.id, { screen: 'workshop', levelId: level.id, fund });
    expect(loadoutOf(s(), level.id, walkSpace(w.id))).toEqual(fund);
    expect(loadoutOf(s(), level.id)).toEqual(starterLoadout(level));
  });
});
