/**
 * Constant lookup tables generated offline, so the engine never evaluates
 * pow/exp/log at runtime. Regenerate with the snippet in each comment and keep
 * the pinned checksum test in sync.
 */

/**
 * Retail order sizes in lots: 64 quantiles of a Pareto(alpha = 1.5) clipped to [1, 40].
 * node -e "for(i=0;i<64;i++)console.log(Math.min(40,Math.max(1,Math.round(Math.pow(1-(i+.5)/64,-1/1.5)))))"
 * Mean 2.59 lots.
 */
export const RETAIL_LOTS: readonly number[] = [
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 5, 5, 6, 7, 9, 12, 25,
];

/** Sum of RETAIL_LOTS, for the mean (166 / 64 lots). */
export const RETAIL_LOTS_SUM = 166;
