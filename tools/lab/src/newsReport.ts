/** The news lab's result as tables: plain text for the terminal, Markdown for data/lab/news.md. */
import { MODELS } from '@tb/desk';
import {
  type AccuracyRow,
  HEADLINE_KINDS,
  type HeadlineKind,
  type LlmFundResult,
  type NamedDiff,
  type NewsResult,
  type NewsSummary,
  type PairedDiff,
  SHIPPED_CALL,
} from './news.ts';
import {
  FOUND,
  type MoveStudy,
  type RealReaderResult,
  type RealResult,
  type RealTrading,
  realVerdict,
} from './newsReal.ts';
import { type Effect, studentTail } from './stats.ts';
import { mdTable, table } from './text.ts';

type Align = 'l' | 'r';

interface Section {
  title: string;
  /** Paragraphs above the table. */
  before: string[];
  /** The table, header first. A section may have none. */
  rows: string[][];
  align: Align[];
  /** Paragraphs below it. */
  after: string[];
}

const money = (x: number): string =>
  Number.isFinite(x) ? `${x < 0 ? '−' : ''}$${Math.round(Math.abs(x)).toLocaleString('en-US')}` : 'n/a';
const gain = (x: number): string => (x >= 0 ? `+${money(x)}` : money(x));
const share = (x: number): string => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : 'n/a');
const num = (x: number, places = 1): string =>
  Number.isFinite(x) ? x.toFixed(places).replace('-', '−') : 'n/a';
const count = (n: number): string => n.toLocaleString('en-US');
const calls = (x: NewsSummary): string => `${x.right} / ${x.wrong} / ${x.falseAlarms} / ${x.missed}`;
const bot = (x: NewsSummary, k: number): string =>
  x.bots[k] ? `${money(x.bots[k].mean)} (${x.bots[k].wins})` : '';
const diff = (d: Pick<PairedDiff, 'mean' | 'se' | 't'>): string =>
  `${gain(d.mean)} ± ${money(d.se)} (t ${num(d.t)})`;

const SUMMARY_HEAD = [
  'Profit a day',
  '± error',
  't',
  'Days in profit',
  'Worst day',
  'One day in ten is below',
  'Scalper a day (days up)',
  'Maker a day (days up)',
  'Ranked first',
  'Forced closes',
  'Desk bill a day',
  'Desk calls: right / wrong / on nothing / missed',
];
const SUMMARY_ALIGN: Align[] = ['r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r'];

function summaryCells(x: NewsSummary): string[] {
  return [
    money(x.mean),
    money(x.se),
    num(x.t),
    `${Math.round(x.winShare * x.days)} of ${x.days}`,
    money(x.worst),
    money(x.p10),
    bot(x, 0),
    bot(x, 1),
    share(x.firstShare),
    String(x.forcedCloses),
    money(x.bill),
    calls(x),
  ];
}

function diffRows(diffs: readonly NamedDiff[]): string[][] {
  return diffs.map((d) => [d.label, gain(d.mean), money(d.se), num(d.t), share(d.better), share(d.behind)]);
}

const DIFF_HEAD = ['Comparison', 'Gain a day', '± error', 't', 'Days ahead', 'Days behind'];
const DIFF_ALIGN: Align[] = ['l', 'r', 'r', 'r', 'r', 'r'];

const KIND_HEAD: Record<HeadlineKind, string> = {
  plain: 'Plain stories',
  tricky: 'Tricky stories',
  report: 'Report headlines',
  mixed: 'Reports that point two ways',
  repeat: 'Repeats',
  loud: 'Loud, about nothing',
  quiet: 'Quiet, about nothing',
};
const MOVES: HeadlineKind[] = ['plain', 'tricky', 'report', 'mixed'];

/** One reader on one kind of headline: right / wrong / no call for news, false calls for the rest. */
function accuracyCell(rows: readonly AccuracyRow[], reader: string, kind: HeadlineKind): string {
  const r = rows.find((x) => x.reader === reader && x.kind === kind);
  if (!r) return '';
  const unread = r.unread > 0 ? `, ${r.unread} unread` : '';
  return MOVES.includes(kind)
    ? `${r.right} / ${r.wrong} / ${r.silent} of ${r.n}${unread}`
    : `${r.alarms} of ${r.n}${unread}`;
}

function accuracySection(rows: readonly AccuracyRow[]): Section {
  const readers = [...new Set(rows.map((r) => r.reader))];
  const cell = (reader: string, kind: HeadlineKind): string => accuracyCell(rows, reader, kind);
  return {
    title: 'How well each reader reads the wire',
    before: [
      'Every wire headline about the day’s company, read on its own with no filter in front of the reader. For headlines that move the price: right / wrong / no call. For headlines that move nothing: how many set off a false call. A call is a score of 20 or more either way, unless the row names another call score.',
    ],
    rows: [
      ['Reader', ...HEADLINE_KINDS.map((k) => KIND_HEAD[k])],
      ...readers.map((id) => [id, ...HEADLINE_KINDS.map((k) => cell(id, k))]),
    ],
    align: ['l', ...HEADLINE_KINDS.map((): Align => 'r')],
    after: [
      'The Newsroom’s desk drops repeats and most loud headlines before its classifier sees them, which is why its false calls in the ladder are near zero.',
    ],
  };
}

function fundRows(label: string, f: LlmFundResult): string[][] {
  const row = (name: string, x: NewsSummary): string[] => [
    name,
    money(x.mean),
    money(x.se),
    `${Math.round(x.winShare * x.days)} of ${x.days}`,
    money(x.worst),
    bot(x, 0),
    bot(x, 1),
    money(x.bill),
    String(x.unread),
  ];
  const rows = [
    row(`${label}, in place of the classifier`, f.wire.summary),
    row(`${label}, as a second opinion`, f.second.summary),
  ];
  // The same funds at the call scores chosen on other days, where that changed anything.
  if (f.tuned && f.tuning && f.tuning.wire !== SHIPPED_CALL)
    rows.push(row(`${label}, in place of the classifier, calling at ${f.tuning.wire}`, f.tuned.wire.summary));
  if (f.tuned && f.tuning && f.tuning.second !== SHIPPED_CALL)
    rows.push(row(`${label}, as a second opinion, calling at ${f.tuning.second}`, f.tuned.second.summary));
  return rows;
}

