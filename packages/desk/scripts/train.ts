/**
 * Train the house classifier and write `src/weights.ts`.
 *
 *   node packages/desk/scripts/train.ts
 *
 * It learns from thousands of generated wire days that use only the phrases not marked "fresh", so game
 * days still hold wording it has never seen. The output is integers (log-odds in thousandths of a nat),
 * which is what lets the model run inside the deterministic part of the game.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COMPANIES } from '../src/templates.ts';
import { bayesFeatures } from '../src/text.ts';
import { DEFAULT_WIRE, synthWire, type WireSpec } from '../src/wire.ts';

const SEEDS = 500;
const ALPHA = 0.5;
/**
 * Keep every feature seen this often, even one that tells the classes apart badly: a word missing from
 * the table then means "training never met it", which is when the classifier falls back on the word lists.
 */
const MIN_COUNT = 6;
/** No single word or pair may count for more than this many nats, however lopsided training made it. */
const MAX_NATS = 2;

const spec: WireSpec = {
  ...DEFAULT_WIRE,
  stories: 6,
  trickyPct: 40,
  reports: 2,
  noise: 5,
  others: 0,
  rumours: 0,
  repeatPct: 30,
  fresh: false,
};

const counts = new Map<string, [number, number, number]>();
const totals: [number, number, number] = [0, 0, 0];
const docs: [number, number, number] = [0, 0, 0];
for (let seed = 1; seed <= SEEDS; seed++) {
  for (const [c, company] of COMPANIES.entries()) {
    const day = synthWire({ seed: 900_000 + seed * 16 + c, company, ticks: 900, spec });
    for (const item of day.items) {
      if (item.source !== 'wire') continue;
      const cls = item.truth!.dir > 0 ? 0 : item.truth!.dir < 0 ? 1 : 2;
      docs[cls] += 1;
      for (const f of bayesFeatures(item.headline)) {
        let row = counts.get(f);
        if (!row) {
          row = [0, 0, 0];
          counts.set(f, row);
        }
        row[cls] += 1;
        totals[cls] += 1;
      }
    }
  }
}

const vocab = counts.size;
const n = docs[0] + docs[1] + docs[2];
const prior = docs.map((d) => Math.round(1_000 * Math.log(d / n)));
const feats: [string, number[]][] = [];
for (const [f, row] of counts) {
  if (row[0] + row[1] + row[2] < MIN_COUNT) continue;
  const w = row.map((k, c) => Math.log((k + ALPHA) / (totals[c]! + ALPHA * vocab)));
  // Only differences between classes matter, so store each row relative to its largest entry.
  const top = Math.max(...w);
  feats.push([f, w.map((x) => Math.round(1_000 * Math.max(-MAX_NATS, x - top)))]);
}
feats.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

const STEPS = 8;
const RANGE = 8;
const exp: number[] = [];
for (let i = -RANGE * STEPS; i <= RANGE * STEPS; i++) exp.push(Math.round(Math.exp(i / STEPS) * 1_024));

const lines = [
  '/**',
  ' * The house classifier, as numbers. Written by `node packages/desk/scripts/train.ts`; do not edit by hand.',
  ` * Trained on ${n} generated headlines (${docs[0]} up, ${docs[1]} down, ${docs[2]} nothing), ${feats.length} features kept of ${vocab}.`,
  ' */',
  '',
  '/** e^(i / EXP_STEPS_PER_NAT) in Q10, for i from -64 to 64. */',
  `export const EXP_STEPS_PER_NAT = ${STEPS};`,
  '// biome-ignore format: generated table',
  `export const EXP_Q10: readonly number[] = [${exp.join(', ')}];`,
  '',
  'export interface BayesWeights {',
  '  /** Log prior of up, down and nothing, in thousandths of a nat. */',
  '  prior: readonly [number, number, number];',
  '  /** Log likelihood of each feature under up, down and nothing, relative to the largest of the three. */',
  '  feats: Readonly<Record<string, readonly [number, number, number]>>;',
  '}',
  '',
  '// biome-ignore format: generated table',
  'export const BAYES: BayesWeights = {',
  `  prior: [${prior.join(', ')}],`,
  '  feats: {',
  ...feats.map(([f, w]) => `    ${JSON.stringify(f)}: [${w.join(', ')}],`),
  '  },',
  '};',
  '',
];
const out = fileURLToPath(new URL('../src/weights.ts', import.meta.url));
writeFileSync(out, lines.join('\n'));
console.log(`wrote ${out}: ${feats.length} features from ${n} headlines`);
