/**
 * The archetype pool: content rivals (NPC personalities, written as playbooks)
 * plus the engine's scripted baselines. Every entrant plays as a single-unit
 * fund. Entrants are referred to by id everywhere so match specs stay
 * serialisable; controllers are built inside whichever thread runs the match.
 */
import { FORMAT_BY_ID, type FormatDef, jitter, RIVALS, type RivalDef } from '@tb/content';
import {
  buyAndHold,
  type Controller,
  fixedMaker,
  idle,
  momentum,
  randomTaker,
  smartMaker,
  sniper,
  type UnitClass,
} from '@tb/engine';
import { type CompiledPlaybook, compile, controllerFor, type Playbook } from '@tb/playbook';

export interface EntrantDef {
  id: string;
  name: string;
  /** rival: a content NPC; variant: a lab-only what-if edit of one; baseline: a scripted engine bot. */
  kind: 'rival' | 'variant' | 'baseline';
  cls: UnitClass;
  blurb: string;
  make(): Controller;
}

/** Set parameters on every Action node of one kind (a what-if edit of a rival's constants). */
function setAct(pb: Playbook, action: string, params: Record<string, string>): Playbook {
  const out = JSON.parse(JSON.stringify(pb)) as Playbook;
  let hits = 0;
  for (const node of Object.values(out.nodes)) {
    if (node.kind === 'act' && node.a === action) {
      node.p = { ...(node.p ?? {}), ...params };
      hits += 1;
    }
  }
  if (!hits) throw new Error(`${pb.id}: no "${action}" node to edit`);
  return out;
}

/** Set the constant of every Condition on one sensor. */
function setIf(pb: Playbook, sensor: string, c: string): Playbook {
  const out = JSON.parse(JSON.stringify(pb)) as Playbook;
  let hits = 0;
  for (const node of Object.values(out.nodes)) {
    if (node.kind === 'if' && node.s.id === sensor && 'c' in node.rhs) {
      node.rhs = { c };
      hits += 1;
    }
  }
  if (!hits) throw new Error(`${pb.id}: no condition on "${sensor}" to edit`);
  return out;
}

function base(id: string): RivalDef {
  const r = RIVALS.find((x) => x.id === id);
  if (!r) throw new Error(`unknown rival "${id}"`);
  return r;
}

function variant(id: string, of: string, tell: string, edit: (pb: Playbook) => Playbook): RivalDef {
  const b = base(of);
  return { id, name: `${b.name} (${id.slice(of.length + 1)})`, cls: b.cls, tell, playbook: edit(b.playbook) };
}

/**
 * Lab-only what-if edits of content rivals, used to test balance
 * recommendations before anyone touches @tb/content. They can be entrants
 * (`--pool`) or field NPCs (`--rivals`).
 */
export const VARIANTS: RivalDef[] = [
  variant('quinn~take', 'quinn', 'Quinn, but she exits by taking instead of posting at R.', (pb) =>
    setAct(pb, 'close', { mode: 'take' }),
  ),
  variant('quinn~small', 'quinn', 'Quinn with 20% snipes instead of 50%.', (pb) =>
    setAct(pb, 'take', { size: '20' }),
  ),
  variant('quinn~picky', 'quinn', 'Quinn only snipes quotes 3¢ through R (was 1.5¢).', (pb) =>
    setAct(setIf(pb, 'edge', '3'), 'take', { limit: '-3' }),
  ),
  variant('larry~small', 'larry', 'Larry quoting 6% of his cap instead of 15%.', (pb) =>
    setAct(pb, 'quote', { size: '6' }),
  ),
  variant('larry~wide', 'larry', 'Larry quoting 2 half-spreads wide instead of 1.2.', (pb) =>
    setAct(pb, 'quote', { width: '2' }),
  ),
  variant('pete~f06', 'pete', 'Pete never quoting closer than 0.6 Street half-spreads (was 0.3).', (pb) =>
    setAct(pb, 'quote', { floor: '0.6' }),
  ),
  variant('pete~f10', 'pete', 'Pete never quoting inside the Street touch (floor 1.0).', (pb) =>
    setAct(pb, 'quote', { floor: '1' }),
  ),
  variant(
    'pete~f15',
    'pete',
    'Pete never closer than 1.5 half-spreads: he only undercuts wide makers.',
    (pb) => setAct(pb, 'quote', { floor: '1.5' }),
  ),
  variant('maya~wide', 'maya', 'Maya with a 1.6 half-spread base width (was 1.1).', (pb) => {
    const out = JSON.parse(JSON.stringify(pb)) as Playbook;
    for (const node of Object.values(out.nodes)) {
      if (node.kind === 'act' && node.a === 'quote' && node.p?.width === '1.1') node.p.width = '1.6';
    }
    return out;
  }),
];

/** Content rivals plus lab variants: everything that can sit in a field. */
export const LAB_RIVALS = new Map<string, RivalDef>([...RIVALS, ...VARIANTS].map((r) => [r.id, r]));

const compiled = new Map<string, CompiledPlaybook>();

function compiledRival(id: string, jitterSeed: number | null, k: number): CompiledPlaybook {
  const key = jitterSeed === null ? id : `${id}:${jitterSeed}:${k}`;
  let c = compiled.get(key);
  if (!c) {
    const rival = LAB_RIVALS.get(id);
    if (!rival) throw new Error(`unknown rival "${id}"`);
    // Same jitter seed formula as @tb/content's buildMatch, so lab fields match game fields.
    const pb = jitterSeed === null ? rival.playbook : jitter(rival.playbook, jitterSeed * 131 + k);
    c = compile(pb);
    if (compiled.size > 4_096) compiled.clear();
    compiled.set(key, c);
  }
  return c;
}

