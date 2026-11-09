/**
 * Campaign: the stage select. The five levels are stations on one rail, lit gold
 * as far as you have unlocked; their signage numerals are the level buttons. The
 * chosen level's briefing opens on the floor below the rail: the market, the
 * lesson, the three stars, who you face, what you get, and Play.
 *
 * The rail is a tab list (arrow keys walk it, Home and End jump), the briefing
 * its panel. It opens on your next level.
 */
import { LEVELS, type LevelDef, RIVAL_BY_ID } from '@tb/content';
import { ACTIONS, LOGIC_TIER, SENSORS } from '@tb/playbook';
import { type KeyboardEvent, useRef, useState } from 'react';
import { GLOSSARY, partInfo } from '../analyst/glossary.ts';
import { isUnlocked, type Stars, useStore } from '../store.ts';
import { shortDate } from '../ui/format.ts';
import { PartMark } from '../ui/PartIcon.tsx';
import { Term } from '../ui/Term.tsx';
import { InfoDot, Tip, type TipInfo } from '../ui/Tip.tsx';

const NO_STARS: Stars = [false, false, false];

type StageState = 'next' | 'done' | 'open' | 'locked';
type PartKind = 'logic' | 'action' | 'check';

interface Part {
  id: string;
  kind: PartKind;
  label: string;
}

