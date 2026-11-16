import { LEVELS } from '@tb/content';
import { useEffect, useRef } from 'react';
import { Academy } from './academy/Academy.tsx';
import { Arena } from './arena/Arena.tsx';
import { MusicControl } from './audio/MusicControl.tsx';
import { getMusic } from './audio/music.ts';
import { pieceFor } from './audio/prefs.ts';
import { Coach } from './guide/Coach.tsx';
import { useHints } from './guide/hints.ts';
import { WALK_BY_ID } from './guide/walks/index.ts';
import { HOSTED } from './hosted.ts';
import { Competitive } from './screens/Competitive.tsx';
import { Home } from './screens/Home.tsx';
import { Live } from './screens/Live.tsx';
import { Workshop } from './screens/Workshop.tsx';
import { type Screen, useStore } from './store.ts';
import { Backdrop } from './ui/Backdrop.tsx';
import { focusIsPlaced, focusScreen } from './ui/focus.ts';
import { Options } from './ui/Options.tsx';
import { SaveNotice } from './ui/SaveNotice.tsx';
import { Tip } from './ui/Tip.tsx';
import { LAB } from './voice/lab.ts';
import { subscribeVoice, voiceState } from './voice/narrator.ts';
import { VoiceLab } from './voice/VoiceLab.tsx';

const NAV: { id: Screen; label: string }[] = [
  { id: 'academy', label: 'Academy' },
  { id: 'workshop', label: 'Workshop' },
  { id: 'arena', label: 'Pit' },
  { id: 'live', label: 'Test arena' },
  { id: 'ladder', label: 'Competitive' },
];

/** Anything already open that Esc closes: while one is, Esc is not for the options menu. */
const ESC_TAKEN =
  '.tip-card, .menu, .lm-pop, .vlab, .home-panel, .hints-ask, .coach-scene, .coach-map, dialog[open], [data-dragging]';

function Logo() {
  return (
    <svg className="wordmark-logo" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M10 2h12l8 8v12l-8 8H10l-8-8V10z" fill="#071a1b" stroke="#2c5759" strokeWidth="1.5" />
      <path d="M13 9h6l4 4v6l-4 4h-6l-4-4v-6z" fill="#f5b82e" />
    </svg>
  );
}

/** The Test arena's place on the hosted build, which leaves it out (hosted.ts). */
function LiveAway() {
  const go = useStore((s) => s.go);
  return (
    <main className="live-empty">
      <div className="live-card">
        <h1>The Test arena is not in the alpha</h1>
        <p>
          The Test arena runs sessions through a game server on the player’s own computer, and real prices
          never leave that computer. This online alpha plays practice markets and ranked matches.
        </p>
        <button type="button" className="btn btn-primary btn-big" onClick={() => go('workshop')}>
          Back to the workshop
        </button>
      </div>
    </main>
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
  const { screen, go, ready, run, walk, optionsOpen, setOptions } = useStore();
  const backdrop = useStore((s) => s.prefs.backdrop);
  const hints = useHints();

  // The first click or key press anywhere starts the music.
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

  // The Pit and Live get the driving piece; the menus, the workshop and the Academy get the floating one.
  const piece = pieceFor(screen);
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

  // When the screen changes, the focus goes to the start of the new one: its heading. What had it is
  // gone, or is the top bar's button for the screen now open, and a player who cannot see the page is
  // told where they are. It is left alone where it was put on purpose (ui/focus.ts), and while a lesson
  // is played: the lesson's strip says what a step is on, whichever screen it has reached.
  const shown = useRef(screen);
  useEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    if (useStore.getState().walk === null && !focusIsPlaced()) focusScreen();
  }, [screen]);

  if (!ready) return null;
  const home = screen === 'home';
  // A hands-on lesson rides along under the top bar, whichever screen it has reached. So do the hints
  // of the level that is open, in its workshop and its pit.
  const coaching = !home && (walk !== null ? WALK_BY_ID.has(walk.id) : hints !== null);
  return (
    <>
      {/* The skip link, the first stop for Tab on every screen: past the top bar, to the screen itself.
          It is a button, because it moves the focus and goes to no address: an address of its own
          would be a visit for Back to undo. It changes nothing, so a lesson never locks it
          (guide/lock.ts, TOOLS). */}
      <button type="button" className="skip-link" data-lesson-free="" onClick={focusScreen}>
        Skip to the game
      </button>
      {home && backdrop !== 'off' && <Backdrop still={backdrop === 'still'} />}
      <div className={home ? 'app is-home' : 'app'} data-coach={coaching || undefined}>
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
              {NAV.filter((n) => !HOSTED || n.id !== 'live').map((n) => (
                <button
                  type="button"
                  key={n.id}
                  aria-current={screen === n.id ? 'page' : undefined}
                  onClick={() => go(n.id)}
                  disabled={n.id === 'arena' && !run}
                  data-nav={n.id}
                >
                  {n.label}
                </button>
              ))}
            </nav>
            <span className="spacer" />
            <StarMeter />
            {HOSTED ? (
              <Tip
                info={{
                  title: 'Private alpha',
                  what: 'An early copy of the game, for a few testers. Levels run on practice markets modelled on real sessions. Live prices and language-model readers are not part of it.',
                  why: 'Your bots, stars and lessons are saved in this browser only: another browser or computer starts afresh, and so does clearing this site’s data.',
                }}
              >
                <button type="button" className="tip-btn feed-status">
                  Private alpha
                </button>
              </Tip>
            ) : (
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
            )}
            <MusicControl />
            {LAB && <VoiceLab />}
            <button
              type="button"
              className="icon-btn"
              data-lesson-free=""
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
        {coaching && <Coach />}
        {home && <Home />}
        {screen === 'academy' && <Academy />}
        {screen === 'workshop' && <Workshop />}
        {screen === 'arena' && <Arena />}
        {screen === 'live' && (HOSTED ? <LiveAway /> : <Live />)}
        {screen === 'ladder' && <Competitive />}
      </div>
      {optionsOpen && <Options />}
      <SaveNotice />
    </>
  );
}
