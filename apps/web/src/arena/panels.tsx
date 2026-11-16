/**
 * The pit's panels, shared by the replay (Arena) and the live screen: the floor
 * (the battle lanes between two HUD strips), the price chart, the depth ladder,
 * the tape, the scrubber and the standings race. Every panel reads one RunView at
 * one tick.
 */
import { ACCOUNT_BY_ID, coinPrice, LEVEL_BY_ID } from '@tb/content';
import { ARB, CLOSER, FillKind, RETAIL, STREET } from '@tb/engine';
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { GLOSSARY, type TermKey } from '../analyst/glossary.ts';
import type { RunView } from '../sim/types.ts';
import { useStore } from '../store.ts';
import { Spark } from '../ui/charts.tsx';
import { dollars, plural, signedDollars } from '../ui/format.ts';
import { type Coin, coinOf, marketWords, priceText, sizeText } from '../ui/market.ts';
import { Term } from '../ui/Term.tsx';
import { InfoDot, Tip, type TipInfo } from '../ui/Tip.tsx';
import { Battle } from './Battle.tsx';

/** Engine money units per dollar. */
const UNITS = 10_000;
const FLATTEN = FillKind.FLATTEN;

/** A price as the pit shows it: dollars and cents a share, or the price of one coin on a coin level. */
export const px = (units: number, coin: Coin = null) => priceText(coin, units);

/** The coin a run's level trades, or null on a stock level and on the live screen. */
export function coinOfRun(run: RunView): Coin {
  return coinOf(LEVEL_BY_ID.get(run.levelId));
}

/** A card said in the market's words: on a coin level shares are coins, and no closing bell rings. */
export function said(info: TipInfo, coin: Coin): TipInfo {
  if (!coin) return info;
  const w = (text: string | undefined) => (text === undefined ? text : marketWords(text, coin));
  return {
    ...info,
    title: marketWords(info.title, coin),
    what: marketWords(info.what, coin),
    also: w(info.also),
    why: w(info.why),
    try: w(info.try),
  };
}

/** Cards a coin level needs in other words than a stock's. */
const COIN_CARDS: Partial<Record<TermKey, TipInfo>> = {
  real: {
    title: 'Real price',
    what: 'The price of one coin that your pit is pinned to, on a market modelled on a real session. No bot can move it.',
    why: GLOSSARY.real.why,
  },
  fees: {
    title: 'Fees',
    what: 'Taking costs 0.03% of the trade’s value. An order that waits and is filled pays nothing. What is still open at the end of the session is closed at the Street’s price for the same fee.',
  },
};

/** A term's card on the run's market. */
export function termCard(k: TermKey, coin: Coin): TipInfo {
  return (coin && COIN_CARDS[k]) || said(GLOSSARY[k], coin);
}

/** A trading term with its card, said in the words of the run's market (ui/Term.tsx on a stock level). */
export function MarketTerm({ k, coin, children }: { k: TermKey; coin: Coin; children?: ReactNode }) {
  if (!coin) return <Term k={k}>{children}</Term>;
  const info = termCard(k, coin);
  return (
    <Tip info={info}>
      <button type="button" className="term">
        {children ?? info.title}
      </button>
    </Tip>
  );
}

/** The run's funding matters to the player: a coin level, and one of the fund's bots on a perpetual. */
export function fundingShown(run: RunView): boolean {
  return !!run.coin && run.bots.some((b) => b.account === 'perp');
}

/** The run's session has a wave of forced closes in it. */
export function wavesIn(run: RunView): boolean {
  return !!run.coin?.forced.some((v) => v !== 0);
}

/** A wave of forced closes: the ticks on which other traders were closed by force, all one way. */
export interface Wave {
  start: number;
  /** Its last tick. */
  end: number;
  /** 1: forced buying (shorts closed). −1: forced selling (longs closed). */
  side: 1 | -1;
}

const waveCache = new WeakMap<RunView, Wave[]>();

/** The run's waves of forced closes, in order. A pause of a tick or more between them makes two. */
export function wavesOf(run: RunView): Wave[] {
  const hit = waveCache.get(run);
  if (hit) return hit;
  const out: Wave[] = [];
  (run.coin?.forced ?? []).forEach((v, k) => {
    if (v === 0) return;
    const side = v > 0 ? 1 : -1;
    const last = out[out.length - 1];
    if (last && last.side === side && last.end === k - 1) last.end = k;
    else out.push({ start: k, end: k, side });
  });
  waveCache.set(run, out);
  return out;
}

/** What a wave is called on the screen. */
export const waveName = (w: Wave) => (w.side < 0 ? 'Forced selling' : 'Forced buying');

/** Two labels of waves on the chart keep at least this far apart: a later one goes without. */
const WAVE_LABEL_PX = 110;

/**
 * What the screens say beside a number a bot earned from funding or from what came back after a wave of
 * forced closes (CRYPTO.md: say what the practice days are): a sentence, and a few words for a panel's
 * head. Null where the run has neither.
 */
export function practiceWords(run: RunView): { long: string; short: string } | null {
  const funding = fundingShown(run);
  const waves = wavesIn(run);
  if (!funding && !waves) return null;
  const rules = [
    funding ? 'the funding rate follows the day’s script' : '',
    waves ? 'a wave of forced closes gives back about half its move' : '',
  ].filter(Boolean);
  return {
    long: `On practice days ${rules.join(' and ')}. A real market makes no such promise.`,
    short:
      funding && waves
        ? 'Practice day: funding and waves follow a script'
        : funding
          ? 'Practice day: funding follows a script'
          : 'Practice day: a wave gives back about half',
  };
}

/** The funding rate at tick t, who pays whom, and the ticks to the next payment (0 on the tick of one). */
export function fundingAt(run: RunView, t: number): { pct: string; who: string; left: number } {
  const ppm = run.coin?.funding[t] ?? 0;
  const every = run.coin?.fundingEvery ?? 0;
  return {
    pct: `${(Math.abs(ppm) / 10_000).toFixed(2)}%`,
    who: ppm > 0 ? 'longs pay shorts' : ppm < 0 ? 'shorts pay longs' : 'nobody pays',
    left: every > 0 ? every - 1 - (t % every) : -1,
  };
}

/** A position with its sign: "+481 sh" on a stock, "+2.50 BTC" on a coin. */
export function heldText(coin: Coin, pos: number): string {
  const sign = pos > 0 ? '+' : '−';
  return coin
    ? `${sign}${sizeText(coin, Math.abs(pos))} ${coin.coin}`
    : `${sign}${Math.abs(pos).toLocaleString('en-US')} sh`;
}

