/**
 * How good is each in-house model on game days? Run with `node packages/desk/scripts/measure.ts`.
 * Prints, per reader set-up, how many calls it made and how many were right, wrong or false alarms.
 */
import {
  COMPANIES,
  DEFAULT_WIRE,
  gradeDesk,
  type ReaderGrade,
  type ReaderSpec,
  reader,
  runDesk,
  synthWire,
} from '../src/index.ts';

const READERS: ReaderSpec[] = [
  reader({ id: 'words/headline', model: 'lexicon' }),
  reader({ id: 'words/full', model: 'lexicon', part: 'full' }),
  reader({ id: 'words/strict', model: 'lexicon', minConf: 50 }),
  reader({ id: 'bayes/headline', model: 'bayes' }),
  reader({ id: 'bayes/sure', model: 'bayes', minConf: 70 }),
  reader({ id: 'bayes/dedupe', model: 'bayes', dedupe: 80 }),
  reader({ id: 'numbers/filings', model: 'numbers', source: 'filings' }),
  reader({ id: 'words/chatter', model: 'lexicon', source: 'chatter' }),
  reader({ id: 'bayes/chatter', model: 'bayes', source: 'chatter' }),
  reader({
    id: 'words/chatter/no-hype',
    model: 'lexicon',
    source: 'chatter',
    exclude: ['!!', 'moon', 'trust', 'guaranteed'],
  }),
];

const total = new Map<string, ReaderGrade>();
const DAYS = 300;
for (let seed = 1; seed <= DAYS; seed++) {
  const company = COMPANIES[seed % COMPANIES.length]!;
  const day = synthWire({ seed, company, ticks: 900, spec: { ...DEFAULT_WIRE, reports: 1, rumours: 3 } });
  for (const r of READERS) {
    const desk = { readers: [r] };
    const run = runDesk(desk, day.items, { symbol: company.symbol, ticks: 900 });
    const g = gradeDesk(desk, day.items, run)[0]!;
    const t = total.get(r.id) ?? {
      ...g,
      calls: 0,
      right: 0,
      wrong: 0,
      falseAlarms: 0,
      missed: 0,
      leadTicksX10: 0,
      bill: 0,
    };
    t.calls += g.calls;
    t.right += g.right;
    t.wrong += g.wrong;
    t.falseAlarms += g.falseAlarms;
    t.missed += g.missed;
    t.leadTicksX10 += g.leadTicksX10 * g.right;
    t.bill += g.bill;
    total.set(r.id, t);
  }
}
const pad = (s: string | number, n: number) => String(s).padStart(n);
console.log(
  `${'reader'.padEnd(24)}${pad('calls', 7)}${pad('right', 7)}${pad('wrong', 7)}${pad('false', 7)}${pad('missed', 8)}${pad('lead', 7)}${pad('$/day', 8)}`,
);
for (const [id, t] of total) {
  const lead = t.right > 0 ? (t.leadTicksX10 / t.right / 10).toFixed(1) : '-';
  console.log(
    `${id.padEnd(24)}${pad(t.calls, 7)}${pad(t.right, 7)}${pad(t.wrong, 7)}${pad(t.falseAlarms, 7)}${pad(t.missed, 8)}${pad(lead, 7)}${pad((t.bill / 10_000 / DAYS).toFixed(0), 8)}`,
  );
}
