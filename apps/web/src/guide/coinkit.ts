/**
 * Short hands for the hints of the coin levels: a perpetual's two settings in the fund bar, a bot's
 * settings as the fund holds them, a ticket by its id, and the steps every coin level's hints end with.
 */
import type { Playbook } from '@tb/playbook';
import { check, click, look, PLAY, RESULTS, RUN, speed, TO_BELL, task, until } from './kit.ts';
import type { Ctx, Step } from './types.ts';

/** One of the leverage buttons in the fund bar: "20×". */
export const leverage = (x: number) => `text:${x}×@.dial-leverage`;
/** One of the two margin buttons in the fund bar. */
export const margin = (mode: 'Isolated' | 'Cross') => `text:${mode}@.dial-margin`;

/** A bot of the fund as the fund holds it: its playbook, trade type, leverage and margin. */
export const botOf = (c: Ctx, k = 0) => c.fund.bots[k];
/** A bot's playbook. */
export const pbOf = (c: Ctx, k = 0): Playbook => c.fund.bots[k]!.playbook;

/** A ticket on the board by its id: a ticket's sentence changes while it is being set up. */
export const tk = (id: string | null) => `.playbook .tree-canvas .ticket[data-id="${id ?? ''}"]`;

/** The ticket directly under `parent` that passes `test`, or null. */
export function childOf(
  pb: Playbook,
  parent: string | null,
  test: (n: Playbook['nodes'][string], id: string) => boolean,
): string | null {
  const p = parent ? pb.nodes[parent] : undefined;
  if (!p || !('ch' in p)) return null;
  for (const id of p.ch) if (test(pb.nodes[id]!, id)) return id;
  return null;
}

/** Every check on a reading, in the board's order: Start's first branch first. */
export function checksOn(pb: Playbook, sensor: string): string[] {
  const out: string[] = [];
  const walk = (id: string) => {
    const n = pb.nodes[id];
    if (!n) return;
    if (n.kind === 'if' && n.s.id === sensor) out.push(id);
    if ('ch' in n) for (const k of n.ch) walk(k);
  };
  walk(pb.root);
  return out;
}

/** The session of this level is in the pit. */
export const ranHere = (c: Ctx) => c.s.run?.levelId === c.lv.id && c.s.screen === 'arena';
/** The pit's results are on the page. */
export const resultsShown = (c: Ctx) => c.el('.results') !== null;

/** Press Run session. */
export function runStep(id: string, title: string, body: string, also?: (c: Ctx) => boolean): Step {
  return task(id, title, body, {
    target: RUN,
    tag: 'Press this',
    checks: [check('Run the session', (c) => ranHere(c) && (also?.(c) ?? true))],
    auto: [click(RUN), until('.pit')],
  });
}

/** Play the session in the pit to its end: a coin market has no closing bell. */
export function endStep(id: string, body: string): Step {
  return task(id, 'Play to the end', body, {
    ...TO_BELL,
    target: (c) => (c.s.speed === 1000 ? PLAY : speed(1000)),
    checks: [check('Let the session finish', resultsShown)],
    auto: [
      click(speed(1000), (c) => c.s.speed !== 1000),
      click(PLAY, (c) => !c.s.playing && !resultsShown(c)),
      until('.results'),
    ],
  });
}

/** The last step: something to read in the results. */
export const resultStep = (id: string, title: string, body: string, target: string): Step =>
  look(id, title, body, { target, pit: RESULTS, next: 'Finish' });

/**
 * The first tick, from `from` on, at which a bot of the fund holds `side` of a position (1 long, −1
 * short, 0 nothing) after holding something else on the tick before: where it bought, sold or got out.
 */
export function turnAt(c: Ctx, bot: number, side: -1 | 0 | 1, from = 1): number | null {
  const run = c.s.run;
  const unit = run?.bots[bot]?.unit;
  const pos = unit === undefined ? undefined : run?.pos[unit];
  if (!pos) return null;
  for (let t = Math.max(1, from); t < pos.length; t++) {
    if (Math.sign(pos[t]!) === side && Math.sign(pos[t - 1]!) !== side) return t;
  }
  return null;
}