/** A fund's gain over another, by the ids of the two. */
const against = (f: LlmFundResult, a: string, b: string): string => {
  const d = f.diffs.find((x) => x.a === a && x.b === b);
  return d ? diff(d) : 'n/a';
};

/** The models an earlier run asked too: how they read then and now, and what their funds made. */
function beforeSections(r: NewsResult): Section[] {
  const llm = r.llm;
  const before = llm?.before;
  if (!llm || !before) return [];
  const ids = Object.keys(before.funds).filter((id) => llm.funds[id]);
  if (ids.length === 0) return [];
  const was = `version ${before.promptVersion}`;
  const now = `version ${llm.promptVersion}`;
  const shipped = r.ladder.rungs.find((x) => x.id === 'newsroom')?.summary.mean;
  const sameGame = before.shipped === null || shipped === undefined || before.shipped === shipped;
  // The reader the models are measured against has no prompt: one row, from this run.
  const classifier = MODELS.bayes.name;
  const hasClassifier = llm.accuracy.some((x) => x.reader === classifier);
  const fundRow = (name: string, prompt: string, f: LlmFundResult, which: 'wire' | 'second'): string[] => {
    const x = f[which].summary;
    return [
      name,
      prompt,
      money(x.mean),
      `${Math.round(x.winShare * x.days)} of ${x.days}`,
      against(f, f[which].id, 'newsroom'),
      against(f, f[which].id, `echo/${which}`),
    ];
  };
  return [
    {
      title: 'The reader’s prompt, before and after: headlines',
      before: [
        `The same models read the same headlines on the same ${r.days.length} days under prompt ${was} (measured ${before.created.slice(0, 10)}) and under prompt ${now}. What changed between the two rows of a model is what it was told, nothing else. For headlines that move the price: right / wrong / no call. For headlines that move nothing: how many set off a false call. A call is a score of ${SHIPPED_CALL} or more either way.`,
      ],
      rows: [
        ['Reader', 'Prompt', ...HEADLINE_KINDS.map((k) => KIND_HEAD[k])],
        ...ids.flatMap((id) => [
          [id, was, ...HEADLINE_KINDS.map((k) => accuracyCell(before.accuracy, id, k))],
          [id, now, ...HEADLINE_KINDS.map((k) => accuracyCell(llm.accuracy, id, k))],
        ]),
        ...(hasClassifier
          ? [[classifier, 'none', ...HEADLINE_KINDS.map((k) => accuracyCell(llm.accuracy, classifier, k))]]
          : []),
      ],
      align: ['l', 'l', ...HEADLINE_KINDS.map((): Align => 'r')],
      after: [],
    },
    {
      title: 'The reader’s prompt, before and after: the two funds',
      before: [
        `Both funds of each model at the shipped call score of ${SHIPPED_CALL}, under prompt ${was} and under prompt ${now}. Each row is set against the Newsroom and the stand-in of its own run.${
          sameGame
            ? ''
            : ` The Newsroom itself made ${money(before.shipped ?? Number.NaN)} a day in the earlier run and ${money(shipped ?? Number.NaN)} in this one: the game changed between the two, so the profits are not like for like.`
        }`,
      ],
      rows: [
        ['Fund', 'Prompt', 'Profit a day', 'Days in profit', 'Against the Newsroom', 'Against the stand-in'],
        ...ids.flatMap((id) => [
          fundRow(`${id}, in place of the classifier`, was, before.funds[id]!, 'wire'),
          fundRow(`${id}, in place of the classifier`, now, llm.funds[id]!, 'wire'),
          fundRow(`${id}, as a second opinion`, was, before.funds[id]!, 'second'),
          fundRow(`${id}, as a second opinion`, now, llm.funds[id]!, 'second'),
        ]),
      ],
      align: ['l', 'l', 'r', 'r', 'r', 'r'],
      after: [],
    },
  ];
}