/**
 * The parts a level adds to your kit, headline first: logic, then actions for the
 * level's bot class, then checks. The Memory check reads what the Memory ticket
 * writes, so one entry stands for both.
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

/** "QQ" for Quick Quinn: rivals wear their initials on the floor. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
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

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

interface BriefingProps {
  lv: LevelDef;
  n: number;
  state: StageState;
  stars: Stars;
  onPlay: () => void;
}

function Briefing({ lv, n, state, stars, onPlay }: BriefingProps) {
  const earned = stars.filter(Boolean).length;
  const parts = newParts(lv);
  const cls = classInfo(lv.cls);
  return (
    <section
      className="cm-brief"
      id="cm-brief"
      role="tabpanel"
      aria-labelledby={`cm-stop-${lv.id}`}
      data-state={state}
      key={lv.id}
    >
      <div className="cm-brief-main">
        <h2 className="cm-brief-title">{lv.title}</h2>
        <div className="cm-meta">
          <Tip
            info={{ title: 'The market', what: `A practice market modelled on ${lv.scenario.modelledOn}.` }}
          >
            <button type="button" className="tip-btn cm-market">
              <span className="cm-symbol">{lv.scenario.real.symbol}</span>
              <span className="cm-date">{shortDate(lv.scenario.real.date)}</span>
            </button>
          </Tip>
          <Tip info={cls}>
            <button type="button" className="tip-btn chip-tag cm-class">
              {cls.title}
            </button>
          </Tip>
        </div>
        <p className="cm-lesson">{lv.lesson}</p>

        <ol className="cm-goals" aria-label="Stars">
          {lv.stars.map((def, k) => (
            <li key={def.label} className="cm-goal" data-on={stars[k] || undefined}>
              <span className="cm-slot" data-on={stars[k] || undefined}>
                <StarGlyph />
              </span>
              <span className="cm-goal-text">
                <span className="sr-only">{stars[k] ? 'Earned: ' : 'Not earned yet: '}</span>
                {def.label}
              </span>
              {def.kind.startsWith('hidden') && (
                <InfoDot info={{ title: `Star ${k + 1}`, what: `${def.label}.`, why: GLOSSARY.hidden.why }} />
              )}
            </li>
          ))}
        </ol>

        <div className="cm-go">
          {state === 'locked' ? (
            <p className="cm-lock">
              <LockGlyph />
              Locked: earn a star in Level {n - 1} to open it.
            </p>
          ) : (
            <button
              type="button"
              className={
                state === 'next' || earned === 0 ? 'btn btn-primary btn-big cm-play' : 'btn cm-again'
              }
              onClick={onPlay}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 2.5v11l9-5.5z" fill="currentColor" />
              </svg>
              {earned > 0 ? 'Play again' : 'Play'}
              <span className="sr-only">
                {' '}
                level {n}, {lv.title} ({earned} of 3 stars)
              </span>
            </button>
          )}
        </div>
      </div>

      <div className="cm-brief-side">
        <section className="cm-scout" aria-labelledby="cm-scout-h">
          <h3 id="cm-scout-h">Rivals</h3>
          {lv.rivals.length ? (
            <ul className="cm-rows">
              {lv.rivals.map((rid) => {
                const rv = RIVAL_BY_ID.get(rid)!;
                return (
                  <li key={rid} className="cm-rival">
                    <span className="cm-rival-mark" aria-hidden="true">
                      {initials(rv.name)}
                    </span>
                    <span className="cm-row-text">
                      <span className="cm-row-name">{rv.name}</span>
                      <span className="cm-row-line">{rv.tell}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="cm-none">
              None yet: just you and <Term k="street">the Street</Term>.
            </p>
          )}
        </section>

        <section className="cm-kit" aria-labelledby="cm-kit-h">
          <h3 id="cm-kit-h">New parts</h3>
          <ul className="cm-parts">
            {parts.map((p) => (
              <li key={p.id}>
                <Tip info={partInfo(p.id)}>
                  <button type="button" className="tip-btn cm-part" data-kind={p.kind}>
                    <PartMark id={p.id} kind={p.kind} />
                    {p.label}
                    <span className="sr-only"> ({p.kind})</span>
                  </button>
                </Tip>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </section>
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
  const [sel, setSel] = useState(Math.max(0, next));
  const stops = useRef<(HTMLButtonElement | null)[]>([]);

  const stateOf = (k: number): StageState =>
    !open[k] ? 'locked' : k === next ? 'next' : earned[k]! > 0 ? 'done' : 'open';

  const walk = (e: KeyboardEvent<HTMLButtonElement>) => {
    let to = sel;
    if (STEP[e.key]) to = sel + STEP[e.key]!;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = LEVELS.length - 1;
    else return;
    e.preventDefault();
    to = Math.max(0, Math.min(LEVELS.length - 1, to));
    setSel(to);
    stops.current[to]?.focus();
  };

  const lv = LEVELS[sel]!;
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

        <div className="cm-track" role="tablist" aria-label="Levels">
          {LEVELS.map((l, k) => {
            const st = stateOf(k);
            const s = progress[l.id] ?? NO_STARS;
            return (
              <div key={l.id} className="cm-stage" data-state={st} data-rail={k < furthest ? 'lit' : 'dim'}>
                <button
                  type="button"
                  role="tab"
                  id={`cm-stop-${l.id}`}
                  ref={(el) => {
                    stops.current[k] = el;
                  }}
                  className="cm-stop"
                  aria-selected={k === sel}
                  aria-controls="cm-brief"
                  tabIndex={k === sel ? 0 : -1}
                  onClick={() => setSel(k)}
                  onKeyDown={walk}
                >
                  <span className="cm-stop-top" aria-hidden="true">
                    <span className="cm-num">{k + 1}</span>
                    {k < LEVELS.length - 1 && <span className="cm-wire" />}
                  </span>
                  <span className="cm-stop-title">
                    <span className="sr-only">Level {k + 1}: </span>
                    {l.title}
                    {st === 'locked' && <span className="sr-only"> (locked)</span>}
                  </span>
                  <span className="cm-stop-stars" aria-hidden="true">
                    {st === 'locked' ? (
                      <LockGlyph />
                    ) : (
                      [0, 1, 2].map((j) => (
                        <span key={j} className="cm-slot" data-on={s[j] || undefined}>
                          <StarGlyph />
                        </span>
                      ))
                    )}
                  </span>
                </button>
              </div>
            );
          })}
        </div>

        <Briefing
          lv={lv}
          n={sel + 1}
          state={stateOf(sel)}
          stars={progress[lv.id] ?? NO_STARS}
          onPlay={() => openLevel(lv.id)}
        />
      </div>
    </main>
  );
}