/** Controller for a field NPC: rival `id` in field slot `k`, jittered unless jitterSeed is null. */
export function rivalController(id: string, jitterSeed: number | null, k: number): Controller {
  // Traces are for the debugger; the lab never reads them, and they cost ~40% of match time.
  return controllerFor(compiledRival(id, jitterSeed, k), false);
}

export const BASELINES: EntrantDef[] = [
  {
    id: 'idle',
    name: 'Idle',
    kind: 'baseline',
    cls: 'scalper',
    blurb: 'Never trades: the zero line.',
    make: () => idle,
  },
  {
    id: 'buyhold',
    name: 'Buy & Hold',
    kind: 'baseline',
    cls: 'scalper',
    blurb: 'Buys one clip at the open and rides the real price to the flatten.',
    make: () => buyAndHold(),
  },
  {
    id: 'fixed',
    name: 'Fixed 3¢ Maker',
    kind: 'baseline',
    cls: 'maker',
    blurb: 'Quotes ±3¢ around R every tick, whatever the volatility.',
    make: () => fixedMaker(300, 1_000, 1),
  },
  {
    id: 'lazy',
    name: 'Lazy 2¢ Maker',
    kind: 'baseline',
    cls: 'maker',
    blurb: 'Quotes ±2¢ every 4th tick (a scripted Larry).',
    make: () => fixedMaker(200, 1_000, 4),
  },
  {
    id: 'smart',
    name: 'Smart Maker',
    kind: 'baseline',
    cls: 'maker',
    blurb: 'Quotes max(Street half, 2σ) wide and skews against inventory.',
    make: () => smartMaker(),
  },
  {
    id: 'tight',
    name: 'Tight Maker',
    kind: 'baseline',
    cls: 'maker',
    blurb: 'Smart maker at max(Street half, 1σ): joins the Street touch.',
    make: () => smartMaker(1_500, 1, 5_000),
  },
  {
    id: 'sniper',
    name: 'Sniper',
    kind: 'baseline',
    cls: 'scalper',
    blurb: 'Takes rival quotes 1.5¢ through R, then closes by taking.',
    make: () => sniper(150),
  },
  {
    id: 'random',
    name: 'Random Taker',
    kind: 'baseline',
    cls: 'scalper',
    blurb: 'Takes a random side on 5% of ticks: pure cost.',
    make: () => randomTaker(500, 1_000),
  },
  {
    id: 'momentum',
    name: 'Momentum',
    kind: 'baseline',
    cls: 'scalper',
    blurb: 'Takes in the direction of a 6 bp move over 12 ticks.',
    make: () => momentum(12, 600),
  },
];

export const ENTRANTS: EntrantDef[] = [
  ...[...RIVALS, ...VARIANTS].map(
    (r): EntrantDef => ({
      id: r.id,
      name: r.name,
      kind: r.id.includes('~') ? 'variant' : 'rival',
      cls: r.cls,
      blurb: r.tell,
      make: () => rivalController(r.id, null, 0),
    }),
  ),
  ...BASELINES,
];

export const ENTRANT_BY_ID = new Map(ENTRANTS.map((e) => [e.id, e]));

export function entrant(id: string): EntrantDef {
  const e = ENTRANT_BY_ID.get(id);
  if (!e) throw new Error(`unknown entrant "${id}" (known: ${ENTRANTS.map((x) => x.id).join(', ')})`);
  return e;
}

/**
 * Default archetype pools. Pit Fight: every content rival plus one of each
 * engine baseline. Maker Cup is makers-only, and only three rivals are makers,
 * so it adds two parameter variants of the scripted makers.
 */
export const POOLS: Record<string, string[]> = {
  'pit-fight': [
    'larry',
    'quinn',
    'pam',
    'maya',
    'wade',
    'pete',
    'sam',
    'ned',
    'mo',
    'idle',
    'buyhold',
    'fixed',
    'smart',
    'sniper',
    'random',
    'momentum',
  ],
  'maker-cup': ['larry', 'maya', 'wade', 'pete', 'idle', 'fixed', 'lazy', 'smart', 'tight'],
};

export function format(id: string, rivals?: string[]): FormatDef {
  const f = FORMAT_BY_ID.get(id);
  if (!f) throw new Error(`unknown format "${id}" (known: ${[...FORMAT_BY_ID.keys()].join(', ')})`);
  if (!rivals?.length) return f;
  for (const r of rivals) if (!LAB_RIVALS.has(r)) throw new Error(`unknown rival "${r}"`);
  return { ...f, rivals };
}

export function poolFor(fmt: FormatDef, override?: string[]): string[] {
  const ids = override?.length ? override : POOLS[fmt.id];
  if (!ids) throw new Error(`no archetype pool for format ${fmt.id}; pass --pool`);
  for (const id of ids) entrant(id);
  return ids;
}

/** The class an entrant plays as in a format: its own if the roster allows it, else the roster's first. */
export function classIn(fmt: FormatDef, id: string): UnitClass {
  const cls = entrant(id).cls;
  return fmt.roster.includes(cls) ? cls : fmt.roster[0]!;
}
