/**
 * A fund in plain words, for the labs that test one: who trades through which trade type, what the
 * news desk does with the news, and each bot's rules as sentences. Some knobs in those labs turn
 * things no playbook holds, so the lab shows these beside the knobs and marks what a knob changes.
 */
import {
  ACCOUNT_BY_ID,
  type BotLoadout,
  DEFAULT_MARGIN,
  type LevelDef,
  type Loadout,
  levelBots,
  leverageX100,
} from '@tb/content';
import { MODELS, type ReaderSpec, SOURCES } from '@tb/desk';
import type { Playbook } from '@tb/playbook';
import { describe, nodeKindLabel, signalName } from '../editor/describe.ts';
import { roomText } from '../editor/dials.ts';
import type { Coin } from '../ui/market.ts';
import type { FundLesson } from './types.ts';

/** One thing that is true of the fund at a setting of the knobs. */
export interface Fact {
  /** Stable across settings: the same key is the same question about the fund. */
  key: string;
  /** What the fact is about: a bot's seat, or the news desk. */
  label: string;
  text: string;
  /** Left out of the card unless a knob changes it: a filter that is switched off, say. */
  quiet?: boolean;
}

function readerFacts(r: ReaderSpec, k: number, only: boolean): Fact[] {
  const label = only ? 'News desk' : `News desk, reader ${k + 1}`;
  const source = SOURCES[r.source].name.toLowerCase();
  const what =
    r.part === 'full' || r.model === 'numbers' ? 'the full text of every item on' : 'every headline on';
  // "House classifier" is the classifier; the other models go by their names.
  const model = r.model === 'bayes' ? 'classifier' : `${MODELS[r.model].name} model`;
  const sends =
    r.model === 'alert'
      ? `It sends signal ${signalName(r.channel)} for each one, always 0: something happened.`
      : r.minScore > 0
        ? `It sends signal ${signalName(r.channel)} when the score is ${r.minScore} or more either way.`
        : `It sends every score to signal ${signalName(r.channel)}.`;
  return [
    {
      key: `desk.${k}.model`,
      label,
      text: `A reader gives ${what} the ${source} to the ${model}. ${sends}`,
    },
    {
      key: `desk.${k}.repeats`,
      label,
      text:
        r.dedupe > 0
          ? `It drops an item that repeats one from the last ${r.dedupe} ticks.`
          : 'It keeps repeated stories.',
      quiet: r.dedupe === 0,
    },
    {
      key: `desk.${k}.filter`,
      label,
      text: r.exclude.length > 0 ? `It skips items with: ${r.exclude.join(', ')}.` : 'It has no word filter.',
      quiet: r.exclude.length === 0,
    },
  ];
}

/**
 * A bot's trade type as a sentence. A perpetual's says the bot's own leverage setting and margin mode,
 * and how far the price can go against a position before it is closed by force.
 */
function tradeText(b: BotLoadout): string {
  const a = ACCOUNT_BY_ID.get(b.account);
  const lev = leverageX100(b.account, b) / 100;
  const head = `up to ${lev}× its money, ${a?.shorts === false ? 'long only' : 'long or short'}`;
  if (b.account === 'spot') return `${a?.name}: ${head}. Never closed by force.`;
  if (b.account !== 'perp') return `${a?.name ?? b.account}: ${head}.`;
  const room = roomText(lev);
  return (b.margin ?? DEFAULT_MARGIN) === 'cross'
    ? `${a?.name} on cross margin: ${head}. At full size, a move of about ${room} against it closes it by force, and takes the account with it.`
    : `${a?.name} on isolated margin: ${head}. A move of about ${room} against a position closes it by force.`;
}

/** Everything about a fund that is not in a playbook, as sentences. */
export function fundFacts(level: LevelDef, fund: Loadout): Fact[] {
  const seats = levelBots(level);
  const bots = fund.bots.map(
    (b, k): Fact => ({
      key: `bot.${k}.type`,
      label: seats[k]?.name ?? `Bot ${k + 1}`,
      text: tradeText(b),
    }),
  );
  const readers = fund.desk.readers;
  return [...bots, ...readers.flatMap((r, k) => readerFacts(r, k, readers.length === 1))];
}

type Setting = Record<string, number>;

/**
 * The fund as each knob would leave it, with the other knobs where they are: a knob is tried at both
 * ends, and at every value when it has only a few.
 */
function variants(lesson: FundLesson, at: Setting): Loadout[] {
  return lesson.params.flatMap((q) => {
    const steps = Math.round((q.max - q.min) / q.step);
    const tries =
      steps <= 4 ? Array.from({ length: steps + 1 }, (_, k) => q.min + k * q.step) : [q.min, q.max];
    return tries.map((v) => lesson.fund({ ...at, [q.id]: v }));
  });
}

/** The keys of the facts that some knob changes. */
export function knobFacts(lesson: FundLesson, level: LevelDef, at: Setting): Set<string> {
  const base = new Map(fundFacts(level, lesson.fund(at)).map((f) => [f.key, f.text]));
  const out = new Set<string>();
  for (const fund of variants(lesson, at)) {
    for (const f of fundFacts(level, fund)) if (base.get(f.key) !== f.text) out.add(f.key);
  }
  return out;
}

/** One ticket of a playbook as a line: how deep it sits, its kind, and what it says. */
export interface RuleLine {
  id: string;
  depth: number;
  kind: string;
  text: string;
  note?: string;
}

const lineKey = (r: RuleLine) => `${r.depth}|${r.kind}|${r.text}`;

/**
 * Per bot, the ids of the rules a knob changes: lines of the fund at `at` that some other setting of a
 * knob would word differently, add or take away.
 */
export function knobRules(lesson: FundLesson, at: Setting): Set<string>[] {
  const others = variants(lesson, at).map((f) =>
    f.bots.map((b) => new Set(rulesOf(b.playbook).map(lineKey))),
  );
  return lesson.fund(at).bots.map((b, k) => {
    const out = new Set<string>();
    for (const r of rulesOf(b.playbook)) {
      if (others.some((o) => !o[k]?.has(lineKey(r)))) out.add(r.id);
    }
    return out;
  });
}

/** A playbook's tickets in reading order, Start left out, in the words of the level's market. */
export function rulesOf(pb: Playbook, coin: Coin = null): RuleLine[] {
  const out: RuleLine[] = [];
  const walk = (id: string, depth: number): void => {
    const node = pb.nodes[id];
    if (!node) return;
    if (node.kind !== 'root') {
      const kind = nodeKindLabel(node);
      const text = describe(node, coin);
      out.push({
        id,
        depth,
        kind,
        // A ticket that names its own kind ("Say ... on radio") does not say it twice.
        text: text.startsWith(`${kind} `) ? text.slice(kind.length + 1) : text,
        ...('note' in node && node.note ? { note: node.note } : {}),
      });
    }
    if ('ch' in node) for (const c of node.ch) walk(c, node.kind === 'root' ? 0 : depth + 1);
  };
  walk(pb.root, 0);
  return out;
}
