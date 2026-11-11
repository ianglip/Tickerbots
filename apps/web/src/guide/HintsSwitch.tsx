/**
 * The Hints switch in a level's mission bar (hints.ts), and what it brings with it on that level: the
 * one question hints can ask there, and the way back to hints the player has put away there.
 *
 * The switch is the setting itself: on or off for the whole campaign, the same as the row in the
 * options. It is shown on every level that has hints.
 *
 * The hints build a fund from the level's starter. When the board holds something else, the player is
 * asked once on that level what to do with it: start from the hints' fund (their own is kept whole, and
 * one press puts it back), keep it and read along, or not now. Until they answer, no hint is shown. "Not
 * now" leaves the switch on and keeps the strip away on this level only: "Show hints here", beside the
 * switch, brings it back.
 */
import { LEVEL_BY_ID, levelBots } from '@tb/content';
import { useEffect, useRef } from 'react';
import { useStore } from '../store.ts';
import '../styles/hints.css';
import { plural } from '../ui/format.ts';
import { Tip } from '../ui/Tip.tsx';
import {
  asksFirst,
  beginHints,
  beginQuietly,
  fundWord,
  hintsOn,
  putAway,
  showHere,
  switchHints,
} from './hints.ts';
import { hintsOf } from './walks/index.ts';

export function HintsSwitch({ levelId }: { levelId: string }) {
  const walk = hintsOf(levelId);
  const on = useStore(hintsOn);
  const begun = useStore((s) => s.hintsAt[levelId]?.begun === true);
  const away = useStore((s) => s.hintsAt[levelId]?.away === true);
  const asking = useStore((s) => walk !== null && hintsOn(s) && asksFirst(s, walk));
  const first = useRef<HTMLButtonElement>(null);

  // On, with nothing to ask on this level: the hints start.
  useEffect(() => {
    if (walk && on && !begun && !away && !asking) beginQuietly(walk);
  }, [walk, on, begun, away, asking]);

  // The question takes the focus: it is the next thing to answer. Esc answers "Not now".
  useEffect(() => {
    if (!asking) return;
    first.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Esc would open the options too (App.tsx): it only answers this.
      e.preventDefault();
      e.stopPropagation();
      putAway(levelId);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [asking, levelId]);

  if (!walk) return null;
  const lv = LEVEL_BY_ID.get(levelId)!;
  const mine = fundWord(levelId);
  const theirs = walk.start ? `the ${mine} these hints begin with` : `this level’s starter ${mine}`;
  const several = levelBots(lv).length > 1;
  return (
    <span className="hints-switch">
      <Tip
        info={{
          title: 'Hints',
          what: `One way to play a level, shown a step at a time. Here: ${walk.blurb}`,
          also: `${plural(walk.steps.length, 'step')}, about ${plural(walk.minutes, 'minute')}. A strip under the top bar says what to do next and rings the control for it. This switch is for every level, and is in Options too.`,
          try: 'Nothing is locked. Pass a step over, or leave and come back: the strip keeps your place on each level.',
        }}
      >
        <button
          type="button"
          role="switch"
          className="switch hints-toggle"
          aria-checked={on}
          aria-label="Hints"
          onClick={() => switchHints(!on, levelId)}
        >
          <span className="hints-word" aria-hidden="true">
            Hints
          </span>
          <span className="switch-track" aria-hidden="true">
            <span className="switch-knob" />
          </span>
          <span className="switch-state" aria-hidden="true">
            {on ? 'On' : 'Off'}
          </span>
        </button>
      </Tip>
      {on && away && (
        <button
          type="button"
          className="btn btn-quiet hints-here"
          title="Hints are on, and put away on this level. This brings them back here."
          onClick={() => showHere(levelId)}
        >
          Show hints here
        </button>
      )}
      {asking && (
        <div className="hints-ask" role="alertdialog" aria-labelledby="hints-ask-title">
          <h3 id="hints-ask-title">The hints build their own {mine}</h3>
          <p>
            They start from {theirs}, and your {several ? 'boards hold' : 'board holds'} something else. Start
            from theirs and every step will match what you see. Your own {mine} is kept whole, and “Put my{' '}
            {mine} back” brings it back in one press.
          </p>
          <div className="hints-ask-actions">
            <button
              type="button"
              className="btn btn-primary"
              ref={first}
              onClick={() => beginHints(walk, true)}
            >
              {walk.start ? `Start from their ${mine}` : 'Start from the starter'}
            </button>
            <button type="button" className="btn" onClick={() => beginHints(walk, false)}>
              Keep my {mine} and read along
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => putAway(levelId)}>
              Not now
            </button>
          </div>
        </div>
      )}
    </span>
  );
}
