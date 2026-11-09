/**
 * Where the lab's price windows come from.
 *
 * A window is described by a small serialisable spec (so it can be shipped to
 * worker threads and stored in result files) and materialised into a
 * FrameSeries by `loadWindow`. Two sources:
 *
 * - SyntheticSource (now): seeded random-walk sessions whose price level,
 *   per-tick volatility and volume vary across windows, so strategies face
 *   different regimes instead of one SPY-like tape.
 * - ArchiveSource: real recorded frames (data/frames/{sip|iexsim|live}/{date}.tf1.gz)
 *   read through @tb/marketdata's archive helpers. TODO: draw windows from the
 *   library index's classes (volatility × volume, data/lib/index.json) once it exists;
 *   for now dates, symbols and start minutes are drawn uniformly.
 */
import { existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { type FrameSeries, sliceSeries, synthSeries, TICKS_PER_MINUTE, UNITS_PER_DOLLAR } from '@tb/engine';
import { ROOT } from './io.ts';
import { hash32, rng32 } from './stats.ts';

export interface SynthWindow {
  kind: 'synth';
  id: string;
  /** Seed of the price path; match seeds are derived from it. */
  seed: number;
  symbol: string;
  /** Starting price, units ($1 = 10,000). */
  price: number;
  /** Per-tick return standard deviation, ppm. */
  sigmaPpm: number;
  /** Mean consolidated shares per 5 s tick. */
  volumePerTick: number;
  ticks: number;
}

export interface ArchiveWindow {
  kind: 'archive';
  id: string;
  /** Frame source in the archive (data/frames/{source}/{date}.tf1.gz). */
  source: 'sip' | 'iexsim' | 'live';
  date: string;
  symbol: string;
  /** Session tick of the window's first frame. */
  from: number;
  ticks: number;
  /** Match seeds are derived from it. */
  seed: number;
}

export type WindowSpec = SynthWindow | ArchiveWindow;

export interface SeriesSource {
  readonly name: string;
  /** Deterministically choose `n` windows of `ticks` frames. */
  windows(n: number, ticks: number): Promise<WindowSpec[]>;
}

export interface SynthRanges {
  /** Starting price range in dollars (log-uniform). */
  priceUsd: [number, number];
  /** Per-tick sigma range in ppm (uniform). */
  sigmaPpm: [number, number];
  /** Dollar volume per tick (log-uniform); shares = dollars / price. */
  dollarsPerTick: [number, number];
  /** Clamp on shares per tick, so no window is absurdly thin or thick. */
  sharesPerTick: [number, number];
}

/**
 * Ranges chosen to cover the design's universe of ~12 liquid names: 5-second
 * consolidated volume runs from ~2k shares (JPM, META) to ~45k (NVDA), and
 * 120-500 ppm per tick is roughly 13%-54% annualised volatility.
 */
export const DEFAULT_SYNTH_RANGES: SynthRanges = {
  priceUsd: [50, 800],
  sigmaPpm: [120, 500],
  dollarsPerTick: [400_000, 8_000_000],
  sharesPerTick: [1_500, 60_000],
};

function logUniform(r: () => number, lo: number, hi: number): number {
  return Math.exp(Math.log(lo) + r() * (Math.log(hi) - Math.log(lo)));
}

export class SyntheticSource implements SeriesSource {
  readonly name = 'synth';
  readonly seed: number;
  readonly ranges: SynthRanges;

  constructor(seed = 1, ranges: SynthRanges = DEFAULT_SYNTH_RANGES) {
    this.seed = seed;
    this.ranges = ranges;
  }

  /** Window k of this source (stable: window k does not depend on how many are drawn). */
  window(k: number, ticks: number): SynthWindow {
    const seed = hash32(this.seed, k, 0x5e71e5);
    const r = rng32(seed);
    const g = this.ranges;
    const priceUsd = logUniform(r, g.priceUsd[0], g.priceUsd[1]);
    // Half-cent grid, like synthSeries' path.
    const price = Math.round((priceUsd * UNITS_PER_DOLLAR) / 50) * 50;
    const sigmaPpm = Math.round(g.sigmaPpm[0] + r() * (g.sigmaPpm[1] - g.sigmaPpm[0]));
    const dollars = logUniform(r, g.dollarsPerTick[0], g.dollarsPerTick[1]);
    const shares = Math.round(dollars / priceUsd);
    const volumePerTick = Math.max(g.sharesPerTick[0], Math.min(g.sharesPerTick[1], shares));
    return {
      kind: 'synth',
      id: `syn${this.seed}-${String(k).padStart(3, '0')}`,
      seed,
      symbol: 'SYN',
      price,
      sigmaPpm,
      volumePerTick,
      ticks,
    };
  }

  async windows(n: number, ticks: number): Promise<WindowSpec[]> {
    return Array.from({ length: n }, (_, k) => this.window(k, ticks));
  }
}

/**
 * What the lab needs from the market-data archive. fsArchiveReader implements
 * it on @tb/marketdata's archive helpers; tests can install their own.
 */
export interface ArchiveSession {
  date: string;
  /** 4,680 on regular days, 2,520 on 13:00 early closes. */
  sessionTicks: number;
  symbols: string[];
}

export interface ArchiveReader {
  /** Recorded sessions for a frame source, ascending by date. */
  sessions(source: ArchiveWindow['source']): Promise<ArchiveSession[]>;
  /** Full-session frames for one date (at least the requested symbols). */
  load(source: ArchiveWindow['source'], date: string, symbols: string[]): Promise<FrameSeries>;
}

let archiveReader: ArchiveReader | null = null;

/** Install an archive reader (tests, or a caller that already has one); null restores the default. */
export function setArchiveReader(r: ArchiveReader | null): void {
  archiveReader = r;
}

/** The two @tb/marketdata archive helpers the lab relies on. */
interface MarketdataFrames {
  framesPath(root: string, source: string, date: string, suffix?: string): string;
  readSeriesFile(path: string): FrameSeries;
}

async function marketdata(): Promise<MarketdataFrames> {
  // A computed specifier keeps @tb/marketdata (built in parallel) out of the lab's
  // typecheck and out of memory unless an archive window is actually used.
  const spec = '@tb/marketdata';
  const md = (await import(spec)) as Partial<MarketdataFrames>;
  if (typeof md.framesPath !== 'function' || typeof md.readSeriesFile !== 'function') {
    throw new Error(
      '@tb/marketdata no longer exports framesPath/readSeriesFile; update tools/lab/src/series.ts',
    );
  }
  return md as MarketdataFrames;
}

/** Archive root: TB_DATA_DIR, else <repo>/data (the same rule as @tb/marketdata's loadEnv). */
export function dataRoot(): string {
  return process.env.TB_DATA_DIR ?? resolve(ROOT, 'data');
}

const DATE_FILE = /^(\d{4}-\d{2}-\d{2})\.tf1\.gz$/;

/**
 * Reads whole-day frame files, data/frames/{source}/{date}.tf1.gz, through
 * @tb/marketdata's archive helpers. Keeps only a few decoded days in memory
 * (a 12-symbol day is ~5 MB of columns, and every worker has its own reader).
 */
export async function fsArchiveReader(root = dataRoot(), keepDays = 6): Promise<ArchiveReader> {
  const md = await marketdata();
  const days = new Map<string, FrameSeries>();
  const meta = new Map<string, ArchiveSession[]>();
  const day = (source: string, date: string): FrameSeries => {
    const key = `${source}/${date}`;
    let s = days.get(key);
    if (s) {
      days.delete(key);
    } else {
      s = md.readSeriesFile(md.framesPath(root, source, date));
      if (days.size >= keepDays) days.delete(days.keys().next().value!);
    }
    days.set(key, s);
    return s;
  };
  return {
    async sessions(source) {
      const hit = meta.get(source);
      if (hit) return hit;
      const dir = dirname(md.framesPath(root, source, '0000-00-00'));
      const dates = existsSync(dir)
        ? readdirSync(dir)
            .map((f) => DATE_FILE.exec(f)?.[1])
            .filter((d): d is string => d !== undefined)
            .sort()
        : [];
      const out = dates.map((date) => {
        const s = md.readSeriesFile(md.framesPath(root, source, date));
        return { date, sessionTicks: s.sessionTicks, symbols: s.symbols };
      });
      meta.set(source, out);
      return out;
    },
    async load(source, date) {
      return day(source, date);
    },
  };
}

async function defaultArchiveReader(): Promise<ArchiveReader> {
  archiveReader ??= await fsArchiveReader();
  return archiveReader;
}

/** Real windows from recorded sessions, chosen deterministically from a seed. */
export class ArchiveSource implements SeriesSource {
  readonly name = 'archive';
  readonly frameSource: ArchiveWindow['source'];
  readonly seed: number;
  readonly symbols: string[] | null;

  constructor(opts: { source?: ArchiveWindow['source']; seed?: number; symbols?: string[] } = {}) {
    this.frameSource = opts.source ?? 'sip';
    this.seed = opts.seed ?? 1;
    this.symbols = opts.symbols ?? null;
  }

  async windows(n: number, ticks: number): Promise<WindowSpec[]> {
    const reader = await defaultArchiveReader();
    const sessions = await reader.sessions(this.frameSource);
    if (!sessions.length) {
      throw new Error(
        `archive: no ${this.frameSource} frames under ${dataRoot()}/frames/${this.frameSource}/ (build them with npm run data)`,
      );
    }
    const out: WindowSpec[] = [];
    for (let k = 0; k < n; k++) {
      const seed = hash32(this.seed, k, 0xa2c);
      const r = rng32(seed);
      const s = sessions[Math.floor(r() * sessions.length)]!;
      const want = this.symbols;
      const syms = want ? s.symbols.filter((x) => want.includes(x)) : s.symbols;
      if (!syms.length) throw new Error(`archive: ${s.date} has none of ${want?.join(',')}`);
      const symbol = syms[Math.floor(r() * syms.length)]!;
      const len = Math.min(ticks, s.sessionTicks);
      // Start on a minute boundary anywhere in the session.
      const span = Math.floor((s.sessionTicks - len) / TICKS_PER_MINUTE);
      const from = Math.floor(r() * (span + 1)) * TICKS_PER_MINUTE;
      out.push({
        kind: 'archive',
        id: `${this.frameSource}:${s.date}:${symbol}:${from}`,
        source: this.frameSource,
        date: s.date,
        symbol,
        from,
        ticks: len,
        seed,
      });
    }
    return out;
  }
}

const cache = new Map<string, FrameSeries>();

/** Materialise a window. Cached per process (each worker keeps its own cache). */
export async function loadWindow(spec: WindowSpec): Promise<FrameSeries> {
  const key = spec.kind === 'synth' ? `${spec.id}:${spec.seed}:${spec.ticks}` : `${spec.id}:${spec.ticks}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let series: FrameSeries;
  if (spec.kind === 'synth') {
    series = synthSeries({
      seed: spec.seed,
      ticks: spec.ticks,
      symbols: [
        {
          symbol: spec.symbol,
          price: spec.price,
          volumePerTick: spec.volumePerTick,
          sigmaPpm: spec.sigmaPpm,
        },
      ],
    });
  } else {
    const reader = await defaultArchiveReader();
    const day = await reader.load(spec.source, spec.date, [spec.symbol]);
    const col = day.symbols.indexOf(spec.symbol);
    if (col < 0) throw new Error(`archive: ${spec.date} has no ${spec.symbol}`);
    // Keep only the window's symbol: the cache then holds kilobytes, not whole days.
    series = sliceSeries({ ...day, symbols: [spec.symbol], cols: [day.cols[col]!] }, spec.from, spec.ticks);
  }
  if (cache.size >= 512) cache.clear();
  cache.set(key, series);
  return series;
}

export function makeSource(name: string, seed: number): SeriesSource {
  if (name === 'synth') return new SyntheticSource(seed);
  if (name === 'archive' || name === 'sip' || name === 'iexsim') {
    return new ArchiveSource({ seed, source: name === 'archive' ? 'sip' : name });
  }
  throw new Error(`unknown source "${name}" (synth | archive | sip | iexsim)`);
}

/** One-line description of a window for tables. */
export function describeWindow(w: WindowSpec): string {
  if (w.kind === 'synth') {
    const px = (w.price / UNITS_PER_DOLLAR).toFixed(2);
    return `${w.id} $${px} σ=${w.sigmaPpm}ppm vol=${w.volumePerTick}/tick`;
  }
  return w.id;
}