function sections(r: NewsResult): Section[] {
  const out: Section[] = [];
  const n = r.days.length;
  const shipped = r.ladder.rungs.find((x) => x.id === 'newsroom')?.summary;

  out.push({
    title: 'The ladder',
    before: [
      `${n} held-out practice days: the six made-up companies in turn, seeds from ${r.seed0}. Each row is the same days with one more piece switched on. Every row fields the Newsroom’s two bots on its two accounts, except “no radio”, where the Scalper keeps the news to itself and the Maker hears nothing.`,
      r.note,
    ],
    rows: [['Rung', ...SUMMARY_HEAD], ...r.ladder.rungs.map((x) => [x.label, ...summaryCells(x.summary)])],
    align: ['l', ...SUMMARY_ALIGN],
    after: [],
  });
  out.push({
    title: 'What each step is worth',
    before: ['Each rung minus the one above it, day for day.'],
    rows: [
      DIFF_HEAD,
      ...r.ladder.rungs
        .filter((x) => x.vsPrev)
        .map((x) => [
          `${x.label}, over “${r.ladder.rungs.find((p) => p.id === x.vsPrev!.against)?.label}”`,
          gain(x.vsPrev!.mean),
          money(x.vsPrev!.se),
          num(x.vsPrev!.t),
          share(x.vsPrev!.better),
          share(x.vsPrev!.behind),
        ]),
      ...diffRows(r.ladder.extras),
    ],
    align: DIFF_ALIGN,
    after: [
      '“Full desk, no radio” changes two things from “Wire and filings”: it adds the chatter reader and takes the radio away. The last three rows separate them.',
    ],
  });

  if (r.sensitivity) {
    out.push({
      title: 'What if the practice days were different',
      before: [
        'The Newsroom as shipped, on days drawn with one rule of the news changed. A changed rule draws different stories from the same seeds, so these are separate samples: compare the means with their errors.',
        'Lag is the number of ticks between a wire headline and the first move in the price; the move then takes 6 to 10 ticks. In the “no lead at all” row the whole move is over on the tick the headline lands, rumours are no earlier than the wire, and no filing comes before its headline.',
      ],
      rows: [['Case', ...SUMMARY_HEAD], ...r.sensitivity.map((x) => [x.label, ...summaryCells(x.summary)])],
      align: ['l', ...SUMMARY_ALIGN],
      after: [],
    });
  }

  if (r.llm) {
    const llm = r.llm;
    out.push({
      title: 'Language models: what was asked',
      before: [
        `Asked through the server’s own gateway on the house keys (prompt version ${llm.promptVersion}), one wire headline at a time: every headline about the day’s company on the ladder’s days and on the days used to choose call scores. In the game a language-model reader delivers ${llm.latencyTicks} ticks after the headline and costs ${money(llm.costPerHeadline)} a headline, by rule, however fast the provider answers; the classifier takes 2 ticks and $3.`,
      ],
      rows: [
        ['Model', 'Headlines asked', 'Answered', 'From the cache', 'One reading took', 'Problems'],
        ...llm.models.map((m) => [
          m.id,
          count(m.asked),
          count(m.answered),
          count(m.cached),
          m.probeMs === null ? (m.probeError ?? 'not timed') : `${(m.probeMs / 1000).toFixed(1)} s`,
          Object.entries(m.errors)
            .map(([e, k]) => `${k} × ${e}`)
            .join('; ') || 'none',
        ]),
      ],
      align: ['l', 'r', 'r', 'r', 'r', 'l'],
      after: [],
    });
    out.push(accuracySection(llm.accuracy));
    const tuned = Object.entries(llm.funds).filter(([, f]) => f.tuning);
    if (tuned.length > 0) {
      const scores = tuned[0]![1].tuning!.tried.map((t) => t.call);
      out.push({
        title: 'Language models: choosing a call score',
        before: [
          `The shipped desk and bots call a story at a score of ${SHIPPED_CALL}, which suits the classifier. A language model may score the same story lower, so each fund’s call score was chosen the way a player would choose it: by trying ${scores.join(', ')} on ${tuned[0]![1].tuning!.days} other practice days and keeping the one that made most. None of those days is in the ladder. The reader throws away readings below the call score, and the bots that act on its signal use the same number.`,
        ],
        rows: [
          ['Model', 'Fund', ...scores.map((c) => `Profit a day at ${c}`), 'Kept'],
          ...tuned.flatMap(([id, f]) => [
            [
              id,
              'In place of the classifier',
              ...f.tuning!.tried.map((t) => money(t.wire)),
              String(f.tuning!.wire),
            ],
            [
              id,
              'As a second opinion',
              ...f.tuning!.tried.map((t) => money(t.second)),
              String(f.tuning!.second),
            ],
          ]),
        ],
        align: ['l', 'l', ...scores.map((): Align => 'r'), 'r'],
        after: [],
      });
    }
    const fundTable: string[][] = [
      [
        'Fund',
        'Profit a day',
        '± error',
        'Days in profit',
        'Worst day',
        'Scalper a day (days up)',
        'Maker a day (days up)',
        'Desk bill a day',
        'Headlines unread',
      ],
    ];
    if (shipped)
      fundTable.push([
        'The Newsroom as shipped',
        money(shipped.mean),
        money(shipped.se),
        `${Math.round(shipped.winShare * shipped.days)} of ${shipped.days}`,
        money(shipped.worst),
        bot(shipped, 0),
        bot(shipped, 1),
        money(shipped.bill),
        '0',
      ]);
    fundTable.push(...fundRows('Stand-in', llm.echo));
    for (const [id, f] of Object.entries(llm.funds)) fundTable.push(...fundRows(id, f));
    out.push({
      title: 'Language models: the two funds',
      before: [
        'In the first fund the language model takes the classifier’s seat on the wire: same filters, same signal. In the second the classifier stays and the language model reads the same headlines onto a signal of its own; the Scalper goes the model’s way when it calls, which reverses a trade the two disagree on, and closes early a classifier trade the model does not confirm.',
        'The stand-in is the classifier’s own readings handed over at a language model’s delay and price. It knows nothing the classifier does not, so it shows what the seat costs, and what trading a confirmed story for longer earns, before any model’s judgment comes into it. A model’s gain over the stand-in is what its judgment was worth.',
      ],
      rows: fundTable,
      align: ['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r'],
      after: [],
    });
    out.push({
      title: 'Language models: day for day',
      before: [],
      rows: [
        ['Fund', ...DIFF_HEAD],
        ...llm.echo.diffs.map((d) => ['Stand-in', ...diffRows([d])[0]!]),
        ...Object.entries(llm.funds).flatMap(([id, f]) => f.diffs.map((d) => [id, ...diffRows([d])[0]!])),
      ],
      align: ['l', ...DIFF_ALIGN],
      after: [],
    });
    out.push(...beforeSections(r));
  }

  if (r.real) out.push(...realSections(r.real));
  return out;
}

// ── Real days ───────────────────────────────────────────────────────────────

const mins = (ticks: number): string => `${Math.round((ticks * 5) / 60)} min`;
const plusMinus = (e: Pick<Effect, 'mean' | 'se'>): string =>
  Number.isFinite(e.mean) ? `${num(e.mean)} ± ${num(e.se)}` : 'n/a';
const gap = (e: Pick<Effect, 'mean' | 'se'>): string => `${gain(e.mean)} ± ${money(e.se)}`;
/** How often chance alone gives a result at least this good. */
const chance = (p: number): string =>
  p < 0.001 ? 'under 0.1%' : p < 0.0995 ? `${(p * 100).toFixed(1)}%` : `${Math.round(p * 100)}%`;
