import { type Controller, hex32, Match, synthSeries, type UnitClass } from '@tb/engine';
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
  type Playbook,
  parseValue,
  playbook,
  refController,
  replayTrace,
  SENSORS,
  s,
  validate,
  when,
} from '../src/index.ts';

const MILLION = 10_000_000_000;
const series = (seed: number, ticks = 240) =>
  synthSeries({
    seed,
    ticks,
    symbols: [{ symbol: 'SPY', price: 6_000_000, volumePerTick: 15_000, sigmaPpm: 300 }],
  });

/** A fixed field of scripted-free playbook units plus the playbook under test. */
function runWith(pbs: Playbook[], mk: (pb: Playbook) => Controller, seed = 3, ticks = 240): Match {
  return new Match({
    seed,
    series: series(seed, ticks),
    pits: [{ symbol: 'SPY' }],
    funds: pbs.map((pb, i) => ({
      name: `f${i}`,
      units: [{ name: pb.name, cls: pb.cls, pit: 0, capital: MILLION, controller: mk(pb) }],
    })),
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

describe('compiled evaluator vs reference interpreter', () => {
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
    fc.assert(
      fc.property(pbArb, pbArb, fc.integer({ min: 1, max: 1_000 }), (p1, p2, seed) => {
        expect(validate(p1)).toEqual([]);
        const pbs = [p1, p2, larry];
        const a = runWith(pbs, (pb) => controllerFor(compile(pb)), seed, 60);
        const b = runWith(pbs, (pb) => refController(pb), seed, 60);
        expect(a.hash).toBe(b.hash);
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
  });
});
