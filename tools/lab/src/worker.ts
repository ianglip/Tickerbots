/** Pool worker: runs a batch of match specs and returns their outcomes in order. */
import { type MatchOutcome, type MatchSpec, runMatch } from './sim.ts';

export default async function runBatch(specs: MatchSpec[]): Promise<MatchOutcome[]> {
  const out: MatchOutcome[] = [];
  for (const s of specs) out.push(await runMatch(s));
  return out;
}
