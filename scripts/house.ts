/**
 * Write the house bots' funds: the fund each chosen lesson ends with, by the level it is played on,
 * to packages/ladder/src/house.json. Ranked play enters them in every arena so that there is always
 * someone to play, and the pit behind the main menu plays them. They come from the lessons' marks, so
 * `npm run marks` runs this too, and `npm test` fails while the file is behind the marks.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type AccountDials,
  type AccountId,
  LEVEL_BY_ID,
  LEVELS,
  type Loadout,
  starterLoadout,
} from '@tb/content';
import type { DeskSpec } from '@tb/desk';
import type { Playbook } from '@tb/playbook';
import marks from '../apps/web/src/guide/marks.json' with { type: 'json' };
import { WALK_BY_ID } from '../apps/web/src/guide/walks/index.ts';

/** The lesson whose finished fund stands for each level. */
export const HOUSE_LESSON: Record<string, string> = {
  L1: 'edit-faster',
  L2: 'orders-wait',
  L3: 'quote-sides',
  L4: 'stale-quotes',
  L5: 'chance-memory',
  L6: 'read-wire',
  L7: 'short-it',
  L8: 'second-opinion',
  L9: 'two-bots',
  L10: 'own-model',
  C1: 'never-closes',
  C2: 'leverage',
  C3: 'funding',
  C4: 'cash-carry',
  C5: 'cascade',
  C6: 'the-exchange',
};

interface Mark {
  drafts: Record<string, Playbook>;
  setups: Record<
    string,
    { accounts?: AccountId[]; dials?: (AccountDials | undefined)[]; desk?: DeskSpec } | undefined
  >;
}

export interface HouseFund {
  lesson: string;
  fund: Loadout;
}

/** A lesson's last mark as a fund of its level, the way the game reads a save (store.ts, loadoutOf). */
function fundOf(levelId: string, mark: Mark): Loadout {
  const base = starterLoadout(LEVEL_BY_ID.get(levelId)!);
  const setup = mark.setups[levelId];
  return {
    bots: base.bots.map((b, k) => ({
      // The level's own settings for a perpetual, and over them what the lesson chose.
      ...b,
      ...setup?.dials?.[k],
      playbook: mark.drafts[k === 0 ? levelId : `${levelId}#${k}`] ?? b.playbook,
      account: setup?.accounts?.[k] ?? b.account,
    })),
    desk: setup?.desk ?? base.desk,
  };
}

export function houseFunds(): Record<string, HouseFund> {
  const out: Record<string, HouseFund> = {};
  for (const lv of LEVELS) {
    const lesson = HOUSE_LESSON[lv.id];
    if (!lesson) throw new Error(`No lesson stands for ${lv.id}.`);
    if (WALK_BY_ID.get(lesson)?.levelId !== lv.id) throw new Error(`"${lesson}" is not played on ${lv.id}.`);
    // The fund the lesson's last step begins with: by then everything is built.
    const kept = (
      marks as unknown as Record<string, { steps: Record<string, number>; funds: Mark[] } | undefined>
    )[lesson];
    const at = WALK_BY_ID.get(lesson)!
      .steps.map((s) => kept?.steps[s.id])
      .findLast((k) => k !== undefined);
    const last = at === undefined ? undefined : kept?.funds[at];
    if (!last) throw new Error(`The lesson "${lesson}" has no marks.`);
    out[lv.id] = { lesson, fund: fundOf(lv.id, last) };
  }
  return out;
}

/** One level to a line, like the marks. */
export function houseText(): string {
  const funds = houseFunds();
  const lines = Object.entries(funds).map(([id, f]) => `${JSON.stringify(id)}: ${JSON.stringify(f)}`);
  return `{\n${lines.join(',\n')}\n}\n`;
}

export const HOUSE_PATH = fileURLToPath(new URL('../packages/ladder/src/house.json', import.meta.url));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(HOUSE_PATH, houseText());
  console.log(`House funds of ${LEVELS.length} levels written to packages/ladder/src/house.json.`);
}
