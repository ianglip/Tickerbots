/** Mark a desk against what the news really did. Used after a session, and in the lab; never during one. */
import { divRound } from '@tb/engine';
import type { DeskRun } from './desk.ts';
import type { DeskSpec, NewsItem } from './types.ts';

export interface ReaderGrade {
  reader: string;
  /** Readings handed to the bots with a direction. */
  calls: number;
  /** Calls that pointed the way the price then went. */
  right: number;
  /** Calls that pointed the wrong way. */
  wrong: number;
  /** Calls on an item that moved nothing. */
  falseAlarms: number;
  /** Items in this reader's source that moved the price and got no call. */
  missed: number;
  /** Mean ticks between a right call and the price starting to move, times ten (positive = ahead). */
  leadTicksX10: number;
  /** Bill in engine units. */
  bill: number;
}

/** A reading "calls" a direction when its score is at least this far from zero. */
export const CALL_SCORE = 20;

export function gradeDesk(
  desk: DeskSpec,
  news: readonly NewsItem[],
  run: DeskRun,
  callScore = CALL_SCORE,
): ReaderGrade[] {
  const byId = new Map(news.map((n) => [n.id, n]));
  return desk.readers.map((r) => {
    const g: ReaderGrade = {
      reader: r.id,
      calls: 0,
      right: 0,
      wrong: 0,
      falseAlarms: 0,
      missed: 0,
      leadTicksX10: 0,
      bill: 0,
    };
    let lead = 0;
    const called = new Set<string>();
    for (const rd of run.reads) {
      if (rd.reader !== r.id) continue;
      g.bill += rd.cost;
      if (rd.status !== 'signal' || Math.abs(rd.score) < callScore) continue;
      const truth = byId.get(rd.item)?.truth;
      if (!truth) continue;
      g.calls += 1;
      called.add(rd.item);
      if (truth.dir === 0) g.falseAlarms += 1;
      else if (Math.sign(rd.score) === truth.dir) {
        g.right += 1;
        lead += truth.at - rd.at;
      } else g.wrong += 1;
    }
    for (const n of news) {
      if (n.source === r.source && n.truth && n.truth.dir !== 0 && !called.has(n.id)) g.missed += 1;
    }
    g.leadTicksX10 = g.right > 0 ? divRound(lead * 10, g.right) : 0;
    return g;
  });
}
