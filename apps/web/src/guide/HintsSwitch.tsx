/**
 * The workshop's switch for the level's hints (hints.ts), in the mission bar, and the one question
 * switching them on can ask.
 *
 * The hints build a bot from the level's starter. When the board holds something else, the player is
 * asked once what to do with it: start from the hints' bot (their own is saved as a version first, and
 * Undo brings it back), or keep it and read along. Until they answer, no hint is shown.
 */
import { LEVEL_BY_ID, levelBots } from '@tb/content';
import { useEffect, useRef } from 'react';
import { hasFund, useStore } from '../store.ts';
import '../styles/hints.css';
import { plural } from '../ui/format.ts';
import { Tip } from '../ui/Tip.tsx';
import { asksFirst, beginHints, beginQuietly, hintsOn, switchHints } from './hints.ts';
import { hintsOf } from './walks/index.ts';

export function HintsSwitch({ levelId }: { levelId: string }) {
  const walk = hintsOf(levelId);
  const on = useStore((s) => hintsOn(s, levelId));
  const begun = useStore((s) => s.hintsAt[levelId]?.begun === true);
  const asking = useStore(
    (s) => walk !== null && hintsOn(s, levelId) && !s.hintsAt[levelId]?.begun && asksFirst(s, walk),
  );
  const first = useRef<HTMLButtonElement>(null);

  // Switched on with nothing to ask: the hints start.
  useEffect(() => {
    if (walk && on && !begun && !asking) beginQuietly(walk);
  }, [walk, on, begun, asking]);

  // The question takes the focus: it is the next thing to answer. Esc puts it away, and the hints with it.
  useEffect(() => {
    if (!asking) return;
    first.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Esc would open the options too (App.tsx): it only answers this.
      e.preventDefault();
      e.stopPropagation();
      switchHints(levelId, false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [asking, levelId]);

  if (!walk) return null;
  const lv = LEVEL_BY_ID.get(levelId)!;
  const fund = hasFund(lv);
  const mine = fund ? 'fund' : 'bot';
  const theirs = walk.start ? `the ${mine} these hints begin with` : `this level’s starter ${mine}`;
  const several = levelBots(lv).length > 1;
  // Versions keep playbooks. What a fund has beside them is replaced with the rest, and the question says so.
  const beside = lv.desk ? 'news desk and trade types' : fund ? 'trade types' : null;
  return (
    <span className="hints-switch">
      <Tip
        info={{
          title: 'Hints',
          what: `One way to play this level, shown a step at a time: ${walk.blurb}`,
          also: `${plural(walk.steps.length, 'step')}, about ${plural(walk.minutes, 'minute')}. A strip under the top bar says what to do next and rings the control for it.`,
          try: 'Nothing is locked. Pass a step over, or leave and come back: the strip keeps your place.',
        }}
      >
        <button
          type="button"
          role="switch"
          className="switch hints-toggle"
          aria-checked={on}
          aria-label="Hints"
          onClick={() => switchHints(levelId, !on)}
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
      {asking && (
        <div className="hints-ask" role="alertdialog" aria-labelledby="hints-ask-title">
          <h3 id="hints-ask-title">The hints build their own {mine}</h3>
          <p>
            They start from {theirs}, and your {several ? 'boards hold' : 'board holds'} something else. Start
            from theirs and every step will match what you see.{' '}
            {several ? 'Your bots are saved as versions first' : 'Your bot is saved as a version first'}, and
            Undo brings {several ? 'the one on the board' : 'it'} back.
            {beside && ` Your ${beside} are replaced too, and are not saved.`}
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
            <button type="button" className="btn btn-quiet" onClick={() => switchHints(levelId, false)}>
              Not now
            </button>
          </div>
        </div>
      )}
    </span>
  );
}
