/**
 * The tutorial's walkthroughs: one short demonstration per step, played by the
 * ghost on the real workshop. Each one shows the move before the player makes
 * it, and anything it changed is put back when it ends.
 *
 * The ghost keeps time with the narrator. A walkthrough cues its step's beats
 * (`t3-read`, `t3-act`, ...) and makes each move as its line is said. With the
 * voice off the same moves play at a steady pace.
 */
import { LEVEL_BY_ID } from '@tb/content';
import { useStore } from '../store.ts';
import { cue, spoken } from '../voice/narrator.ts';
import type { Ghost } from './ghost.ts';

export interface TourDemo {
  run(g: Ghost): Promise<void>;
  /** Undo what the run changed. Called once, however the run ends. */
  restore?(): void;
}

const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];

/** The tickets the bot reads each tick, in order, up to the first action. */
function readingOrder(): HTMLElement[] {
  const { drafts, levelId } = useStore.getState();
  const pb = drafts[levelId] ?? LEVEL_BY_ID.get(levelId)?.starter;
  if (!pb) return [];
  const ids: string[] = [];
  const walk = (id: string): boolean => {
    const node = pb.nodes[id];
    if (!node) return false;
    ids.push(id);
    if (node.kind === 'act') return true;
    return 'ch' in node && node.ch.some(walk);
  };
  walk(pb.root);
  const path = ids.length > 5 ? [...ids.slice(0, 4), ids[ids.length - 1]!] : ids;
  return path.flatMap((id) => all(`.tree-canvas .ticket[data-id="${id}"]`).slice(0, 1));
}

const playbook: TourDemo = {
  async run(g) {
    const path = readingOrder();
    const reads = path.filter((t) => !t.classList.contains('ticket-action'));
    const act = path.find((t) => t.classList.contains('ticket-action'));
    const first = reads[0] ?? act;
    if (!first) return;
    // The cursor is in place by the time the opening line has been said.
    await g.to(first, 800);
    const read = cue('t3-read');
    await g.until(read.start);
    g.ring(first, 'Reads from here');
    await g.wait(700);
    for (const ticket of reads.slice(1)) {
      await g.to(ticket, 620);
      g.ring(ticket);
      await g.wait(520);
    }
    await g.until(read.end);
    if (act) {
      const move = cue('t3-act');
      await g.until(move.start);
      await g.to(act, 620);
      g.ring(act, 'Acts here');
      await g.until(move.end, 1500);
    }
    await g.wait(500);
  },
};

/** Adds a real part to the board, then takes it off again. */
function parts(): TourDemo {
  const { drafts, levelId, selected } = useStore.getState();
  const before = drafts[levelId];
  let changed = false;
  const takeBack = () => {
    if (!changed) return;
    changed = false;
    const s = useStore.getState();
    // The level may have changed under a slow demo; only this level's draft goes back.
    if (s.levelId !== levelId) return;
    if (before) s.setDraft(before);
    else s.resetDraft();
    s.select(selected);
  };
  return {
    async run(g) {
      const part = document.querySelector<HTMLElement>('.parts .part:not(.locked)');
      const board = document.querySelector<HTMLElement>('.tree-pane');
      if (!part || !board) return;
      part.scrollIntoView({ block: 'nearest' });
      const had = new Set(all('.tree-canvas .ticket').map((t) => t.dataset.id));
      await g.to(part, 800);
      const take = cue('t4-take');
      await g.until(take.start);
      const lift = g.ring(part);
      await g.wait(350);
      await g.press();
      g.carry(part.querySelector('.part-name')?.textContent ?? 'Part');
      lift();
      await g.until(take.end, 300);
      const drop = cue('t4-drop');
      await g.until(drop.start);
      const home = document.querySelector<HTMLElement>(
        '.tree-canvas .ticket.selected, .tree-canvas .ticket.root',
      );
      await g.to(home ?? board, 1000);
      await g.press();
      g.carry(null);
      changed = true;
      part.click();
      await g.wait(140);
      const added = all('.tree-canvas .ticket').find((t) => !had.has(t.dataset.id));
      if (added) {
        g.ring(added, 'Added');
        await g.to(added, 420);
      }
      await g.until(drop.end, 1700);
      const back = cue('t4-back');
      await g.until(back.start);
      await g.wait(650);
      await g.press();
      takeBack();
      await g.until(back.end, 1100);
      await g.wait(300);
    },
    restore: takeBack,
  };
}

const stars: TourDemo = {
  async run(g) {
    for (const [k, goal] of all('.goals .goal').slice(0, 3).entries()) {
      const line = cue(`t5-${k + 1}`);
      await g.to(goal.querySelector('.star') ?? goal, k === 0 ? 800 : 560);
      await g.until(line.start);
      const off = g.ring(goal, `Star ${k + 1}`);
      await g.until(line.end, 1150);
      off();
    }
    await g.wait(300);
  },
};

const analyst: TourDemo = {
  async run(g) {
    const head = document.querySelector('.analyst .analyst-head');
    if (!head) return;
    await g.to(head, 800);
    g.ring(head, 'Re-tests on every edit');
    await g.until(spoken(), 2600);
    await g.wait(300);
  },
};

/** Shows a press without making it: the player's own click is what counts. */
const pressOnly = (sel: string, label: string, after?: string): TourDemo => ({
  async run(g) {
    const el = document.querySelector(sel);
    if (!el) return;
    await g.to(el, 800);
    const off = g.ring(el, label);
    await g.wait(300);
    await g.press();
    await g.until(spoken(), 1500);
    if (after) await g.until(cue(after).end, 1800);
    off();
  },
});

const academy: TourDemo = {
  async run(g) {
    const start = document.querySelector('.tour-panel:not([data-out]) .btn-primary');
    if (!start) return;
    await g.to(start, 900);
    await g.until(spoken(), 1600);
  },
};

/** The opening scenes play their own miniature; every step after them has a walkthrough. */
export const hasDemo = (id: string) => id !== 't1' && id !== 't2';

/** The walkthrough for a step, or null when it has none. */
export function tourDemo(id: string): TourDemo | null {
  switch (id) {
    case 't3':
      return playbook;
    case 't4':
      return parts();
    case 't5':
      return stars;
    case 't6':
      return analyst;
    case 't7':
      return pressOnly('.run-btn', 'Runs the session', 't7-lanes');
    case 't8':
      return pressOnly('[data-tour="live"]', 'Opens Live');
    case 't9':
      return academy;
    default:
      return null;
  }
}
