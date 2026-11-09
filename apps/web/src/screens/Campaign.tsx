/**
 * Campaign: the chapter map. The five levels are stations on one rail, lit gold as
 * far as you have unlocked, and the next level to play is the gold card.
 *
 * Each card is one big play button. The things you can hover for a plain-English
 * card (stars, market, class, rivals, new parts) are separate buttons layered above
 * the play button's click area, so no control is nested inside another. Arrow keys
 * walk the track from one open level to the next.
 */
import { LEVELS, type LevelDef, RIVAL_BY_ID } from '@tb/content';
import { ACTIONS, LOGIC_TIER, SENSORS } from '@tb/playbook';
import { type CSSProperties, type KeyboardEvent, type Ref, useEffect, useId, useRef } from 'react';
import { GLOSSARY, partInfo } from '../analyst/glossary.ts';
import { isUnlocked, type Stars, useStore } from '../store.ts';
import { shortDate } from '../ui/format.ts';
import { Term } from '../ui/Term.tsx';
import { Tip, type TipInfo } from '../ui/Tip.tsx';

const NO_STARS: Stars = [false, false, false];

type CardState = 'next' | 'done' | 'open' | 'locked';
type PartKind = 'logic' | 'action' | 'check';

interface Part {
  id: string;
  kind: PartKind;
  label: string;
}

/**
 * The parts a level adds to your kit, headline first: logic, then actions for the
 * level's bot class, then checks. The Memory check reads what the Memory ticket
 * writes, so one chip stands for both.
 */
function newParts(lv: LevelDef): Part[] {
  const out: Part[] = [];
  if (lv.tier === LOGIC_TIER) {
    out.push(
      { id: 'chance', kind: 'logic', label: 'Chance' },
      { id: 'memory', kind: 'logic', label: 'Memory' },
    );
  }
  for (const a of ACTIONS) {
    if (a.tier === lv.tier && a.classes.includes(lv.cls))
      out.push({ id: a.id, kind: 'action', label: a.label });
  }
  for (const s of SENSORS) {
    if (s.tier === lv.tier && !out.some((p) => p.label === s.label)) {
      out.push({ id: s.id, kind: 'check', label: s.label });
    }
  }
  return out;
}

function classInfo(cls: LevelDef['cls']): TipInfo {
  return cls === 'maker'
    ? {
        title: 'Maker',
        what: 'Your bot is a market maker: it quotes both sides and earns the spread from traders who cross it.',
      }
    : {
        title: 'Scalper',
        what: 'Your bot is a scalper: it decides every tick and trades quickly, taking or posting.',
      };
}

function starInfo(lv: LevelDef, k: number, on: boolean): TipInfo {
  const def = lv.stars[k]!;
  return {
    title: `Star ${k + 1}${on ? ', earned' : ''}`,
    what: `${def.label}.`,
    ...(def.kind.startsWith('hidden') ? { why: GLOSSARY.hidden.why } : {}),
  };
}

/** "Apr 9, 2025": the same short date the workshop shows. */
/** The lesson's first sentence: one line on a card, not a paragraph. */
function firstSentence(text: string): string {
  return text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text;
}

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** Arrow keys move along the track between open levels, skipping the tip buttons in between. */
function walkTrack(e: KeyboardEvent<HTMLButtonElement>) {
  const step = STEP[e.key];
  if (!step) return;
  const stops = Array.from(
    e.currentTarget.closest('ol')?.querySelectorAll<HTMLButtonElement>('.cm-hit:enabled') ?? [],
  );
  const to = stops[stops.indexOf(e.currentTarget) + step];
  if (!to) return;
  e.preventDefault();
  to.focus();
}

function StarGlyph() {
  return (
    <svg className="cm-star" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M10 1.6l2.29 6.14 6.56.29-5.14 4.08 1.76 6.31L10 14.8l-5.47 3.62 1.76-6.31-5.14-4.08 6.56-.29z" />
    </svg>
  );
}

function LockGlyph() {
  return (
    <svg className="cm-glyph" viewBox="0 0 12 12" aria-hidden="true">
      <path
        d="M3.5 5V3.8a2.5 2.5 0 015 0V5M2.5 5h7v5.5h-7z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      />
    </svg>
  );
}

function PlayGlyph() {
  return (
    <svg className="cm-glyph" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 1.5v9l7.5-4.5z" fill="currentColor" />
    </svg>
  );
}

function ChapterStars({ progress }: { progress: Record<string, Stars> }) {
  const total = LEVELS.length * 3;
  const earned = LEVELS.reduce((n, lv) => n + (progress[lv.id] ?? NO_STARS).filter(Boolean).length, 0);
  return (
    <div className="cm-meter">
      <div className="cm-meter-stars" aria-hidden="true">
        {LEVELS.map((lv) => (
          <span key={lv.id} className="cm-meter-level">
            {[0, 1, 2].map((k) => (
              <span key={k} className="cm-slot" data-on={progress[lv.id]?.[k] || undefined}>
                <StarGlyph />
              </span>
            ))}
          </span>
        ))}
      </div>
      <p className="cm-meter-count">
        <span className="num">{earned}</span> of {total} stars
      </p>
    </div>
  );
}

interface CardProps {
  lv: LevelDef;
  n: number;
  state: CardState;
  stars: Stars;
  /** The rail leaving this station is lit: the level after it is within reach. */
  lit: boolean;
  onPlay: () => void;
  ref?: Ref<HTMLLIElement>;
}