/** Session time of tick i (one tick = 5 s): m:ss, or h:mm:ss past the hour. */
export const clock = (i: number) => {
  const s = Math.max(0, i) * 5;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

export const ordinal = (n: number) => {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
};

/** A resting order of `maker` was hit after the real price had moved past it. */
function isPickOff(f: RunView['fills'][number], maker: number): boolean {
  return f.maker === maker && f.taker !== RETAIL && f.kind !== FLATTEN && -f.side * (f.r - f.px) < 0;
}

/** Ticks where the player traded, for jump-to-fill. */
export function playerFillTicks(run: RunView): number[] {
  const out: number[] = [];
  for (const f of run.fills) {
    if (f.kind === FLATTEN) continue;
    if ((f.taker === run.player || f.maker === run.player) && out[out.length - 1] !== f.i) out.push(f.i);
  }
  return out;
}

/** Ticks worth slowing down for: the player was picked off, or sniped someone. */
export function dramaTicks(run: RunView): Set<number> {
  const out = new Set<number>();
  for (const f of run.fills) {
    if (f.kind === FLATTEN) continue;
    if (isPickOff(f, run.player)) out.add(f.i);
    if (f.taker === run.player && f.side * (f.r - f.px) > 0) out.add(f.i);
  }
  return out;
}

/* ── Derived series (computed once per run, and again as a live run grows) ── */

export interface FundLine {
  fund: number;
  name: string;
  badge: string;
  jacket: string;
  you: boolean;
  /** A comparison run, not a fund in this pit. */
  pace?: boolean;
  /** P&L per tick, in dollars. */
  pnl: Float64Array;
}

export interface RunSeries {
  ticks: number;
  fillCount: number;
  funds: FundLine[];
  you: FundLine;
  /** The run being raced, when there is one. */
  pace: FundLine | null;
  /** Lowest and highest P&L seen up to each tick: the race bars' scale. */
  lo: Float64Array;
  hi: Float64Array;
  /** The player's fills, pick-offs and dollars lost to pick-offs, cumulative per tick. */
  fills: Int32Array;
  pickedOff: Int32Array;
  lost: Float64Array;
  /** Times the player's position was closed by force, cumulative per tick. */
  forced: Int32Array;
  /** Largest position the player held, either way, in shares. */
  maxPos: number;
}

/** The pace line's lane id: no fund has it, so no trade ever lands on that lane. */
const PACE_FUND = -2;
const PACE_INK = '#7c9d99';
const PACE_TEXT = {
  last: { name: 'Last run', badge: 'LAST', against: 'your last run', note: 'Your last run' },
  starter: { name: 'Starter bot', badge: 'BASE', against: 'the starter bot', note: 'The starter bot' },
} as const;

const seriesCache = new WeakMap<RunView, RunSeries>();

export function runSeries(run: RunView): RunSeries {
  const hit = seriesCache.get(run);
  if (hit && hit.ticks === run.ticks && hit.fillCount === run.fills.length) return hit;
  const n = run.ticks;
  const byFund = new Map<number, FundLine>();
  // Only the player's own fund is "You". Another player's fund (a guest, in a ranked match) keeps its
  // player's name, as a house rival keeps its own.
  const mine = run.units[run.player]?.fund ?? 0;
  for (const u of run.units) {
    let f = byFund.get(u.fund);
    if (!f) {
      const own = !u.npc && u.fund === mine;
      const guest = !u.npc && !own;
      f = {
        fund: u.fund,
        // A session shown under somebody else's name (the main menu's pit) calls its fund by that name.
        name: own
          ? (run.owner ?? 'You')
          : guest
            ? (run.results.find((r) => r.id === u.fund)?.name ?? u.name)
            : u.name,
        badge: own && !run.owner ? 'YOU' : u.badge,
        jacket: u.jacket,
        you: own,
        pnl: new Float64Array(n),
      };
      byFund.set(u.fund, f);
    }
    const eq = run.equity[u.id] ?? [];
    const cap = run.capital[u.id] ?? 0;
    for (let t = 0; t < n; t++) f.pnl[t] += ((eq[t] ?? cap) - cap) / UNITS;
  }
  const funds = [...byFund.values()];
  const you = byFund.get(run.units[run.player]?.fund ?? 0) ?? funds[0]!;
  const pace: FundLine | null = run.pace
    ? {
        fund: PACE_FUND,
        name: PACE_TEXT[run.pace.kind].name,
        badge: PACE_TEXT[run.pace.kind].badge,
        jacket: PACE_INK,
        you: false,
        pace: true,
        pnl: run.pace.pnl,
      }
    : null;
  const lo = new Float64Array(n);
  const hi = new Float64Array(n);
  let l = 0;
  let h = 0;
  for (let t = 0; t < n; t++) {
    for (const f of pace ? [...funds, pace] : funds) {
      l = Math.min(l, f.pnl[t]!);
      h = Math.max(h, f.pnl[t]!);
    }
    lo[t] = l;
    hi[t] = h;
  }
  const fills = new Int32Array(n);
  const pickedOff = new Int32Array(n);
  const lost = new Float64Array(n);
  const forced = new Int32Array(n);
  let cf = 0;
  let cp = 0;
  let cl = 0;
  let cx = 0;
  let j = 0;
  for (let t = 0; t < n; t++) {
    const end = run.fillStart[t + 1] ?? run.fills.length;
    for (; j < end; j++) {
      const f = run.fills[j]!;
      if (f.kind === FLATTEN) continue;
      if (f.kind === FillKind.LIQUIDATE && f.taker === run.player) cx += 1;
      if (f.taker === run.player || f.maker === run.player) cf += 1;
      if (isPickOff(f, run.player)) {
        cp += 1;
        cl += (f.qty * Math.abs(f.r - f.px)) / UNITS;
      }
    }
    fills[t] = cf;
    pickedOff[t] = cp;
    lost[t] = cl;
    forced[t] = cx;
  }
  let maxPos = 0;
  for (const p of run.pos[run.player] ?? []) maxPos = Math.max(maxPos, Math.abs(p));
  const s: RunSeries = {
    ticks: n,
    fillCount: run.fills.length,
    funds,
    you,
    pace,
    lo,
    hi,
    fills,
    pickedOff,
    lost,
    forced,
    maxPos,
  };
  seriesCache.set(run, s);
  return s;
}

/** The level's inventory star limit, when it has one. */
function inventoryLimit(run: RunView): number | null {
  const star = LEVEL_BY_ID.get(run.levelId)?.stars.find((s) => s.kind === 'inventoryWithin');
  return star ? star.value : null;
}

/* ── Floor and HUD ─────────────────────────────────────────── */

const TIPS = {
  pnl: {
    title: 'Your P&L now',
    what: 'What your fund has made or lost so far, counting the shares you hold at the real price right now.',
    why: 'At the closing bell this becomes your result. Your score is this P&L minus the risk charge.',
  },
  rank: {
    title: 'Rank',
    what: 'Where your fund stands against every fund in this pit right now, by P&L.',
    why: 'Every fund trades the same real prices, so the race is about who trades them better.',
  },
  pace: {
    title: 'The run you are racing',
    what: 'How far ahead or behind you are right now, against another run on this same market: your last one, or the starter bot the first time.',
    why: 'Same prices, same crowd. The gap is what your edit changed.',
  },
  fills: {
    title: 'Fills',
    what: 'Trades your bot has made so far: orders it took, plus its waiting orders that someone else filled.',
    why: 'Every fill either earns the spread or pays it.',
  },
} satisfies Record<string, TipInfo>;

function useHud(run: RunView, tick: number) {
  const s = runSeries(run);
  const t = Math.min(tick, s.ticks - 1);
  const pnl = s.you.pnl[t] ?? 0;
  const rank = 1 + s.funds.filter((f) => (f.pnl[t] ?? 0) > pnl).length;
  const ahead = s.pace ? pnl - (s.pace.pnl[t] ?? 0) : null;
  const pos = run.pos[run.player]?.[t] ?? 0;
  const limit = inventoryLimit(run);
  const fills = s.fills[t] ?? 0;
  const picked = s.pickedOff[t] ?? 0;
  const lost = s.lost[t] ?? 0;
  // Borrowing: the position against the bot's own money, on an account that lends.
  const botAt = run.bots.findIndex((b) => b.unit === run.player);
  const bot = run.bots[botAt];
  const account = ACCOUNT_BY_ID.get(bot?.account ?? 'classic');
  const equity = run.equity[run.player]?.[t] ?? 0;
  const leverage = equity > 0 ? (Math.abs(pos) * (run.r[t] ?? 0)) / equity : 0;
  // A perpetual's own settings, and how far the price may move against its position before it is
  // closed by force (null while there is nothing that could be).
  const perp = bot?.account === 'perp' ? { leverage: bot.leverage, margin: bot.margin } : null;
  const roomBps = run.coin?.room[botAt]?.[t] ?? 10_000;
  const room = pos !== 0 && roomBps < 10_000 ? roomBps : null;
  const forced = s.forced[t] ?? 0;
  const whole = Math.round(pnl);
  const tone = whole > 0 ? 'up' : whole < 0 ? 'down' : '';
  const scale = Math.max(1, s.maxPos, limit ? limit * 1.25 : 0);
  const fill = Math.min(50, (50 * Math.abs(pos)) / scale);
  const over = limit !== null && Math.abs(pos) > limit;
  const live = run.levelId === 'live';
  const coin = coinOfRun(run);
  const posTip: TipInfo = {
    ...said(GLOSSARY.position, coin),
    try: limit
      ? `This level’s second star needs you inside ±${coin ? `${sizeText(coin, limit)} ${coin.coin}` : `${limit.toLocaleString('en-US')} shares`}: the ticks on the bar.`
      : 'If the bar sits pinned to one side, your bot is betting on direction. Close part of it.',
  };
  return {
    s,
    t,
    pnl,
    rank,
    ahead,
    pos,
    limit,
    fills,
    picked,
    lost,
    account,
    leverage,
    forced,
    tone,
    scale,
    fill,
    over,
    live,
    coin,
    posTip,
    perp,
    room,
  };
}

function HudTop({ run, tick }: { run: RunView; tick: number }) {
  const { s, t, pnl, rank, ahead, tone, live, coin } = useHud(run, tick);
  return (
    <div className="hud-top">
      <Tip info={said(TIPS.pnl, coin)}>
        <button type="button" className="hud-stat hud-you">
          <span className="hud-label">{run.owner ? `${run.owner}’s` : 'Your'} P&amp;L</span>
          <span className={`hud-pnl num ${tone}`}>{signedDollars(pnl)}</span>
        </button>
      </Tip>
      {s.funds.length > 1 ? (
        <Tip info={TIPS.rank}>
          <button type="button" className="hud-stat hud-rank">
            <span className="hud-label">Rank</span>
            <span className="hud-mid num" key={rank}>
              {ordinal(rank)}
              <span className="hud-of"> of {s.funds.length}</span>
            </span>
          </button>
        </Tip>
      ) : (
        s.pace &&
        ahead !== null && (
          <Tip info={TIPS.pace}>
            <button type="button" className="hud-stat hud-pace">
              <span className="hud-label">Against {PACE_TEXT[run.pace?.kind ?? 'last'].against}</span>
              <span className={`hud-mid num${ahead > 0.5 ? ' up' : ahead < -0.5 ? ' down' : ''}`}>
                {signedDollars(ahead)}
              </span>
            </button>
          </Tip>
        )
      )}
      {fundingShown(run) && <FundingStat run={run} t={t} />}
      <Tip
        info={{
          title: live ? `${run.symbol}, live` : `${run.symbol} practice market`,
          what: `${live ? 'Trading on' : 'Modelled on'} ${run.modelledOn}.`,
          why: GLOSSARY.real.why,
        }}
      >
        <button type="button" className="hud-stat hud-market">
          <span className="hud-label">
            {run.symbol} {live ? 'live' : 'practice'}
          </span>
          <span className="hud-price num">{px(run.r[t] ?? 0, coin)}</span>
        </button>
      </Tip>
    </div>
  );
}

/** The funding rate now, who pays it, and when the next payment is made. */
function FundingStat({ run, t }: { run: RunView; t: number }) {
  const { pct, who, left } = fundingAt(run, t);
  const when = left === 0 ? 'paid this tick' : `in ${plural(left, 'tick')}`;
  return (
    <Tip
      info={{
        ...GLOSSARY.funding,
        also: `Now ${pct} of the position at each payment, ${who}. The next payment is ${left === 0 ? 'this tick' : `in ${plural(left, 'tick')}`}.`,
      }}
    >
      <button type="button" className="hud-stat hud-funding">
        <span className="hud-label">Funding {when}</span>
        <span className="hud-mid num">{pct}</span>
        <span className="hud-sub">{who}</span>
      </button>
    </Tip>
  );
}

/** Room under this share of the price is shown in the warning colour. */
const ROOM_WARN_BPS = 100;

/** A perpetual's leverage now, its setting and margin mode, and the room left before a forced close. */
function PerpLeverage({
  leverage,
  allowed,
  margin,
  room,
  forced,
}: {
  leverage: number;
  allowed: number;
  margin: string | undefined;
  room: number | null;
  forced: number;
}) {
  const roomPct = room === null ? '' : `${(room / 100).toFixed(1)}%`;
  const setting = `${allowed}× allowed${margin ? `, ${margin}` : ''}`;
  const info: TipInfo = {
    ...(forced > 0 ? GLOSSARY.forcedClose : GLOSSARY.leverageSetting),
    also: `Set to ${allowed}×${margin ? ` on ${margin} margin` : ''}. ${
      room === null
        ? 'With no position, nothing can be closed by force.'
        : `The price can move ${roomPct} against the position before it is closed by force.`
    }`,
  };
  return (
    <Tip info={info}>
      <button
        type="button"
        className={`hud-stat hud-count hud-perp${forced > 0 ? ' hurt' : ''}${room !== null && room < ROOM_WARN_BPS ? ' tight' : ''}`}
      >
        <span className="hud-label">Leverage</span>
        <span className="hud-mid num">
          {leverage.toFixed(1)}×{room !== null && <span className="hud-of hud-room"> room {roomPct}</span>}
        </span>
        <span className="hud-sub">
          {forced > 0 ? `${plural(forced, 'forced close')}, ${setting}` : `of ${setting}`}
        </span>
      </button>
    </Tip>
  );
}

function HudBottom({ run, tick }: { run: RunView; tick: number }) {
  const {
    pos,
    limit,
    fills,
    picked,
    lost,
    account,
    leverage,
    forced,
    scale,
    fill,
    over,
    posTip,
    coin,
    perp,
    room,
  } = useHud(run, tick);
  const lends = !!account && account.leverageX100 > 100;
  return (
    <div className="hud-bottom">
      <Tip info={posTip}>
        <button type="button" className="hud-stat hud-pos">
          <span className="hud-row">
            <span className="hud-label">Position</span>
            <span className={`hud-posval${over ? ' over' : ''}`}>
              {pos === 0 ? 'Flat' : `${heldText(coin, pos)} ${pos > 0 ? 'long' : 'short'}`}
            </span>
          </span>
          <span className="gauge" aria-hidden="true">
            <span className="gauge-zero" />
            {limit !== null && (
              <>
                <span className="gauge-limit" style={{ left: `${50 - (50 * limit) / scale}%` }} />
                <span className="gauge-limit" style={{ left: `${50 + (50 * limit) / scale}%` }} />
              </>
            )}
            <span
              className={`gauge-fill ${pos >= 0 ? 'up' : 'down'}`}
              style={{ left: pos >= 0 ? '50%' : `${50 - fill}%`, width: `${fill}%` }}
            />
          </span>
          <span className="gauge-ends" aria-hidden="true">
            <span>Short</span>
            <span>Long</span>
          </span>
        </button>
      </Tip>
      <div className="hud-counts">
        {lends && perp && (
          <PerpLeverage
            leverage={leverage}
            allowed={perp.leverage ?? account.leverageX100 / 100}
            margin={perp.margin}
            room={room}
            forced={forced}
          />
        )}
        {lends && !perp && (
          <Tip info={forced > 0 ? GLOSSARY.forcedClose : GLOSSARY.leverage}>
            <button type="button" className={`hud-stat hud-count${forced > 0 ? ' hurt' : ''}`}>
              <span className="hud-label">Leverage</span>
              <span className="hud-mid num">{leverage.toFixed(1)}×</span>
              <span className="hud-sub">
                {forced > 0 ? plural(forced, 'forced close') : `of ${account.leverageX100 / 100}× allowed`}
              </span>
            </button>
          </Tip>
        )}
        <Tip info={TIPS.fills}>
          <button type="button" className="hud-stat hud-count">
            <span className="hud-label">Fills</span>
            <span className="hud-mid num">{fills.toLocaleString('en-US')}</span>
          </button>
        </Tip>
        <Tip info={GLOSSARY.pickedOff}>
          <button type="button" className={`hud-stat hud-count${picked > 0 ? ' hurt' : ''}`}>
            <span className="hud-label">Picked off</span>
            <span className="hud-mid num" key={picked}>
              {picked.toLocaleString('en-US')}
            </span>
            <span className="hud-sub">{picked > 0 ? `${dollars(lost)} lost` : 'never'}</span>
          </button>
        </Tip>
      </div>
    </div>
  );
}

export function Floor({
  run,
  tick,
  note,
}: {
  run: RunView;
  tick: number;
  /** A line over the lanes that says what kind of run this is, when it is not an ordinary one. */
  note?: string;
}) {
  const s = runSeries(run);
  // You first, then the rivals in fund order, then the run you are racing: lanes stay put,
  // so strikes are easy to follow.
  const lanes = useMemo(
    () => [s.you, ...s.funds.filter((f) => f !== s.you), ...(s.pace ? [s.pace] : [])],
    [s],
  );
  return (
    <div className="floor" data-note={note ? '' : undefined}>
      <HudTop run={run} tick={tick} />
      {note && <p className="floor-note">{note}</p>}
      <Battle run={run} tick={tick} lanes={lanes} />
      <HudBottom run={run} tick={tick} />
    </div>
  );
}

/* ── Price chart ───────────────────────────────────────────── */

interface Ink {
  ink: string;
  muted: string;
  faint: string;
  rule: string;
  rule2: string;
  up: string;
  down: string;
  you: string;
  black: string;
}

let inkCache: Ink | null = null;
function ink(): Ink {
  if (inkCache) return inkCache;
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  inkCache = {
    ink: v('--ink', '#eef6f2'),
    muted: v('--muted', '#a3bdb9'),
    faint: v('--faint', '#7c9d99'),
    rule: v('--rule', '#17383a'),
    rule2: v('--rule-2', '#2c5759'),
    up: v('--up', '#4ea8ff'),
    down: v('--down', '#ff5b3a'),
    you: v('--you', '#f5b82e'),
    black: v('--floor', '#071a1b'),
  };
  return inkCache;
}

const CH = { left: 12, right: 60, top: 12, strip: 18, axis: 20, gap: 12 };

function chartGeometry(run: RunView, w: number, h: number, lo: number, hi: number) {
  const span = Math.max(2, run.capacity ?? run.ticks);
  const plotBottom = h - CH.axis - CH.strip - CH.gap;
  const x = (k: number) => CH.left + ((w - CH.left - CH.right) * k) / (span - 1);
  const y = (p: number) => plotBottom - ((plotBottom - CH.top) * (p - lo)) / Math.max(1, hi - lo);
  const tickAt = (cx: number) =>
    Math.round(((cx - CH.left) / Math.max(1, w - CH.left - CH.right)) * (span - 1));
  return { span, plotBottom, x, y, tickAt, stripMid: h - CH.axis - CH.strip / 2 };
}

/** Steps of 1, 2 and 5 from a millionth of a dollar to $50,000: the price grid of a coin. */
const COIN_GRID = Array.from({ length: 12 }, (_, k) => [1, 2, 5].map((m) => m * 10 ** (k - 6))).flat();

function triangle(g: CanvasRenderingContext2D, x: number, y: number, up: boolean): void {
  g.beginPath();
  if (up) {
    g.moveTo(x, y - 6);
    g.lineTo(x - 5, y + 3.5);
    g.lineTo(x + 5, y + 3.5);
  } else {
    g.moveTo(x, y + 6);
    g.lineTo(x - 5, y - 3.5);
    g.lineTo(x + 5, y - 3.5);
  }
  g.closePath();
}

export function Chart({ run, tick, onSeek }: { run: RunView; tick: number; onSeek?: (t: number) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<{ k: number; x: number } | null>(null);
  const n = run.ticks;
  const range = useMemo(() => {
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (let k = 0; k < n; k++) {
      lo = Math.min(lo, run.r[k]! - run.half[k]!);
      hi = Math.max(hi, run.r[k]! + run.half[k]!);
    }
    if (!Number.isFinite(lo)) return { lo: 0, hi: 1 };
    const pad = (hi - lo) * 0.08 + 100;
    return { lo: lo - pad, hi: hi + pad };
  }, [run, n]);
  const posMax = Math.max(1, runSeries(run).maxPos);
  const coin = coinOfRun(run);
  const funding = fundingShown(run);
  const waves = wavesOf(run);
  // What the fund was paid at each funding payment, by tick (below zero, it paid).
  const paidAt = useMemo(() => {
    const out = new Map<number, number>();
    for (const p of run.coin?.payments ?? []) out.set(p.i, (out.get(p.i) ?? 0) + p.usd);
    return out;
  }, [run]);

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const cv = ref.current;
    const { w, h } = size;
    if (!cv || w < 40 || h < 60 || n === 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const c = ink();
    const { span, plotBottom, x, y, stripMid } = chartGeometry(run, w, h, range.lo, range.hi);
    const now = Math.min(tick, n - 1);
    g.font = '11px "Atkinson Hyperlegible Next Variable", system-ui, sans-serif';
    g.textBaseline = 'middle';
    // Price grid in round cents, labelled in the right gutter. A coin's is in round dollars of one coin.
    const toUsd = (u: number) => (coin ? coinPrice(coin, u) : u / UNITS);
    const fromUsd = (d: number) => (coin ? d / coinPrice(coin, 1) : d * UNITS);
    const dollarsSpan = toUsd(range.hi) - toUsd(range.lo);
    const step = coin
      ? (COIN_GRID.find((s) => dollarsSpan / s <= 5) ?? 100_000)
      : ([0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50].find((s) => dollarsSpan / s <= 5) ?? 100);
    const places = coin ? Math.max(0, -Math.floor(Math.log10(step) + 1e-9)) : 2;
    const label = (p: number) =>
      coin
        ? p.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places })
        : p.toFixed(2);
    g.strokeStyle = c.rule;
    g.lineWidth = 1;
    g.fillStyle = c.faint;
    for (let p = Math.ceil(toUsd(range.lo) / step) * step; fromUsd(p) < range.hi; p += step) {
      const yy = Math.round(y(fromUsd(p))) + 0.5;
      if (yy < CH.top || yy > plotBottom) continue;
      g.beginPath();
      g.moveTo(CH.left, yy);
      g.lineTo(w - CH.right, yy);
      g.stroke();
      g.fillText(label(p), w - CH.right + 8, yy);
    }
    // Waves of forced closes: a band behind the price for as long as each lasts, vermilion for forced
    // selling and blue for forced buying.
    for (const wv of waves) {
      if (wv.start > now) break;
      const x0 = x(wv.start);
      const x1 = x(Math.min(wv.end, now) + 1);
      g.fillStyle = wv.side < 0 ? c.down : c.up;
      g.globalAlpha = 0.14;
      g.fillRect(x0, CH.top, Math.max(2, x1 - x0), plotBottom - CH.top);
      g.globalAlpha = 1;
    }
    // The Street's quotes: a band around the real price.
    g.fillStyle = c.muted;
    g.globalAlpha = 0.14;
    g.beginPath();
    for (let k = 0; k <= now; k++) g.lineTo(x(k), y(run.streetAsk[k]!));
    for (let k = now; k >= 0; k--) g.lineTo(x(k), y(run.streetBid[k]!));
    g.closePath();
    g.fill();
    g.globalAlpha = 1;
    // What the news desk told the bots: a dotted line where each signal landed, blue for good news,
    // vermilion for bad, grey when it took no side.
    for (const rd of run.desk?.reads ?? []) {
      if (rd.status !== 'signal' || rd.at > now) continue;
      const xx = Math.round(x(rd.at)) + 0.5;
      const col = rd.score > 0 ? c.up : rd.score < 0 ? c.down : c.faint;
      g.strokeStyle = col;
      g.lineWidth = 1;
      g.globalAlpha = 0.75;
      g.setLineDash([2, 3]);
      g.beginPath();
      g.moveTo(xx, CH.top + 6);
      g.lineTo(xx, plotBottom);
      g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(xx, CH.top - 3);
      g.lineTo(xx + 4.5, CH.top + 1.5);
      g.lineTo(xx, CH.top + 6);
      g.lineTo(xx - 4.5, CH.top + 1.5);
      g.closePath();
      g.fill();
    }
    // Funding payments: a short mark on the floor of the chart at each one, blue where the fund was
    // paid, vermilion where it paid, grey where it held nothing then.
    if (funding && run.coin) {
      const every = Math.max(1, run.coin.fundingEvery);
      g.lineWidth = 2;
      for (let k = every - 1; k <= now; k += every) {
        const got = paidAt.get(k) ?? 0;
        const xx = Math.round(x(k));
        g.strokeStyle = got > 0 ? c.up : got < 0 ? c.down : c.faint;
        g.beginPath();
        g.moveTo(xx, plotBottom);
        g.lineTo(xx, plotBottom - 9);
        g.stroke();
      }
    }
    // Real price.
    g.strokeStyle = c.ink;
    g.lineWidth = 1.5;
    g.lineJoin = 'round';
    g.beginPath();
    for (let k = 0; k <= now; k++) g.lineTo(x(k), y(run.r[k]!));
    g.stroke();
    // Your position under the price: blue above the line when long, vermilion below when short.
    const pos = run.pos[run.player] ?? [];
    const half = CH.strip / 2;
    g.strokeStyle = c.rule2;
    g.beginPath();
    g.moveTo(CH.left, Math.round(stripMid) + 0.5);
    g.lineTo(w - CH.right, Math.round(stripMid) + 0.5);
    g.stroke();
    const bw = Math.max(1, x(1) - x(0));
    for (const side of [1, -1] as const) {
      g.fillStyle = side === 1 ? c.up : c.down;
      g.beginPath();
      for (let k = 0; k <= now; k++) {
        const p = pos[k] ?? 0;
        if (p * side <= 0) continue;
        const hh = Math.max(1, (half * Math.abs(p)) / posMax);
        g.rect(x(k), side === 1 ? stripMid - hh : stripMid, bw, hh);
      }
      g.fill();
    }
    g.fillStyle = c.faint;
    g.fillText('Position', w - CH.right + 8, stripMid);
    // Your fills: blue triangles for buys, vermilion for sells, crosses when you were picked off.
    const endFill = run.fillStart[now + 1] ?? run.fills.length;
    for (let k = 0; k < endFill; k++) {
      const f = run.fills[k]!;
      if (f.kind === FLATTEN) continue;
      const side = f.taker === run.player ? f.side : f.maker === run.player ? (-f.side as 1 | -1) : 0;
      if (!side) continue;
      const xx = x(f.i);
      const yy = y(f.px);
      if (isPickOff(f, run.player)) {
        g.lineCap = 'round';
        for (const [wd, col] of [
          [5, c.black],
          [2, c.down],
        ] as const) {
          g.strokeStyle = col;
          g.lineWidth = wd;
          g.beginPath();
          g.moveTo(xx - 4, yy - 4);
          g.lineTo(xx + 4, yy + 4);
          g.moveTo(xx + 4, yy - 4);
          g.lineTo(xx - 4, yy + 4);
          g.stroke();
        }
        continue;
      }
      triangle(g, xx, yy, side === 1);
      g.lineWidth = 2;
      g.strokeStyle = c.black;
      g.stroke();
      g.fillStyle = side === 1 ? c.up : c.down;
      g.fill();
    }
    // Session time along the bottom.
    const minutes = (span * 5) / 60;
    const plotW = w - CH.left - CH.right;
    const every = [1, 2, 5, 10, 15, 30, 60, 120].find((m) => plotW / (minutes / m) >= 72) ?? 240;
    g.fillStyle = c.faint;
    g.textAlign = 'center';
    for (let m = 0; m <= minutes; m += every) {
      const xx = x((m * 60) / 5);
      g.fillText(
        clock((m * 60) / 5),
        Math.min(w - CH.right - 14, Math.max(CH.left + 14, xx)),
        h - CH.axis / 2,
      );
    }
    g.textAlign = 'start';
    // Now.
    const xn = Math.round(x(now)) + 0.5;
    g.strokeStyle = c.you;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(xn, CH.top - 4);
    g.lineTo(xn, h - CH.axis);
    g.stroke();
    // Hover: a hairline and a dot on the price.
    if (hover && hover.k <= now) {
      const xh = Math.round(x(hover.k)) + 0.5;
      g.strokeStyle = c.muted;
      g.globalAlpha = 0.6;
      g.beginPath();
      g.moveTo(xh, CH.top);
      g.lineTo(xh, h - CH.axis);
      g.stroke();
      g.globalAlpha = 1;
      g.beginPath();
      g.arc(x(hover.k), y(run.r[hover.k]!), 4, 0, Math.PI * 2);
      g.fillStyle = c.ink;
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = c.black;
      g.stroke();
    }
  }, [run, n, tick, range, size, hover, posMax, coin, funding, paidAt, waves]);

  const seek =
    onSeek ??
    ((t: number) => {
      useStore.getState().setPlaying(false);
      useStore.getState().setTick(t);
    });
  const now = Math.min(tick, n - 1);
  const hk = hover && hover.k <= now ? hover.k : null;
  // Each wave is labelled as soon as it starts, unless the last label is too close to read beside it.
  const labels: { wave: Wave; left: number }[] = [];
  if (waves.length && size.w > 0) {
    const { x } = chartGeometry(run, size.w, size.h, range.lo, range.hi);
    for (const wv of waves) {
      if (wv.start > now) break;
      const left = x(wv.start) + 4;
      const prev = labels[labels.length - 1];
      if (!prev || left - prev.left >= WAVE_LABEL_PX) labels.push({ wave: wv, left });
    }
  }
  const heldAt = hk === null ? 0 : (run.pos[run.player]?.[hk] ?? 0);
  return (
    <section className="chart-cell" aria-label="Price chart">
      <div className="chart-head">
        <h3>Price</h3>
        <ul className="legend">
          <li>
            <span className="key key-line" aria-hidden="true" />
            <MarketTerm k="real" coin={coin} />
          </li>
          <li>
            <span className="key key-band" aria-hidden="true" />
            <Term k="street">Street quotes</Term>
          </li>
          <li>
            <span className="key key-buy" aria-hidden="true">
              ▲
            </span>
            {run.owner ? 'Bought' : 'You bought'}
          </li>
          <li>
            <span className="key key-sell" aria-hidden="true">
              ▼
            </span>
            {run.owner ? 'Sold' : 'You sold'}
          </li>
          <li>
            <span className="key key-hit" aria-hidden="true">
              ✕
            </span>
            Picked off
          </li>
          {funding && (
            <li>
              <span className="key key-funding" aria-hidden="true" />
              <Term k="funding">Funding payment</Term>
            </li>
          )}
          {run.desk && (
            <li>
              <span className="key key-signal" aria-hidden="true">
                ◆
              </span>
              <Term k="signal" />
            </li>
          )}
        </ul>
      </div>
      <div ref={wrap} className="chart-canvas">
        <canvas
          ref={ref}
          role="img"
          aria-label={`${run.symbol} real price, the Street's quotes, your fills and your position over the session. Click to jump to your nearest fill.`}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const { tickAt } = chartGeometry(run, rect.width, rect.height, range.lo, range.hi);
            const k = Math.max(0, Math.min(n - 1, tickAt(e.clientX - rect.left)));
            setHover({ k, x: e.clientX - rect.left });
          }}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const { tickAt } = chartGeometry(run, rect.width, rect.height, range.lo, range.hi);
            const k = tickAt(e.clientX - rect.left);
            const fills = playerFillTicks(run);
            const target = fills.length
              ? fills.reduce((best, t) => (Math.abs(t - k) < Math.abs(best - k) ? t : best), fills[0]!)
              : Math.max(0, Math.min(n - 1, k));
            seek(Math.min(target, n - 1));
          }}
        />
        {labels.map(({ wave, left }) => (
          <Tip key={wave.start} info={GLOSSARY.forcedWave}>
            <button
              type="button"
              className={`tip-btn wave-label ${wave.side < 0 ? 'down' : 'up'}`}
              style={{ left, top: CH.top + 2 }}
            >
              {waveName(wave)}
            </button>
          </Tip>
        ))}
        {hk !== null && hover && (
          <div
            className="chart-tip"
            style={{ left: Math.min(Math.max(8, hover.x + 12), Math.max(8, size.w - 190)) }}
            aria-hidden="true"
          >
            <span className="num">{clock(hk)}</span>
            <span>Real price {px(run.r[hk]!, coin)}</span>
            <span>{heldAt === 0 ? 'You were flat' : `You held ${heldText(coin, heldAt)}`}</span>
            <span className="chart-tip-hint">Click: jump to your nearest fill</span>
          </div>
        )}
      </div>
    </section>
  );
}

