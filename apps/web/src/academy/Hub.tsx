/**
 * The Academy's front page: every unit, with the hands-on lessons and the labs it holds.
 *
 * A lesson is not played here. Choosing one takes the player to the screen it happens on (the workshop,
 * the pit, Live) with the coach's strip along the top (guide/Coach.tsx). A lab opens in the Academy's
 * own lab view. Nothing is locked: the page only says what comes next.
 */
import { LEVEL_BY_ID, LEVELS } from '@tb/content';
import { beginWalk, nextUp, openWalk } from '../guide/start.ts';
import type { Walk } from '../guide/types.ts';
import { UNITS, WALKS } from '../guide/walks/index.ts';
import { type LessonProgress, useStore, type WalkProgress } from '../store.ts';
import '../styles/hub.css';
import { plural } from '../ui/format.ts';
import { LESSONS } from './lessons.ts';
import { lessonState } from './progress.ts';
import type { Lesson } from './types.ts';

type WalkState = 'done' | 'going' | 'new';

function stateOf(walk: Walk, prog: WalkProgress | undefined): WalkState {
  if (prog?.done) return 'done';
  return prog && prog.step > 0 && prog.step < walk.steps.length ? 'going' : 'new';
}

/** Where a lesson is played, in a few words: for the middle of a sentence when `inline`. */
function placeOf(walk: Walk, inline = false): string {
  const lv = walk.levelId ? LEVEL_BY_ID.get(walk.levelId) : undefined;
  if (!lv) return inline ? 'the Live screen' : 'The Live screen';
  return `${inline ? 'level' : 'Level'} ${LEVELS.indexOf(lv) + 1}: ${lv.title}`;
}

/** The lesson to take next, as the page's one call to action. */
function NextUp({ walk, prog }: { walk: Walk; prog: WalkProgress | undefined }) {
  const state = stateOf(walk, prog);
  const n = WALKS.indexOf(walk) + 1;
  return (
    <section className="hub-next" aria-labelledby="hub-next-title">
      <p className="hub-next-lead">
        {state === 'going' ? 'Pick up where you stopped' : n === 1 ? 'Start here' : 'Next up'}
      </p>
      <h2 id="hub-next-title">{walk.title}</h2>
      <p className="hub-next-blurb">{walk.blurb}</p>
      <p className="hub-next-meta">
        Lesson {n} of {WALKS.length}. About {plural(walk.minutes, 'minute')}, played on {placeOf(walk, true)}.
      </p>
      <div className="hub-next-actions">
        <button type="button" className="btn btn-primary btn-big" onClick={() => openWalk(walk.id)}>
          {state === 'going' ? `Continue at step ${prog!.step + 1}` : 'Start lesson'}
        </button>
        {state === 'going' && (
          <button type="button" className="btn btn-quiet" onClick={() => beginWalk(walk.id)}>
            Start it over
          </button>
        )}
      </div>
    </section>
  );
}

function WalkRow({ walk, prog, next }: { walk: Walk; prog: WalkProgress | undefined; next: boolean }) {
  const state = stateOf(walk, prog);
  const n = WALKS.indexOf(walk) + 1;
  const pct = state === 'going' ? Math.round((100 * prog!.step) / walk.steps.length) : 0;
  return (
    <li>
      <button
        type="button"
        className="hub-walk"
        data-walk={walk.id}
        data-state={state}
        data-next={next || undefined}
        onClick={() => openWalk(walk.id)}
      >
        <span className="hub-mark" aria-hidden="true">
          {state === 'done' ? '✓' : n}
        </span>
        <span className="hub-walk-text">
          <span className="hub-walk-title">{walk.title}</span>
          <span className="hub-walk-blurb">{walk.blurb}</span>
          <span className="hub-walk-meta">
            About {plural(walk.minutes, 'minute')}, on {placeOf(walk, true)}
          </span>
        </span>
        <span className="hub-walk-go">
          {state === 'done' ? 'Play again' : state === 'going' ? `Continue, step ${prog!.step + 1}` : 'Start'}
        </span>
        {state === 'going' && (
          <span className="hub-walk-bar" aria-hidden="true">
            <i style={{ width: `${pct}%` }} />
          </span>
        )}
        <span className="sr-only">
          {state === 'done' ? ', finished' : state === 'going' ? ', started' : ''}
        </span>
      </button>
    </li>
  );
}

