import {
  type AccountSpec,
  type Controller,
  hex32,
  Match,
  type SignalEvent,
  synthSeries,
  type UnitClass,
} from '@tb/engine';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  act,
  type Built,
  chance,
  compile,
  controllerFor,
  formatValue,
  mem,
  NodeState,
  nodeCount,
  type Playbook,
  parseValue,
  playbook,
  preorder,
  refController,
  replayTrace,
  SENSORS,
  s,
  say,
  validate,
  when,
} from '../src/index.ts';

const MILLION = 10_000_000_000;

const copy = (pb: Playbook) => JSON.parse(JSON.stringify(pb)) as Playbook;

/** The same playbook with one ticket muted. */
function muted(pb: Playbook, id: string): Playbook {
  const out = copy(pb);
  const node = out.nodes[id]!;
  if (node.kind !== 'root') node.off = true;
  return out;
}
const series = (seed: number, ticks = 240) =>
  synthSeries({
    seed,
    ticks,
    symbols: [{ symbol: 'SPY', price: 6_000_000, volumePerTick: 15_000, sigmaPpm: 300 }],
  });

const FUTURES: AccountSpec = {
  leverageBps: 200_000,
  shorts: true,
  borrowPpb: 0,
  financePpb: 0,
  maintBps: 300,
  liqFeeBps: 5,
  benchTicks: 30,
};
const CASH: AccountSpec = { ...FUTURES, leverageBps: 10_000, shorts: false, maintBps: 0 };
/** A desk that reads something every 7 ticks, on a channel and with a score that both move around. */
const SIGNALS: SignalEvent[] = Array.from({ length: 30 }, (_, k) => ({
  tick: 3 + k * 7,
  ch: k % 4,
  score: ((k * 37) % 201) - 100,
  conf: (k * 53) % 101,
  cost: 10_000,
}));

interface Setup {
  account?: AccountSpec;
  signals?: SignalEvent[];
}

/** A fixed field of scripted-free playbook units plus the playbook under test. */
function runWith(
  pbs: Playbook[],
  mk: (pb: Playbook) => Controller,
  seed = 3,
  ticks = 240,
  setup: Setup = {},
): Match {
  return new Match({
    seed,
    series: series(seed, ticks),
    pits: [{ symbol: 'SPY' }],
    funds: pbs.map((pb, i) => ({
      name: `f${i}`,
      units: [{ name: pb.name, cls: pb.cls, pit: 0, capital: MILLION, controller: mk(pb), ...setup }],
      ...(setup.signals ? { signals: setup.signals } : {}),
    })),
    record: true,
  }).run();
}

/** One fund fielding every playbook, so its bots share a radio and a news desk. */
function runTeam(pbs: Playbook[], mk: (pb: Playbook) => Controller, setup: Setup = {}, ticks = 240): Match {
  return new Match({
    seed: 5,
    series: series(5, ticks),
    pits: [{ symbol: 'SPY' }],
    funds: [
      {
        name: 'team',
        units: pbs.map((pb) => ({
          name: pb.name,
          cls: pb.cls,
          pit: 0,
          capital: MILLION,
          controller: mk(pb),
          ...(setup.account ? { account: setup.account } : {}),
        })),
        ...(setup.signals ? { signals: setup.signals } : {}),
      },
      {
        name: 'rival',
        units: [{ name: 'larry', cls: 'maker', pit: 0, capital: MILLION, controller: mk(larry) }],
      },
    ],
    record: true,
  }).run();
}