/* ── Depth ladder ──────────────────────────────────────────── */

const LADDER_ROW_PX = 22;

/** Price levels either side of the real price: as many as fit the panel, 3 to 8. */
function useLadderReach(ref: RefObject<HTMLDivElement | null>): number {
  const [reach, setReach] = useState(7);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const fit = Math.floor(el.clientHeight / LADDER_ROW_PX);
      setReach(Math.max(3, Math.min(8, Math.floor((fit - 1) / 2))));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return reach;
}

export function Ladder({ run, tick }: { run: RunView; tick: number }) {
  const box = useRef<HTMLDivElement>(null);
  const coin = coinOfRun(run);
  const reach = useLadderReach(box);
  const r = run.r[tick]!;
  const half = run.half[tick]!;
  const step = Math.max(100, Math.ceil(half / 3 / 100) * 100);
  const centre = Math.round(r / step) * step;
  const rows: number[] = [];
  for (let k = reach; k >= -reach; k--) rows.push(centre + k * step);
  const maxQty = 1 + Math.max(...run.streetBidDepth[tick]!, ...run.streetAskDepth[tick]!);
  const bucket = (p: number) => Math.round(p / step) * step;
  const street = new Map<string, number>();
  run.streetBidDepth[tick]!.forEach((q, k) => {
    const key = `b${bucket(run.streetBid[tick]! - k * 100)}`;
    street.set(key, (street.get(key) ?? 0) + q);
  });
  run.streetAskDepth[tick]!.forEach((q, k) => {
    const key = `a${bucket(run.streetAsk[tick]! + k * 100)}`;
    street.set(key, (street.get(key) ?? 0) + q);
  });
  const chip = (o: RunView['books'][number][number]) => (
    <span
      key={`${o.unit}-${o.side}-${o.px}-${o.born}`}
      className={`chip${o.unit === run.player ? ' you' : ''}`}
      style={{ background: run.units[o.unit]!.jacket }}
    >
      {run.units[o.unit]!.badge}
    </span>
  );
  return (
    <section className="ladder" aria-label="Depth ladder">
      <div className="ladder-head">
        <span>Buy</span>
        <span className="ladder-title">
          Ladder
          <InfoDot
            info={{
              title: 'Depth ladder',
              what: 'Prices around the real price, one row per step. Bars show how much the Street still offers to buy (left) or sell (right). Badges are the funds’ waiting orders; yours are ringed in gold.',
              why: 'A thin side means the next big order will move through several prices.',
            }}
          />
        </span>
        <span>Sell</span>
      </div>
      <div className="ladder-rows" ref={box}>
        {rows.map((p) => {
          const orders = run.books[tick]!.filter((o) => bucket(o.px) === p);
          const sb = street.get(`b${p}`) ?? 0;
          const sa = street.get(`a${p}`) ?? 0;
          return (
            <div key={p} className={`ladder-row${p === centre ? ' real' : ''}`}>
              <div className="bid-side">
                {orders.filter((o) => o.side === 1).map(chip)}
                {sb > 0 && <span className="depth bid" style={{ width: `${(100 * sb) / maxQty}%` }} />}
              </div>
              <div className="lpx">{px(p, coin)}</div>
              <div className="ask-side">
                {sa > 0 && <span className="depth ask" style={{ width: `${(100 * sa) / maxQty}%` }} />}
                {orders.filter((o) => o.side === -1).map(chip)}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ── Tape ──────────────────────────────────────────────────── */

const TAPE_ROWS = 6;

export function Tape({ run, tick }: { run: RunView; tick: number }) {
  return (
    <section className="tape" aria-label="Tape, most recent fills first">
      <div className="tape-head">
        <h3>Tape</h3>
        <span className="meta">Latest trades first</span>
      </div>
      <TapeRows run={run} tick={tick} />
    </section>
  );
}

/** The latest prints, newest first. */
export function TapeRows({ run, tick }: { run: RunView; tick: number }) {
  const coin = coinOfRun(run);
  const end = run.fillStart[tick + 1] ?? run.fills.length;
  // Absolute fill indices, newest first: a stable identity for each print.
  const rows: number[] = [];
  for (let j = end - 1; j >= Math.max(0, end - TAPE_ROWS); j--) rows.push(j);
  const who = (id: number) => {
    if (id === run.player && !run.owner) return 'You';
    if (id === RETAIL) return 'crowd';
    if (id === STREET) return 'Street';
    if (id === ARB) return 'Street sweep';
    if (id === CLOSER) return coin ? 'end of session' : 'closing bell';
    return run.units[id]?.name ?? '?';
  };
  if (rows.length === 0) return <p className="tape-none">No trades yet.</p>;
  return (
    <ol className={`tape-rows${coin ? ' coin' : ''}`}>
      {rows.map((j) => {
        const f = run.fills[j]!;
        const mine = f.taker === run.player || f.maker === run.player;
        const forced = f.kind === FillKind.LIQUIDATE;
        const stale = f.maker >= 0 && f.kind !== FLATTEN && -f.side * (f.r - f.px) < 0 && f.taker !== RETAIL;
        const note = forced
          ? { text: 'forced close', tone: mine ? 'bad' : '' }
          : !stale
            ? null
            : f.maker === run.player
              ? { text: `${f.taker === ARB ? 'swept' : 'sniped'}${run.owner ? '' : ' you'}`, tone: 'bad' }
              : f.taker === run.player
                ? { text: run.owner ? 'sniped' : 'you sniped', tone: 'good' }
                : { text: f.taker === ARB ? 'swept' : 'sniped', tone: '' };
        return (
          <li key={j} className={`tape-row${mine ? ' you' : ''}`}>
            <span className="t-time">{clock(f.i)}</span>
            <span className={`t-side ${f.side === 1 ? 'up' : 'down'}`}>{f.side === 1 ? 'buy' : 'sell'}</span>
            <span className="t-fill">
              {sizeText(coin, f.qty)} @ {px(f.px, coin)}
            </span>
            <span className="t-who">
              {who(f.taker)} <span aria-hidden="true">→</span>
              <span className="sr-only">traded with</span> {forced ? 'the exchange' : who(f.maker)}
            </span>
            {note ? <span className={`t-note ${note.tone}`}>{note.text}</span> : <span />}
          </li>
        );
      })}
    </ol>
  );
}

/* ── Scrubber and transport ────────────────────────────────── */

/** The session slider, with your fills (gold) and pick-offs (vermilion) marked along the track. */
export function Scrubber({
  run,
  tick,
  max,
  onSeek,
}: {
  run: RunView;
  tick: number;
  max: number;
  onSeek: (t: number) => void;
}) {
  const fillCount = run.fills.length;
  const marks = useMemo(() => {
    const out = new Map<string, { t: number; at: number; kind: 'fill' | 'hit' }>();
    if (max <= 0) return [];
    const end = fillCount;
    for (let j = 0; j < end; j++) {
      const f = run.fills[j]!;
      if (f.kind === FLATTEN || f.i > max) continue;
      const hit = isPickOff(f, run.player);
      if (!hit && f.taker !== run.player && f.maker !== run.player) continue;
      const at = Math.round((f.i / max) * 240);
      const key = `${hit ? 'h' : 'f'}${at}`;
      if (!out.has(key)) out.set(key, { t: f.i, at: (100 * f.i) / max, kind: hit ? 'hit' : 'fill' });
    }
    return [...out.entries()];
  }, [run, fillCount, max]);
  return (
    <div className="scrub">
      {/* Marks fill in as the session plays, like the chart: no spoilers ahead of the playhead. */}
      <div className="scrub-marks" aria-hidden="true">
        {marks.map(([key, m]) =>
          m.t <= tick ? (
            <span key={key} className={`scrub-mark ${m.kind}`} style={{ left: `${m.at}%` }} />
          ) : null,
        )}
      </div>
      <input
        type="range"
        min={0}
        max={Math.max(0, max)}
        value={Math.min(tick, Math.max(0, max))}
        aria-label="Session time"
        aria-valuetext={clock(tick)}
        onChange={(e) => onSeek(Number(e.target.value))}
      />
    </div>
  );
}

const SPEEDS = [1, 10, 60, 300, 1000];

function PlayIcon({ state }: { state: 'play' | 'pause' | 'replay' }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      {state === 'pause' ? (
        <path d="M4 3h3v10H4zM9 3h3v10H9z" fill="currentColor" />
      ) : state === 'play' ? (
        <path d="M4.5 2.5v11l9-5.5z" fill="currentColor" />
      ) : (
        <path
          d="M8 2.5a5.5 5.5 0 1 1-5.2 3.7M2.5 2.5v3.6h3.6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

export function Timeline({ run, extra }: { run: RunView; extra?: ReactNode }) {
  const { tick, playing, speed, setTick, setPlaying, setSpeed } = useStore();
  const fills = useMemo(() => playerFillTicks(run), [run]);
  const atEnd = tick >= run.ticks - 1;
  const jump = (dir: -1 | 1) => {
    const t = dir < 0 ? [...fills].reverse().find((x) => x < tick) : fills.find((x) => x > tick);
    if (t === undefined) return;
    setPlaying(false);
    setTick(t);
  };
  const state = playing ? 'pause' : atEnd ? 'replay' : 'play';
  return (
    <div className="transport">
      <button
        type="button"
        className="btn btn-primary play"
        onClick={() => {
          if (atEnd) setTick(0);
          setPlaying(!playing);
        }}
      >
        <PlayIcon state={state} />
        {playing ? 'Pause' : atEnd ? 'Replay' : 'Play'}
      </button>
      <div className="fill-jumps">
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => jump(-1)}
          disabled={!fills.some((x) => x < tick)}
        >
          ◀ <span className="jump-word">Your fill</span>
        </button>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => jump(1)}
          disabled={!fills.some((x) => x > tick)}
        >
          <span className="jump-word">Your fill</span> ▶
        </button>
      </div>
      <span className="clock num" aria-live="off">
        {clock(tick)}
        <span className="clock-of"> / {clock(run.ticks - 1)}</span>
      </span>
      <Scrubber
        run={run}
        tick={tick}
        max={run.ticks - 1}
        onSeek={(t) => {
          setPlaying(false);
          setTick(t);
        }}
      />
      <fieldset className="speeds">
        <legend className="sr-only">Playback speed</legend>
        {SPEEDS.map((s) => (
          <button type="button" key={s} aria-pressed={speed === s} onClick={() => setSpeed(s)}>
            {s}×
          </button>
        ))}
      </fieldset>
      {extra}
    </div>
  );
}

/* ── Standings: the P&L race ───────────────────────────────── */

const SPARK_POINTS = 60;

function sparkOf(pnl: Float64Array, upTo: number): number[] {
  const n = upTo + 1;
  if (n < 2) return [];
  const stride = Math.max(1, Math.ceil(n / SPARK_POINTS));
  const out: number[] = [];
  for (let k = 0; k < n; k += stride) out.push(pnl[k]!);
  if ((n - 1) % stride !== 0) out.push(pnl[n - 1]!);
  return out;
}

export function Standings({ run, tick }: { run: RunView; tick: number }) {
  const s = runSeries(run);
  const t = Math.max(0, Math.min(tick, s.ticks - 1));
  const rows = [...s.funds, ...(s.pace ? [s.pace] : [])].sort(
    (a, b) => (b.pnl[t] ?? 0) - (a.pnl[t] ?? 0) || Number(!!a.pace) - Number(!!b.pace) || a.fund - b.fund,
  );
  const lo = s.lo[t] ?? 0;
  const hi = s.hi[t] ?? 0;
  const span = hi - lo || 1;
  const xp = (v: number) => (100 * (v - lo)) / span;
  const list = useRef<HTMLOListElement>(null);
  const tops = useRef(new Map<string, number>());
  const order = rows.map((r) => r.fund).join(',');
  // Lead changes slide rows into their new places (FLIP); reduced motion skips the slide.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure only when the order changes
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const li of el.children) {
      const row = li as HTMLElement;
      const key = row.dataset.fund ?? '';
      const top = row.offsetTop;
      const was = tops.current.get(key);
      tops.current.set(key, top);
      if (reduce || was === undefined || was === top) continue;
      row.style.transition = 'none';
      row.style.transform = `translateY(${was - top}px)`;
      void row.offsetHeight;
      row.style.transition = '';
      row.style.transform = '';
    }
  }, [order]);
  return (
    <section className="standings" aria-label="Standings at this moment">
      <div className="standings-head">
        <h3>Standings</h3>
        <span className="meta">P&amp;L right now</span>
      </div>
      <ol className="race" ref={list}>
        {rows.map((f, k) => {
          const v = f.pnl[t] ?? 0;
          const a = xp(Math.min(0, v));
          const b = xp(Math.max(0, v));
          return (
            <li
              key={f.fund}
              data-fund={f.fund}
              className={`race-row${f.you ? ' you' : ''}${f.pace ? ' pace' : ''}`}
              style={{ '--jacket': f.jacket } as CSSProperties}
            >
              <span className="race-rank num">{k + 1}</span>
              <span className="race-badge">{f.badge}</span>
              <span className="race-name">{f.name}</span>
              <span className={`race-val${v < -0.5 ? ' down' : ''}`}>{signedDollars(v)}</span>
              <span className="race-track" aria-hidden="true">
                <span className="race-zero" style={{ left: `${xp(0)}%` }} />
                <span className="race-bar" style={{ left: `${a}%`, width: `${Math.max(0.6, b - a)}%` }} />
              </span>
              <span className="race-spark">
                <Spark
                  values={sparkOf(f.pnl, t)}
                  height={16}
                  label={`${f.you ? 'Your' : f.pace ? `The ${f.name.toLowerCase()}’s` : `${f.name}’s`} P&L so far`}
                />
              </span>
            </li>
          );
        })}
      </ol>
      {s.funds.length === 1 && (
        <p className="race-note">
          {s.pace
            ? `No rival funds in this level. ${PACE_TEXT[run.pace?.kind ?? 'last'].note} traded this same market, so the gap is down to the playbook.`
            : 'No rival funds in this level: just you and the Street.'}
        </p>
      )}
    </section>
  );
}