const tOf = (e: Pick<Effect, 't' | 'se'>): string => (e.se > 0 ? num(e.t) : 'n/a');

/** A reader's name on its first row only, so a block of rows reads as one reader. */
function block(id: string, rows: string[][]): string[][] {
  return rows.map((row, k) => [k === 0 ? id : '', ...row]);
}

function moveCells(m: MoveStudy): string[] {
  return [
    plusMinus(m.bps),
    tOf(m.bps),
    share(m.hit),
    plusMinus(m.skill),
    tOf(m.skill),
    plusMinus(m.later.bps),
    tOf(m.later.bps),
  ];
}

/**
 * Per call, in dollars: what trading it cost (what the twins lost on top of the desk's bill: fees, the
 * spread and moving the price), and what the reader's directions were worth (its lead over the twins).
 */
function perCall(t: RealTrading): { cost: number; worth: number } {
  if (t.calls === 0) return { cost: Number.NaN, worth: Number.NaN };
  return {
    cost: (-t.twin.mean * t.days - t.bill) / t.calls,
    worth: (t.edge.mean * t.days) / t.calls,
  };
}

function tradeCells(t: RealTrading): string[] {
  const each = perCall(t);
  return [
    money(t.reader.mean),
    money(t.reader.se),
    `${t.reader.wins} of ${t.days}`,
    money(t.twin.mean),
    t.calls ? gap(t.edge) : 'n/a',
    t.calls ? tOf(t.edge) : 'n/a',
    money(each.cost),
    Number.isFinite(each.worth) ? gain(each.worth) : 'n/a',
  ];
}

