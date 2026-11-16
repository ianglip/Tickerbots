/**
 * The main menu: what a returning player lands on. One column of entries, each with
 * a line on where things stand, and the pit alive behind it (see ui/Backdrop.tsx).
 *
 * It works like a game menu: pointing at an entry selects it, the arrow keys move,
 * Enter chooses. Tutorial and Campaign each open a list beside the menu: the tutorial's
 * lessons with where the player stopped in each, and the campaign's levels.
 *
 * Above the entries is the one thing to do next, as a button that says what a press does:
 * the lesson to take, or the level in play. The menu opens with it selected, so Enter plays.
 * While it offers a lesson its gold plate holds a second, smaller button, Skip: the tutorial is
 * optional, and a player who skips it is offered the campaign from then on.
 */
import { CAMPAIGN, LEVEL_BY_ID, LEVELS } from '@tb/content';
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
import { type HomePanel, isUnlocked, type Stars, useStore, type WalkProgress } from '../store.ts';
import { levelTag, plural } from '../ui/format.ts';
import { Tip } from '../ui/Tip.tsx';
import '../styles/home.css';

const NO_STARS: Stars = [false, false, false];

interface Entry {
  id: string;
  label: string;
  note: string;
  /** The note only describes the entry; small screens leave it out. */
  about?: boolean;
  /** The list this entry opens beside the menu. */
  panel?: HomePanel;
  run(): void;
}

/** What the button above the menu does, in its own words, and a line on where that stands. */
interface Next {
  label: string;
  note: string;
  /** It offers a lesson of the tutorial: Skip sits beside it. */
  lesson?: boolean;
  run(): void;
}