const larry = playbook('larry', 'Larry', 'maker', [
  when(s('phase', { n: 4 }), '==', '0', [act('quote', { width: '1.2', size: '15' })]),
  act('hold'),
]);
const quinn = playbook('quinn', 'Quinn', 'scalper', [
  when(s('edge', { side: -1 }), '>', '1.5', [
    act('take', { side: 'buy', size: '50', vs: 'real', limit: '-1.5' }),
  ]),
  when(s('edge', { side: 1 }), '>', '1.5', [
    act('take', { side: 'sell', size: '50', vs: 'real', limit: '-1.5' }),
  ]),
  when(s('position'), '!=', '0', [act('close', { pct: '100' })]),
]);
const counter = playbook('counter', 'Counter', 'scalper', [
  mem('unit', 0, 'add', 1),
  when(s('mem', { scope: 0, slot: 0 }), '>', '3', [
    mem('unit', 0, 'set', 0),
    chance('50', [act('take', { side: 'buy', size: '10', limit: '2' })]),
    act('take', { side: 'sell', size: '10', limit: '2' }),
  ]),
  act('hold'),
]);

/** Buys on good news, reports its position, and steps back when its teammate says it is full. */
const reader = playbook('reader', 'Reader', 'scalper', [
  say(0, { s: 'position' }),
  say(1, 7),
  when(s('heard', { ch: 2 }), '>', '0', [act('close', { pct: '100' })]),
  when(s('signal_age', { ch: 1 }), '<', '5', [
    when(s('signal', { ch: 1 }), '>', '20', [act('take', { side: 'buy', size: '25', limit: '2' })]),
    when(s('signal', { ch: 1 }), '<', '-20', [act('take', { side: 'sell', size: '25', limit: '2' })]),
  ]),
  when(s('liq_dist'), '<', '2', [act('close', { pct: '50' })]),
  act('hold'),
]);
/** Quotes, leans on what the reader holds, and calls a stop on channel 3 when the pair is too long. */
const partner = playbook('partner', 'Partner', 'maker', [
  when(s('heard', { ch: 0 }), '>', '40', [say(2, 1), act('cancel', { side: 'buy' })]),
  when(s('heard_age', { ch: 0 }), '<', '3', [say(2, 0)]),
  say(3, { s: s('edge', { side: 1 }), k: '250' }),
  when(s('leverage'), '>', '3', [act('close', { pct: '50', mode: 'post' })]),
  act('quote', { width: '1', size: '20' }),
]);

