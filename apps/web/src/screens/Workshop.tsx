/**
 * The workshop: build the bot, see what every change does.
 *
 *   mission bar   level, market, rivals, the three stars (forecast live), slots, Run
 *   fund bar      from chapter 2: a tab per bot and one for the news desk, and the bot's trade type
 *   parts         every sensor and action as a tile; locked ones show where they unlock
 *   playbook      the ticket tree as a board: drag tickets and parts into slots, right-click for options
 *   editor        the selected ticket as a sentence you edit in place
 *   news desk     takes the place of the three above while its tab is open (editor/DeskPanel.tsx)
 *   analyst       plain-English tools that re-measure the whole fund on 20 hidden days per edit
 */
import {
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  type Modifier,
  MouseSensor,
  type Over,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { getEventCoordinates } from '@dnd-kit/utilities';
import {
  ACCOUNT_BY_ID,
  type AccountId,
  botDials,
  LEVEL_BY_ID,
  LEVERAGE_STOPS,
  type LevelDef,
  type Loadout,
  levelBots,
  maxLeverage,
  RIVAL_BY_ID,
  starterLoadout,
  validateLoadout,
} from '@tb/content';
import { type Node, nodeCount, type Playbook } from '@tb/playbook';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ToolStack } from '../analyst/Cards.tsx';
import {
  analystToolsFor,
  COIN_PRACTICE,
  forecastStar,
  type Measured,
  runTools,
  type Status,
} from '../analyst/tools.ts';
import { runSeries } from '../arena/panels.tsx';
import { DeskPanel } from '../editor/DeskPanel.tsx';
import { colourOf, describe, nodeKindLabel, ticketClass } from '../editor/describe.ts';
import { capOf, leverageInfo, marginInfo, tradeNote } from '../editor/dials.ts';
import { Inspector } from '../editor/Inspector.tsx';
import { LevelMenu } from '../editor/LevelMenu.tsx';
import {
  addLoose,
  addNode,
  branchIds,
  clone,
  copySubtree,
  duplicateNode,
  graft,
  hasChildren,
  indentNode,
  insertNode,
  loosen,
  moveNode,
  muteOthers,
  outdentNode,
  parentOf,
  placeNode,
  removeNode,
  type Subtree,
  subtreeSize,
  toggleMute,
  unmuteAll,
  updateNode,
} from '../editor/ops.ts';
import { Palette, type PartDef, type PartDrag, partGroups } from '../editor/Palette.tsx';
import { Scouting } from '../editor/Scouting.tsx';
import { fromShareCode, toShareCode } from '../editor/share.ts';
import { BoardPane, type BoardPoint, type SlotTarget, TreeView } from '../editor/TreeView.tsx';
import { landRefused, mayLand } from '../guide/gate.ts';
import { HintsSwitch } from '../guide/HintsSwitch.tsx';
import { boardTakes, fundWord, putMineBack, useFundKept } from '../guide/hints.ts';
import { lessonFor, openWalk } from '../guide/start.ts';
import { labWorker, simFailure, simWorker } from '../sim/client.ts';
import { checkStars } from '../sim/stars.ts';
import type { Pace, Profile } from '../sim/types.ts';
import {
  BOARD_DEFAULTS,
  hasFund,
  type SpaceMark,
  slotKey,
  slotLimit,
  spaceOf,
  useDraft,
  useLoadout,
  useStore,
  versionsOf,
} from '../store.ts';
import {
  ContextMenu,
  isMenuKey,
  keys,
  type MenuAbout,
  type MenuEntry,
  type MenuPoint,
  menuPoint,
} from '../ui/ContextMenu.tsx';
import { Slots } from '../ui/charts.tsx';
import { plural, shortDate } from '../ui/format.ts';
import { type Coin, marketWords } from '../ui/market.ts';
import { PartMark } from '../ui/PartIcon.tsx';
import { Term } from '../ui/Term.tsx';
import { InfoDot, Tip } from '../ui/Tip.tsx';

interface Measurement {
  draft: Profile | null;
  /** The playbook on the board when `draft` was measured (it lags the editor by one measurement). */
  measuredPb: Playbook | null;
  base: Profile | null;
  pending: boolean;
  error: string | null;
}

/**
 * Measure the fund (and the version it is compared with) on the same hidden days,
 * in the background worker, shortly after every edit. Ticket usage follows the bot
 * on the board. Old results stay on screen until new ones land, so charts move
 * instead of blinking.
 */
