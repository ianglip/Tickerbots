/**
 * The hands-on lessons as data: every lesson is well formed, every step can be done and can be shown,
 * between them they teach everything a player can set, and what is built in a locked lesson stays in
 * the lesson's own save space. A campaign level's hints are the same steps read on the player's own
 * bot: off until switched on, and never a lesson. Both are played for real in
 * apps/web/e2e/lessons.spec.ts.
 */
import { readFileSync } from 'node:fs';
import { LEVEL_BY_ID, LEVELS, levelBots, starterLoadout, validateLoadout } from '@tb/content';
import { parsePlaybook } from '@tb/playbook';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAPTERS } from '../src/academy/lessons.ts';
import { COVERAGE, type CoverKey } from '../src/guide/coverage.ts';
import { landRefused, landsIn, mayLand, setGate } from '../src/guide/gate.ts';
import {
  asksFirst,
  beginHints,
  beginQuietly,
  fundAt,
  fundKept,
  hintsHere,
  hintsOn,
  hintsShown,
  putAway,
  putMineBack,
  putStep,
  rereadHints,
  sameFund,
  showHere,
  startFund,
  switchHints,
} from '../src/guide/hints.ts';
import { CONTROL, EXPLAIN, keyName, OWN, TOOLS } from '../src/guide/lock.ts';
import { markOf, matches, shapeOf } from '../src/guide/marks.ts';
import {
  beginWalk,
  lessonAbout,
  lessonFor,
  nextUp,
  openWalk,
  resumeWalk,
  toTutorial,
  tutorialDone,
} from '../src/guide/start.ts';
import {
  hintsOf,
  nextWalk,
  TOURS,
  TUTORIAL,
  UNITS,
  WALK_BY_ID,
  WALKS,
  whereOf,
} from '../src/guide/walks/index.ts';
import {
  FIRST_WALK,
  FIRST_WALK_LEVEL,
  loadoutOf,
  PREF_DEFAULTS,
  slotKey,
  slotLimit,
  useStore,
  versionsOf,
  WORKSHOP_SLOTS,
  walkSpace,
} from '../src/store.ts';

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

  it('are of three kinds: the tutorial on the first level, a level’s hints, and tours of a screen', () => {
    for (const w of WALKS) expect(['tutorial', 'hints', 'tour'], w.id).toContain(w.kind);
    // They are listed as they are taught: the tutorial, the hints level by level, then the tours.
    const hints = WALKS.filter((w) => w.kind === 'hints');
    expect(WALKS.map((w) => w.id)).toEqual([...TUTORIAL, ...hints, ...TOURS].map((w) => w.id));
    expect(TUTORIAL.length).toBe(4);
    for (const w of TUTORIAL) expect(w.levelId, w.id).toBe(FIRST_WALK_LEVEL);
    for (const w of TOURS) expect(w.levelId, w.id).toBeNull();
    // Every level after the first has hints of its own, and no level has two.
    expect(hints.map((w) => w.levelId)).toEqual(LEVELS.slice(1).map((l) => l.id));
    for (const w of hints) expect(hintsOf(w.levelId!), w.id).toBe(w);
    expect(hintsOf(FIRST_WALK_LEVEL)).toBeNull();
    expect(hintsOf('no-such-level')).toBeNull();
  });

  it('share their first five units with the labs’ chapters', () => {
    // The sixth chapter, coin markets, has no unit yet: unit 6 is the tours of Live and Competitive.
    for (const c of CHAPTERS.filter((c) => c.n <= 5))
      expect(UNITS.find((u) => u.n === c.n)?.title, `unit ${c.n}`).toBe(c.title);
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

  it('of the tutorial follow one another to the end', () => {
    for (let k = 0; k < TUTORIAL.length; k++) expect(nextWalk(TUTORIAL[k]!.id)).toBe(TUTORIAL[k + 1] ?? null);
    // Nothing follows a level's hints or a tour: neither is a lesson of the tutorial.
    for (const w of WALKS) if (w.kind !== 'tutorial') expect(nextWalk(w.id), w.id).toBeNull();
    expect(nextWalk('no-such-lesson')).toBeNull();
    const done = (walks: typeof WALKS) => Object.fromEntries(walks.map((w) => [w.id, { done: true }]));
    expect(nextUp({})).toBe(TUTORIAL[0]);
    expect(nextUp(done(TUTORIAL.slice(0, 2)))).toBe(TUTORIAL[2]);
    expect(nextUp(done(TUTORIAL))).toBeNull();
    expect(tutorialDone({})).toBe(0);
    // Finished hints and tours are not lessons of the tutorial: no count of it includes them.
    expect(tutorialDone(done(WALKS))).toBe(TUTORIAL.length);
    // On its level, the lesson offered is the first of the tutorial that is not finished.
    expect(lessonFor('L1', {})).toBe(TUTORIAL[0]);
    expect(lessonFor('L1', done(TUTORIAL.slice(0, 1)))).toBe(TUTORIAL[1]);
    expect(lessonFor('L1', done(TUTORIAL))).toBeNull();
    // A later level offers no lesson: it has hints.
    expect(lessonFor('L2', {})).toBeNull();
    expect(lessonFor('no-such-level', {})).toBeNull();
    // The pit and Live have a lesson about the screen itself, offered until it is finished.
    expect(lessonAbout('arena', {})?.id).toBe('the-pit');
    expect(lessonAbout('arena', { 'the-pit': { done: true } })).toBeNull();
    expect(lessonAbout('live', {})?.id).toBe('go-live');
    expect(lessonAbout('workshop', {})).toBeNull();
  });
});

