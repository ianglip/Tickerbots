import {
  type Controller,
  type FrameSeries,
  type FundConfig,
  fixedMaker,
  idle,
  Match,
  type MatchConfig,
  momentum,
  randomTaker,
  smartMaker,
  sniper,
  synthSeries,
} from '../src/index.ts';

export const MILLION = 10_000_000_000; // $1M in units

export function spySeries(seed = 1, ticks = 720): FrameSeries {
  return synthSeries({
    seed,
    ticks,
    symbols: [{ symbol: 'SPY', price: 6_000_000, volumePerTick: 15_000, sigmaPpm: 250 }],
  });
}

const one = (
  name: string,
  cls: 'maker' | 'scalper',
  controller: Controller,
  capital = MILLION,
): FundConfig => ({
  name,
  units: [{ name, cls, pit: 0, capital, controller }],
});

/** A busy pit: two makers (one lazy), a sniper, noise, momentum, a smart maker and an idler. */
export function mixedField(): FundConfig[] {
  return [
    one('smart', 'maker', smartMaker()),
    one('larry', 'maker', fixedMaker(200, 1_000, 4)),
    one('attentive', 'maker', fixedMaker(300, 1_000, 1)),
    one('quinn', 'scalper', sniper(150)),
    one('noise', 'scalper', randomTaker(800, 1_000)),
    one('mo', 'scalper', momentum(12, 500)),
    one('idle', 'scalper', idle),
  ];
}

export function mixedMatch(seed = 7, ticks = 720, record = false): Match {
  const cfg: MatchConfig = {
    seed,
    series: spySeries(seed, ticks),
    pits: [{ symbol: 'SPY' }],
    funds: mixedField(),
    record,
  };
  return new Match(cfg);
}
