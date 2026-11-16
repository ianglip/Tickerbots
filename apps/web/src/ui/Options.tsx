/**
 * The options menu: sound, display, the workshop board, the keys for the news
 * desk's language models, the credits, and the way back to the main menu. It opens over any
 * screen (Esc, or the button in the top bar) and pauses a session that is
 * playing in the Pit.
 *
 * It is a modal <dialog>, so the browser keeps focus inside it and Esc closes it. While a hands-on
 * lesson is playing, or a level's hints are on the strip, it opens as a sheet at the side instead, so
 * the strip, its ring and the rest of the screen stay in reach. A lesson locks what its step is not
 * about (guide/lock.ts): the parts marked `data-lesson-free` here always answer. They are the sound,
 * the board's switches (which only change how the board is drawn) and the way to close the sheet.
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { VOLUME_MAX } from '../audio/prefs.ts';
import { setMusicOn, setVolume, useVolume } from '../audio/volume.ts';
import { hintsShown } from '../guide/hints.ts';
import { toTutorial } from '../guide/start.ts';
import { HOSTED } from '../hosted.ts';
import { type Prefs, useStore } from '../store.ts';
import '../styles/options.css';
import { versionLine } from '../version.ts';
import { AiKeys } from './AiKeys.tsx';
import { Credits } from './Credits.tsx';
import { useGameCopy } from './GameCopy.tsx';
import { savedWhere } from './SaveNotice.tsx';

const BACKDROPS: [Prefs['backdrop'], string][] = [
  ['animated', 'Moving'],
  ['still', 'Still'],
  ['off', 'Off'],
];

function Row({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className ? `opt-row ${className}` : 'opt-row'}>
      <span className="opt-text">
        <span className="opt-label">{label}</span>
        {hint && (
          <span className="opt-hint" role={className ? 'status' : undefined}>
            {hint}
          </span>
        )}
      </span>
      <span className="opt-control">{children}</span>
    </div>
  );
}

function Switch({
  label,
  hint,
  on,
  onChange,
}: {
  label: string;
  hint?: string;
  on: boolean;
  onChange(on: boolean): void;
}) {
  const id = useId();
  return (
    <div className="opt-row">
      <span className="opt-text">
        <span className="opt-label" id={id}>
          {label}
        </span>
        {hint && (
          <span className="opt-hint" id={`${id}-hint`}>
            {hint}
          </span>
        )}
      </span>
      <button
        type="button"
        role="switch"
        className="switch"
        aria-checked={on}
        aria-labelledby={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onClick={() => onChange(!on)}
      >
        <span className="switch-track" aria-hidden="true">
          <span className="switch-knob" />
        </span>
        <span className="switch-state" aria-hidden="true">
          {on ? 'On' : 'Off'}
        </span>
      </button>
    </div>
  );
}

export function Options() {
  const { screen, musicMuted, prefs, board, setPrefs, setBoard, setOptions, go, resetProgress } = useStore();
  const saving = useStore((s) => s.saving);
  // Read once: the sheet keeps the way it opened until it closes.
  const [docked] = useState(() => {
    const s = useStore.getState();
    return s.walk !== null || hintsShown(s) !== null;
  });
  const volume = useVolume();
  const [asking, setAsking] = useState(false);
  const [wiped, setWiped] = useState(false);
  const copy = useGameCopy();
  const ref = useRef<HTMLDialogElement>(null);
  const name = useId();
  const home = screen === 'home';

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    if (docked) dialog.show();
    else dialog.showModal();
  }, [docked]);

  // A session playing in the Pit waits while the menu is open.
  useEffect(() => {
    const s = useStore.getState();
    if (s.screen !== 'arena' || !s.playing) return;
    s.setPlaying(false);
    return () => {
      const now = useStore.getState();
      if (now.screen === 'arena' && now.run) now.setPlaying(true);
    };
  }, []);

  const close = () => ref.current?.close();

  return (
    <dialog
      ref={ref}
      className="options"
      data-docked={docked || undefined}
      aria-labelledby={`${name}-title`}
      onClose={() => setOptions(false)}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        // A sheet that is not modal does not get the browser's Esc.
        if (docked && e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      }}
    >
      <div className="options-sheet">
        <h2 className="options-title" id={`${name}-title`}>
          Options
        </h2>

        <section className="opt-group" data-lesson-free="">
          <h3>Sound</h3>
          <div className="opt-rows">
            <Switch label="Music" on={!musicMuted} onChange={setMusicOn} />
            <Row label="Music volume">
              <input
                type="range"
                className="opt-range"
                min={0}
                max={VOLUME_MAX}
                value={volume}
                disabled={musicMuted}
                aria-label="Music volume"
                onChange={(e) => setVolume(e.target.value)}
              />
              <output className="opt-value num">{volume}</output>
            </Row>
          </div>
        </section>

        <section className="opt-group">
          <h3>Display</h3>
          <div className="opt-rows">
            <fieldset className="opt-row opt-seg">
              <legend className="opt-text">
                <span className="opt-label">Main menu pit</span>
                <span className="opt-hint">The trading floor behind the main menu.</span>
              </legend>
              <span className="seg">
                {BACKDROPS.map(([value, label]) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name={`${name}-backdrop`}
                      checked={prefs.backdrop === value}
                      onChange={() => setPrefs({ backdrop: value })}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </span>
            </fieldset>
            <Switch
              label="Explain market words"
              hint="Point at an underlined word to see what it means."
              on={prefs.hints}
              onChange={(hints) => setPrefs({ hints })}
            />
          </div>
        </section>

        <section className="opt-group" data-lesson-free="">
          <h3>Workshop board</h3>
          <div className="opt-rows">
            <Switch label="Dot grid" on={board?.grid ?? true} onChange={(grid) => setBoard({ grid })} />
            <Switch
              label="Compact tickets"
              hint="Shorter tickets, so more of a big bot fits."
              on={board?.compact ?? false}
              onChange={(compact) => setBoard({ compact })}
            />
            <Switch
              label="Firing meters"
              hint="A bar on each ticket for how often it fired."
              on={board?.meters ?? true}
              onChange={(meters) => setBoard({ meters })}
            />
          </div>
        </section>

        {!HOSTED && <AiKeys />}

        <section className="opt-group">
          <h3>Game</h3>
          <div className="opt-rows">
            <Row label="How to play" hint="The tutorial: four hands-on lessons, played on the real screens.">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  toTutorial();
                  close();
                }}
              >
                Open the tutorial
              </button>
            </Row>
            <Switch
              label="Hints on campaign levels"
              hint="From level 2, a level that has hints can show one way to play it, a step at a time, with nothing locked. The Hints switch in a level’s workshop is this same switch."
              on={prefs.levelHints}
              onChange={(levelHints) => setPrefs({ levelHints })}
            />

            {asking ? (
              <div className="opt-row opt-confirm" role="alert">
                <span className="opt-text">
                  <span className="opt-label">Wipe your progress?</span>
                  <span className="opt-hint">
                    This deletes your bots, stars and lesson progress. Your settings stay.
                  </span>
                </span>
                <span className="opt-control">
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => {
                      resetProgress();
                      setAsking(false);
                      setWiped(true);
                      copy.hush();
                      if (!home) go('home');
                    }}
                  >
                    Wipe progress
                  </button>
                  <button type="button" className="btn btn-quiet" onClick={() => setAsking(false)}>
                    Keep it
                  </button>
                </span>
              </div>
            ) : copy.confirm ? (
              copy.confirm
            ) : (
              <Row
                label="Your saved game"
                className="opt-saved"
                hint={copy.said ?? (wiped ? 'Progress wiped. You are starting fresh.' : savedWhere(saving))}
              >
                {copy.buttons}
                <button type="button" className="btn btn-quiet" onClick={() => setAsking(true)}>
                  Reset progress
                </button>
              </Row>
            )}
          </div>
        </section>

        <Credits />

        <footer className="options-foot">
          <span className="options-build">{versionLine()}</span>
          {!home && (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                go('home');
                close();
              }}
            >
              Main menu
            </button>
          )}
          <button type="button" className="btn btn-primary" data-lesson-free="" onClick={close}>
            {home ? 'Done' : 'Resume'}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