function LabRow({ lab, prog }: { lab: Lesson; prog: LessonProgress | undefined }) {
  const openLesson = useStore((s) => s.openLesson);
  const passed = prog?.passed ?? false;
  const pct = prog && !passed ? lessonState(lab, prog, 0, true).percent : 0;
  return (
    <li>
      <button
        type="button"
        className="hub-lab"
        data-lab={lab.id}
        data-state={passed ? 'done' : pct > 0 ? 'going' : 'new'}
        onClick={() => openLesson(lab.id)}
      >
        <span className="hub-mark" aria-hidden="true">
          {passed ? '✓' : LESSONS.indexOf(lab) + 1}
        </span>
        <span className="hub-lab-text">
          <span className="hub-lab-title">{lab.title}</span>
          <span className="hub-lab-skill">{lab.skill}</span>
        </span>
        <span className="hub-lab-state">{passed ? 'Passed' : pct > 0 ? `${pct}%` : ''}</span>
      </button>
    </li>
  );
}

export function Hub() {
  const walks = useStore((s) => s.walks);
  const academy = useStore((s) => s.academy) ?? {};
  const go = useStore((s) => s.go);
  const up = nextUp(walks);
  const lessonsDone = WALKS.filter((w) => walks[w.id]?.done).length;
  const labsDone = LESSONS.filter((l) => academy[l.id]?.passed).length;
  return (
    <main className="hub" aria-label="Academy">
      <header className="hub-head">
        <div className="hub-intro">
          <h1>Academy</h1>
          <p>
            Lessons are hands-on: each one is played on the real screens, a step at a time, and leaves you
            with a bot you built. Labs are experiments: a ready-made bot, a dial or two, and the numbers
            answer.
          </p>
          <dl className="hub-tally">
            <div>
              <dt>Lessons finished</dt>
              <dd>
                <span className="num">{lessonsDone}</span> of {WALKS.length}
              </dd>
            </div>
            <div>
              <dt>Labs passed</dt>
              <dd>
                <span className="num">{labsDone}</span> of {LESSONS.length}
              </dd>
            </div>
          </dl>
        </div>
        {up ? (
          <NextUp walk={up} prog={walks[up.id]} />
        ) : (
          <section className="hub-next" aria-labelledby="hub-next-title">
            <p className="hub-next-lead">Every lesson finished</p>
            <h2 id="hub-next-title">The pit is yours</h2>
            <p className="hub-next-blurb">
              You have played every lesson. The labs below go deeper into each idea, and the campaign has
              stars left to earn.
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
        {UNITS.map((u) => {
          const lessons = WALKS.filter((w) => w.unit === u.n);
          const labs = LESSONS.filter((l) => l.chapter === u.n);
          if (lessons.length === 0 && labs.length === 0) return null;
          const done = lessons.filter((w) => walks[w.id]?.done).length;
          const passed = labs.filter((l) => academy[l.id]?.passed).length;
          return (
            <section key={u.n} className="hub-unit" aria-labelledby={`hub-unit-${u.n}`}>
              <header className="hub-unit-head">
                <span className="hub-unit-n num" aria-hidden="true">
                  {u.n}
                </span>
                <div className="hub-unit-text">
                  <h2 id={`hub-unit-${u.n}`}>
                    <span className="sr-only">Unit {u.n}: </span>
                    {u.title}
                  </h2>
                  <p>{u.blurb}</p>
                </div>
                <p className="hub-unit-count">
                  {[
                    lessons.length ? `${done} of ${plural(lessons.length, 'lesson')}` : '',
                    labs.length ? `${passed} of ${plural(labs.length, 'lab')}` : '',
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </p>
              </header>
              <div className="hub-cols" data-solo={labs.length === 0 || lessons.length === 0 || undefined}>
                {lessons.length > 0 && (
                  <div className="hub-col">
                    <h3>Lessons</h3>
                    <ol className="hub-list">
                      {lessons.map((w) => (
                        <WalkRow key={w.id} walk={w} prog={walks[w.id]} next={w === up} />
                      ))}
                    </ol>
                  </div>
                )}
                {labs.length > 0 && (
                  <div className="hub-col">
                    <h3>Labs</h3>
                    <ol className="hub-list">
                      {labs.map((l) => (
                        <LabRow key={l.id} lab={l} prog={academy[l.id]} />
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </main>
  );
}
