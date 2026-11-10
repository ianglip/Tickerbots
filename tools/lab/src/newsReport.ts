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
import { mdTable, table } from './text.ts';

type Align = 'l' | 'r';

interface Section {
  title: string;
  /** Paragraphs above the table. */
  before: string[];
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

  if (r.real) {
    const real = r.real;
    const mins = (ticks: number) => `${Math.round((ticks * 5) / 60)} min`;
    out.push({
      title: 'Real days: the move after a call',
      before: [
        `${real.dates.length} recorded days (${real.dates[0]} to ${real.dates[real.dates.length - 1]}), ${real.symbols.join(', ')}: ${real.pairs} day-and-stock pairs with ${count(real.headlines)} headlines during the session. This is very little data.`,
        'When a reader calls a headline good or bad, how far did the real price then go in the called direction? In hundredths of a percent, before any trading cost. The share is how often the price went the called way. “By day” judges the same mean from daily totals, because calls on one day overlap; a value under 2 is not evidence of anything, and in a table with this many cells one or two values a little over 2 are what chance alone gives.',
      ],
      rows: [
        [
          'Reader',
          'Headlines read',
          'Calls',
          ...(real.readers[0]?.moves.flatMap((m) => [`After ${mins(m.ticks)}`, 'Right way', 'By day (t)']) ??
            []),
        ],
        ...real.readers
          .filter((x) => x.read > 0 || x.unread > 0)
          .map((x) => [
            x.id,
            `${count(x.read)}${x.unread ? ` (${x.unread} unread)` : ''}`,
            count(x.calls),
            ...x.moves.flatMap((m) => [
              m.calls ? `${num(m.meanBps)} ± ${num(m.seBps)}` : 'n/a',
              share(m.hit),
              num(m.dayT),
            ]),
          ]),
      ],
      align: ['l', 'r', 'r', ...(real.readers[0]?.moves.flatMap((): Align[] => ['r', 'r', 'r']) ?? [])],
      after: [],
    });
    out.push({
      title: 'Real days: trading the calls',
      before: [
        `A Scalper with $250,000 on the plain pit account buys a good call, sells a bad one short and gets out a set time after the last call, in a pit with the cast, for the whole session. Profit is per trading day, all ${real.symbols.length} stocks together, after fees and the desk’s bill. The twin is told the same calls at the same moments with each direction decided by a coin (mean of ${real.twins} coins): it trades as often and pays the same costs, so reader minus twin is what the reader’s directions were worth.`,
      ],
      rows: [
        [
          'Reader',
          'Held for',
          'Profit a day',
          '± error',
          'Days in profit',
          'Worst day',
          'Coin-flip twin a day',
          'Reader minus twin',
          'Fills',
          'Desk bill, all days',
        ],
        ...real.readers.flatMap((x) =>
          x.trading.map((t) => [
            x.id,
            `${t.hold} ticks`,
            money(t.reader.mean),
            money(t.reader.se),
            `${t.reader.wins} of ${real.dates.length}`,
            money(t.reader.worst),
            money(t.twin.mean),
            x.calls ? `${gain(t.edge.mean)} ± ${money(t.edge.se)} (t ${num(t.edge.t)})` : 'n/a',
            count(t.fills),
            money(t.bill),
          ]),
        ),
      ],
      align: ['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r'],
      after: [
        'With no desk the same bot never trades: nothing tells it to. That row is the baseline every reader has to beat, and it is $0.',
      ],
    });
  }
  return out;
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
  if (r.real) {
    const real = r.real;
    const traded = real.readers
      .flatMap((x) => x.trading.map((t) => ({ id: x.id, t })))
      .filter((x) => x.t.fills > 0);
    const best = traded.slice().sort((a, b) => b.t.reader.mean - a.t.reader.mean)[0];
    const edge = traded.slice().sort((a, b) => b.t.edge.t - a.t.edge.t)[0];
    if (best && edge) {
      const winners = traded.filter((x) => x.t.reader.mean > 0).length;
      out.push(
        `Real days: ${real.dates.length} days and ${count(real.headlines)} headlines, far too few to show an edge or rule one out. ${winners === 0 ? 'Every reader lost money after costs' : `${winners} of ${traded.length} reader settings made money after costs`}; the best was ${best.id} held ${best.t.hold} ticks at ${money(best.t.reader.mean)} a day (± ${money(best.t.reader.se)}), and a bot with no desk makes $0. Against a coin flip on the same calls the largest gap was ${edge.id} held ${edge.t.hold} ticks, ${diff(edge.t.edge)} a day${Math.abs(edge.t.edge.t) < 2 ? ', which is within chance' : ''}.`,
      );
    }
  }
  return out;
}

/** The result for the terminal. */
export function newsText(r: NewsResult): string {
  const out: string[] = [];
  for (const s of sections(r)) {
    out.push(`\n== ${s.title}`);
    out.push(...s.before);
    out.push(table(s.rows, s.align));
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
    out.push(mdTable(s.rows, s.align), '');
    for (const p of s.after) out.push(p, '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}