describe('compiled evaluator vs reference interpreter', () => {
  it('agrees on radio, news signals and accounts, and says values in display units', () => {
    const setup = { account: FUTURES, signals: SIGNALS };
    const a = runTeam([reader, partner], (pb) => controllerFor(compile(pb)), setup);
    const b = runTeam([reader, partner], (pb) => refController(pb), setup);
    expect(hex32(a.hash)).toBe(hex32(b.hash));
    expect(a.rec!.says).toEqual(b.rec!.says);
    a.rec!.traces.forEach((perTick, u) => {
      perTick.forEach((t, k) => {
        expect(t).toEqual(b.rec!.traces[u]![k]);
      });
    });
    const says = a.rec!.says;
    // The reader says its position as a whole percentage, and a constant.
    const pos = says.filter((x) => x.unit === 0 && x.ch === 0).map((x) => x.v);
    expect(pos.every((v) => Number.isInteger(v) && Math.abs(v) <= 100)).toBe(true);
    expect(pos.some((v) => v !== 0)).toBe(true);
    expect(says.filter((x) => x.ch === 1).every((x) => x.v === 7)).toBe(true);
    // A sensor with nothing to read, times a big factor, is clamped instead of overflowing.
    const edges = says.filter((x) => x.ch === 3).map((x) => x.v);
    expect(edges.length).toBeGreaterThan(0);
    expect(edges.every((v) => Math.abs(v) <= 1_000_000)).toBe(true);
    expect(edges).toContain(-1_000_000);
    // The news desk moved the reader: it traded, and the partner heard about it.
    expect(a.units[0]!.fillCount).toBeGreaterThan(0);
    expect(says.some((x) => x.unit === 1 && x.ch === 2)).toBe(true);
    // Say nodes show as reached in a replayed trace and take no bit of their own.
    const c = compile(reader);
    const k = c.pb.nodes.root.kind === 'root' ? c.index.get('n1')! : -1;
    for (const t of a.rec!.traces[0]!) {
      if (!t) continue;
      const states = replayTrace(c, t);
      expect(states[k]).toBe(NodeState.PASSED);
      expect(states.filter((x) => x === NodeState.EXECUTED).length).toBe(1);
    }
  });

  it('skips a sell a cash account cannot make and carries on down the list', () => {
    const pb = playbook('cash', 'Cash', 'scalper', [
      act('take', { side: 'sell', size: '25', limit: '2' }),
      when(s('clock'), '<', '3', [act('take', { side: 'buy', size: '25', limit: '2' })]),
      act('hold'),
    ]);
    const a = runWith([pb, larry], (p) => controllerFor(compile(p)), 3, 40, { account: CASH });
    const b = runWith([pb, larry], (p) => refController(p), 3, 40, { account: CASH });
    expect(hex32(a.hash)).toBe(hex32(b.hash));
    const c = compile(pb);
    const first = replayTrace(c, a.rec!.traces[0]![0]!);
    // Flat at the bell: the sell fails, the buy runs.
    expect(first[c.index.get('n1')!]).toBe(NodeState.FAILED);
    expect(first[c.index.get('n3')!]).toBe(NodeState.EXECUTED);
    // Later it holds shares, so the sell runs; it is never short.
    const later = a.rec!.traces[0]!.slice(1, 8).map((t) => replayTrace(c, t!)[c.index.get('n1')!]);
    expect(later).toContain(NodeState.EXECUTED);
    expect(Math.min(...a.rec!.pos[0]!)).toBeGreaterThanOrEqual(0);
  });

  it('counts a size in shares when the ticket says so, and as a percentage of the cap when it does not', () => {
    const bell = (p: Record<string, string>) =>
      playbook('sh', 'Shares', 'scalper', [
        when(s('clock'), '==', '0', [act('take', { side: 'buy', limit: '5', ...p })]),
        act('hold'),
      ]);
    const counted = bell({ size: '150', unit: 'shares' });
    const a = runWith([counted, larry], (p) => controllerFor(compile(p)), 3, 20);
    const b = runWith([counted, larry], (p) => refController(p), 3, 20);
    expect(hex32(a.hash)).toBe(hex32(b.hash));
    // 150 shares bought at the bell, and held: not 150% of the cap, and not 1.5%.
    expect(Math.max(...a.rec!.pos[0]!)).toBe(150);
    // The same ticket without the setting is a percentage, as it always was.
    const share = runWith([bell({ size: '10' }), larry], (p) => controllerFor(compile(p)), 3, 20);
    const same = runWith([bell({ size: '10', unit: 'pct' }), larry], (p) => controllerFor(compile(p)), 3, 20);
    expect(hex32(share.hash)).toBe(hex32(same.hash));
    expect(Math.max(...share.rec!.pos[0]!)).toBe(166);
    // Each way of counting has its own range.
    expect(validate(counted)).toEqual([]);
    expect(validate(bell({ size: '150' }))[0]!.msg).toContain('outside');
    expect(validate(bell({ size: '2000000', unit: 'shares' }))[0]!.msg).toContain('shares');
  });

  it('produces identical matches and traces for hand-written playbooks', () => {
    const pbs = [larry, quinn, counter];
    const a = runWith(pbs, (pb) => controllerFor(compile(pb)));
    const b = runWith(pbs, (pb) => refController(pb));
    expect(hex32(a.hash)).toBe(hex32(b.hash));
    a.rec!.traces.forEach((perTick, u) => {
      perTick.forEach((t, k) => {
        expect(t).toEqual(b.rec!.traces[u]![k]);
      });
    });
  });

  it('agrees on random playbooks (fuzz)', () => {
    const decimalFor = (unit: string) =>
      fc.integer({ min: -400, max: 400 }).map((x) => (unit === 'pct' ? String(x / 4) : String(x / 100)));
    const sensorArb = fc
      .constantFrom(...SENSORS)
      .chain((def) =>
        fc
          .record(
            Object.fromEntries(
              def.args.map((a) => [a.name, fc.integer({ min: a.min, max: Math.min(a.max, 64) })]),
            ),
          )
          .map((a) => ({ def, ref: s(def.id, a as Record<string, number>) })),
      );
    const leafArb = (cls: UnitClass): fc.Arbitrary<Built> =>
      fc.oneof(
        fc.constantFrom(...ACTIONS.filter((x) => x.classes.includes(cls))).map((d) => act(d.id)),
        fc
          .tuple(
            fc.constantFrom('unit', 'fund') as fc.Arbitrary<'unit' | 'fund'>,
            fc.integer({ min: 0, max: 7 }),
            fc.integer({ min: -3, max: 3 }),
          )
          .map(([scope, slot, v]) => mem(scope, slot, 'add', v)),
        fc
          .tuple(fc.integer({ min: 0, max: 3 }), fc.integer({ min: -50, max: 50 }))
          .map(([chan, v]) => say(chan, v)),
        fc
          .tuple(fc.integer({ min: 0, max: 3 }), sensorArb, fc.integer({ min: -3000, max: 3000 }))
          .map(([chan, { ref }, k]) => say(chan, { s: ref, k: String(k / 4) })),
      );
    const nodeArb = (cls: UnitClass, depth: number): fc.Arbitrary<Built> =>
      depth <= 0
        ? leafArb(cls)
        : fc.oneof(
            leafArb(cls),
            fc
              .tuple(
                sensorArb,
                fc.constantFrom('>', '>=', '<', '<=', '==', '!=') as fc.Arbitrary<'>'>,
                fc.boolean(),
                fc.array(fc.constant(null), { minLength: 1, maxLength: 3 }),
              )
              .chain(([{ def, ref }, op, not, kids]) =>
                fc
                  .tuple(decimalFor(def.unit), ...kids.map(() => nodeArb(cls, depth - 1)))
                  .map(([c, ...ch]) => when(ref, op, c as string, ch as Built[], { not })),
              ),
            fc
              .tuple(fc.integer({ min: 0, max: 100 }), nodeArb(cls, depth - 1), nodeArb(cls, depth - 1))
              .map(([p, x, y]) => chance(String(p), [x, y])),
          );
    const pbArb = fc
      .constantFrom<UnitClass>('scalper', 'maker')
      .chain((cls) =>
        fc
          .array(nodeArb(cls, 3), { minLength: 1, maxLength: 4 })
          .map((ch) => playbook('fuzz', 'Fuzz', cls, ch)),
      );
    // Some of the tickets are muted: the compiled order skips them, and so must the walk.
    const mutedArb = fc.tuple(pbArb, fc.array(fc.nat(), { maxLength: 3 })).map(([pb, picks]) => {
      const ids = Object.keys(pb.nodes).filter((id) => id !== pb.root);
      return picks.reduce((out, k) => muted(out, ids[k % ids.length]!), pb);
    });
    fc.assert(
      fc.property(mutedArb, mutedArb, fc.integer({ min: 1, max: 1_000 }), (p1, p2, seed) => {
        expect(validate(p1)).toEqual([]);
        const pbs = [p1, p2, larry];
        // Rotate through the kinds of account, with a news desk on two days out of three.
        const setup: Setup = {
          ...(seed % 3 === 0 ? {} : { account: seed % 3 === 1 ? FUTURES : CASH }),
          ...(seed % 2 === 0 ? { signals: SIGNALS } : {}),
        };
        const a = runWith(pbs, (pb) => controllerFor(compile(pb)), seed, 60, setup);
        const b = runWith(pbs, (pb) => refController(pb), seed, 60, setup);
        expect(a.hash).toBe(b.hash);
        expect(a.rec!.says).toEqual(b.rec!.says);
        // Every recorded trace replays onto the tree and lands on an executed action (or none).
        const c = compile(p1);
        for (const t of a.rec!.traces[0]!) {
          if (!t) continue;
          const states = replayTrace(c, t);
          expect(states.filter((x) => x === NodeState.EXECUTED).length).toBeLessThanOrEqual(1);
        }
      }),
      { numRuns: 60 },
    );
  });
});

