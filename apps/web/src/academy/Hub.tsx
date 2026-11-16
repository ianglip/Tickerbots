/**
 * The Academy's front page: the library of labs, by chapter, with how far the player has got in each.
 *
 * A lab is an experiment that shows why a bot wins or loses; it opens in the Academy's own lab view
 * (Academy.tsx). Nothing is locked: the page only says which lab comes next. The hands-on teaching is
 * elsewhere: the tutorial is on the main menu, and each campaign level from the second has hints. Under
 * a chapter's labs a quiet line names the levels where the same ideas are played, and opens them.
 */
import { LEVEL_BY_ID, LEVELS, type LevelDef, levelName, marketOf, previousLevel } from '@tb/content';
import { toTutorial } from '../guide/start.ts';
import { WALKS } from '../guide/walks/index.ts';
import { isUnlocked, type LessonProgress, useStore } from '../store.ts';
import '../styles/hub.css';
import { plural } from '../ui/format.ts';
import { CHAPTERS, LESSONS } from './lessons.ts';
import { lessonState } from './progress.ts';
import type { Chapter, Lesson } from './types.ts';

/** How far a lab has been taken: passed, started (with how much of it is done), or not opened. */
function labState(
  lab: Lesson,
  prog: LessonProgress | undefined,
): { state: 'done' | 'going' | 'new'; pct: number } {
  if (prog?.passed) return { state: 'done', pct: 100 };
  const pct = prog ? lessonState(lab, prog, 0, true).percent : 0;
  return { state: pct > 0 ? 'going' : 'new', pct };
}

/** The lab to take next, as the page's one call to action. */
function NextUp({ lab, prog }: { lab: Lesson; prog: LessonProgress | undefined }) {
  const openLesson = useStore((s) => s.openLesson);
  const { state, pct } = labState(lab, prog);
  const n = LESSONS.indexOf(lab) + 1;
  const chapter = CHAPTERS.find((c) => c.n === lab.chapter);
  return (
    <section className="hub-next" aria-labelledby="hub-next-title">
      <p className="hub-next-lead">
        {state === 'going' ? 'Pick up where you stopped' : n === 1 ? 'Start here' : 'Next lab'}
      </p>
      <h2 id="hub-next-title">{lab.title}</h2>
      <p className="hub-next-blurb">{lab.skill}</p>
      <p className="hub-next-meta">
        Lab {n} of {LESSONS.length}
        {chapter ? `, in chapter ${chapter.n}: ${chapter.title}` : ''}.
        {state === 'going' ? ` ${pct}% done.` : ''}
      </p>
      <div className="hub-next-actions">
        <button type="button" className="btn btn-primary btn-big" onClick={() => openLesson(lab.id)}>
          {state === 'going' ? 'Carry on' : 'Open the lab'}
        </button>
      </div>
    </section>
  );
}

function LabRow({ lab, prog, next }: { lab: Lesson; prog: LessonProgress | undefined; next: boolean }) {
  const openLesson = useStore((s) => s.openLesson);
  const { state, pct } = labState(lab, prog);
  return (
    <li>
      <button
        type="button"
        className="hub-lab"
        data-lab={lab.id}
        data-state={state}
        data-next={next || undefined}
        onClick={() => openLesson(lab.id)}
      >
        <span className="hub-mark" aria-hidden="true">
          {state === 'done' ? '✓' : LESSONS.indexOf(lab) + 1}
        </span>
        <span className="hub-lab-text">
          <span className="hub-lab-title">{lab.title}</span>
          <span className="hub-lab-skill">{lab.skill}</span>
        </span>
        <span className="hub-lab-state">
          {state === 'done' ? 'Passed' : state === 'going' ? `${pct}%` : ''}
        </span>
        {state === 'going' && (
          <span className="hub-lab-bar" aria-hidden="true">
            <i style={{ width: `${pct}%` }} />
          </span>
        )}
        <span className="sr-only">{state === 'done' ? ', passed' : state === 'going' ? ' done' : ''}</span>
      </button>
    </li>
  );
}

/** The campaign levels whose hints teach a chapter's ideas hands-on. */
function hintedLevels(chapter: Chapter): LevelDef[] {
  return WALKS.filter((w) => w.kind === 'hints' && w.unit === chapter.n && w.levelId !== null)
    .map((w) => LEVEL_BY_ID.get(w.levelId!))
    .filter((l): l is LevelDef => l !== undefined);
}

/** The coin levels a chapter's labs are run on, in campaign order: where the coin labs' ideas are played. */
function coinLevels(chapter: Chapter): LevelDef[] {
  const ids = new Set(LESSONS.filter((l) => l.chapter === chapter.n).map((l) => l.levelId));
  return LEVELS.filter((l) => ids.has(l.id) && marketOf(l) === 'crypto');
}