/** The button for a lesson of the tutorial: start it, or carry on from the step it was put down at. */
function lessonNext(walk: Walk, prog: WalkProgress | undefined): Next {
  const n = TUTORIAL.indexOf(walk) + 1;
  const run = () => openWalk(walk.id);
  if (stateOf(walk, prog) === 'going')
    return {
      label: `Carry on with lesson ${n}`,
      note: `${walk.title}: step ${prog!.step + 1} of ${walk.steps.length}`,
      lesson: true,
      run,
    };
  return n === 1
    ? { label: 'Start the tutorial', note: 'Build your first bot in about five minutes', lesson: true, run }
    : { label: `Start lesson ${n}`, note: `${walk.title}: about five minutes`, lesson: true, run };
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
    homePanel: panel,
    setHomePanel,
    go,
    openLevel,
    closeLesson,
    setOptions,
    skipTutorial,
  } = useStore();
  const [sel, setSel] = useState(0);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  /** The rows of the list that is open, top to bottom. */
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const panelId = useId();
  const nextId = useId();

  const total = LEVELS.length * 3;
  const earned = LEVELS.reduce((n, l) => n + (progress[l.id] ?? NO_STARS).filter(Boolean).length, 0);
  const passed = LESSONS.filter((l) => academy?.[l.id]?.passed).length;

  // The campaign opens on the level last played; the tutorial, on the lesson to take next.
  const level = LEVEL_BY_ID.get(resume?.kind === 'level' ? resume.id : levelId) ?? LEVELS[0]!;
  const lessonsDone = tutorialDone(walks);
  const upNext = nextUp(walks);

  // The thing to do next. While the tutorial is unfinished and the player is still on its level, that
  // is the lesson to take, unless they skipped the tutorial; after that it is the level they last played.
  const next: Next =
    upNext && level === LEVELS[0] && !tutorialSkipped
      ? lessonNext(upNext, walks[upNext.id])
      : {
          label: `Play level ${LEVELS.indexOf(level) + 1}`,
          note: `${level.title}: ${(progress[level.id] ?? NO_STARS).filter(Boolean).length} of 3 stars`,
          run: () => openLevel(level.id),
        };

  const toggle = (which: HomePanel) => setHomePanel(panel === which ? null : which);
  const all: Entry[] = [
    {
      id: 'tutorial',
      label: 'Tutorial',
      note: upNext
        ? `Lesson ${TUTORIAL.indexOf(upNext) + 1} of ${TUTORIAL.length}: ${upNext.title}`
        : `All ${TUTORIAL.length} lessons finished`,
      panel: 'tutorial',
      run: () => toggle('tutorial'),
    },
    {
      id: 'campaign',
      label: 'Campaign',
      note: `${earned} of ${total} stars`,
      panel: 'campaign',
      run: () => toggle('campaign'),
    },
    {
      id: 'competitive',
      label: 'Competitive',
      note: 'Ranked matches against other players’ bots',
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
      note: HOSTED
        ? 'Sound, display and the workshop board'
        : 'Sound, display, AI keys and the workshop board',
      about: true,
      run: () => setOptions(true),
    },
  ];
  const entries = all.filter((e) => !HOSTED || e.id !== 'live');

  // The menu starts with its first button selected, like any game menu: the thing to do next.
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
  /** What makes the menu's button `k` selectable: the button above the entries is 0, the entries follow. */
  const pick = (k: number) => ({
    ref: (el: HTMLButtonElement | null) => {
      items.current[k] = el;
    },
    'data-active': k === sel || undefined,
    onFocus: () => setSel(k),
    ...pointing(k, k),
  });

  // Skip is a button of its own inside the first button's plate, and part of the menu's item 0: Right
  // reaches it from the first button and Left goes back, and Up and Down move on from the plate.
  const skipButton = () =>
    items.current[0]?.parentElement?.querySelector<HTMLButtonElement>('.home-cta-skip') ?? null;
  const onMenuKey = (e: KeyboardEvent) => {
    const first = items.current[0] ?? null;
    const skip = skipButton();
    const onSkip = skip !== null && e.target === skip;
    if (e.key === 'ArrowRight' && skip && e.target === first) {
      e.preventDefault();
      skip.focus({ preventScroll: true });
    } else if (e.key === 'ArrowLeft' && onSkip) {
      e.preventDefault();
      first?.focus({ preventScroll: true });
    } else step(items.current, e, onSkip ? first : null);
  };
  // Skipping takes Skip away, and the focus with it: the button it was part of takes it, and now
  // offers the campaign.
  const skip = () => {
    skipTutorial();
    items.current[0]?.focus({ preventScroll: true });
  };

  // Opening a list puts the selection where the player is: the level in play, or the lesson to take next.
  const here = panel === 'campaign' ? LEVELS.indexOf(level) : upNext ? TUTORIAL.indexOf(upNext) : 0;
  useEffect(() => {
    if (!panel) return;
    const row = rows.current[here];
    (row && !row.disabled ? row : rows.current[0])?.focus({ preventScroll: true });
  }, [panel, here]);

  const closePanel = () => {
    const k = entries.findIndex((e) => e.panel === panel);
    setHomePanel(null);
    items.current[k + 1]?.focus({ preventScroll: true });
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
            <div
              className="home-cta"
              style={{ '--k': 0 } as CSSProperties}
              data-active={sel === 0 || undefined}
            >
              {/* The gold plate: a group of one button or two. A button cannot hold another. */}
              {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would bring its own box and legend */}
              <span className="home-cta-go home-cta-plate" role="group" aria-label="Next thing to do">
                <button
                  type="button"
                  className="home-cta-main"
                  aria-labelledby={`${nextId}-label ${nextId}-note`}
                  {...pick(0)}
                  onClick={next.run}
                >
                  <svg className="home-cta-icon" viewBox="0 0 12 14" aria-hidden="true">
                    <path d="M1 1v12l10-6z" fill="currentColor" />
                  </svg>
                  <span id={`${nextId}-label`}>{next.label}</span>
                </button>
                {next.lesson && (
                  <Tip
                    info={{
                      title: 'Skip the tutorial',
                      what: 'You can take its lessons any time from Tutorial below.',
                    }}
                  >
                    <button
                      type="button"
                      className="home-cta-skip"
                      aria-label="Skip the tutorial"
                      onFocus={() => setSel(0)}
                      {...pointing('skip', 0)}
                      onClick={skip}
                    >
                      Skip
                    </button>
                  </Tip>
                )}
              </span>
              <span className="home-cta-note" id={`${nextId}-note`}>
                {next.note}
              </span>
            </div>
            {entries.map((entry, k) => (
              <button
                key={entry.id}
                type="button"
                className="home-item"
                style={{ '--k': k + 1 } as CSSProperties}
                {...pick(k + 1)}
                data-open={(entry.panel !== undefined && entry.panel === panel) || undefined}
                aria-expanded={entry.panel ? entry.panel === panel : undefined}
                aria-controls={entry.panel && entry.panel === panel ? panelId : undefined}
                onClick={entry.run}
              >
                <span className="home-label">{entry.label}</span>
                <span className={entry.about ? 'home-note is-about' : 'home-note'}>{entry.note}</span>
              </button>
            ))}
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
              <span className="home-panel-count">
                <span className="num">{earned}</span> of {total} stars
              </span>
              <button type="button" className="btn btn-quiet" onClick={closePanel}>
                Back
              </button>
            </header>
            <div className="home-levels">
              {CAMPAIGN.map((ch) => (
                <Fragment key={ch.n}>
                  <h3 className="home-chapter">
                    {ch.title}
                    <span>{ch.blurb}</span>
                  </h3>
                  {ch.levels.map((l) => {
                    const k = LEVELS.indexOf(l);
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
