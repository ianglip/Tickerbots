/**
 * Water-filling (max-min fair) allocation of a limited supply among requests.
 *
 * Smaller requests are filled completely first; the rest split what remains
 * evenly. So asking for more than you can use buys nothing, and capital alone
 * cannot crowd out a smarter bot. Integer remainders go by `keys` (seeded
 * random ranks), so ties are fair in expectation and fully deterministic.
 */
import { divFloor } from './det/fixed.ts';

/** Returns allocations with sum = min(supply, Σ requests) and alloc[i] <= requests[i]. */
export function waterfill(requests: readonly number[], supply: number, keys: readonly number[]): number[] {
  const n = requests.length;
  const alloc = new Array<number>(n).fill(0);
  if (n === 0 || supply <= 0) return alloc;
  const order = new Array<number>(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => requests[a]! - requests[b]! || keys[a]! - keys[b]! || a - b);

  let left = supply;
  let count = n;
  for (const i of order) {
    const fair = divFloor(left, count);
    const give = Math.min(requests[i]!, fair);
    alloc[i] = give;
    left -= give;
    count -= 1;
  }
  if (left > 0) {
    // Floor remainders: one share each to still-unfilled requests, by key.
    const byKey = order.slice().sort((a, b) => keys[a]! - keys[b]! || a - b);
    for (const i of byKey) {
      if (left === 0) break;
      if (alloc[i]! < requests[i]!) {
        alloc[i] = alloc[i]! + 1;
        left -= 1;
      }
    }
  }
  return alloc;
}