describe('muted tickets', () => {
  // A stop, an entry behind a condition, and a way out: three branches under Start.
  const full = playbook('full', 'Full', 'scalper', [
    when(s('upnl'), '<', '-20', [act('close', { pct: '100' })]),
    when(s('position'), '==', '0', [
      when(s('ret', { n: 6 }), '>', '0', [act('take', { side: 'buy', size: '25', limit: '2' })]),
      act('take', { side: 'sell', size: '10', limit: '2' }),
    ]),
    when(s('ticks_left'), '<', '5', [act('close', { pct: '100' })]),
  ]);
  const without = (pb: Playbook, id: string): Playbook => {
    const out = copy(pb);
    const drop = (x: string) => {
      const node = out.nodes[x]!;
      if ('ch' in node) node.ch.forEach(drop);
      delete out.nodes[x];
    };
    drop(id);
    for (const node of Object.values(out.nodes)) if ('ch' in node) node.ch = node.ch.filter((c) => c !== id);
    return out;
  };

  it('are read past, with everything under them, exactly as if they were not there', () => {
    // n3 is the entry condition: muting it takes its two branches with it.
    for (const id of ['n1', 'n3', 'n4', 'n6', 'n8']) {
      const a = runWith([muted(full, id), larry], (pb) => controllerFor(compile(pb)));
      const b = runWith([without(full, id), larry], (pb) => controllerFor(compile(pb)));
      expect(hex32(a.hash), id).toBe(hex32(b.hash));
      const ref = runWith([muted(full, id), larry], (pb) => refController(pb));
      expect(hex32(ref.hash), id).toBe(hex32(a.hash));
    }
    // The compiled order leaves the muted branch out, so traces never mention it.
    expect(compile(muted(full, 'n3')).ids).toEqual(['root', 'n1', 'n2', 'n7', 'n8']);
    expect(preorder(muted(full, 'n3'))).toHaveLength(9);
    expect(preorder(muted(full, 'n3'), true)).toHaveLength(5);
  });

  it('change the match when they did something', () => {
    const on = runWith([full, larry], (pb) => controllerFor(compile(pb)));
    const off = runWith([muted(full, 'n3'), larry], (pb) => controllerFor(compile(pb)));
    expect(hex32(off.hash)).not.toBe(hex32(on.hash));
  });

  it('still count toward the budget and are still checked', () => {
    const quiet = muted(full, 'n3');
    expect(nodeCount(quiet)).toBe(nodeCount(full));
    expect(validate(quiet)).toEqual([]);
    expect(validate(quiet, { budget: 5 }).some((p) => /budget/.test(p.msg))).toBe(true);
    // A muted ticket with a part that is not unlocked is still a problem.
    expect(validate(muted(full, 'n4'), { tier: 0 }).some((p) => p.node === 'n4')).toBe(true);
    // Start has no mute switch: one written onto it by hand is ignored.
    const odd = copy(full) as Playbook & { nodes: Record<string, { off?: boolean }> };
    odd.nodes.root!.off = true;
    expect(compile(odd).ids).toEqual(compile(full).ids);
  });
});

