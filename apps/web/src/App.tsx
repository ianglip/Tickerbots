import { LEVELS } from '@tb/content';
import { useEffect } from 'react';
import { Academy } from './academy/Academy.tsx';
import { Arena } from './arena/Arena.tsx';
import { MusicControl } from './audio/MusicControl.tsx';
import { getMusic } from './audio/music.ts';
import { pieceFor } from './audio/prefs.ts';
import { Home } from './screens/Home.tsx';
import { Live } from './screens/Live.tsx';
import { Workshop } from './screens/Workshop.tsx';
import { type Screen, useStore } from './store.ts';
import { Tutorial } from './tutorial/Tutorial.tsx';
import { Backdrop } from './ui/Backdrop.tsx';
import { Options } from './ui/Options.tsx';
import { Tip } from './ui/Tip.tsx';
import { LAB } from './voice/lab.ts';
import { subscribeVoice, voiceState } from './voice/narrator.ts';
import { VoiceLab } from './voice/VoiceLab.tsx';

const NAV: { id: Screen; label: string }[] = [
  { id: 'academy', label: 'Academy' },
  { id: 'workshop', label: 'Workshop' },
  { id: 'arena', label: 'Pit' },
  { id: 'live', label: 'Live' },
];

/** Anything already open that Esc closes: while one is, Esc is not for the options menu. */
const ESC_TAKEN = '.tip-card, .menu, .lm-pop, .vlab, .home-panel, .tour, dialog[open], [data-dragging]';

function Logo() {
  return (
    <svg className="wordmark-logo" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M10 2h12l8 8v12l-8 8H10l-8-8V10z" fill="#071a1b" stroke="#2c5759" strokeWidth="1.5" />
      <path d="M13 9h6l4 4v6l-4 4h-6l-4-4v-6z" fill="#f5b82e" />
    </svg>
  );
}

function StarMeter() {
  const progress = useStore((s) => s.progress);
  const total = LEVELS.length * 3;
  const earned = LEVELS.reduce((n, l) => n + (progress[l.id] ?? []).filter(Boolean).length, 0);
  return (
    <Tip
      info={{
        title: 'Stars',
        what: `You have ${earned} of ${total} stars. Each level has three: one for finishing well, one for playing it a particular way, and one for surviving hidden days.`,
      }}
    >
      <button type="button" className="tip-btn star-meter">
        <span className="star on" aria-hidden="true">
          ★
        </span>
        <span className="count">{earned}</span>
        <span className="sr-only">of {total} stars</span>
        <span className="segs" aria-hidden="true">
          {LEVELS.flatMap((l) =>
            [0, 1, 2].map((k) => (
              <span key={`${l.id}-${k}`} className={`seg${progress[l.id]?.[k] ? ' on' : ''}`} />
            )),
          )}
        </span>
      </button>
    </Tip>
  );
}

/** Browsers only let sound start from a click or key press: the first one starts the music. */
function startMusic(): void {
  if (!useStore.getState().musicMuted) void getMusic().start();
}

export function App() {
  const { screen, go, ready, run, tutorialOpen, openTutorial, optionsOpen, setOptions } = useStore();
  const backdrop = useStore((s) => s.prefs.backdrop);

  // The first click or key press anywhere starts the music (the tutorial's buttons count too).
  useEffect(() => {
    const once = () => {
      startMusic();
      window.removeEventListener('pointerdown', once);
      window.removeEventListener('keydown', once);
    };
    window.addEventListener('pointerdown', once);
    window.addEventListener('keydown', once);
    return () => {
      window.removeEventListener('pointerdown', once);
      window.removeEventListener('keydown', once);
    };
  }, []);

  // The music dips under the narrator while it talks.
  useEffect(() => subscribeVoice(() => getMusic().duck(voiceState().speaking)), []);

  // The Pit and Live get the driving piece; the menus, the workshop, the Academy and the tour get the floating one.
  const piece = pieceFor(screen, tutorialOpen);
  useEffect(() => {
    getMusic().setPiece(piece);
  }, [piece]);

  // Esc opens the options menu from any screen, unless something else is open for it to close.
  // It listens first (capture), so it sees the page as it was when the key went down.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.repeat || document.querySelector(ESC_TAKEN)) return;
      if (e.target instanceof Element && e.target.closest('input, select, textarea, [contenteditable]'))
        return;
      // Without this the same key press would close the menu it just opened.
      e.preventDefault();
      setOptions(true);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [setOptions]);

  if (!ready) return null;
  const home = screen === 'home';
  return (
    <>
      {home && backdrop !== 'off' && <Backdrop still={backdrop === 'still'} />}
      <div className={home ? 'app is-home' : 'app'}>
        {!home && (
          <header className="topbar">
            <button
              type="button"
              className="wordmark"
              aria-label="Main menu"
              title="Main menu"
              onClick={() => go('home')}
            >
              <Logo />
              <span className="wordmark-text">Tickerbots</span>
            </button>
            <nav className="nav" aria-label="Screens">
              {NAV.map((n) => (
                <button
                  type="button"
                  key={n.id}
                  aria-current={screen === n.id ? 'page' : undefined}
                  onClick={() => go(n.id)}
                  disabled={n.id === 'arena' && !run}
                  data-tour={n.id}
                >
                  {n.label}
                </button>
              ))}
            </nav>
            <span className="spacer" />
            <StarMeter />
            <Tip
              info={{
                title: 'Practice markets',
                what: 'Levels run on markets modelled on real sessions. Live prices switch on once the market-data keys are set up on the server.',
              }}
            >
              <button type="button" className="tip-btn feed-status">
                Practice markets
              </button>
            </Tip>
            <MusicControl />
            {LAB && <VoiceLab />}
            <button
              type="button"
              className="icon-btn how-btn"
              aria-label="How to play"
              title="How to play"
              onClick={() => openTutorial()}
            >
              ?
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Options"
              title="Options (Esc)"
              onClick={() => setOptions(true)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M5.6 1.5h4.8l4.1 4.1v4.8l-4.1 4.1H5.6l-4.1-4.1V5.6z"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
                <circle cx="8" cy="8" r="2.1" fill="currentColor" />
              </svg>
            </button>
          </header>
        )}
        {home && <Home />}
        {screen === 'academy' && <Academy />}
        {screen === 'workshop' && <Workshop />}
        {screen === 'arena' && <Arena />}
        {screen === 'live' && <Live />}
        {tutorialOpen && <Tutorial onFirstGesture={startMusic} />}
      </div>
      {optionsOpen && <Options />}
    </>
  );
}