/** "level 3", or "crypto level 2": a level's name in the middle of a sentence. */
const nameIn = (l: LevelDef) => levelName(l).replace(/^./, (c) => c.toLowerCase());

/**
 * Where a chapter's ideas are played: the tutorial for the first, campaign levels with hints for the
 * rest. The coin chapter names the coin levels its labs are run on, until those levels have hints.
 */
function Played({ chapter }: { chapter: Chapter }) {
  const progress = useStore((s) => s.progress);
  const openLevel = useStore((s) => s.openLevel);
  const hinted = hintedLevels(chapter);
  const levels = hinted.length > 0 ? hinted : coinLevels(chapter);
  const tutorial = WALKS.some((w) => w.kind === 'tutorial' && w.unit === chapter.n);
  if (levels.length === 0 && !tutorial) return null;
  if (levels.length === 0) {
    return (
      <p className="hub-played">
        Played hands-on in the tutorial.
        <button type="button" className="hub-go" onClick={toTutorial}>
          Open the tutorial
        </button>
      </p>
    );
  }
  return (
    <p className="hub-played">
      {hinted.length > 0 ? 'Played in the campaign, with hints:' : 'Played in the crypto campaign:'}
      {levels.map((l) => {
        const open = isUnlocked(l.id, progress);
        const before = previousLevel(l);
        return (
          <button
            key={l.id}
            type="button"
            className="hub-go"
            data-level={l.id}
            disabled={!open}
            title={
              open
                ? `Open ${nameIn(l)} in the workshop`
                : `Needs a star in ${before ? nameIn(before) : 'the level before'}`
            }
            onClick={() => openLevel(l.id)}
          >
            {levelName(l)}: {l.title}
          </button>
        );
      })}
    </p>
  );
}

export function Hub() {
  const academy = useStore((s) => s.academy) ?? {};
  const go = useStore((s) => s.go);
  const up = LESSONS.find((l) => !academy[l.id]?.passed) ?? null;
  const labsDone = LESSONS.filter((l) => academy[l.id]?.passed).length;
  return (
    <main className="hub" aria-label="Academy">
      <header className="hub-head">
        <div className="hub-intro">
          <h1>Academy</h1>
          <p>
            The library of labs. A lab is an experiment that shows why a bot wins or loses: a ready-made bot,
            a dial or two, and hidden days that answer every change.
          </p>
          <dl className="hub-tally">
            <div>
              <dt>Labs passed</dt>
              <dd>
                <span className="num">{labsDone}</span> of {LESSONS.length}
              </dd>
            </div>
            <div>
              <dt>Chapters</dt>
              <dd>
                <span className="num">{CHAPTERS.length}</span>
              </dd>
            </div>
          </dl>
        </div>
        {up ? (
          <NextUp lab={up} prog={academy[up.id]} />
        ) : (
          <section className="hub-next" aria-labelledby="hub-next-title">
            <p className="hub-next-lead">Every lab passed</p>
            <h2 id="hub-next-title">The pit is yours</h2>
            <p className="hub-next-blurb">
              You have passed every lab. Each one stays open to run again, and the campaign has stars left to
              earn.
            </p>
            <div className="hub-next-actions">
              <button type="button" className="btn btn-primary btn-big" onClick={() => go('workshop')}>
                Open the workshop
              </button>
            </div>
          </section>
        )}
      </header>

      <div className="hub-units">
        {CHAPTERS.map((c) => {
          const labs = LESSONS.filter((l) => l.chapter === c.n);
          if (labs.length === 0) return null;
          const passed = labs.filter((l) => academy[l.id]?.passed).length;
          return (
            <section key={c.n} className="hub-unit" aria-labelledby={`hub-unit-${c.n}`}>
              <header className="hub-unit-head">
                <span className="hub-unit-n num" aria-hidden="true">
                  {c.n}
                </span>
                <div className="hub-unit-text">
                  <h2 id={`hub-unit-${c.n}`}>
                    <span className="sr-only">Chapter {c.n}: </span>
                    {c.title}
                  </h2>
                  <p>{c.blurb}</p>
                </div>
                <p className="hub-unit-count">
                  <span className="num">{passed}</span> of {plural(labs.length, 'lab')} passed
                </p>
              </header>
              <div className="hub-body">
                <ol className="hub-list">
                  {labs.map((l) => (
                    <LabRow key={l.id} lab={l} prog={academy[l.id]} next={l === up} />
                  ))}
                </ol>
                <Played chapter={c} />
              </div>
            </section>
          );
        })}
      </div>
    </main>
  );
}