describe('validation', () => {
  it('accepts the hand-written playbooks', () => {
    for (const pb of [larry, quinn, counter]) expect(validate(pb)).toEqual([]);
  });

  it('gates sensors, actions and logic nodes by unlock tier', () => {
    expect(validate(counter, { tier: 0 }).map((p) => p.msg)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Memory nodes'),
        expect.stringContaining('Chance nodes'),
      ]),
    );
    expect(validate(quinn, { tier: 2 }).some((p) => p.msg.includes('Stale edge'))).toBe(true);
    expect(validate(quinn, { tier: 3 })).toEqual([]);
  });

  it('unlocks news sensors, account sensors and the radio at their own tiers', () => {
    expect(validate(reader)).toEqual([]);
    expect(validate(partner)).toEqual([]);
    const at = (pb: Playbook, tier: number) => validate(pb, { tier }).map((p) => p.msg);
    expect(at(reader, 8)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Say nodes are not unlocked'),
        expect.stringContaining('"Heard on radio" is not unlocked'),
      ]),
    );
    expect(at(reader, 8).some((m) => m.includes('News signal'))).toBe(false);
    expect(at(reader, 5).some((m) => m.includes('"News signal" is not unlocked'))).toBe(true);
    expect(at(reader, 6).some((m) => m.includes('Room before forced close'))).toBe(true);
    expect(at(reader, 7).some((m) => m.includes('Room before forced close'))).toBe(false);
    const newsOnly = playbook('n', 'N', 'scalper', [
      when(s('signal'), '>', '20', [act('take')]),
      act('hold'),
    ]);
    expect(validate(newsOnly, { tier: 6 })).toEqual([]);
    const badSay = playbook('b', 'B', 'scalper', [say(1, { s: 'nope' }), act('hold')]);
    expect(validate(badSay)[0]!.msg).toContain('unknown sensor');
    const badChannel = playbook('c', 'C', 'scalper', [when(s('heard', { ch: 9 }), '>', '0', [act('hold')])]);
    expect(validate(badChannel)[0]!.msg).toContain('ch must be between 0 and 3');
  });

  it('can keep one bot away from a group of sensors', () => {
    const newsOnly = playbook('n', 'N', 'maker', [
      when(s('signal'), '>', '20', [act('cancel', { side: 'sell' })]),
      when(s('heard', { ch: 0 }), '>', '0', [act('cancel', { side: 'sell' })]),
      act('quote'),
    ]);
    expect(validate(newsOnly)).toEqual([]);
    const denied = validate(newsOnly, { denyGroups: ['desk'] });
    expect(denied).toHaveLength(1);
    expect(denied[0]!.msg).toContain('"News signal" is not available to this bot here');
    expect(validate(newsOnly, { denyGroups: ['desk', 'team'] })).toHaveLength(2);
  });

  it('enforces class kits, budgets, units and parameter ranges', () => {
    const makerTakes = playbook('x', 'X', 'maker', [act('take')]);
    expect(validate(makerTakes)[0]!.msg).toContain('maker units cannot Take');
    expect(validate(larry, { budget: 2 })[0]!.msg).toContain('budget');
    const mixedUnits = playbook('y', 'Y', 'scalper', [
      when(s('spread'), '>', { s: s('vol'), k: '1' }, [act('hold')]),
    ]);
    expect(validate(mixedUnits)[0]!.msg).toContain('cannot compare cents with bps');
    const tooBig = playbook('z', 'Z', 'scalper', [act('take', { size: '150' })]);
    expect(validate(tooBig)[0]!.msg).toContain('outside');
    const unknown = playbook('u', 'U', 'scalper', [when(s('nope'), '>', '1', [act('hold')])]);
    expect(validate(unknown)[0]!.msg).toContain('unknown sensor');
  });

  it('rejects structural problems', () => {
    const shared = playbook('d', 'D', 'scalper', [when('clock', '>', '1', [act('hold')])]);
    (shared.nodes.root as { ch: string[] }).ch.push('n2');
    expect(validate(shared)[0]!.msg).toContain('appears twice');
    const orphan = playbook('o', 'O', 'scalper', [act('hold')]);
    orphan.nodes.lost = { kind: 'act', a: 'hold' };
    expect(validate(orphan)[0]!.msg).toContain('not connected');
  });
});

describe('units', () => {
  it('parses display values into exact integers and back', () => {
    expect(parseValue('1.5', 'cents')).toBe(150);
    expect(parseValue('2.5', 'bps')).toBe(250);
    expect(parseValue('50', 'pct')).toBe(5_000);
    expect(parseValue('-0.25', 'pct')).toBe(-25);
    expect(formatValue(150, 'cents')).toBe('1.5');
    expect(formatValue(-25, 'pct')).toBe('-0.25');
    expect(formatValue(5_000, 'pct')).toBe('50');
    expect(parseValue('2.5', 'x')).toBe(250);
    expect(formatValue(1_950, 'x')).toBe('19.5');
  });
});