function LevelCard({ lv, n, state, stars, lit, onPlay, ref }: CardProps) {
  const id = useId();
  const earned = stars.filter(Boolean).length;
  const parts = newParts(lv);
  const cls = classInfo(lv.cls);
  return (
    <li
      ref={ref}
      className="cm-level"
      data-state={state}
      data-rail={lit ? 'lit' : 'dim'}
      style={{ '--i': n } as CSSProperties}
    >
      <div className="cm-station" aria-hidden="true">
        <span className="cm-num">{n}</span>
      </div>
      <div className="cm-card">
        <h2 className="cm-title">
          <button
            type="button"
            className="cm-hit"
            disabled={state === 'locked'}
            aria-current={state === 'next' ? 'step' : undefined}
            aria-describedby={`${id}-go`}
            onClick={onPlay}
            onKeyDown={walkTrack}
          >
            <span className="sr-only">Level {n}: </span>
            {lv.title}
          </button>
        </h2>

        <div className="cm-stars">
          {lv.stars.map((def, k) => (
            <Tip key={def.label} info={starInfo(lv, k, stars[k])}>
              <button type="button" className="tip-btn cm-slot" data-on={stars[k] || undefined}>
                <StarGlyph />
                <span className="sr-only">
                  Star {k + 1}, {stars[k] ? 'earned' : 'not earned yet'}: {def.label}
                </span>
              </button>
            </Tip>
          ))}
        </div>

        <div className="cm-meta">
          <Tip
            info={{ title: 'The market', what: `A practice market modelled on ${lv.scenario.modelledOn}.` }}
          >
            <button type="button" className="tip-btn cm-market">
              <span className="cm-symbol">{lv.scenario.real.symbol}</span>{' '}
              <span className="cm-date">{shortDate(lv.scenario.real.date)}</span>
            </button>
          </Tip>
          <Tip info={cls}>
            <button type="button" className="tip-btn chip-tag cm-class">
              {cls.title}
            </button>
          </Tip>
        </div>

        <p className="cm-lesson">{firstSentence(lv.lesson)}</p>

        <div className="cm-group cm-rivals">
          <span className="cm-label" id={`${id}-rivals`} aria-hidden={lv.rivals.length > 0 || undefined}>
            Rivals
          </span>
          {lv.rivals.length ? (
            <ul className="cm-chips" aria-labelledby={`${id}-rivals`}>
              {lv.rivals.map((rid) => {
                const rv = RIVAL_BY_ID.get(rid)!;
                return (
                  <li key={rid}>
                    <Tip info={{ title: rv.name, what: rv.tell }}>
                      <button type="button" className="tip-btn chip-tag cm-rival">
                        {rv.name}
                      </button>
                    </Tip>
                  </li>
                );
              })}
            </ul>
          ) : (
            <span className="cm-none">
              None yet, just you and <Term k="street">the Street</Term>
            </span>
          )}
        </div>

        <div className="cm-group cm-parts">
          <span className="cm-label" id={`${id}-parts`} aria-hidden="true">
            New parts
          </span>
          <ul className="cm-chips" aria-labelledby={`${id}-parts`}>
            {parts.map((p) => (
              <li key={p.id}>
                <Tip info={partInfo(p.id)}>
                  <button type="button" className="tip-btn chip-tag cm-part" data-kind={p.kind}>
                    {p.label}
                    <span className="sr-only"> ({p.kind})</span>
                  </button>
                </Tip>
              </li>
            ))}
          </ul>
        </div>

        <p className="cm-go" id={`${id}-go`}>
          {state === 'locked' ? (
            <span className="cm-lock">
              <LockGlyph />
              <span className="sr-only">Locked. </span>
              Earn a star in Level {n - 1}
            </span>
          ) : (
            <span className={state === 'next' ? 'cm-play' : 'cm-again'}>
              <span className="sr-only">{earned} of 3 stars. </span>
              {state === 'next' && <PlayGlyph />}
              {earned > 0 ? 'Play again' : 'Play'}
            </span>
          )}
        </p>
      </div>
    </li>
  );
}

export function Campaign() {
  const progress = useStore((s) => s.progress);
  const openLevel = useStore((s) => s.openLevel);
  const open = LEVELS.map((lv) => isUnlocked(lv.id, progress));
  const earned = LEVELS.map((lv) => (progress[lv.id] ?? NO_STARS).filter(Boolean).length);
  // Your next move: the first open level without a star, else the first with stars still to win.
  let next = LEVELS.findIndex((_, k) => open[k] && earned[k] === 0);
  if (next < 0) next = LEVELS.findIndex((_, k) => open[k] && earned[k]! < 3);
  const furthest = open.lastIndexOf(true);
  // If your next level starts off screen (a phone, a short laptop), bring it into view.
  const nextRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    nextRef.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  return (
    <main className="campaign">
      <div className="cm">
        <header className="cm-head">
          <div className="cm-intro">
            <h1>First Bell</h1>
            <p className="cm-pitch">You never press buy. You build the bot; it trades the pit.</p>
          </div>
          <ChapterStars progress={progress} />
        </header>

        <ol className="cm-track" aria-label="Levels">
          {LEVELS.map((lv, k) => (
            <LevelCard
              key={lv.id}
              lv={lv}
              n={k + 1}
              state={!open[k] ? 'locked' : k === next ? 'next' : earned[k]! > 0 ? 'done' : 'open'}
              stars={progress[lv.id] ?? NO_STARS}
              lit={k < furthest}
              onPlay={() => openLevel(lv.id)}
              ref={k === next ? nextRef : undefined}
            />
          ))}
        </ol>
      </div>
    </main>
  );
}
