/**
 * The main menu: what a returning player lands on. One column of entries, each with
 * a line on where things stand, and the pit alive behind it (see ui/Backdrop.tsx).
 *
 * It works like a game menu: pointing at an entry selects it, the arrow keys move,
 * Enter chooses. Campaign opens the level list beside the menu.
 */
import { CAMPAIGN, LEVEL_BY_ID, LEVELS } from '@tb/content';
import { type CSSProperties, Fragment, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { LESSONS } from '../academy/lessons.ts';
import { MusicControl } from '../audio/MusicControl.tsx';
import { beginWalk, nextUp, openWalk, resumeWalk } from '../guide/start.ts';
import { WALK_BY_ID, WALKS } from '../guide/walks/index.ts';
import { HOSTED } from '../hosted.ts';
import { FIRST_WALK, isUnlocked, type Stars, useStore } from '../store.ts';
import { levelTag } from '../ui/format.ts';
import '../styles/home.css';

const NO_STARS: Stars = [false, false, false];

interface Entry {
  id: string;
  label: string;
  note: string;
  /** The note only describes the entry; small screens leave it out. */
  about?: boolean;
  run(): void;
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

/** Move focus through a list of buttons with the arrow keys, skipping disabled ones. */
function step(list: (HTMLButtonElement | null)[], e: KeyboardEvent): boolean {
  const open = list.filter((b): b is HTMLButtonElement => b !== null && !b.disabled);
  const at = open.indexOf(document.activeElement as HTMLButtonElement);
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

export function Home() {
  const {
    progress,
    academy,
    walks,
    drafts,
    resume,
    levelId,
    go,
    openLevel,
    openLesson,
    closeLesson,
    setOptions,
  } = useStore();
  const [campaign, setCampaign] = useState(false);
  const [sel, setSel] = useState(0);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const panelId = useId();

  const total = LEVELS.length * 3;
  const earned = LEVELS.reduce((n, l) => n + (progress[l.id] ?? NO_STARS).filter(Boolean).length, 0);
  const passed = LESSONS.filter((l) => academy?.[l.id]?.passed).length;

  // "Continue" goes back to the last lesson, lab or level; before there is one, to the first lesson.
  const lab = resume?.kind === 'lesson' ? LESSONS.find((l) => l.id === resume.id) : undefined;
  const walk = resume?.kind === 'walk' ? WALK_BY_ID.get(resume.id) : undefined;
  const level = LEVEL_BY_ID.get(resume?.kind === 'level' ? resume.id : levelId) ?? LEVELS[0]!;
  const lessonsDone = WALKS.filter((w) => walks[w.id]?.done).length;
  const fresh =
    !resume && earned === 0 && passed === 0 && lessonsDone === 0 && Object.keys(drafts).length === 0;
  const first = WALK_BY_ID.get(FIRST_WALK);
  const upNext = nextUp(walks);

  const entries: Entry[] = [
    walk
      ? {
          id: 'continue',
          label: 'Continue',
          note: `Lesson: ${walk.title}, step ${Math.min(walk.steps.length, (resume?.step ?? 0) + 1)} of ${walk.steps.length}`,
          run: () => resumeWalk(walk.id, resume?.step ?? 0),
        }
      : fresh && first
        ? {
            id: 'continue',
            label: 'New game',
            note: `Lesson 1: ${first.title}`,
            run: () => beginWalk(first.id),
          }
        : {
            id: 'continue',
            label: 'Continue',
            note: lab
              ? `Lab ${LESSONS.indexOf(lab) + 1}: ${lab.title}`
              : `Level ${LEVELS.indexOf(level) + 1}: ${level.title}`,
            run: () => (lab ? openLesson(lab.id) : openLevel(level.id)),
          },
    {
      id: 'campaign',
      label: 'Campaign',
      note: `${earned} of ${total} stars`,
      run: () => setCampaign((open) => !open),
    },
    {
      id: 'academy',
      label: 'Academy',
      note: `${lessonsDone} of ${WALKS.length} lessons, ${passed} of ${LESSONS.length} labs`,
      run: () => {
        closeLesson();
        go('academy');
      },
    },
    {
      id: 'live',
      label: 'Live pit',
      note: 'Enter a bot and watch a whole session',
      about: true,
      run: () => go('live'),
    },
    {
      id: 'tour',
      label: 'How to play',
      note: upNext ? `Next lesson: ${upNext.title}` : 'Every lesson, in the Academy',
      about: true,
      run: () => {
        if (upNext) openWalk(upNext.id);
        else {
          closeLesson();
          go('academy');
        }
      },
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
  ].filter((e) => !HOSTED || e.id !== 'live');

  // The menu starts with its first entry selected, like any game menu.
  useEffect(() => {
    items.current[0]?.focus({ preventScroll: true });
  }, []);

  // Opening the campaign puts the selection on the level in play.
  useEffect(() => {
    if (!campaign) return;
    const k = LEVELS.findIndex((l) => l.id === level.id);
    const row = rows.current[k];
    (row && !row.disabled ? row : rows.current[0])?.focus({ preventScroll: true });
  }, [campaign, level.id]);

  const closeCampaign = () => {
    setCampaign(false);
    items.current[1]?.focus({ preventScroll: true });
  };

  const onPanelKey = (e: KeyboardEvent) => {
    if (step(rows.current, e)) return;
    if (e.key === 'Escape' || e.key === 'ArrowLeft') {
      e.preventDefault();
      closeCampaign();
    }
  };

  return (
    <main className="home" data-panel={campaign || undefined}>
      <div className="home-corner">
        <MusicControl />
      </div>

      <div className="home-body">
        <div className="home-col">
          <h1 className="home-title">Tickerbots</h1>
          <p className="home-line">Build a bot. Send it into the pit.</p>
          <nav className="home-menu" aria-label="Main menu" onKeyDown={(e) => void step(items.current, e)}>
            {entries.map((entry, k) => (
              <button
                key={entry.id}
                type="button"
                className="home-item"
                ref={(el) => {
                  items.current[k] = el;
                }}
                style={{ '--k': k } as CSSProperties}
                data-active={k === sel || undefined}
                data-open={(entry.id === 'campaign' && campaign) || undefined}
                aria-expanded={entry.id === 'campaign' ? campaign : undefined}
                aria-controls={entry.id === 'campaign' ? panelId : undefined}
                onFocus={() => setSel(k)}
                onPointerEnter={(e) => {
                  // Pointing selects, as it does in a game menu. Touch selects by tapping.
                  if (e.pointerType !== 'mouse') return;
                  setSel(k);
                  e.currentTarget.focus({ preventScroll: true });
                }}
                onClick={entry.run}
              >
                <span className="home-label">{entry.label}</span>
                <span className={entry.about ? 'home-note is-about' : 'home-note'}>{entry.note}</span>
              </button>
            ))}
          </nav>
        </div>

        {campaign && (
          <section className="home-panel" id={panelId} aria-label="Campaign" onKeyDown={onPanelKey}>
            <header className="home-panel-head">
              <h2>Campaign</h2>
              <span className="home-panel-count">
                <span className="num">{earned}</span> of {total} stars
              </span>
              <button type="button" className="btn btn-quiet" onClick={closeCampaign}>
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
        <p className="home-fine">
          Practice markets, modelled on real sessions. No real money, no real orders.
        </p>
      </footer>
    </main>
  );
}