function useMeasurement(
  levelId: string,
  draft: Loadout,
  base: Loadout | null,
  focus: number,
  enabled: boolean,
): Measurement {
  const [m, setM] = useState<Measurement>({
    draft: null,
    measuredPb: null,
    base: null,
    pending: false,
    error: null,
  });
  const draftKey = useMemo(() => `${focus}|${JSON.stringify(draft)}`, [draft, focus]);
  const baseKey = useMemo(() => (base ? `${focus}|${JSON.stringify(base)}` : ''), [base, focus]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by content, not identity
  useEffect(() => {
    if (!enabled) {
      setM((x) => ({ ...x, pending: false }));
      return;
    }
    let live = true;
    setM((x) => ({ ...x, pending: true, error: null }));
    const timer = setTimeout(async () => {
      try {
        const d = await labWorker().profile(levelId, draft, undefined, undefined, focus);
        if (!live) return;
        setM((x) => ({ ...x, draft: d, measuredPb: draft.bots[focus]?.playbook ?? null }));
        const b = !base
          ? null
          : baseKey === draftKey
            ? d
            : await labWorker().profile(levelId, base, undefined, undefined, focus);
        if (!live) return;
        setM((x) => ({ ...x, base: b, pending: false }));
      } catch (e) {
        if (live) setM((x) => ({ ...x, pending: false, error: (e as Error).message }));
      }
    }, 280);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [levelId, draftKey, baseKey, enabled]);
  // Never show another level's numbers, nor one bot's ticket counts on another bot's board.
  const same = (p: Profile | null) => (p && p.levelId === levelId ? p : null);
  const got = same(m.draft);
  const fits = got?.focus === focus;
  return {
    ...m,
    draft: got && !fits ? { ...got, usage: {}, decisions: 0 } : got,
    base: same(m.base),
    measuredPb: fits ? m.measuredPb : null,
  };
}

const STATUS_WORD: Record<Status, string> = {
  good: 'on track',
  fix: 'off track',
  note: 'close',
  idle: 'not measured yet',
};

function Goals({
  lv,
  pb,
  measured,
  earned,
}: {
  lv: LevelDef;
  pb: Playbook;
  measured: Measured | null;
  earned: boolean[];
}) {
  return (
    <ol className="goals" aria-label="Stars for this level">
      {lv.stars.map((def, k) => {
        const f = forecastStar(def, lv, pb, measured ?? { days: [] });
        const got = earned[k] === true;
        return (
          <li key={def.label}>
            <Tip
              info={{
                title: got ? 'Star earned' : `Star ${k + 1}`,
                what: def.label,
                why:
                  f.status === 'idle'
                    ? undefined
                    : `Your draft right now: ${f.detail} (${STATUS_WORD[f.status]}).${
                        /^hidden/.test(def.kind)
                          ? ' Hidden-day stars are forecast from 20 practice days.'
                          : ''
                      }`,
                // A number earned from funding says what the practice days promise and a real market does not.
                ...(def.kind === 'fundingAtLeast' && f.status !== 'idle' ? { also: COIN_PRACTICE } : {}),
              }}
            >
              <button type="button" className={`tip-btn goal goal-${f.status}${got ? ' earned' : ''}`}>
                <span className={`star${got ? ' on' : ''}`} aria-hidden="true">
                  ★
                </span>
                <span className="goal-label">{def.label}</span>
                <span className="goal-mark" role="img" aria-label={STATUS_WORD[f.status]}>
                  {f.status === 'good' ? '✓' : f.status === 'fix' ? '✕' : f.status === 'note' ? '~' : '·'}
                </span>
              </button>
            </Tip>
          </li>
        );
      })}
    </ol>
  );
}

/** A trade type in a word or two, for the picker. Its full name and rules are in its card. */
const ACCOUNT_SHORT: Record<AccountId, string> = {
  classic: 'Pit account',
  cash: 'Cash only',
  margin: 'Margin',
  futures: 'Futures',
  spot: 'Spot',
  perp: 'Perpetual',
};

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 1.5;
/** How close (in screen pixels) a carried ticket must come to a slot to snap to it. */
const SNAP = 150;

/** Your P&L line from the last run of each level this visit: the next run races it. */
const lastLines = new Map<string, Float64Array>();

/**
 * Where a carried ticket would land: the branch ticket the pointer is squarely
 * over (it goes last under it), else an action the pointer is on or just below
 * (it goes next after it), else the nearest open slot. Far from every slot it is
 * left loose on the board. Off the board, nowhere.
 */
const nearestSlot: CollisionDetection = ({ droppableContainers, droppableRects, pointerCoordinates }) => {
  if (!pointerCoordinates) return [];
  const { x, y } = pointerCoordinates;
  const board = droppableRects.get('board');
  if (!board || x < board.left || x > board.right || y < board.top || y > board.bottom) return [];
  let best: (typeof droppableContainers)[number] | null = null;
  let bestD = SNAP;
  let below: (typeof droppableContainers)[number] | null = null;
  let loose: (typeof droppableContainers)[number] | null = null;
  for (const c of droppableContainers) {
    const id = String(c.id);
    const r = droppableRects.get(c.id);
    if (!r) continue;
    if (id.startsWith('into:')) {
      const inset = r.width / 4;
      if (x >= r.left + inset && x <= r.right - inset && y >= r.top && y <= r.bottom)
        return [{ id: c.id, data: { droppableContainer: c, value: 0 } }];
    } else if (id.startsWith('after:')) {
      if (!below && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) below = c;
    } else if (id === 'board') {
      loose = c;
    } else if (id.startsWith('slot:')) {
      const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (d < bestD) {
        best = c;
        bestD = d;
      }
    }
  }
  const hit = below ?? best ?? loose;
  return hit ? [{ id: hit.id, data: { droppableContainer: hit, value: hit === best ? bestD : 0 } }] : [];
};

/** A part is picked up by its whole row; carry its ticket by the corner under the pointer instead. */
const carryByCorner: Modifier = ({ activatorEvent, draggingNodeRect, transform }) => {
  const at = activatorEvent ? getEventCoordinates(activatorEvent) : null;
  if (!at || !draggingNodeRect) return transform;
  return {
    ...transform,
    x: transform.x + at.x - draggingNodeRect.left - 28,
    y: transform.y + at.y - draggingNodeRect.top - 18,
  };
};

type Drag = { kind: 'ticket'; id: string } | { kind: 'part'; part: PartDef };

interface History {
  level: string;
  past: Playbook[];
  future: Playbook[];
}

/**
 * Undo and redo for the draft. Every edit goes through `commit`; edits that
 * share a tag and follow each other quickly (typing a number, nudging a field)
 * count as one step. Each level keeps its own history for as long as it is open.
 */
function useHistory(levelId: string, pb: Playbook, setDraft: (pb: Playbook) => void) {
  const [h, setH] = useState<History>({ level: levelId, past: [], future: [] });
  const kept = h.level === levelId ? h : { level: levelId, past: [], future: [] };
  // A draft can be put back without passing through here (a lesson started again, a fund loaded).
  // One that is back where the last step started has nothing to undo.
  const top = kept.past[kept.past.length - 1];
  const back = useMemo(() => !!top && (top === pb || JSON.stringify(top) === JSON.stringify(pb)), [top, pb]);
  const hist = back ? { ...kept, past: kept.past.slice(0, -1) } : kept;
  const last = useRef({ tag: '', at: 0 });
  return {
    canUndo: hist.past.length > 0,
    canRedo: hist.future.length > 0,
    commit(next: Playbook, tag = '') {
      if (next === pb) return;
      const now = Date.now();
      const merge =
        tag !== '' && last.current.tag === tag && now - last.current.at < 600 && hist.past.length > 0;
      last.current = { tag, at: now };
      setH({ level: levelId, past: merge ? hist.past : [...hist.past, pb].slice(-80), future: [] });
      setDraft(next);
    },
    undo(): Playbook | null {
      const prev = hist.past[hist.past.length - 1];
      if (!prev) return null;
      last.current = { tag: '', at: 0 };
      setH({ level: levelId, past: hist.past.slice(0, -1), future: [pb, ...hist.future] });
      setDraft(prev);
      return prev;
    },
    redo(): Playbook | null {
      const next = hist.future[0];
      if (!next) return null;
      last.current = { tag: '', at: 0 };
      setH({ level: levelId, past: [...hist.past, pb], future: hist.future.slice(1) });
      setDraft(next);
      return next;
    },
  };
}

interface MenuState {
  kind: 'ticket' | 'grid' | 'part';
  at: MenuPoint;
  /** The ticket the menu is about. */
  id?: string;
  part?: PartDef;
}

const SEP: MenuEntry = { sep: true };

/** The ticket you are carrying, drawn under the pointer. */
function Ghost({
  node,
  extra,
  compact,
  zoom,
  coin,
}: {
  node: Node;
  extra: number;
  compact: boolean;
  zoom: number;
  coin: Coin;
}) {
  return (
    <div
      className={`ticket drag-ghost ${ticketClass(node)}`}
      data-compact={compact || undefined}
      style={{ zoom: zoom === 1 ? undefined : zoom }}
    >
      <span className="kind">
        <span>{nodeKindLabel(node)}</span>
      </span>
      <span className="says">{describe(node, coin)}</span>
      {extra > 0 && (
        <span className="ghost-count">
          +{extra} ticket{extra > 1 ? 's' : ''} under it
        </span>
      )}
    </div>
  );
}

/** One line that asks for a piece of text: a share code to import, or a name for a saved part. */
function AskBar({
  label,
  start,
  action,
  onDone,
  onCancel,
}: {
  label: string;
  start: string;
  action: string;
  onDone: (text: string) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [text, setText] = useState(start);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  return (
    <form
      className="ask-bar"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onDone(text);
      }}
    >
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={field}
        value={text}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      <button type="submit" className="btn" disabled={!text.trim()}>
        {action}
      </button>
      <button type="button" className="btn btn-quiet" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

export function Workshop() {
  const s = useStore();
  const lv = LEVEL_BY_ID.get(s.levelId)!;
  // The fund: every bot's playbook and trade type, and the news desk. One bot is on the board.
  const loadout = useLoadout();
  const seats = useMemo(() => levelBots(lv), [lv]);
  const bot = Math.min(s.bot, seats.length - 1);
  const seat = seats[bot]!;
  const pb = useDraft();
  // The workshop allows WORKSHOP_SLOTS tickets for each bot; a locked lesson keeps its level's own limit.
  const inLesson = s.walk !== null;
  const limit = slotLimit(s, lv.budget);
  const problems = useMemo(
    () =>
      validateLoadout(lv, loadout, limit).map((p) => ({
        ...p,
        msg: p.bot !== undefined && seats.length > 1 ? `${seats[p.bot]!.name}: ${p.msg}` : p.msg,
      })),
    [lv, loadout, seats, limit],
  );
  const deskProblems = useMemo(
    () => problems.filter((p) => p.bot === undefined).map((p) => p.msg),
    [problems],
  );
  const used = nodeCount(pb);
  const selectedNode = s.selected ? (pb.nodes[s.selected] ?? null) : null;
  // A hands-on lesson keeps its boards in a space of its own.
  const space = spaceOf(s);
  const lastRun = s.ran[space + s.levelId] ?? null;
  const base = useMemo(() => lastRun ?? starterLoadout(lv), [lastRun, lv]);
  const baseName = lastRun ? 'your last run' : seats.length > 1 ? 'the starter fund' : 'the starter bot';
  const m = useMeasurement(s.levelId, loadout, base, bot, problems.length === 0);
  const earned = s.progress[s.levelId] ?? [false, false, false];
  // What the middle of the workshop shows: the board of one bot, or the news desk.
  const showDesk = s.deskOpen && !!lv.desk;
  const account = ACCOUNT_BY_ID.get(loadout.bots[bot]!.account)!;
  // A perpetual's leverage setting and margin mode, as the fund holds them for this bot.
  const dials = botDials(seat, loadout.bots[bot]!);
  // About how many shares (on a coin, lots) this bot may hold, at its own settings.
  const cap = capOf(lv, account.id, dials);
  const fundBar = hasFund(lv);
  // The tutorial lesson played on this level that is not finished yet, offered while none is being played.
  const lesson = s.walk ? null : lessonFor(lv.id, s.walks);
  const tools = useMemo(() => analystToolsFor(lv), [lv]);

  const readings = useMemo(
    () => runTools({ level: lv, pb: m.measuredPb ?? pb, draft: m.draft, base: m.base, baseName }, tools),
    [lv, pb, m.draft, m.base, m.measuredPb, baseName, tools],
  );
  const usage = useMemo(() => {
    if (!m.draft || m.draft.decisions === 0) return null;
    return new Map(Object.entries(m.draft.usage).map(([id, u]) => [id, u]));
  }, [m.draft]);
  const fixes = readings.filter((r) => r.status === 'fix').length;

  const board = { ...BOARD_DEFAULTS, ...s.board };
  const boardKey = slotKey(s.levelId, bot, space);
  const history = useHistory(boardKey, pb, s.setDraft);
  const { commit } = history;
  const groups = useMemo(
    () => partGroups(lv.tier, seat.cls, seat.deny, s.myParts, lv.coin),
    [lv, seat, s.myParts],
  );
  const folded = useMemo(() => new Set(s.folds[boardKey] ?? []), [s.folds, boardKey]);
  const rootCh = (pb.nodes[pb.root] as { ch: string[] }).ch;

  // Loading the level's worked example replaces the player's fund, so it asks first.
  const [swapping, setSwapping] = useState(false);
  // A line of feedback in the playbook head: what was copied, imported, or went wrong.
  const [note, setNote] = useState<string | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = (text: string, stay = false) => {
    if (noteTimer.current) clearTimeout(noteTimer.current);
    setNote(text);
    noteTimer.current = stay ? null : setTimeout(() => setNote(null), 3200);
  };
  useEffect(
    () => () => {
      if (noteTimer.current) clearTimeout(noteTimer.current);
    },
    [],
  );

  const copyCode = async () => {
    const code = await toShareCode(pb);
    try {
      await navigator.clipboard.writeText(code);
      say('Share code copied.');
    } catch {
      say(code, true);
    }
  };
  // One line under the board's head asks for a share code to import, or a name for a saved part.
  const [ask, setAsk] = useState<{ kind: 'import' } | { kind: 'name'; id: string; was: string } | null>(null);
  const importCode = async (code: string) => {
    if (!code.trim()) return;
    try {
      const next = await fromShareCode(code.trim());
      if (next.cls !== seat.cls) throw new Error(`That bot is a ${next.cls}; this seat needs a ${seat.cls}.`);
      commit(next);
      s.select(null);
      setAsk(null);
      say('Imported.');
    } catch (e) {
      say((e as Error).message, true);
    }
  };
  const emptyBoard = () => {
    const root = pb.nodes[pb.root]!;
    commit({ ...pb, nodes: { [pb.root]: { ...root, ch: [] } as typeof root } });
    s.select(null);
    say(`The board is empty. ${keys('Z')} brings yours back.`);
  };
  const versions = versionsOf(s);
  const saveNow = () => {
    s.saveVersion(pb);
    say('Saved this playbook as a version.');
  };
  const loadVersion = (v: typeof pb) => {
    commit(clone(v));
    s.select(null);
    say(`Loaded that version. ${keys('Z')} brings yours back.`);
  };
  const resetToStarter = () => {
    commit(clone(seat.starter));
    s.select(null);
    say(`Back to the starter playbook. ${keys('Z')} brings yours back.`);
  };
  /** This bot's playbook as it was last run, if it has been. */
  const ranPb = lastRun?.bots[bot]?.playbook ?? null;
  const backToLastRun = () => {
    if (!ranPb) return;
    commit(clone(ranPb));
    s.select(null);
    say(`Back to the playbook you last ran. ${keys('Z')} brings your changes back.`);
  };
  // A level's hints put a fund on the boards, and put the player's own back (guide/hints.ts). The bot
  // on the board goes through the board's own history, so Undo brings it back; the rest of the fund is
  // set beside it.
  const myFund = fundWord(lv.id);
  const takeFund = useRef<(fund: SpaceMark, mine: boolean) => void>(() => {});
  takeFund.current = (fund, mine) => {
    const next = fund.drafts[slotKey(s.levelId, bot)] ?? seat.starter;
    if (JSON.stringify(next) !== JSON.stringify(pb)) commit(clone(next));
    s.putMark(s.levelId, fund);
    // Only a fund the player had built is kept: a level they never touched has nothing to put back.
    const kept = !!useStore.getState().hintsAt[s.levelId]?.mine;
    say(
      mine
        ? `Your ${myFund} is back as it was.`
        : kept
          ? `The hints’ ${myFund} is on the board. Yours is kept: “Put my ${myFund} back” is on the hints’ strip and in the Board menu.`
          : `The hints’ ${myFund} is on the board.`,
      !mine,
    );
  };
  useEffect(() => boardTakes((fund, mine) => takeFund.current(fund, mine)), []);
  // A fund of the player's own that the hints replaced, for as long as it is not what the board holds.
  const mineKept = useFundKept(lv.id);

  // After a keyboard or menu edit, focus follows the ticket that was acted on.
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    focusNext.current = null;
    document.querySelector<HTMLElement>(`.playbook .ticket[data-id="${id}"]`)?.focus();
  });
  /** Select a ticket, and (for keyboard and menu edits) move focus to it. */
  const settle = (id: string | null, focus: boolean) => {
    s.select(id);
    if (focus) focusNext.current = id ?? pb.root;
  };

  /** Put a ticket and everything under it under a branch ticket, right after a leaf, or at the end of Start. */
  const placeSub = (target: string | null, sub: Subtree, focus: boolean) => {
    const t = target ? pb.nodes[target] : undefined;
    let parent = pb.root;
    let index = rootCh.length;
    if (target && t && hasChildren(t)) {
      parent = target;
      index = t.ch.length;
    } else if (target && t) {
      parent = parentOf(pb, target) ?? pb.root;
      index = (pb.nodes[parent] as { ch: string[] }).ch.indexOf(target) + 1;
    }
    const [next, nid] = graft(pb, parent, index, sub);
    if (!nid) return;
    commit(next);
    settle(nid, focus);
  };
  const add = (part: PartDef) => {
    // A clicked part goes under the selected branch ticket, right after a selected leaf, or to the
    // end of Start. A lesson's step that says where its ticket goes takes it nowhere else (gate.ts).
    const t = s.selected ? pb.nodes[s.selected] : undefined;
    const under = s.selected && t && hasChildren(t) ? s.selected : null;
    const beside = !under && s.selected && t ? parentOf(pb, s.selected) : null;
    const parent = under ?? beside ?? pb.root;
    const sibs = (pb.nodes[parent] as { ch: string[] }).ch;
    if (!mayLand({ parent, index: beside ? sibs.indexOf(s.selected!) + 1 : sibs.length }))
      return landRefused();
    if (part.sub) return placeSub(s.selected, part.sub, false);
    const [next, id] = addNode(pb, s.selected, part.node);
    commit(next);
    s.select(id);
  };
  /** Add a part under a branch ticket, or right after a leaf. */
  const addAt = (target: string, part: PartDef) => {
    if (part.sub) return placeSub(target, part.sub, true);
    const n = part.node;
    const [next, id] = addNode(pb, target, hasChildren(n) ? { ...n, ch: [] } : { ...n });
    commit(next);
    settle(id, true);
  };
  const remove = (id: string, focus = false) => {
    const pid = parentOf(pb, id);
    if (!pid) return;
    // Selection moves to the neighbour, so a run of deletes or moves can carry on.
    const sibs = (pb.nodes[pid] as { ch: string[] }).ch;
    const at = sibs.indexOf(id);
    const neighbour = sibs[at + 1] ?? sibs[at - 1] ?? (pid === pb.root ? null : pid);
    commit(removeNode(pb, id));
    settle(neighbour, focus);
  };
  const reorder = (id: string, dir: -1 | 1) => commit(moveNode(pb, id, dir));
  const duplicate = (id: string) => {
    const [next, nid] = duplicateNode(pb, id);
    if (!nid) return;
    commit(next);
    settle(nid, true);
  };

  const [clip, setClip] = useState<Subtree | null>(null);
  const copy = (id: string, cut = false) => {
    const sub = copySubtree(pb, id);
    if (!sub) return;
    setClip(sub);
    const n = subtreeSize(sub);
    say(`${cut ? 'Cut' : 'Copied'} ${n} ticket${n > 1 ? 's' : ''}. Paste with ${keys('V')}.`);
    if (cut) remove(id, true);
  };
  /** Paste under a branch ticket, right after a leaf, or (with nothing chosen) at the end of Start. */
  const paste = (target: string | null) => {
    if (clip) placeSub(target, clip, true);
  };
  /** Keep a ticket, with everything under it, as a part of the player's own. */
  const saveAsPart = (id: string) => {
    const sub = copySubtree(pb, id);
    const top = pb.nodes[id];
    if (!sub || !top) return;
    const name = describe(top, lv.coin).slice(0, 40);
    const pid = s.saveMyPart(name, seat.cls, sub);
    say('Saved under My parts. Give it a name.');
    setAsk({ kind: 'name', id: pid, was: name });
  };

  const undo = () => {
    const to = history.undo();
    if (to && s.selected && !to.nodes[s.selected]) s.select(null);
  };
  const redo = () => {
    const to = history.redo();
    if (to && s.selected && !to.nodes[s.selected]) s.select(null);
  };

  // ── The board: zoom and how it is drawn ──
  const paneRef = useRef<HTMLDivElement | null>(null);
  const setZoom = (z: number) =>
    s.setBoard({ zoom: Math.round(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z)) * 100) / 100 });
  const zoomBy = (d: number) => setZoom(board.zoom + (Math.abs(d) < 0.01 ? Math.sign(d) * 0.01 : d));
  const zoomToFit = () => {
    const pane = paneRef.current;
    const canvas = pane?.querySelector<HTMLElement>('.tree-canvas');
    if (!pane || !canvas) return;
    const fit = Math.min(
      pane.clientWidth / Number.parseFloat(canvas.style.width),
      pane.clientHeight / Number.parseFloat(canvas.style.height),
    );
    setZoom(Math.floor(fit * 20) / 20);
  };

  // ── Menus ──
  const [menu, setMenu] = useState<MenuState | null>(null);
  const openMenu = (next: MenuState) =>
    setMenu((m) => (m && m.kind === next.kind && m.id === next.id && m.part === next.part ? m : next));
  const openTicketMenu = (id: string, at: MenuPoint) => openMenu({ kind: 'ticket', id, at });

  /** Every part this level has unlocked, as a second menu page. */
  const partEntries = (pick: (part: PartDef) => void): MenuEntry[] =>
    groups.flatMap((g) => {
      const open = g.parts.filter((p) => !p.locked);
      if (open.length === 0) return [];
      return [
        { head: g.label },
        ...open.map((p) => ({
          label: p.label,
          mark: <PartMark id={p.sub ? 'memory' : p.id} kind={p.kind} />,
          run: () => pick(p),
        })),
      ];
    });

  const ticketMenu = (id: string): { title: string; about?: MenuAbout; items: MenuEntry[] } | null => {
    const node = pb.nodes[id];
    if (!node) return null;
    const branch = hasChildren(node);
    if (id === pb.root)
      return {
        title: 'Start',
        items: [
          { label: 'Add a part', sub: partEntries((n) => addAt(id, n)) },
          { label: 'Paste', hint: keys('V'), disabled: !clip, run: () => paste(id) },
        ],
      };
    const pid = parentOf(pb, id) ?? pb.root;
    const sibs = (pb.nodes[pid] as { ch: string[] }).ch;
    const at = sibs.indexOf(id);
    const before = at > 0 ? pb.nodes[sibs[at - 1]!] : undefined;
    return {
      title: describe(node, lv.coin),
      about: { kind: colourOf(node), lead: nodeKindLabel(node) },
      items: [
        {
          label: branch ? 'Add a part under this' : 'Add a part after this',
          sub: partEntries((n) => addAt(id, n)),
        },
        SEP,
        { label: 'Duplicate', hint: keys('D'), run: () => duplicate(id) },
        { label: 'Copy', hint: keys('C'), run: () => copy(id) },
        { label: 'Cut', hint: keys('X'), run: () => copy(id, true) },
        {
          label: branch ? 'Paste under this' : 'Paste after this',
          hint: keys('V'),
          disabled: !clip,
          run: () => paste(id),
        },
        SEP,
        { label: 'Move earlier', hint: 'Alt+←', disabled: at <= 0, run: () => reorder(id, -1) },
        { label: 'Move later', hint: 'Alt+→', disabled: at >= sibs.length - 1, run: () => reorder(id, 1) },
        { label: 'Move out a level', disabled: pid === pb.root, run: () => commit(outdentNode(pb, id)) },
        {
          label: 'Move under the ticket before',
          disabled: !before || !hasChildren(before),
          run: () => commit(indentNode(pb, id)),
        },
        SEP,
        {
          label: node.kind !== 'root' && node.off ? 'Unmute' : 'Mute',
          run: () => commit(toggleMute(pb, id)),
        },
        {
          label: 'Mute the others beside it',
          disabled: sibs.length < 2 || muteOthers(pb, id) === pb,
          run: () => commit(muteOthers(pb, id)),
        },
        ...(branch && node.ch.length > 0
          ? [
              {
                label: folded.has(id) ? 'Unfold this branch' : 'Fold this branch',
                run: () => s.toggleFold(id),
              },
            ]
          : []),
        { label: 'Save as my part', run: () => saveAsPart(id) },
        SEP,
        { label: 'Delete', hint: 'Del', danger: true, run: () => remove(id, true) },
      ],
    };
  };

  const gridMenu = (): MenuEntry[] => [
    { label: 'Add a part', sub: partEntries((n) => addAt(pb.root, n)) },
    { label: 'Paste', disabled: !clip, run: () => paste(null) },
    SEP,
    { label: 'Undo', hint: keys('Z'), disabled: !history.canUndo, run: undo },
    { label: 'Redo', hint: keys('Z', true), disabled: !history.canRedo, run: redo },
    { label: 'Unmute every ticket', disabled: unmuteAll(pb) === pb, run: () => commit(unmuteAll(pb)) },
    SEP,
    { label: 'Zoom in', keepOpen: true, run: () => zoomBy(0.1) },
    { label: 'Zoom out', keepOpen: true, run: () => zoomBy(-0.1) },
    { label: 'Zoom to fit', run: zoomToFit },
    { label: 'Actual size', hint: `${Math.round(board.zoom * 100)}%`, run: () => setZoom(1) },
    SEP,
    { label: 'Grid dots', checked: board.grid, keepOpen: true, run: () => s.setBoard({ grid: !board.grid }) },
    {
      label: 'Compact tickets',
      checked: board.compact,
      keepOpen: true,
      run: () => s.setBoard({ compact: !board.compact }),
    },
    {
      label: 'Firing meters',
      checked: board.meters,
      keepOpen: true,
      run: () => s.setBoard({ meters: !board.meters }),
    },
    {
      label: 'Fold every branch',
      disabled: branchIds(pb).every((id) => folded.has(id)),
      run: () => s.setFolds(branchIds(pb)),
    },
    { label: 'Unfold every branch', disabled: folded.size === 0, run: () => s.setFolds([]) },
    SEP,
    { label: 'Save a version', run: saveNow },
    {
      label: 'Load a version',
      disabled: versions.length === 0,
      sub: versions
        .map((v, k) => ({
          label: `Version ${k + 1}, ${plural(nodeCount(v), 'ticket')}`,
          checked: JSON.stringify(v) === JSON.stringify(pb),
          run: () => loadVersion(v),
        }))
        .reverse(),
    },
    SEP,
    { label: 'Copy share code', run: copyCode },
    { label: 'Import a share code', run: () => setAsk({ kind: 'import' }) },
    {
      label: 'Back to your last run',
      disabled: !ranPb || JSON.stringify(ranPb) === JSON.stringify(pb),
      run: backToLastRun,
    },
    // Only while there is one to put back: the fund the player had before the hints put theirs here.
    ...(mineKept ? [{ label: `Put my ${myFund} back`, run: () => putMineBack(lv.id) }] : []),
    { label: 'Start with an empty board', danger: true, disabled: nodeCount(pb) === 0, run: emptyBoard },
    { label: 'Reset to starter', danger: true, run: resetToStarter },
  ];

  const partMenu = (part: PartDef): MenuEntry[] => [
    {
      label:
        selectedNode && !hasChildren(selectedNode)
          ? 'Add after the selected ticket'
          : 'Add under the selected ticket',
      disabled: !selectedNode || !!part.locked,
      run: () => add(part),
    },
    { label: 'Add at Start level', disabled: !!part.locked, run: () => addAt(pb.root, part) },
    ...(part.mine
      ? [
          SEP,
          { label: 'Rename', run: () => setAsk({ kind: 'name', id: part.mine!, was: part.label }) },
          { label: 'Delete this part', danger: true, run: () => s.removeMyPart(part.mine!) },
        ]
      : []),
  ];

  const open =
    menu?.kind === 'ticket' && menu.id
      ? ticketMenu(menu.id)
      : menu?.kind === 'part' && menu.part
        ? {
            title: menu.part.label,
            about: { kind: menu.part.kind, lead: 'Part' },
            items: partMenu(menu.part),
          }
        : menu?.kind === 'grid'
          ? { title: 'Board', items: gridMenu() }
          : null;

  // ── Drag and snap ──
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
  );
  const [drag, setDrag] = useState<Drag | null>(null);
  const [target, setTarget] = useState<SlotTarget | null>(null);
  const [placed, setPlaced] = useState<string | null>(null);
  const placedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slotOf = (over: Over | null): SlotTarget | null => {
    const d = over?.data.current as Partial<SlotTarget> | undefined;
    const parent = d?.parent ? pb.nodes[d.parent] : undefined;
    if (!d?.parent || !parent || !hasChildren(parent)) return null;
    return { parent: d.parent, index: d.index ?? parent.ch.length, ...(d.after ? { after: d.after } : {}) };
  };
  // Where a carried ticket would be left loose: the pointer, in board pixels at actual size.
  const [loosePt, setLoosePt] = useState<BoardPoint | null>(null);
  const boardPoint = (e: DragMoveEvent | DragEndEvent): BoardPoint | null => {
    const at = e.activatorEvent ? getEventCoordinates(e.activatorEvent) : null;
    const canvas = paneRef.current?.querySelector<HTMLElement>('.tree-canvas');
    if (!at || !canvas) return null;
    const r = canvas.getBoundingClientRect();
    const k = r.width / canvas.offsetWidth || 1;
    return {
      x: Math.max(0, Math.round((at.x + e.delta.x - r.left) / k - 28)),
      y: Math.max(0, Math.round((at.y + e.delta.y - r.top) / k - 18)),
    };
  };
  /** A place a lesson's step does not take a ticket is no place at all: nothing lights up there (gate.ts). */
  const taken = (t: SlotTarget | null) => (t && mayLand({ parent: t.parent, index: t.index }) ? t : null);
  const onDragMove = (e: DragMoveEvent) => {
    const pt = e.over?.id === 'board' && mayLand('loose') ? boardPoint(e) : null;
    setLoosePt((was) => (was?.x === pt?.x && was?.y === pt?.y ? was : pt));
  };
  const onDragStart = (e: DragStartEvent) => {
    const d = e.active.data.current as Partial<PartDrag & { id: string }> | undefined;
    setMenu(null);
    setTarget(null);
    setDrag(d?.part ? { kind: 'part', part: d.part } : d?.id ? { kind: 'ticket', id: d.id } : null);
  };
  const onDragOver = (e: DragOverEvent) => {
    const t = taken(slotOf(e.over));
    setTarget((was) =>
      was?.parent === t?.parent && was?.index === t?.index && was?.after === t?.after ? was : t,
    );
  };
  const onDragEnd = (e: DragEndEvent) => {
    const aimed = slotOf(e.over);
    const t = taken(aimed);
    const d = drag;
    const pt = e.over?.id === 'board' && mayLand('loose') ? boardPoint(e) : null;
    setDrag(null);
    setTarget(null);
    setLoosePt(null);
    // Let go over a place the lesson's step does not take it: it goes back, and the coach says why.
    if (d && !t && !pt && (aimed || e.over?.id === 'board')) landRefused();
    if (!d || (!t && !pt)) return;
    let landed = '';
    if (!t && pt) {
      const [next, id] =
        d.kind === 'ticket'
          ? [loosen(pb, d.id, pt.x, pt.y), d.id]
          : addLoose(pb, pt.x, pt.y, d.part.sub ?? d.part.node);
      if (next === pb || !id) return;
      commit(next);
      landed = id;
    } else if (!t) {
      return;
    } else if (d.kind === 'ticket') {
      const next = placeNode(pb, d.id, t.parent, t.index);
      if (next === pb) return;
      commit(next);
      landed = d.id;
    } else {
      const [next, id] = d.part.sub
        ? graft(pb, t.parent, t.index, d.part.sub)
        : insertNode(pb, t.parent, t.index, d.part.node);
      if (!id) return;
      commit(next);
      landed = id;
    }
    s.select(landed);
    setPlaced(landed);
    if (placedTimer.current) clearTimeout(placedTimer.current);
    placedTimer.current = setTimeout(() => setPlaced(null), 520);
  };
  const onDragCancel = () => {
    setDrag(null);
    setTarget(null);
    setLoosePt(null);
  };
  const carried = drag?.kind === 'ticket' ? pb.nodes[drag.id] : drag?.part.node;
  const carriedExtra =
    drag?.kind === 'ticket'
      ? subtreeSize(copySubtree(pb, drag.id) ?? { root: '', nodes: {} }) - 1
      : drag?.part.sub
        ? subtreeSize(drag.part.sub) - 1
        : 0;

  const onKey = (id: string, e: KeyboardEvent<HTMLButtonElement>) => {
    if (isMenuKey(e)) {
      e.preventDefault();
      s.select(id);
      openTicketMenu(id, menuPoint({ clientX: 0, clientY: 0, currentTarget: e.currentTarget }));
      return;
    }
    if (id === pb.root) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove(id, true);
    } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      reorder(id, -1);
    } else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowRight')) {
      e.preventDefault();
      reorder(id, 1);
    }
  };

  // Board shortcuts, wherever focus is in the workshop (but never while typing in a field).
  const shortcut = (e: globalThis.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || menu || drag || showDesk) return;
    const t = e.target instanceof Element ? e.target : null;
    if (t?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]'))
      return;
    const k = e.key.toLowerCase();
    if (k === 'z' || k === 'y') {
      e.preventDefault();
      if (k === 'y' || e.shiftKey) redo();
      else undo();
      return;
    }
    if (e.shiftKey) return;
    if (k === 'v') {
      if (!clip) return;
      e.preventDefault();
      paste(s.selected);
      return;
    }
    const sel = s.selected && s.selected !== pb.root && pb.nodes[s.selected] ? s.selected : null;
    if (!sel) return;
    if (k === 'c') {
      // Leave copying selected text alone.
      if (window.getSelection()?.isCollapsed === false) return;
      e.preventDefault();
      copy(sel);
    } else if (k === 'x') {
      e.preventDefault();
      copy(sel, true);
    } else if (k === 'd') {
      e.preventDefault();
      duplicate(sel);
    }
  };
  const shortcutRef = useRef(shortcut);
  shortcutRef.current = shortcut;
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => shortcutRef.current(e);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  /** Why the last press of Run session came to nothing, as a sentence. */
  const [runFailed, setRunFailed] = useState<string | null>(null);
  const run = async () => {
    // A language model reads the day's news before the session can start.
    const asks = loadout.desk.readers.some((r) => r.model === 'llm');
    s.setBusy(asks ? 'Reading the news…' : 'Running the session…');
    setRunFailed(null);
    s.saveVersion(pb);
    s.markRan(loadout);
    try {
      const levelId = s.levelId;
      // Something to race on the same market: your last run here, or the starter fund the first time.
      const last = lastLines.get(levelId);
      const starter = starterLoadout(lv);
      const fresh = !last && JSON.stringify(loadout) !== JSON.stringify(starter);
      const [shown, first] = await Promise.all([
        simWorker().run(levelId, loadout, bot),
        fresh ? simWorker().run(levelId, starter) : null,
      ]);
      const pace: Pace | undefined = last
        ? { kind: 'last', pnl: last }
        : first
          ? { kind: 'starter', pnl: runSeries(first).you.pnl }
          : undefined;
      lastLines.set(levelId, runSeries(shown).you.pnl);
      s.setRun(pace ? { ...shown, pace } : shown);
      s.go('arena');
      checkStars(levelId, loadout, shown.metrics);
    } catch (err) {
      // The button is back: pressing it tries again.
      setRunFailed(simFailure(err));
    } finally {
      s.setBusy(null);
    }
  };

  return (
    <main className="workshop board" data-dragging={drag ? '' : undefined}>
      {/* The screen's name, for a screen reader: the bar under it has no room for one. */}
      <h1 className="sr-only">Workshop</h1>
      <header className="mission">
        <div className="mission-id">
          <div className="mission-text">
            <LevelMenu lv={lv} />
            <div className="mission-tags">
              <Tip
                info={
                  lv.coin
                    ? {
                        title: `${lv.coin.name} (${lv.coin.coin})`,
                        what: `A practice coin market modelled on ${lv.scenario.modelledOn}. It never shuts: the session ends, and whatever is still open then is closed at the Street’s price.`,
                        also: COIN_PRACTICE,
                        why: lv.brief,
                      }
                    : {
                        title: 'The market',
                        what: `A practice market modelled on ${lv.scenario.modelledOn}.`,
                        why: lv.brief,
                      }
                }
              >
                <button type="button" className="tip-btn chip-tag">
                  {/* The market is made up: a date is only ever what it is modelled on. */}
                  <strong>{lv.scenario.synth.symbol}</strong>{' '}
                  {lv.scenario.real ? `modelled on ${shortDate(lv.scenario.real.date)}` : 'practice day'}
                </button>
              </Tip>
              <Tip
                info={{
                  title: seat.cls === 'maker' ? 'Maker' : 'Scalper',
                  what:
                    seat.cls === 'maker'
                      ? 'This bot is a market maker: it quotes both sides and earns the spread from traders who cross it.'
                      : 'This bot is a scalper: it decides every tick and trades quickly, taking or posting.',
                }}
              >
                <button type="button" className="tip-btn chip-tag">
                  {seat.cls === 'maker' ? 'Maker' : 'Scalper'}
                </button>
              </Tip>
              {lv.rivals.map((id) => {
                const r = RIVAL_BY_ID.get(id)!;
                return (
                  <Tip
                    key={id}
                    info={{
                      title: r.name,
                      what: marketWords(r.tell, lv.coin),
                      try: 'Read their playbook in the analyst column once you have a star here.',
                    }}
                  >
                    <button type="button" className="tip-btn chip-tag rival">
                      vs <strong>{r.name}</strong>
                    </button>
                  </Tip>
                );
              })}
              <InfoDot
                info={{
                  title: lv.title,
                  what: lv.brief,
                  ...(lv.coin ? { also: `Modelled on ${lv.scenario.modelledOn}.` } : {}),
                  why: lv.lesson,
                }}
                label="Mission brief"
              />
              {lesson && (
                <button
                  type="button"
                  className="btn btn-quiet level-lesson"
                  title={`A lesson of the tutorial, played on this level: ${lesson.blurb}`}
                  onClick={() => openWalk(lesson.id)}
                >
                  Lesson: {lesson.title}
                </button>
              )}
              {!inLesson && <HintsSwitch levelId={lv.id} />}
            </div>
          </div>
        </div>
        <Goals lv={lv} pb={pb} measured={m.draft} earned={earned} />
        <div className="mission-run">
          <div className="slots-readout">
            {inLesson && <Slots used={used} budget={limit} />}
            <Tip
              info={{
                title: 'Slots',
                what:
                  seats.length > 1
                    ? `Each ticket uses one slot. ${inLesson ? 'This lesson allows' : 'The workshop allows'} ${limit} for each bot.`
                    : `Each ticket uses one slot. ${inLesson ? 'This lesson allows' : 'The workshop allows'} ${limit}.`,
                why: inLesson
                  ? 'A lesson keeps the bot small. In the workshop you have room for 100.'
                  : 'Simple bots are easier to read and break less on new days.',
              }}
            >
              <button type="button" className={`tip-btn slots-text${used > limit ? ' over' : ''}`}>
                {used} of {limit} slots
              </button>
            </Tip>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-big run-btn"
            onClick={run}
            disabled={problems.length > 0 || !!s.busy}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 2.5v11l9-5.5z" fill="currentColor" />
            </svg>
            {s.busy ?? 'Run session'}
          </button>
          {problems.length > 0 && (
            <p className="cant-run" role="status">
              Can’t run yet: {problems[0]!.msg}
              {problems.length > 1 ? ` (+${problems.length - 1} more)` : ''}
            </p>
          )}
          {runFailed && problems.length === 0 && !s.busy && (
            <p className="cant-run" role="alert">
              The session could not be run. {runFailed} Press Run session to try again.
            </p>
          )}
        </div>
      </header>

      {fundBar && (
        <nav className="fund-bar" aria-label="Your fund">
          <div className="fund-tabs" role="tablist" aria-label="What to work on">
            {seats.map((sl, k) => {
              const on = !showDesk && k === bot;
              const broken = problems.some((p) => p.bot === k);
              return (
                <button
                  key={sl.name}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  className="fund-tab"
                  onClick={() => s.setBot(k)}
                >
                  <span className="fund-tab-name">{sl.name}</span>
                  <span className="fund-tab-sub">
                    {broken ? 'needs fixing' : ACCOUNT_BY_ID.get(loadout.bots[k]!.account)!.name}
                  </span>
                </button>
              );
            })}
            {lv.desk && (
              <button
                type="button"
                role="tab"
                aria-selected={showDesk}
                className="fund-tab"
                onClick={() => s.setDeskOpen(true)}
              >
                <span className="fund-tab-name">News desk</span>
                <span className="fund-tab-sub">
                  {deskProblems.length ? 'needs fixing' : plural(loadout.desk.readers.length, 'reader')}
                </span>
              </button>
            )}
          </div>

          {!showDesk && (
            <div className="trade-type" data-dials={account.id === 'perp' ? '' : undefined}>
              <span className="trade-type-label">
                <Term k="tradeType">Trade type</Term>
              </span>
              <fieldset className="pick-seg" aria-label={`Trade type for the ${seat.name}`}>
                {seat.accounts.map((id) => {
                  const def = ACCOUNT_BY_ID.get(id)!;
                  return (
                    <Tip key={id} info={{ title: def.name, what: def.blurb, why: def.rules.join(' ') }}>
                      <button
                        type="button"
                        aria-pressed={id === account.id}
                        onClick={() => s.setAccount(bot, id)}
                      >
                        {ACCOUNT_SHORT[id]}
                      </button>
                    </Tip>
                  );
                })}
              </fieldset>
              {account.id === 'perp' && (
                <>
                  <span className="trade-type-label">
                    <Term k="leverageSetting">Leverage</Term>
                  </span>
                  <fieldset className="pick-seg dial-leverage" aria-label={`Leverage for the ${seat.name}`}>
                    {LEVERAGE_STOPS.filter((x) => x <= maxLeverage(seat)).map((x) => (
                      <Tip key={x} info={leverageInfo(x)}>
                        <button
                          type="button"
                          aria-pressed={x === dials.leverage}
                          onClick={() => s.setDials(bot, { leverage: x })}
                        >
                          {x}×
                        </button>
                      </Tip>
                    ))}
                  </fieldset>
                  <span className="trade-type-label">
                    <Term k="margin">Margin</Term>
                  </span>
                  <fieldset className="pick-seg dial-margin" aria-label={`Margin for the ${seat.name}`}>
                    {(['isolated', 'cross'] as const).map((mode) => (
                      <Tip key={mode} info={marginInfo(mode, dials.leverage)}>
                        <button
                          type="button"
                          aria-pressed={mode === dials.margin}
                          onClick={() => s.setDials(bot, { margin: mode })}
                        >
                          {mode === 'cross' ? 'Cross' : 'Isolated'}
                        </button>
                      </Tip>
                    ))}
                  </fieldset>
                </>
              )}
              <span className="trade-type-note">{tradeNote(account, dials)}</span>
            </div>
          )}
        </nav>
      )}

      {showDesk ? (
        <DeskPanel lv={lv} desk={loadout.desk} problems={deskProblems} onChange={s.setDesk} />
      ) : (
        <>
          <DndContext
            sensors={sensors}
            collisionDetection={nearestSlot}
            autoScroll={{ canScroll: (el) => el.classList.contains('tree-pane') }}
            onDragStart={onDragStart}
            onDragOver={onDragOver}
            onDragMove={onDragMove}
            onDragEnd={onDragEnd}
            onDragCancel={onDragCancel}
          >
            <Palette
              tier={lv.tier}
              cls={seat.cls}
              deny={seat.deny}
              mine={s.myParts}
              coin={lv.coin}
              onAdd={add}
              onMenu={(part, at) => openMenu({ kind: 'part', part, at })}
            />

            <section className="playbook" aria-label="Playbook">
              <div className="playbook-head">
                <h3>Playbook</h3>
                <span className="bot-name" title="Select Start to rename this bot">
                  {pb.name}
                </span>
                <div className="board-tools" role="toolbar" aria-label="Board tools">
                  <button
                    type="button"
                    className="tool-btn"
                    aria-label="Undo"
                    title={`Undo (${keys('Z')})`}
                    disabled={!history.canUndo}
                    onClick={undo}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M6 3.5 2.5 7 6 10.5M3 7h6.5a3.5 3.5 0 0 1 0 7H7" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="tool-btn"
                    aria-label="Redo"
                    title={`Redo (${keys('Z', true)})`}
                    disabled={!history.canRedo}
                    onClick={redo}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M10 3.5 13.5 7 10 10.5M13 7H6.5a3.5 3.5 0 0 0 0 7H9" />
                    </svg>
                  </button>
                  <span className="tool-rule" aria-hidden="true" />
                  <button
                    type="button"
                    className="tool-btn"
                    aria-label="Zoom out"
                    title="Zoom out"
                    disabled={board.zoom <= ZOOM_MIN}
                    onClick={() => zoomBy(-0.1)}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M3.5 8h9" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="tool-btn zoom-pct"
                    aria-label={`Zoom ${Math.round(board.zoom * 100)}%. Fit the playbook to the board`}
                    title="Zoom to fit"
                    onClick={zoomToFit}
                  >
                    {Math.round(board.zoom * 100)}%
                  </button>
                  <button
                    type="button"
                    className="tool-btn"
                    aria-label="Zoom in"
                    title="Zoom in"
                    disabled={board.zoom >= ZOOM_MAX}
                    onClick={() => zoomBy(0.1)}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M3.5 8h9M8 3.5v9" />
                    </svg>
                  </button>
                  <span className="tool-rule" aria-hidden="true" />
                  <button
                    type="button"
                    className="tool-btn board-menu-btn"
                    aria-haspopup="menu"
                    aria-expanded={menu?.kind === 'grid'}
                    title="Board options: view, share, reset"
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      openMenu({ kind: 'grid', at: { x: r.left, y: r.bottom + 4 } });
                    }}
                  >
                    Board
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="m4 6 4 4 4-4" />
                    </svg>
                  </button>
                </div>
                {note && (
                  <p className="share-note" role="status">
                    {note}
                  </p>
                )}
                {ask && (
                  <AskBar
                    key={ask.kind === 'name' ? ask.id : 'import'}
                    label={ask.kind === 'import' ? 'Paste a share code' : 'Name this part'}
                    start={ask.kind === 'name' ? ask.was : ''}
                    action={ask.kind === 'import' ? 'Import' : 'Save name'}
                    onDone={(text) => {
                      if (ask.kind === 'import') void importCode(text);
                      else {
                        s.renameMyPart(ask.id, text);
                        setAsk(null);
                      }
                    }}
                    onCancel={() => setAsk(null)}
                  />
                )}
              </div>
              <BoardPane
                paneRef={paneRef}
                grid={board.grid}
                onMenu={(at) => openMenu({ kind: 'grid', at })}
                onZoom={zoomBy}
                onClear={() => s.select(null)}
              >
                <TreeView
                  pb={pb}
                  selected={s.selected}
                  onSelect={s.select}
                  onKey={onKey}
                  usage={board.meters ? usage : null}
                  compact={board.compact}
                  zoom={board.zoom}
                  edit={{
                    dragging: drag ? (drag.kind === 'ticket' ? drag.id : '') : null,
                    target,
                    loose: loosePt,
                    placed,
                    onMenu: openTicketMenu,
                  }}
                  folded={folded}
                  onFold={s.toggleFold}
                  cap={cap}
                  coin={lv.coin}
                />
              </BoardPane>
            </section>

            <DragOverlay
              dropAnimation={null}
              zIndex={70}
              modifiers={drag?.kind === 'part' ? [carryByCorner] : undefined}
            >
              {carried ? (
                <Ghost
                  node={carried}
                  extra={carriedExtra}
                  compact={board.compact}
                  zoom={drag?.kind === 'ticket' ? board.zoom : 1}
                  coin={lv.coin}
                />
              ) : null}
            </DragOverlay>
          </DndContext>

          {menu && open && (
            <ContextMenu
              key={`${menu.kind}:${menu.id ?? menu.part?.id ?? ''}:${menu.at.x}:${menu.at.y}`}
              at={menu.at}
              label={
                menu.kind === 'grid'
                  ? 'Board options'
                  : menu.kind === 'part'
                    ? 'Part options'
                    : 'Ticket options'
              }
              title={open.title}
              about={'about' in open ? open.about : null}
              items={open.items}
              onClose={() => setMenu(null)}
            />
          )}

          <Inspector
            node={selectedNode}
            isRoot={s.selected === pb.root}
            tier={lv.tier}
            cls={seat.cls}
            deny={seat.deny}
            cap={cap}
            coin={lv.coin}
            botName={pb.name}
            onRename={(name) => commit({ ...pb, name: name.trim().slice(0, 60) || pb.name }, 'rename')}
            onChange={(n) => s.selected && commit(updateNode(pb, s.selected, n), `edit:${s.selected}`)}
          />
        </>
      )}

      <aside className="analyst" aria-label="Analyst">
        <div className="analyst-head">
          <h3>Analyst</h3>
          <span
            className={`measuring${m.pending || (!m.draft && problems.length === 0) ? ' on' : ''}`}
            role="status"
          >
            {problems.length > 0
              ? 'Fix what stops the run to measure it'
              : m.pending || !m.draft
                ? loadout.desk.readers.some((r) => r.model === 'llm')
                  ? 'A language model is reading 20 days of news…'
                  : 'Measuring on 20 hidden days…'
                : m.error
                  ? `Measurement failed: ${m.error}`
                  : fixes
                    ? `${fixes} thing${fixes > 1 ? 's' : ''} to fix`
                    : 'All clear'}
          </span>
        </div>
        <ToolStack readings={readings} pinned={['impact']} />
        <Scouting rivals={lv.rivals} unlocked={earned.some(Boolean)} coin={lv.coin} />
        {lv.example && (
          <section className="tool-card house-fund" aria-label="A worked example">
            <header className="tool-head">
              <h4 className="tool-name">{lv.example.name}</h4>
            </header>
            <p className="tool-headline">{lv.example.blurb}</p>
            {!earned.some(Boolean) ? (
              <p className="tool-headline">Earn a star here to load it.</p>
            ) : swapping ? (
              <div className="house-fund-ask" role="alert">
                <span>This replaces both of your boards, their trade types and your news desk.</span>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    s.setFund(lv.example!.loadout);
                    setSwapping(false);
                    say(`${lv.example!.name} is loaded: both boards, both trade types and the news desk.`);
                  }}
                >
                  Replace my fund
                </button>
                <button type="button" className="btn btn-quiet" onClick={() => setSwapping(false)}>
                  Keep mine
                </button>
              </div>
            ) : (
              <button type="button" className="btn" onClick={() => setSwapping(true)}>
                Load it to take apart
              </button>
            )}
          </section>
        )}
      </aside>
    </main>
  );
}