describe('every step', () => {
  it('has an id of its own, and words on screen that the narrator can read as they stand', () => {
    expect(new Set(steps.map(({ s }) => s.id)).size).toBe(steps.length);
    for (const { w, s } of steps) {
      expect(s.id, s.id).toMatch(/^[a-z]{2}-[a-z0-9]+(-[a-z0-9]+)*$/);
      // A lesson's steps share its two letters, so a line can be traced to its lesson.
      expect(s.id.slice(0, 2), s.id).toBe(w.steps[0]!.id.slice(0, 2));
      expect(s.title.trim(), s.id).not.toBe('');
      expect(s.title.length, s.id).toBeLessThanOrEqual(40);
      expect(s.body.length, s.id).toBeGreaterThan(20);
      expect(s.body.length, s.id).toBeLessThanOrEqual(330);
      // Plain sentences: no dashes standing in for commas, no dots standing in for words.
      for (const text of [s.title, s.body, s.say ?? '']) expect(text, s.id).not.toMatch(/ — | – |·|\.\.\.|…/);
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

describe('where a step lets a ticket land', () => {
  it('is anywhere when the step carries nothing, and only where its ghost carries one when it does', () => {
    // A step with no drag says nothing about places: a clicked part lands as the board allows.
    expect(landsIn(null, { parent: 'root', index: 3 })).toBe(true);
    expect(landsIn(null, 'loose')).toBe(true);
    // One slot under Start, and anywhere under a check.
    const places = [
      { parent: 'root', index: 1 },
      { parent: 'n4', index: null },
    ];
    expect(landsIn(places, { parent: 'root', index: 1 })).toBe(true);
    expect(landsIn(places, { parent: 'root', index: 0 })).toBe(false);
    expect(landsIn(places, { parent: 'root', index: 2 })).toBe(false);
    expect(landsIn(places, { parent: 'n4', index: 0 })).toBe(true);
    expect(landsIn(places, { parent: 'n4', index: 2 })).toBe(true);
    expect(landsIn(places, { parent: 'n7', index: 0 })).toBe(false);
    // A ticket is never left loose on the board by a step that says where it goes.
    expect(landsIn(places, 'loose')).toBe(false);
    expect(landsIn([], { parent: 'root', index: 0 })).toBe(false);
  });

  it('is asked of the workshop only while a lesson’s step is open', () => {
    expect(mayLand({ parent: 'root', index: 0 })).toBe(true);
    let said = 0;
    setGate(
      (to) => to !== 'loose' && to.index === 1,
      () => {
        said += 1;
      },
    );
    expect(mayLand({ parent: 'root', index: 1 })).toBe(true);
    expect(mayLand({ parent: 'root', index: 0 })).toBe(false);
    expect(mayLand('loose')).toBe(false);
    landRefused();
    expect(said).toBe(1);
    setGate(null);
    expect(mayLand('loose')).toBe(true);
    landRefused();
    expect(said).toBe(1);
  });

  it('is said by every step of a locked lesson that carries a ticket: before, after or under another', () => {
    for (const { w, s: step } of steps) {
      if (w.kind === 'hints') continue;
      for (const a of step.auto ?? []) {
        if (a.do !== 'drag') continue;
        expect(['before', 'after', 'into'], step.id).toContain(a.side);
        expect(a.to.trim(), step.id).not.toBe('');
      }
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
      hintsAt: {},
      walk: null,
      resume: null,
      run: null,
      screen: 'home',
      homePanel: null,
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
    expect(s().walk).toEqual({ id: 'first-bot', step: 0, far: 0 });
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
    // The main menu puts the lesson down. It is picked up from the Tutorial, which knows the step.
    s().go('home');
    expect(s().walk).toBeNull();
    expect(s().resume).toBeNull();
    expect(s().walks['first-bot']).toEqual({ step: 4, done: false });
    // Picked up, it has the board as it was left.
    s().startWalk('first-bot', { screen: 'workshop', levelId: 'L1' }, 4);
    expect(s().walk).toEqual({ id: 'first-bot', step: 4, far: 4 });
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
    expect(s().walk).toEqual({ id: 'first-bot', step: 12, far: 12 });
    const board = s().drafts[slotKey('L1', 0, space)]!;
    expect(board.name).not.toBe('Built in the lesson');
    expect(shapeOf(board)).toBe(shapeOf(mark.drafts[slotKey('L1', 0)]!));
    expect(matches(mark, { L1: board }, {})).toBe(true);
    expect(matches(mark, { L1: built }, {})).toBe(false);
    // The campaign's own bot on that level is never touched by it.
    expect(s().drafts[slotKey('L1', 0)]).toBeUndefined();
  });

  it('remembers the furthest step the fund in hand was taken to, so going back holds nobody', () => {
    const s = () => useStore.getState();
    s().startWalk('first-bot', { screen: 'workshop', levelId: 'L1' });
    s().setWalkStep(1);
    s().setWalkStep(8);
    // Back, and back again: the steps behind were done on this fund, and it is still the furthest.
    s().setWalkStep(7);
    s().setWalkStep(5);
    expect(s().walk).toEqual({ id: 'first-bot', step: 5, far: 8 });
    s().setWalkStep(9);
    expect(s().walk?.far).toBe(9);
    // A step opened from the list of steps starts from the lesson's own fund for it: nothing later is built.
    resumeWalk('first-bot', 6);
    expect(s().walk).toEqual({ id: 'first-bot', step: 6, far: 6 });
    // A step that has to be done over is the furthest again.
    s().setWalkStep(10);
    s().rewindWalk(9);
    expect(s().walk).toEqual({ id: 'first-bot', step: 9, far: 9 });
    // The step to pick the lesson up at is still the furthest ever reached.
    expect(s().walks['first-bot']).toEqual({ step: 10, done: false });
  });

  it('is never opened for a level’s hints, and leaving a lesson of the tutorial opens its list', () => {
    const s = () => useStore.getState();
    for (const open of [beginWalk, openWalk, (id: string) => resumeWalk(id, 3)]) {
      open('orders-wait');
      expect(s().walk).toBeNull();
      expect(s().screen).toBe('home');
    }
    // A level opened in the campaign is remembered; a lesson played after it does not replace it.
    s().openLevel('L4');
    expect(s().resume).toEqual({ kind: 'level', id: 'L4' });
    beginWalk('edit-faster');
    expect(s().walk).toEqual({ id: 'edit-faster', step: 0, far: 0 });
    expect(s().levelId).toBe('L1');
    s().endWalk(false);
    toTutorial();
    expect(s().screen).toBe('home');
    expect(s().homePanel).toBe('tutorial');
    expect(s().resume).toEqual({ kind: 'level', id: 'L4' });
    // Going back to the main menu any other way opens it with no list beside it.
    s().go('academy');
    s().go('home');
    expect(s().homePanel).toBeNull();
  });

  it('starts from the fund a lesson brings, when it brings one', () => {
    const s = () => useStore.getState();
    const w = WALKS.find((x) => x.start && x.levelId && x.kind !== 'hints');
    if (!w) return;
    const level = LEVEL_BY_ID.get(w.levelId!)!;
    const fund = w.start!(level);
    s().startWalk(w.id, { screen: 'workshop', levelId: level.id, fund });
    expect(loadoutOf(s(), level.id, walkSpace(w.id))).toEqual(fund);
    expect(loadoutOf(s(), level.id)).toEqual(starterLoadout(level));
  });
});

describe('hints', () => {
  const s = () => useStore.getState();
  beforeEach(() => {
    vi.useFakeTimers();
    useStore.setState({
      drafts: {},
      versions: {},
      setups: {},
      ran: {},
      folds: {},
      walks: {},
      hintsAt: {},
      prefs: PREF_DEFAULTS,
      walk: null,
      resume: null,
      run: null,
      ranked: null,
      screen: 'home',
      homePanel: null,
      levelId: 'L1',
      bot: 0,
    });
  });
  afterEach(() => vi.useRealTimers());

  const L2 = LEVEL_BY_ID.get('L2')!;
  const walk = hintsOf('L2')!;
  const mine = { ...L2.starter, name: 'Mine' };

  it('are one setting for the whole campaign, off until it is switched on', () => {
    expect(PREF_DEFAULTS.levelHints).toBe(false);
    s().openLevel('L2');
    expect(hintsHere(s())).toBe(walk);
    expect(hintsOn(s())).toBe(false);
    expect(hintsShown(s())).toBeNull();
    // Switched on in a level's workshop, they are on for every level: nothing is kept by level but
    // where the player is there.
    switchHints(true, 'L2');
    expect(s().prefs.levelHints).toBe(true);
    beginQuietly(walk);
    expect(hintsShown(s())).toEqual({ walk, step: 0 });
    s().openLevel('L3');
    expect(hintsOn(s())).toBe(true);
    beginQuietly(hintsOf('L3')!);
    expect(hintsShown(s())).toEqual({ walk: hintsOf('L3'), step: 0 });
    // The row in the options is the same switch. Off is off everywhere, and each level keeps its place.
    s().setHintStep(4);
    s().setPrefs({ levelHints: false });
    expect(hintsShown(s())).toBeNull();
    s().openLevel('L2');
    expect(hintsShown(s())).toBeNull();
    switchHints(true);
    expect(hintsShown(s())).toEqual({ walk, step: 0 });
    s().openLevel('L3');
    expect(hintsShown(s())?.step).toBe(4);
    // Nothing by level says "on": the first level, which has none, shows none.
    s().openLevel('L1');
    expect(hintsShown(s())).toBeNull();
    expect(Object.values(s().hintsAt).every((at) => !('on' in at))).toBe(true);
  });

  it('start at once on a level with nothing built, and are read on the campaign’s own bot', () => {
    s().openLevel('L2');
    switchHints(true, 'L2');
    // Nothing to ask: the board is the starter the hints build from.
    expect(asksFirst(s(), walk)).toBe(false);
    expect(hintsShown(s())).toBeNull();
    beginQuietly(walk);
    expect(hintsShown(s())).toEqual({ walk, step: 0 });
    // No lesson is being played: what is built is the campaign's, with the workshop's slot limit.
    expect(s().walk).toBeNull();
    expect(slotLimit(s(), L2.budget)).toBe(WORKSHOP_SLOTS);
    s().setDraft(mine);
    expect(s().drafts[slotKey('L2', 0)]).toBe(mine);
    expect(Object.keys(s().drafts).some((k) => k.startsWith('@'))).toBe(false);
    // Once started, a board that has moved on asks nothing, and nothing of the player's is "kept".
    expect(asksFirst(s(), walk)).toBe(false);
    expect(fundKept(s(), 'L2')).toBeNull();
  });

  it('show in the level’s workshop and its own pit, and nowhere else', () => {
    s().openLevel('L2');
    switchHints(true, 'L2');
    beginQuietly(walk);
    s().setHintStep(5);
    type Run = NonNullable<ReturnType<typeof s>['run']>;
    type Ranked = NonNullable<ReturnType<typeof s>['ranked']>;
    const run = (levelId: string) => ({ levelId }) as unknown as Run;
    expect(hintsShown(s())?.step).toBe(5);
    // The pit shows them for a session of this level only, and never for a day of a ranked match.
    useStore.setState({ run: run('L2'), screen: 'arena' });
    expect(hintsShown(s())?.step).toBe(5);
    useStore.setState({ run: run('L3') });
    expect(hintsShown(s())).toBeNull();
    useStore.setState({ run: run('L2'), ranked: {} as Ranked });
    expect(hintsShown(s())).toBeNull();
    useStore.setState({ ranked: null });
    // Wandering off hides them, and coming back finds the same step.
    for (const screen of ['academy', 'live', 'ladder', 'home'] as const) {
      s().go(screen);
      expect(hintsShown(s()), screen).toBeNull();
    }
    s().go('workshop');
    expect(hintsShown(s())).toEqual({ walk, step: 5 });
    // A locked lesson takes the strip for as long as it is played.
    beginWalk('first-bot');
    expect(hintsShown(s())).toBeNull();
  });

  it('ask once on a level whose board holds something else, and keep the whole fund they replace', () => {
    s().openLevel('L2');
    s().setDraft(mine);
    switchHints(true, 'L2');
    expect(asksFirst(s(), walk)).toBe(true);
    // Until the player answers, nothing is shown and nothing is touched.
    beginQuietly(walk);
    expect(hintsShown(s())).toBeNull();
    expect(s().drafts[slotKey('L2', 0)]).toBe(mine);
    // "Start from the starter": the board is the hints' own, the bot is saved as a version, and the
    // fund that was there is kept whole, to be put back.
    beginHints(walk, true);
    expect(versionsOf(s()).map((v) => v.name)).toEqual(['Mine']);
    expect(sameFund(loadoutOf(s(), 'L2'), startFund(walk))).toBe(true);
    expect(hintsShown(s())).toEqual({ walk, step: 0 });
    expect(asksFirst(s(), walk)).toBe(false);
    expect(fundKept(s(), 'L2')?.drafts[slotKey('L2', 0)]?.name).toBe('Mine');
    // Building on, and starting a step again, never replaces what is kept: it is the player's own.
    s().setHintStep(6);
    putStep(walk, 6);
    expect(fundKept(s(), 'L2')?.drafts[slotKey('L2', 0)]?.name).toBe('Mine');
    // One press puts it back, and then there is nothing left to put back.
    putMineBack('L2');
    expect(s().drafts[slotKey('L2', 0)]?.name).toBe('Mine');
    expect(shapeOf(s().drafts[slotKey('L2', 0)]!)).toBe(shapeOf(mine));
    expect(fundKept(s(), 'L2')).toBeNull();
    expect(s().hintsAt.L2?.mine).toBeUndefined();
    // The hints stay where they were: the player reads along with their own bot now.
    expect(hintsShown(s())).toEqual({ walk, step: 6 });
  });

  it('keep the trade types and the news desk with the bots, on a level that has them', () => {
    const level = LEVEL_BY_ID.get('L9')!;
    const w = hintsOf('L9')!;
    s().openLevel('L9');
    // A fund of the player's own: both bots renamed, another trade type, and a desk with a reader changed.
    const base = starterLoadout(level);
    const own = {
      bots: base.bots.map((b, k) => ({
        playbook: { ...b.playbook, name: `Mine ${k}` },
        account: levelBots(level)[k]!.accounts.at(-1)!,
      })),
      desk: { ...base.desk, readers: base.desk.readers.map((r) => ({ ...r, name: 'My reader' })) },
    };
    s().setFund(own);
    const before = loadoutOf(s(), 'L9');
    expect(sameFund(before, base)).toBe(false);
    switchHints(true, 'L9');
    expect(asksFirst(s(), w)).toBe(true);
    beginHints(w, true);
    expect(sameFund(loadoutOf(s(), 'L9'), startFund(w))).toBe(true);
    // It is kept as the save keeps a fund, so it survives a reload with the rest of the saved game.
    const kept = fundKept(s(), 'L9')!;
    expect(Object.keys(kept.drafts).sort()).toEqual([slotKey('L9', 0), slotKey('L9', 1)]);
    expect(Object.keys(kept.setups)).toEqual(['L9']);
    expect(JSON.parse(JSON.stringify(s().hintsAt)).L9.mine).toEqual(JSON.parse(JSON.stringify(kept)));
    // A step started again further on, and then the fund put back: everything is as it was.
    putStep(w, w.steps.length - 2);
    expect(sameFund(loadoutOf(s(), 'L9'), before)).toBe(false);
    putMineBack('L9');
    expect(loadoutOf(s(), 'L9')).toEqual(before);
    expect(fundKept(s(), 'L9')).toBeNull();
    // The bots that were on the boards when the fund was replaced are saved as versions as well.
    for (const k of [0, 1]) expect(s().versions[slotKey('L9', k)]?.length ?? 0).toBeGreaterThan(0);
  });

  it('can be read along with the fund the player has, and put away on one level with "Not now"', () => {
    s().openLevel('L2');
    s().setDraft(mine);
    switchHints(true, 'L2');
    // "Not now": the setting stays on, and the strip is kept away on this level, unasked.
    putAway('L2');
    expect(hintsOn(s())).toBe(true);
    expect(asksFirst(s(), walk)).toBe(false);
    beginQuietly(walk);
    expect(hintsShown(s())).toBeNull();
    expect(s().hintsAt.L2).toMatchObject({ away: true });
    // Another level is not put away with it.
    s().openLevel('L3');
    beginQuietly(hintsOf('L3')!);
    expect(hintsShown(s())?.walk).toBe(hintsOf('L3'));
    // "Show hints here" (or pressing the switch on that level) asks again; "keep mine" reads along.
    s().openLevel('L2');
    showHere('L2');
    expect(asksFirst(s(), walk)).toBe(true);
    beginHints(walk, false);
    expect(s().drafts[slotKey('L2', 0)]).toBe(mine);
    expect(versionsOf(s())).toEqual([]);
    expect(fundKept(s(), 'L2')).toBeNull();
    expect(hintsShown(s())).toEqual({ walk, step: 0 });
    // Switched off and on again, they are where they were, and ask nothing more.
    s().setHintStep(3);
    switchHints(false);
    expect(hintsShown(s())).toBeNull();
    switchHints(true, 'L2');
    expect(asksFirst(s(), walk)).toBe(false);
    expect(hintsShown(s())).toEqual({ walk, step: 3 });
  });

  it('put the fund a step begins with on the board when the step is started again, and keep the player’s', () => {
    s().openLevel('L2');
    s().setDraft(mine);
    switchHints(true, 'L2');
    beginHints(walk, false);
    const at = walk.steps.length - 4;
    putStep(walk, at);
    expect(versionsOf(s()).map((v) => v.name)).toEqual(['Mine']);
    const mark = markOf(walk.id, walk.steps[at]!.id)!;
    expect(shapeOf(s().drafts[slotKey('L2', 0)]!)).toBe(shapeOf(mark.drafts[slotKey('L2', 0)]!));
    expect(sameFund(loadoutOf(s(), 'L2'), fundAt(walk, at))).toBe(true);
    expect(fundKept(s(), 'L2')?.drafts[slotKey('L2', 0)]?.name).toBe('Mine');
    // The campaign's other levels are not touched by it.
    expect(Object.keys(s().drafts)).toEqual([slotKey('L2', 0)]);
  });

  it('are put away on a level when they are done there, and start over when they are shown again', () => {
    s().openLevel('L2');
    switchHints(true, 'L2');
    beginQuietly(walk);
    s().setDraft(mine);
    s().setHintStep(walk.steps.length);
    expect(hintsShown(s())).toEqual({ walk, step: walk.steps.length });
    // "Done" puts the strip away here; hints stay on for the other levels.
    putAway('L2');
    expect(hintsShown(s())).toBeNull();
    expect(hintsOn(s())).toBe(true);
    // Shown here again, they start over, and the board they ended with is asked about.
    showHere('L2');
    expect(s().hintsAt.L2).toMatchObject({ step: 0, begun: false, away: false });
    expect(asksFirst(s(), walk)).toBe(true);
    rereadHints('L2');
    expect(s().hintsAt.L2).toMatchObject({ step: 0, begun: false, away: false });
  });

  it('build, step by step, funds their level can run, from the fund they begin with', () => {
    for (const w of WALKS) {
      if (w.kind !== 'hints') continue;
      const level = LEVEL_BY_ID.get(w.levelId!)!;
      expect(sameFund(fundAt(w, 0), startFund(w)), w.id).toBe(true);
      expect(sameFund(startFund(w), w.start ? w.start(level) : starterLoadout(level)), w.id).toBe(true);
      // The first step's mark is the fund the hints begin with: what "Start from the starter" puts on the board.
      const first = markOf(w.id, w.steps[0]!.id)!;
      const kept = loadoutOf({ drafts: first.drafts, setups: first.setups as never }, level.id);
      expect(sameFund(kept, startFund(w)), w.id).toBe(true);
      w.steps.forEach((st, k) => {
        expect(validateLoadout(level, fundAt(w, k), WORKSHOP_SLOTS), st.id).toEqual([]);
      });
    }
  });

  it('give a level that has nothing built the fund they begin with, when it is not the level’s starter', () => {
    const own = WALKS.find((w) => w.kind === 'hints' && w.start);
    if (!own) return;
    const level = LEVEL_BY_ID.get(own.levelId!)!;
    s().openLevel(level.id);
    switchHints(true, level.id);
    expect(asksFirst(s(), own)).toBe(false);
    beginQuietly(own);
    expect(sameFund(loadoutOf(s(), level.id), own.start!(level))).toBe(true);
    expect(sameFund(loadoutOf(s(), level.id), starterLoadout(level))).toBe(false);
    expect(hintsShown(s())).toEqual({ walk: own, step: 0 });
    // The level's untouched starter is nobody's own fund: nothing is kept, and nothing is offered back.
    expect(fundKept(s(), level.id)).toBeNull();
  });
});

describe('the hosted build', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('leaves out what needs the game server: level 10’s hints, and the tour of the Test arena', async () => {
    vi.stubEnv('VITE_HOSTED', '1');
    vi.resetModules();
    const hosted = await import('../src/guide/walks/index.ts');
    expect(hosted.hintsOf('L10')).toBeNull();
    expect(hosted.hintsOf('L9')?.id).toBe('two-bots');
    expect(hosted.TOURS.map((w) => w.id)).toEqual(['compete']);
    expect(hosted.TUTORIAL.map((w) => w.id)).toEqual(TUTORIAL.map((w) => w.id));
    // The game on this computer keeps both.
    expect(hintsOf('L10')?.id).toBe('own-model');
    expect(TOURS.map((w) => w.id)).toEqual(['go-live', 'compete']);
  });
});
