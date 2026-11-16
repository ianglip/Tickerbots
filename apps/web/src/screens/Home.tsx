/**
 * The main menu: what a returning player lands on. One column of entries, each with
 * a line on where things stand, and the pit alive behind it (see ui/Backdrop.tsx).
 *
 * It works like a game menu: pointing at an entry selects it, the arrow keys move,
 * Enter chooses. Tutorial and Campaign each open a list beside the menu: the tutorial's
 * lessons with where the player stopped in each, and the campaign's levels.
 *
 * Above the entries is what to do next, as buttons that say what a press does. While the tutorial
 * is unfinished and not skipped, and the player is still on its level, that is one gold button: the
 * lesson to take, in words that name the tutorial. After that there are two: a campaign goal (the
 * level to play and the next star to earn there) on the gold plate, and under it a Competitive build,
 * the same shape as an outline. The menu opens with the first selected, so Enter plays.
 *
 * The tutorial is optional: while it is neither finished nor skipped, the Tutorial entry's row holds
 * a small second button after its title, Skip. Tutorial and Campaign are entries whatever the progress.
 */
import {
  CAMPAIGNS,
  LEVEL_BY_ID,
  type LevelDef,
  levelNumber,
  levelsOf,
  MARKETS,
  type Market,
  marketOf,
} from '@tb/content';
import type { LadderState } from '@tb/ladder';
import {
  type CSSProperties,
  Fragment,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { LESSONS } from '../academy/lessons.ts';
import { MusicControl } from '../audio/MusicControl.tsx';
import { nextUp, openWalk, stateOf, tutorialDone } from '../guide/start.ts';
import type { Walk } from '../guide/types.ts';
import { TOURS, TUTORIAL } from '../guide/walks/index.ts';
import { HOSTED } from '../hosted.ts';
import { whole } from '../ladder/words.ts';
import { type HomePanel, isUnlocked, type Stars, useStore, type WalkProgress } from '../store.ts';
import { levelTag, plural } from '../ui/format.ts';
import { Tip } from '../ui/Tip.tsx';
import '../styles/home.css';

const NO_STARS: Stars = [false, false, false];

interface Entry {
  id: string;
  label: string;
  /** A line on where the entry stands, or on what it is. Options needs none. */
  note?: string;
  /** The note only describes the entry; small screens leave it out. */
  about?: boolean;
  /** The list this entry opens beside the menu. */
  panel?: HomePanel;
  run(): void;
}

/** What a button above the menu does, in its own words, and a line on where that stands. */
interface Next {
  label: string;
  note: string;
  run(): void;
}

/**
 * The button for a lesson of the tutorial: start it, or carry on from the step it was put down at.
 * Its words name the tutorial, so that it is never taken for the campaign.
 */
function lessonNext(walk: Walk, prog: WalkProgress | undefined): Next {
  const n = TUTORIAL.indexOf(walk) + 1;
  const run = () => openWalk(walk.id);
  if (stateOf(walk, prog) === 'going')
    return {
      label: 'Carry on with the tutorial',
      note: `Lesson ${n} of ${TUTORIAL.length}, ${walk.title}: step ${prog!.step + 1} of ${walk.steps.length}`,
      run,
    };
  return n === 1
    ? { label: 'Start the tutorial', note: 'Build your first bot in about five minutes', run }
    : { label: `Start tutorial lesson ${n}`, note: `${walk.title}: about five minutes`, run };
}

/** The two campaigns as the menu names them. */
const CAMPAIGN_NAME: Record<Market, string> = { stocks: 'Stocks', crypto: 'Crypto' };

/**
 * The campaign goal: the level last played if it still has a star to earn, else the first open level
 * of the same campaign that does, with the next star to earn there in the star's own words.
 */
function campaignNext(last: LevelDef, progress: Record<string, Stars>, open: (id: string) => void): Next {
  const todo = (l: LevelDef) => l.stars.findIndex((_, k) => !progress[l.id]?.[k]);
  const at =
    todo(last) >= 0 ? last : levelsOf(marketOf(last)).find((l) => isUnlocked(l.id, progress) && todo(l) >= 0);
  const level = at ?? last;
  return {
    label: `Play ${level.coin ? 'crypto' : 'campaign'} level ${levelNumber(level)}`,
    note: at
      ? `${at.title}. Next star: ${at.stars[todo(at)]!.label}`
      : 'Every star is earned. Play any level again.',
    run: () => open(level.id),
  };
}

/**
 * The Competitive offer: build a bot, or carry on with the one the player entered last. It reads what
 * the store keeps from the last visit to Competitive (null before one): nothing is asked of the service
 * from the menu.
 */
function competitiveNext(ladder: LadderState | null, campaign: Market, open: (arena?: string) => void): Next {
  const ofCampaign = (id: string) => {
    const l = LEVEL_BY_ID.get(id);
    return !!l && marketOf(l) === campaign;
  };
  const mine = (ladder?.arenas ?? [])
    .filter((a) => a.mine !== null && ofCampaign(a.levelId))
    .sort((a, b) => b.mine!.enteredAt - a.mine!.enteredAt)[0];
  if (!mine?.mine)
    return {
      label: 'Build a bot for Competitive',
      note: 'Enter a bot in an arena and play ranked matches',
      run: () => open(),
    };
  return {
    label: 'Carry on with your Competitive bot',
    note: `${LEVEL_BY_ID.get(mine.levelId)!.title} arena: rating ${whole(mine.mine.rating)}`,
    run: () => open(mine.levelId),
  };
}

function Lock() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2M3.5 7h9v6.5h-9z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Move focus through a list of buttons with the arrow keys, skipping disabled ones. `from` is the
 * button the move starts at, when that is not the one with the focus.
 */
function step(
  list: (HTMLButtonElement | null)[],
  e: KeyboardEvent,
  from?: HTMLButtonElement | null,
): boolean {
  const open = list.filter((b): b is HTMLButtonElement => b !== null && !b.disabled);
  const at = open.indexOf(from ?? (document.activeElement as HTMLButtonElement));
  const to =
    e.key === 'ArrowDown'
      ? (at + 1) % open.length
      : e.key === 'ArrowUp'
        ? (at - 1 + open.length) % open.length
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? open.length - 1
            : -1;
  if (to < 0 || open.length === 0) return false;
  e.preventDefault();
  open[to]!.focus();
  return true;
}

/**
 * One lesson in the Tutorial's list: its state (not started, stopped at a step, finished) and the one
 * thing a press does about it (start, carry on, play again).
 */
function LessonRow({
  walk,
  n,
  prog,
  next,
  set,
}: {
  walk: Walk;
  /** Its number in the tutorial; null for a tour, which has none. */
  n: number | null;
  prog: WalkProgress | undefined;
  /** The lesson to take next: its action is the list's one loud thing. */
  next: boolean;
  set(el: HTMLButtonElement | null): void;
}) {
  const state = stateOf(walk, prog);
  const total = walk.steps.length;
  return (
    <button
      type="button"
      className="home-level home-lesson"
      data-walk={walk.id}
      data-state={state}
      data-next={next || undefined}
      data-tour={n === null ? '' : undefined}
      ref={set}
      onClick={() => openWalk(walk.id)}
    >
      <span className="home-level-num num" aria-hidden="true">
        {state === 'done' ? '✓' : (n ?? '›')}
      </span>
      <span className="home-level-text">
        <span className="home-level-title">{walk.title}</span>
        <span className="home-level-sub">{walk.blurb}</span>
      </span>
      <span className="home-level-side">
        <span className="home-lesson-go">
          {state === 'done' ? 'Play again' : state === 'going' ? 'Carry on' : 'Start'}
        </span>
        <span className="home-level-tag">
          {state === 'done'
            ? 'Finished'
            : state === 'going'
              ? `Stopped at step ${prog!.step + 1} of ${total}`
              : 'Not started'}
        </span>
      </span>
    </button>
  );
}

export function Home() {
  const {
    progress,
    academy,
    walks,
    resume,
    levelId,
    tutorialSkipped,
    ladder,
    homePanel: panel,
    setHomePanel,
    go,
    openLevel,
    closeLesson,
    setOptions,
    skipTutorial,
    setArena,
    setPrefs,
  } = useStore();
  // The campaign the game is on: the stock pits or the coin markets. The Campaign list switches it.
  const campaign = useStore((s) => s.prefs.campaign);
  const levels = levelsOf(campaign);
  const [sel, setSel] = useState(0);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  /** The rows of the list that is open, top to bottom. */
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const panelId = useId();

  const total = levels.length * 3;
  const earned = levels.reduce((n, l) => n + (progress[l.id] ?? NO_STARS).filter(Boolean).length, 0);
  const passed = LESSONS.filter((l) => academy?.[l.id]?.passed).length;

  // The campaign opens on the level last played; the tutorial, on the lesson to take next.
  // A level of the other campaign is not where this one opens: it opens on its own first level.
  const last = LEVEL_BY_ID.get(resume?.kind === 'level' ? resume.id : levelId);
  const level = last && marketOf(last) === campaign ? last : levels[0]!;
  const lessonsDone = tutorialDone(walks);
  const upNext = nextUp(walks);

  // The tutorial can be skipped until it is finished or has been skipped.
  const canSkip = upNext !== null && !tutorialSkipped;
  // What to do next. While the tutorial can be skipped and the player is still on its level, that is
  // the lesson to take. After that it is two things: a campaign goal, and a Competitive build.
  // The tutorial is played on the stock campaign's first level.
  const lesson =
    upNext && canSkip && level === levelsOf('stocks')[0] ? lessonNext(upNext, walks[upNext.id]) : null;
  const offers: Next[] = lesson
    ? [lesson]
    : [
        campaignNext(level, progress, openLevel),
        competitiveNext(ladder, campaign, (arena) => {
          if (arena) setArena(arena);
          go('ladder');
        }),
      ];
  /** The menu's buttons in key order: the offers, then the entries. */
  const lead = offers.length;

  const toggle = (which: HomePanel) => setHomePanel(panel === which ? null : which);
  const all: Entry[] = [
    {
      id: 'tutorial',
      label: 'Tutorial',
      // Skipped, the row says plainly where the lessons stand: they are all still here.
      note: !upNext
        ? `All ${TUTORIAL.length} lessons finished`
        : tutorialSkipped
          ? `${lessonsDone} of ${plural(TUTORIAL.length, 'lesson')} finished`
          : `Lesson ${TUTORIAL.indexOf(upNext) + 1} of ${TUTORIAL.length}: ${upNext.title}`,
      panel: 'tutorial',
      run: () => toggle('tutorial'),
    },
    {
      id: 'campaign',
      label: 'Campaign',
      note: `${CAMPAIGN_NAME[campaign]}, ${earned} of ${total} stars`,
      panel: 'campaign',
      run: () => toggle('campaign'),
    },
    {
      id: 'competitive',
      label: 'Competitive',
      note: 'Ranked matches',
      about: true,
      run: () => go('ladder'),
    },
    {
      id: 'academy',
      label: 'Academy',
      note: `${passed} of ${LESSONS.length} labs passed`,
      run: () => {
        closeLesson();
        go('academy');
      },
    },
    {
      id: 'live',
      label: 'Test arena',
      note: 'Run a bot through a whole session, practice or real',
      about: true,
      run: () => go('live'),
    },
    {
      id: 'options',
      label: 'Options',
      run: () => setOptions(true),
    },
  ];
  const entries = all.filter((e) => !HOSTED || e.id !== 'live');

  // The menu starts with its first button selected, like any game menu: the first thing to do next.
  useEffect(() => {
    items.current[0]?.focus({ preventScroll: true });
  }, []);

  // An entry that the menu draws under a pointer at rest was not pointed at: the player came here by
  // pressing something that is gone now, and the selection is where the menu put it (the lesson to
  // carry on with, say). The entry is selected once the pointer moves.
  const pointed = useRef(false);
  const under = useRef<number | 'skip' | null>(null);
  useEffect(() => {
    const moved = () => {
      pointed.current = true;
    };
    window.addEventListener('pointermove', moved, true);
    return () => window.removeEventListener('pointermove', moved, true);
  }, []);
  const point = (k: number, el: HTMLButtonElement) => {
    setSel(k);
    el.focus({ preventScroll: true });
  };
  /** Pointing at a button selects it, as it does in a game menu: `what` is the button, `k` the menu's item it belongs to. */
  const pointing = (what: number | 'skip', k: number) => ({
    onPointerEnter: (e: PointerEvent<HTMLButtonElement>) => {
      // Touch selects by tapping.
      if (e.pointerType !== 'mouse') return;
      if (pointed.current) point(k, e.currentTarget);
      else under.current = what;
    },
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      if (under.current !== what || !pointed.current) return;
      under.current = null;
      point(k, e.currentTarget);
    },
    onPointerLeave: () => {
      if (under.current === what) under.current = null;
    },
  });
  /** What makes the menu's button `k` selectable: the offers above the entries come first, the entries follow. */
  const pick = (k: number) => ({
    ref: (el: HTMLButtonElement | null) => {
      items.current[k] = el;
    },
    'data-active': k === sel || undefined,
    onFocus: () => setSel(k),
    ...pointing(k, k),
  });

  // Skip is a button of its own in the Tutorial entry's row, and not one of the menu's entries: Right
  // reaches it from the Tutorial entry and Left goes back, and Up and Down move on from that entry.
  const tutorialAt = lead + entries.findIndex((e) => e.id === 'tutorial');
  const onMenuKey = (e: KeyboardEvent<HTMLElement>) => {
    const entry = items.current[tutorialAt] ?? null;
    const skip = e.currentTarget.querySelector<HTMLButtonElement>('.home-skip');
    const onSkip = skip !== null && e.target === skip;
    if (e.key === 'ArrowRight' && skip && e.target === entry) {
      e.preventDefault();
      skip.focus({ preventScroll: true });
    } else if (e.key === 'ArrowLeft' && onSkip) {
      e.preventDefault();
      entry?.focus({ preventScroll: true });
    } else step(items.current, e, onSkip ? entry : null);
  };
  // Skipping takes Skip away, and the focus with it. Where the first button offered a lesson it now
  // offers the campaign, and takes the focus: that is what changed. Otherwise the Tutorial entry does.
  const skip = () => {
    skipTutorial();
    items.current[lesson ? 0 : tutorialAt]?.focus({ preventScroll: true });
  };

  // Opening a list puts the selection where the player is: the level in play, or the lesson to take next.
  const here = panel === 'campaign' ? levels.indexOf(level) : upNext ? TUTORIAL.indexOf(upNext) : 0;
  useEffect(() => {
    if (!panel) return;
    const row = rows.current[here];
    (row && !row.disabled ? row : rows.current[0])?.focus({ preventScroll: true });
  }, [panel, here]);

  const closePanel = () => {
    const k = entries.findIndex((e) => e.panel === panel);
    setHomePanel(null);
    items.current[lead + k]?.focus({ preventScroll: true });
  };

  const onPanelKey = (e: KeyboardEvent) => {
    if (step(rows.current, e)) return;
    if (e.key === 'Escape' || e.key === 'ArrowLeft') {
      e.preventDefault();
      closePanel();
    }
  };

  return (
    <main className="home" data-panel={panel ?? undefined}>
      <div className="home-corner">
        <MusicControl />
      </div>

      <div className="home-body">
        <div className="home-col">
          <h1 className="home-title">Tickerbots</h1>
          <p className="home-line">Build a bot. Send it into the pit.</p>
          <nav className="home-menu" aria-label="Main menu" onKeyDown={onMenuKey}>
            {/* What to do next: one button while it is a lesson, then two. The first keeps its place
                in the page whichever it is, so the focus stays on it when Skip changes what it offers. */}
            <div className="home-next">
              {offers.map((offer, k) => (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: the first offer and the second, by place
                  key={k}
                  type="button"
                  className={k === 0 ? 'home-cta' : 'home-cta is-second'}
                  style={{ '--k': k } as CSSProperties}
                  {...pick(k)}
                  onClick={offer.run}
                >
                  <span className="home-cta-go">
                    <svg className="home-cta-icon" viewBox="0 0 12 14" aria-hidden="true">
                      <path d="M1 1v12l10-6z" fill="currentColor" />
                    </svg>
                    {offer.label}
                  </span>
                  <span className="home-cta-note">{offer.note}</span>
                </button>
              ))}
            </div>
            {entries.map((entry, k) => {
              const at = lead + k;
              const item = (
                <button
                  key={entry.id}
                  type="button"
                  className="home-item"
                  style={{ '--k': at } as CSSProperties}
                  {...pick(at)}
                  data-open={(entry.panel !== undefined && entry.panel === panel) || undefined}
                  aria-expanded={entry.panel ? entry.panel === panel : undefined}
                  aria-controls={entry.panel && entry.panel === panel ? panelId : undefined}
                  onClick={entry.run}
                >
                  <span className="home-label">{entry.label}</span>
                  {entry.note && (
                    <span className={entry.about ? 'home-note is-about' : 'home-note'}>{entry.note}</span>
                  )}
                </button>
              );
              if (entry.id !== 'tutorial') return item;
              // The Tutorial entry's row: the entry and, while the tutorial can be skipped, Skip after
              // its title. They are two buttons side by side: a button cannot hold another.
              return (
                <div
                  key={entry.id}
                  className="home-row"
                  style={{ '--k': at } as CSSProperties}
                  // A group while it holds two buttons; with one, it is only that button's box.
                  {...(canSkip ? { role: 'group', 'aria-label': 'Tutorial' } : {})}
                >
                  {item}
                  {canSkip && (
                    <Tip
                      info={{
                        title: 'Skip the tutorial',
                        what: 'Its lessons stay here under Tutorial, to take any time.',
                      }}
                    >
                      <button
                        type="button"
                        className="home-skip"
                        aria-label="Skip the tutorial"
                        onFocus={() => setSel(at)}
                        {...pointing('skip', at)}
                        onClick={skip}
                      >
                        Skip
                      </button>
                    </Tip>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        {panel === 'tutorial' && (
          <section
            className="home-panel"
            id={panelId}
            key="tutorial"
            aria-label="Tutorial"
            onKeyDown={onPanelKey}
          >
            <header className="home-panel-head">
              <h2>Tutorial</h2>
              <span className="home-panel-count">
                <span className="num">{lessonsDone}</span> of {plural(TUTORIAL.length, 'lesson')} finished
              </span>
              <button type="button" className="btn btn-quiet" onClick={closePanel}>
                Back
              </button>
            </header>
            <div className="home-levels">
              <h3 className="home-chapter">
                Lessons
                <span>
                  Build a bot on the real screens of level 1, a step at a time. About five minutes each.
                </span>
              </h3>
              {TUTORIAL.map((w, k) => (
                <LessonRow
                  key={w.id}
                  walk={w}
                  n={k + 1}
                  prog={walks[w.id]}
                  next={w === upNext}
                  set={(el) => {
                    rows.current[k] = el;
                  }}
                />
              ))}
              {TOURS.length > 0 && (
                <h3 className="home-chapter">
                  Screen tours
                  <span>A look round one screen, also offered on that screen. A few minutes each.</span>
                </h3>
              )}
              {TOURS.map((w, k) => (
                <LessonRow
                  key={w.id}
                  walk={w}
                  n={null}
                  prog={walks[w.id]}
                  next={false}
                  set={(el) => {
                    rows.current[TUTORIAL.length + k] = el;
                  }}
                />
              ))}
            </div>
          </section>
        )}

        {panel === 'campaign' && (
          <section
            className="home-panel"
            id={panelId}
            key="campaign"
            aria-label="Campaign"
            onKeyDown={onPanelKey}
          >
            <header className="home-panel-head">
              <h2>Campaign</h2>
              <fieldset className="pick-seg home-market" aria-label="Market">
                {MARKETS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={m === campaign}
                    onClick={() => setPrefs({ campaign: m })}
                  >
                    {CAMPAIGN_NAME[m]}
                  </button>
                ))}
              </fieldset>
              <span className="home-panel-count">
                <span className="num">{earned}</span> of {total} stars
              </span>
              <button type="button" className="btn btn-quiet" onClick={closePanel}>
                Back
              </button>
            </header>
            <div className="home-levels">
              {CAMPAIGNS[campaign].map((ch) => (
                <Fragment key={ch.n}>
                  <h3 className="home-chapter">
                    {ch.title}
                    <span>{ch.blurb}</span>
                  </h3>
                  {ch.levels.map((l) => {
                    const k = levels.indexOf(l);
                    const unlocked = isUnlocked(l.id, progress);
                    const stars = progress[l.id] ?? NO_STARS;
                    return (
                      <button
                        key={l.id}
                        type="button"
                        className="home-level"
                        ref={(el) => {
                          rows.current[k] = el;
                        }}
                        disabled={!unlocked}
                        onClick={() => openLevel(l.id)}
                      >
                        <span className="home-level-num num">{k + 1}</span>
                        <span className="home-level-text">
                          <span className="home-level-title">{l.title}</span>
                          <span className="home-level-sub">
                            {unlocked ? l.lesson : `Needs a star in level ${k}`}
                          </span>
                        </span>
                        <span className="home-level-side">
                          {unlocked ? (
                            <span
                              className="home-level-stars"
                              role="img"
                              aria-label={`${stars.filter(Boolean).length} of 3 stars`}
                            >
                              {stars.map((on, j) => (
                                // biome-ignore lint/suspicious/noArrayIndexKey: three fixed star slots
                                <span key={j} className={`star${on ? ' on' : ''}`} aria-hidden="true">
                                  ★
                                </span>
                              ))}
                            </span>
                          ) : (
                            <Lock />
                          )}
                          <span className="home-level-tag">{levelTag(l)}</span>
                        </span>
                      </button>
                    );
                  })}
                </Fragment>
              ))}
            </div>
          </section>
        )}
      </div>

      <footer className="home-foot">
        <p className="home-keys" aria-hidden="true">
          <kbd>↑</kbd>
          <kbd>↓</kbd> move
          <kbd>Enter</kbd> choose
          <kbd>Esc</kbd> options
        </p>
      </footer>
    </main>
  );
}