function realSections(real: NonNullable<NewsResult['real']>): Section[] {
  const out: Section[] = [];
  const n = real.dates.length;
  const partial = real.readers.some((x) => x.daysLeftOut > 0);
  const judged = real.readers.filter((x) => x.dates.length > 0);

  out.push({
    title: 'Real days: what was read',
    before: [
      `${n} recorded days (${real.dates[0]} to ${real.dates[n - 1]}), ${real.symbols.join(', ')}: ${count(real.pairs)} day-and-stock pairs with ${count(real.headlines)} headlines published during the session. Nothing here is a practice day: the prices are the real tape and the headlines are the ones that were published.`,
      `A headline is read no earlier than the words we hold existed. The archive keeps each article as it stood after its last edit, so ${real.moved === 1 ? '1 headline that was edited after it was first published is' : `${count(real.moved)} headlines that were edited after they were first published are`} read at the edit, and ${real.dropped === 1 ? '1 whose last edit came after the session is' : `${count(real.dropped)} whose last edit came after the session are`} left out.`,
      'Every error in these tables is by day. Calls on one day share that day’s market, so a day counts as one draw however many headlines it had. A t under 2 is not evidence of anything, and among this many rows one or two a little over 2 are what chance alone gives.',
      ...(partial
        ? [
            'A language model is measured on the days it has read in full. The house keys have a daily allowance, and the models are sent the most recent days first.',
          ]
        : []),
    ],
    rows: [
      ['Reader', 'Days measured', 'From', 'To', 'Headlines read', 'Days not read in full'],
      ...real.readers.map((x) => [
        x.id,
        String(x.dates.length),
        x.dates[0] ?? '',
        x.dates[x.dates.length - 1] ?? '',
        count(x.read),
        String(x.daysLeftOut),
      ]),
    ],
    align: ['l', 'r', 'r', 'r', 'r', 'r'],
    after: [],
  });

  if (real.models.length > 0)
    out.push({
      title: 'Real days: what the language models were sent',
      before: [
        'Each model is sent the ticker and the headline, and nothing else: no price, no article text, no time. Answers are kept, so a headline is paid for once. A headline with a problem has no reading, and its day is left out for that model. A headline asked for after the day’s allowance is spent is never sent: it is counted among the problems.',
      ],
      rows: [
        ['Model', 'Headlines asked', 'Answered', 'From the cache', 'Problems'],
        ...real.models.map((m) => [
          m.id,
          count(m.asked),
          count(m.answered),
          count(m.cached),
          Object.entries(m.errors)
            .map(([e, k]) => `${count(k)} × ${e}`)
            .join('; ') || 'none',
        ]),
      ],
      align: ['l', 'r', 'r', 'r', 'l'],
      after: [],
    });

  out.push({
    title: 'Real days: the move after a call',
    before: [
      'When a reader calls a headline good or bad, how far did the real price then go in the called direction? In hundredths of a percent, before any trading cost. A call is a reading of the call score or more either way. “Right way” is how often the price went the called way.',
      '“Over a shuffle” takes out what a reader gets for leaning one way. A reader that calls most headlines good looks right in a rising market without reading anything, and so would its own directions dealt out among its own calls at random. What is left is what telling good from bad was worth.',
      `“After the opening” is the same move with the calls of the first ${mins(real.opening)} of the session left out. Prices swing two to three times as far then as later in the day, so a handful of calls there can carry the mean of thousands.`,
    ],
    rows: [
      [
        'Reader',
        'Call score',
        'After',
        'Calls',
        'Called good',
        'Move the called way',
        't',
        'Right way',
        'Over a shuffle',
        't',
        'After the opening',
        't',
      ],
      ...judged.flatMap((x) =>
        block(
          x.id,
          x.moves.map((m) => [String(m.call), mins(m.ticks), count(m.calls), share(m.good), ...moveCells(m)]),
        ),
      ),
    ],
    align: ['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r'],
    after: [],
  });

  out.push({
    title: 'Real days: trading the calls',
    before: [
      `A Scalper with $250,000 on the plain pit account buys a good call, sells a bad one short and gets out a set time after the last call, in a pit with the cast, for the whole session. Profit is per trading day, all ${real.symbols.length} stocks together, after fees and the desk’s bill. The twin is told the same calls at the same moments with each direction decided by a coin (mean of ${real.twins} twins, dealt in mirror pairs so that the luck of one cancels the luck of the other): it trades as often and pays the same costs, so reader minus twin is what the reader’s directions were worth.`,
    ],
    rows: [
      [
        'Reader',
        'Call score',
        'Held for',
        'Calls traded',
        'Days',
        'Calls',
        'Profit a day',
        '± error',
        'Days in profit',
        'Coin-flip twin a day',
        'Reader minus twin',
        't',
        'A call costs',
        'A call is worth',
        'Desk bill a day',
      ],
      ...judged.flatMap((x) =>
        block(
          x.id,
          x.trading.map((t) => [
            String(t.call),
            `${t.hold} ticks`,
            t.from > 0 ? 'after the opening' : 'all',
            String(t.days),
            count(t.calls),
            ...tradeCells(t),
            money(t.bill / Math.max(1, t.days)),
          ]),
        ),
      ),
    ],
    align: ['l', 'r', 'r', 'l', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r'],
    after: [
      `Each setting is traded twice: on every call, and “after the opening”, where the bot hears nothing (and pays for nothing) in the first ${mins(real.opening)} of the session. A lead over the twins that is there on every call and gone after the opening was made by a few calls in the minutes when prices swing most.`,
      '“A call costs” is what the twins lost per call on top of the desk’s bill: fees, the spread, and moving the price. “A call is worth” is the reader’s lead over its twins, per call. A reader pays its way only when a call is worth more than it costs.',
      'With no desk the same bot never trades: nothing tells it to. That is the baseline every row has to beat, and it is $0.',
    ],
  });

  const kept = (x: RealReaderResult, call: number): string => {
    const t = x.split.trade?.second;
    return t && t.call === call ? `held ${t.hold} ticks` : '';
  };
  out.push({
    title: 'Real days: settings tried on the first half',
    before: [
      `The rows above use call scores fixed beforehand. A player would try several and keep the best, and whatever is kept that way looks better than it is. So each reader’s call score and holding time were chosen on the first half of its days only: the pair that made most a day after costs, among call scores that made at least ${real.tried.minCalls} calls there. Profit a day on the first half:`,
    ],
    rows: [
      [
        'Reader',
        'First-half days',
        'Call score',
        'Calls',
        ...real.tried.holds.map((h) => `Held ${h} ticks`),
        'Kept',
      ],
      ...judged.flatMap((x) =>
        block(
          x.id,
          x.split.grid.map((g) => [
            String(x.split.firstDays),
            String(g.call),
            count(g.calls),
            ...g.profit.map(money),
            kept(x, g.call),
          ]),
        ),
      ),
    ],
    align: ['l', 'r', 'r', 'r', ...real.tried.holds.map((): Align => 'r'), 'l'],
    after: [
      `For the move after a call the choice was among the same call scores and waits of ${real.tried.horizons.map(mins).join(', ')}: the pair with the largest t on the first half.`,
      'The same choices were then made the other way round: on the second half of each reader’s days, to be judged on the first. The two tables below give each way round, and then both together.',
    ],
  });

  const tail = (e: Effect): string => (e.df > 0 ? chance(studentTail(e.t, e.df)) : 'n/a');
  type Way = 'first' | 'second' | 'both';
  const WAYS: readonly Way[] = ['first', 'second', 'both'];
  const chosenOn: Record<Way, string> = {
    first: 'first half',
    second: 'second half',
    both: 'the other half',
  };
  const judgedOn: Record<Way, string> = { first: 'second half', second: 'first half', both: 'every day' };
  /** One value when both halves chose the same, or the first half's choice and then the second's. */
  const pair = (a: number, b: number, show: (x: number) => string = String): string =>
    a === b ? show(a) : `${show(a)} / ${show(b)}`;
  /** One reader's three rows: each way round, and both together. */
  const ways = (x: RealReaderResult, width: number, row: (way: Way) => string[] | null) =>
    block(
      x.id,
      WAYS.map(
        (way) =>
          row(way) ?? [chosenOn[way], 'too few calls to choose', ...new Array<string>(width - 2).fill('')],
      ),
    );
  const threeRows =
    'A reader’s first row is chosen on the first half of its days and judged on the second. Its second row is the other way round. Its third row puts the two judged halves together, so that every day is judged at a setting chosen without it: it uses every day and does not depend on which half came first, and the verdict is read from it.';

  out.push({
    title: 'Real days: the chosen move, on the other half',
    before: [
      `Each reader’s chosen call score and wait, measured on the days it was not chosen on. The figure for the half a setting was chosen on is flattered by the choice; the figure for the other half is not. ${threeRows} “Chance” is how often a t this large turns up when the reader has no edge at all.`,
    ],
    rows: [
      [
        'Reader',
        'Chosen on',
        'Call score',
        'After',
        'Calls there',
        'Move the called way',
        't',
        'Judged on',
        'Days',
        'Calls',
        'Move the called way',
        't',
        'Chance',
        'Right way',
        'Over a shuffle',
        't',
        'After the opening',
        't',
      ],
      ...judged.flatMap((x) =>
        ways(x, 17, (way) => {
          const { move, swapped, both } = x.split;
          const judgedCells = (m: MoveStudy, days: number): string[] => {
            const [bps, t, hit, skill, skillT, later, laterT] = moveCells(m);
            return [
              String(days),
              count(m.calls),
              bps!,
              t!,
              tail(m.bps),
              hit!,
              skill!,
              skillT!,
              later!,
              laterT!,
            ];
          };
          if (way === 'both') {
            if (!both.move || !move || !swapped.move) return null;
            return [
              chosenOn.both,
              pair(move.first.call, swapped.move.chosen.call),
              pair(move.first.ticks, swapped.move.chosen.ticks, mins),
              '',
              '',
              '',
              judgedOn.both,
              ...judgedCells(both.move, x.dates.length),
            ];
          }
          const m = way === 'first' ? move && { chosen: move.first, judged: move.second } : swapped.move;
          if (!m) return null;
          return [
            chosenOn[way],
            String(m.chosen.call),
            mins(m.chosen.ticks),
            count(m.chosen.calls),
            plusMinus(m.chosen.bps),
            tOf(m.chosen.bps),
            judgedOn[way],
            ...judgedCells(m.judged, way === 'first' ? x.split.secondDays : x.split.firstDays),
          ];
        }),
      ),
    ],
    align: ['l', 'l', 'r', 'r', 'r', 'r', 'r', 'l', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r'],
    after: [],
  });

  out.push({
    title: 'Real days: the chosen trade, on the other half',
    before: [
      `Each reader’s chosen call score and holding time, traded on the days it was not chosen on, with its coin-flip twins beside it. ${threeRows} The two chances are for the profit against $0 and for the reader against its twins. The last two columns are the reader against its twins again with the bot deaf through the opening.`,
    ],
    rows: [
      [
        'Reader',
        'Chosen on',
        'Call score',
        'Held for',
        'Profit a day there',
        'Judged on',
        'Days',
        'Calls',
        'Profit a day',
        '± error',
        't',
        'Chance',
        'Days in profit',
        'Coin-flip twin a day',
        'Reader minus twin',
        't',
        'Chance',
        'A call costs',
        'A call is worth',
        'Reader minus twin, after the opening',
        't',
      ],
      ...judged.flatMap((x) =>
        ways(x, 20, (way) => {
          const { trade, swapped, both } = x.split;
          const judgedCells = (t: RealTrading, later: RealTrading): string[] => {
            const [profit, err, wins, twin, edge, edgeT, cost, worth] = tradeCells(t);
            const df = t.days - 1;
            return [
              String(t.days),
              count(t.calls),
              profit!,
              err!,
              tOf(t.reader),
              df > 0 ? chance(studentTail(t.reader.t, df)) : 'n/a',
              wins!,
              twin!,
              edge!,
              edgeT!,
              t.calls ? tail(t.edge) : 'n/a',
              cost!,
              worth!,
              later.calls ? gap(later.edge) : 'n/a',
              later.calls ? tOf(later.edge) : 'n/a',
            ];
          };
          if (way === 'both') {
            if (!both.trade || !both.tradeLater || !trade || !swapped.trade) return null;
            return [
              chosenOn.both,
              pair(trade.second.call, swapped.trade.judged.call),
              `${pair(trade.second.hold, swapped.trade.judged.hold)} ticks`,
              '',
              judgedOn.both,
              ...judgedCells(both.trade, both.tradeLater),
            ];
          }
          const t =
            way === 'first'
              ? trade && { chosen: trade.first, judged: trade.second, judgedLater: trade.secondLater }
              : swapped.trade;
          if (!t) return null;
          return [
            chosenOn[way],
            String(t.judged.call),
            `${t.judged.hold} ticks`,
            `${money(t.chosen.mean)} ± ${money(t.chosen.se)}`,
            judgedOn[way],
            ...judgedCells(t.judged, t.judgedLater),
          ];
        }),
      ),
    ],
    align: [
      'l',
      'l',
      'r',
      'r',
      'r',
      'l',
      'r',
      'r',
      'r',
      'r',
      'r',
      'r',
      'r',
      'r',
      'r',
      'r',
      'r',
      'r',
      'r',
      'r',
      'r',
    ],
    after: [],
  });

  out.push({
    title: 'Real days: the verdict',
    before: [realVerdictText(real)],
    rows: [],
    align: [],
    after: [],
  });
  return out;
}

/** One paragraph that says whether any reader showed an edge on the real days, how big, and how sure. */
export function realVerdictText(real: RealResult): string {
  const v = realVerdict(real);
  const n = real.dates.length;
  const where = `${n} real days (${real.dates[0]} to ${real.dates[n - 1]}; ${real.symbols.join(', ')}; ${count(real.headlines)} headlines)`;
  const short = real.readers.filter((x) => x.dates.length > 0 && x.dates.length < n);
  const cover = short.length
    ? ` ${short.map((x) => x.id).join(' and ')} had read the most recent ${[...new Set(short.map((x) => x.dates.length))].join(' and ')} of those days in full and ${short.length === 1 ? 'is' : 'are'} judged on them.`
    : '';
  if (!v.profit || !v.twin || !v.move)
    return `Real days: on ${where} no reader made enough calls to choose a setting on one half of its days and judge it on the other, so nothing can be said either way.${cover}`;

  const out: string[] = [];
  const verdict = v.found.profit
    ? `an edge was found on ${where}: ${v.profit.id} made money after costs on days its setting was not chosen on.`
    : v.found.twin || v.found.move
      ? `part of an edge was found on ${where}: ${v.found.move ? v.move.id : v.twin.id} called the direction better than chance on days its setting was not chosen on${v.openingOnly ? `, though only through calls made in the first ${mins(real.opening)} of the session` : ''}, but no reader made money after costs.`
      : `no edge was found on ${where}.`;
  out.push(`Real days: ${verdict}${cover}`);

  const setting = (t: Pick<RealTrading, 'call' | 'hold'>) => `calling at ${t.call}, holding ${t.hold} ticks`;
  const lead = (x: { trade: RealTrading; later: RealTrading }) =>
    `${gap(x.trade.edge)} a day (t ${num(x.trade.edge.t)}), which is ${gain(perCall(x.trade).worth)} a call where trading a call costs ${money(perCall(x.trade).cost)}, and ${gap(x.later.edge)} a day (t ${num(x.later.edge.t)}) when the bot hears nothing in the first ${mins(real.opening)} of the session`;
  const moved = (m: MoveStudy, wait = mins(m.ticks)) =>
    `${plusMinus(m.bps)} hundredths of a percent ${wait} after a call, over ${count(m.calls)} calls on ${m.days} days (t ${num(m.bps.t)}; the price went the called way ${share(m.hit)} of the time; ${plusMinus(m.skill)} over a shuffle of the same calls; ${plusMinus(m.later.bps)} with the first ${mins(real.opening)} of the session left out, t ${num(m.later.bps.t)})`;

  const w = v.whole;
  if (w.profit && w.twin && w.move) {
    const rows = real.readers.flatMap((x) =>
      x.trading.filter((trade) => trade.from === 0).map((trade) => ({ id: x.id, trade })),
    );
    const winners = rows.filter((x) => x.trade.reader.mean > 0).length;
    const richest = rows.slice().sort((a, b) => b.trade.reader.mean - a.trade.reader.mean)[0]!;
    out.push(
      `Over the whole sample, at the call scores fixed beforehand, ${winners === 0 ? `all ${rows.length} reader settings lost money after costs` : `${winners} of ${rows.length} reader settings made money after costs`}: the best was ${richest.id} (${setting(richest.trade)}) at ${money(richest.trade.reader.mean)} a day ± ${money(richest.trade.reader.se)}, and a bot with no desk makes $0. The largest gap over coin-flip twins on the same calls was ${w.twin.id} (${setting(w.twin.trade)}) at ${lead(w.twin)}, and the largest move in the called direction was ${w.move.id} (calling at ${w.move.study.call}): ${moved(w.move.study)}. Chance alone gives a best row that good ${chance(w.twin.adjusted)} of the time among ${w.trades} such rows and ${chance(w.move.adjusted)} of the time among ${w.moves}.`,
    );
  }

  // A reader's two halves, each judged at the setting the other chose. Both exist wherever a verdict does.
  const split = (id: string) => real.readers.find((x) => x.id === id)!.split;
  const tradeHalves = (id: string) => ({
    second: split(id).trade!.second,
    first: split(id).swapped.trade!.judged,
  });
  const moveHalves = (id: string) => ({
    second: split(id).move!.second,
    first: split(id).swapped.move!.judged,
  });
  const settings = (id: string): string => {
    const h = tradeHalves(id);
    return h.first.call === h.second.call && h.first.hold === h.second.hold
      ? setting(h.second)
      : `${setting(h.second)} on the second half of its days, ${setting(h.first)} on the first`;
  };
  const p = v.profit.trade;
  const twin = tradeHalves(v.twin.id);
  const mv = moveHalves(v.move.id);
  const calling =
    mv.first.call === mv.second.call
      ? `calling at ${mv.second.call}`
      : `calling at ${mv.second.call} on the second half of its days, ${mv.first.call} on the first`;
  const wait =
    mv.first.ticks === mv.second.ticks
      ? mins(mv.second.ticks)
      : `${mins(mv.second.ticks)} (second half) or ${mins(mv.first.ticks)} (first half)`;
  out.push(
    `Each reader’s call score and holding time were then chosen on one half of its days and judged on the other, both ways round, so that every day is judged at a setting chosen without it. Judged that way, the best profit was ${v.profit.id} (${settings(v.profit.id)}) at ${money(p.reader.mean)} a day ± ${money(p.reader.se)} over ${p.days} days (t ${num(p.reader.t)}). The largest gap over coin-flip twins was ${v.twin.id} (${settings(v.twin.id)}) at ${lead(v.twin)}; by halves it was ${gap(twin.second.edge)} a day on the second half of its days (t ${num(twin.second.edge.t)}) and ${gap(twin.first.edge)} on the first (t ${num(twin.first.edge.t)}).`,
  );
  // The largest gap is one reader's. A reader that showed nothing is part of the answer too.
  const leader = v.twin.id;
  const others = real.readers.flatMap((x) => {
    const t = x.split.both.trade;
    if (!t || x.id === leader) return [];
    const days = t.days < n ? `, ${t.days} days` : '';
    return [t.calls ? `${x.id} ${gap(t.edge)} a day (t ${num(t.edge.t)}${days})` : `${x.id} made no calls`];
  });
  if (others.length)
    out.push(
      `${others.length === 1 ? 'The other reader’s gap over its twins' : 'The other readers’ gaps over their twins'}, judged the same way: ${others.join('; ')}.`,
    );
  out.push(
    `Before any cost, the largest move in the called direction was ${v.move.id} (${calling}): ${moved(v.move.study, wait)}; by halves it was ${plusMinus(mv.second.bps)} on the second half (t ${num(mv.second.bps.t)}) and ${plusMinus(mv.first.bps)} on the first (t ${num(mv.first.bps.t)}).`,
  );
  out.push(
    `With no edge at all, chance gives results at least that good ${chance(v.profit.adjusted)}, ${chance(v.twin.adjusted)} and ${chance(v.move.adjusted)} of the time ${v.readers === 1 ? 'for the one reader judged' : `once the best of ${v.readers} readers is the one looked at`}; under ${Math.round(FOUND * 100)}% would count as found.`,
  );
  const m = v.move.study;
  const lo = m.bps.mean - 2 * m.bps.se;
  const hi = m.bps.mean + 2 * m.bps.se;
  out.push(
    v.found.profit || v.found.twin || v.found.move
      ? `That move is somewhere between about ${num(lo)} and ${num(hi)} hundredths of a percent.`
      : `That move is somewhere between about ${num(lo)} and ${num(hi)} hundredths of a percent, so these days cannot rule out a small edge inside that range; they do rule out a large one.`,
  );
  return out.join(' ');
}

/** A few sentences that say what the tables show, with the numbers in them. */
export function newsFindings(r: NewsResult): string[] {
  const out: string[] = [];
  const rung = (id: string) => r.ladder.rungs.find((x) => x.id === id);
  const none = rung('none')?.summary;
  const full = rung('newsroom')?.summary;
  const radio = r.ladder.extras.find((x) => x.a === 'newsroom' && x.b === 'silent');
  const up = (x: NewsSummary) => `${Math.round(x.winShare * x.days)} of ${x.days}`;
  if (none && full) {
    out.push(
      `On ${full.days} held-out practice days the Newsroom made ${money(full.mean)} a day (± ${money(full.se)}), in profit on ${up(full)}, worst day ${money(full.worst)}, first in the pit on ${share(full.firstShare)} of days, with ${full.forcedCloses} forced closes. The same two bots with no desk made ${money(none.mean)} a day and were in profit on ${up(none)}.`,
    );
  }
  if (radio)
    out.push(
      `The radio is worth ${money(radio.mean)} a day (± ${money(radio.se)}): with it the fund was ahead on ${share(radio.better)} of days.`,
    );
  const sens = (id: string) => r.sensitivity?.find((x) => x.id === id)?.summary;
  const lag0 = sens('lag0');
  const nolead = sens('nolead');
  if (lag0 && nolead && full) {
    out.push(
      `The profit is the lead that practice days build in. When the move starts on the tick the headline lands (lag 0) the Newsroom makes ${money(lag0.mean)} a day (± ${money(lag0.se)}, in profit on ${up(lag0)}) against ${money(full.mean)} as shipped. With no lead at all it makes ${money(nolead.mean)} a day (± ${money(nolead.se)}, in profit on ${up(nolead)}).`,
    );
  }
  if (r.llm) {
    const llm = r.llm;
    const seat = llm.echo.diffs[0];
    if (seat)
      out.push(
        `A language model’s seat costs ${money(-seat.mean)} a day before the model knows anything: the classifier’s own readings, two ticks later and at $10 a headline, make that much less than the Newsroom.`,
      );
    for (const [id, f] of Object.entries(llm.funds)) {
      const find = (a: string, b: string) => f.diffs.find((d) => d.a === a && d.b === b);
      const wire = find(f.wire.id, 'newsroom');
      const second = find(f.second.id, 'newsroom');
      const judged = find(f.second.id, 'echo/second');
      if (!wire || !second || !judged) continue;
      const w = f.wire.summary;
      const x = f.second.summary;
      let line = `${id} at the shipped call score: in the classifier’s seat ${money(w.mean)} a day (in profit on ${up(w)}), ${diff(wire)} against the Newsroom; as a second opinion ${money(x.mean)} a day (in profit on ${up(x)}), ${diff(second)} against the Newsroom and ${diff(judged)} against a second opinion that only repeats the classifier.`;
      if (f.tuned && f.tuning && (f.tuning.wire !== SHIPPED_CALL || f.tuning.second !== SHIPPED_CALL)) {
        const tw = find(f.tuned.wire.id, 'newsroom');
        const ts = find(f.tuned.second.id, 'newsroom');
        const tj = find(f.tuned.second.id, 'echo/second');
        if (tw && ts && tj)
          line += ` With call scores chosen on other days (${f.tuning.wire} and ${f.tuning.second}): in the seat ${money(f.tuned.wire.summary.mean)} a day (in profit on ${up(f.tuned.wire.summary)}), ${diff(tw)} against the Newsroom; as a second opinion ${money(f.tuned.second.summary.mean)} a day (in profit on ${up(f.tuned.second.summary)}), ${diff(ts)} against the Newsroom and ${diff(tj)} against the stand-in.`;
      }
      out.push(line);
    }
    for (const m of llm.models.filter((x) => x.answered === 0))
      out.push(
        `${m.id} gave no readings: ${Object.keys(m.errors).join('; ') || m.probeError || 'no answer'}.`,
      );
    const before = llm.before;
    if (before) {
      for (const id of Object.keys(before.funds).filter((x) => llm.funds[x])) {
        const row = (rows: readonly AccuracyRow[], kind: HeadlineKind) =>
          rows.find((x) => x.reader === id && x.kind === kind);
        const wrong = (rows: readonly AccuracyRow[]) =>
          MOVES.reduce((a, kind) => a + (row(rows, kind)?.wrong ?? 0), 0);
        // "12 (3) of 126": this run, the earlier one in brackets.
        const pair = (kind: HeadlineKind, pick: (x: AccuracyRow) => number): string => {
          const a = row(llm.accuracy, kind);
          const b = row(before.accuracy, kind);
          return a && b ? `${pick(a)} (${pick(b)}) of ${a.n}` : 'n/a';
        };
        out.push(
          `${id} under prompt version ${llm.promptVersion}, with version ${before.promptVersion} in brackets: right on ${pair('plain', (x) => x.right)} plain stories and ${pair('tricky', (x) => x.right)} tricky ones, wrong on ${wrong(llm.accuracy)} (${wrong(before.accuracy)}) stories of any kind, false calls on ${pair('loud', (x) => x.alarms)} loud headlines about nothing and on ${pair('repeat', (x) => x.alarms)} repeats.`,
        );
      }
    }
  }
  if (r.real) out.push(realVerdictText(r.real));
  return out;
}

/** The result for the terminal. */
export function newsText(r: NewsResult): string {
  const out: string[] = [];
  for (const s of sections(r)) {
    out.push(`\n== ${s.title}`);
    out.push(...s.before);
    if (s.rows.length) out.push(table(s.rows, s.align));
    out.push(...s.after);
  }
  out.push('\n== In short', ...newsFindings(r).map((f) => `- ${f}`));
  return out.join('\n');
}

/** The result as a Markdown page. */
export function newsMarkdown(r: NewsResult): string {
  const out: string[] = [
    '# News lab: does the Newsroom earn its profit?',
    '',
    `Measured ${r.created.slice(0, 10)} by \`npm run lab -- news\` in ${(r.elapsedMs / 1000).toFixed(0)} seconds. Full numbers are in news.json beside this file.`,
    '',
    `> ${r.note}`,
    '',
    '## In short',
    '',
    ...newsFindings(r).map((f) => `- ${f}`),
    '',
  ];
  for (const s of sections(r)) {
    out.push(`## ${s.title}`, '');
    for (const p of s.before) out.push(p, '');
    if (s.rows.length) out.push(mdTable(s.rows, s.align), '');
    for (const p of s.after) out.push(p, '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}
