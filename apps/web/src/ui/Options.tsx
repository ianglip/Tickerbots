/**
 * The options menu: sound, display, the workshop board, the keys for the news
 * desk's language models, and the way back to the main menu. It opens over any
 * screen (Esc, or the button in the top bar) and pauses a session that is
 * playing in the Pit.
 *
 * It is a modal <dialog>, so the browser keeps focus inside it and Esc closes it.
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { VOLUME_MAX } from '../audio/prefs.ts';
import { setMusicOn, setVolume, useVolume } from '../audio/volume.ts';
import { FIRST_FUND_LEVEL, isUnlocked, openWireTour, type Prefs, useStore } from '../store.ts';
import '../styles/options.css';
import { setVoiceOn } from '../voice/narrator.ts';
import { useVoice } from '../voice/VoiceToggle.tsx';
import { AiKeys } from './AiKeys.tsx';

const BACKDROPS: [Prefs['backdrop'], string][] = [
  ['animated', 'Moving'],
  ['still', 'Still'],
  ['off', 'Off'],
];

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="opt-row">
      <span className="opt-text">
        <span className="opt-label">{label}</span>
        {hint && <span className="opt-hint">{hint}</span>}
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
  const {
    screen,
    musicMuted,
    prefs,
    board,
    setPrefs,
    setBoard,
    setOptions,
    go,
    openTutorial,
    resetProgress,
    progress,
  } = useStore();
  const volume = useVolume();
  const voice = useVoice();
  const [asking, setAsking] = useState(false);
  const [wiped, setWiped] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const name = useId();
  const home = screen === 'home';

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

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
    // biome-ignore lint/a11y/useKeyWithClickEvents: Esc already closes a modal dialog; the click is for the dimmed area around it
    <dialog
      ref={ref}
      className="options"
      aria-labelledby={`${name}-title`}
      onClose={() => setOptions(false)}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="options-sheet">
        <h2 className="options-title" id={`${name}-title`}>
          Options
        </h2>

        <section className="opt-group">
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
            <Switch
              label="Narrator"
              hint="An AI-generated voice reads the tour and the lessons."
              on={voice.on}
              onChange={setVoiceOn}
            />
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

        <section className="opt-group">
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

        <AiKeys />

        <section className="opt-group">
          <h3>Game</h3>
          <div className="opt-rows">
            <Row label="How to play" hint="A narrated tour, about two minutes.">
              <button type="button" className="btn" onClick={() => openTutorial()}>
                Replay the tour
              </button>
            </Row>
            {FIRST_FUND_LEVEL && isUnlocked(FIRST_FUND_LEVEL, progress) && (
              <Row
                label="The news desk tour"
                hint="News, trade types and bots that talk. A narrated minute and a half."
              >
                <button type="button" className="btn" onClick={openWireTour}>
                  Replay the tour
                </button>
              </Row>
            )}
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
            ) : (
              <Row
                label="Progress"
                hint={
                  wiped ? 'Progress wiped. You are starting fresh.' : 'Saved in this browser, on this device.'
                }
              >
                <button type="button" className="btn btn-quiet" onClick={() => setAsking(true)}>
                  Reset progress
                </button>
              </Row>
            )}
          </div>
        </section>

        <footer className="options-foot">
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
          <button type="button" className="btn btn-primary" onClick={close}>
            {home ? 'Done' : 'Resume'}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
