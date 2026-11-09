/**
 * Scripted reference bots. They are the lab's baselines and the engine tests'
 * opponents until playbooks exist; later the NPC personalities become playbooks.
 */
import { mulDiv } from './det/fixed.ts';
import { Stream } from './det/rng.ts';
import type { Controller } from './engine.ts';
import { BUY, SELL } from './types.ts';
import type { ActionSink, UnitView } from './view.ts';

/** Never trades. */
export const idle: Controller = { decide: () => {} };

/** Buys a fraction of its cap on its first decision and holds. */
export function buyAndHold(capBps = 10_000): Controller {
  return {
    decide(v, a) {
      if (v.pos === 0 && v.elapsed < 5) a.take(BUY, mulDiv(v.maxPos, capBps, 10_000), v.half * 2);
    },
  };
}

/**
 * Quotes both sides at a fixed distance from R, re-quoting every `every` ticks.
 * every = 1 is an attentive maker; every = 4 is "Lazy Larry".
 */
export function fixedMaker(widthUnits: number, sizeBps: number, every = 1): Controller {
  return {
    decide(v, a) {
      if (v.elapsed % every !== 0) return;
      const size = mulDiv(v.maxPos, sizeBps, 10_000);
      a.quote(widthUnits, widthUnits, size, size);
    },
  };
}

/**
 * A skilled maker: width scales with volatility and the Street, quotes skew
 * against inventory, and it steps back after a toxic fill.
 */
export function smartMaker(sizeBps = 1_500, sigmaMult = 2, skewBps = 5_000): Controller {
  return {
    decide(v, a) {
      const sigmaUnits = mulDiv(v.r, v.sigmaPpm, 1_000_000);
      const width = Math.max(v.half, sigmaMult * sigmaUnits);
      const skew = mulDiv(mulDiv(v.pos, width, Math.max(1, v.maxPos)), skewBps, 10_000);
      const size = mulDiv(v.maxPos, sizeBps, 10_000);
      a.quote(width + skew, width - skew, size, size);
    },
  };
}

/**
 * "Quick Quinn": snipes player quotes that the latest real move left stale,
 * taking only liquidity priced at least `edgeUnits` better than R.
 */
export function sniper(edgeUnits = 200, sizeBps = 5_000): Controller {
  return {
    decide(v, a) {
      const size = mulDiv(v.maxPos, sizeBps, 10_000);
      const ask = v.bestOther(SELL);
      if (ask && ask.px <= v.r - edgeUnits) {
        a.take(BUY, Math.min(size, ask.qty), -edgeUnits);
        return;
      }
      const bid = v.bestOther(BUY);
      if (bid && bid.px >= v.r + edgeUnits) {
        a.take(SELL, Math.min(size, bid.qty), -edgeUnits);
        return;
      }
      if (v.pos !== 0) a.close(10_000, 'take');
    },
  };
}

/** Takes a random side at random times: pure noise (expected loss = costs). */
export function randomTaker(chanceBps = 500, sizeBps = 1_000): Controller {
  return {
    decide(v, a: ActionSink) {
      const w = v.rand(Stream.NPC, 0);
      if (w % 10_000 >= chanceBps) return;
      a.take(w & 1 ? BUY : SELL, mulDiv(v.maxPos, sizeBps, 10_000), v.half * 2);
    },
  };
}

/** Naive momentum: buys strength / sells weakness over `lookback` ticks. */
export function momentum(lookback = 12, thresholdPpm = 600, sizeBps = 5_000): Controller {
  return {
    decide(v: UnitView, a) {
      const ret = v.retPpm(lookback);
      const size = mulDiv(v.maxPos, sizeBps, 10_000);
      if (ret > thresholdPpm && v.pos <= 0) a.take(BUY, size - v.pos, v.half * 2);
      else if (ret < -thresholdPpm && v.pos >= 0) a.take(SELL, size + v.pos, v.half * 2);
    },
  };
}
