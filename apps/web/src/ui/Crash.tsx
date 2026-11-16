/**
 * The crash screen: what the player sees when the game cannot carry on, in place of an empty page.
 *
 * Two things lead here. Something throws while the game is drawing a screen: the boundary round the
 * whole game catches it (CrashBoundary). Or something fails while the game is starting, before there
 * is anything on screen: main.tsx shows the same screen (showCrash). An error anywhere else, such as a
 * promise nobody caught or a slip in a handler, leaves the game on screen and playable, so it is
 * logged and the game carries on (watchErrors).
 *
 * The screen is the main menu's column with no game behind it, as the "page not found" page is. It
 * says what happened in a sentence, shows the error's own words small, and offers the three things
 * that help: load the page again, take a copy of the saved game away in a file, and, when the game
 * stops like this every time, start again with an empty one. That last one asks first.
 */
import { Component, type CSSProperties, type ErrorInfo, type ReactNode, useEffect, useState } from 'react';
import { getMusic } from '../audio/music.ts';
import { replaceGame, saveCopy } from '../save/copy.ts';
import '../styles/home.css';
import '../styles/options.css';
import '../styles/crash.css';
import { versionLine } from '../version.ts';
import { stopVoice } from '../voice/narrator.ts';

/** While the game was doing what: drawing a screen, or starting. */
export type CrashWhen = 'drawing' | 'starting';

/** The error's own words, for the small type: "TypeError: x is not a function". */
export function errorWords(error: unknown): string {
  const none = 'The error gave no reason.';
  if (error instanceof Error) {
    const said = error.message.trim();
    return said === '' ? error.name : `${error.name}: ${said}`;
  }
  if (typeof error === 'string') return error.trim() === '' ? none : error.trim();
  if (error === null || error === undefined) return none;
  try {
    const text: unknown = JSON.stringify(error);
    return typeof text === 'string' && text !== '{}' ? text : none;
  } catch {
    return none;
  }
}

const WHAT: Record<CrashWhen, string> = {
  drawing: 'The game ran into an error while it was drawing the screen, and cannot carry on from here.',
  starting: 'The game ran into an error while it was starting, and cannot carry on from here.',
};

/** The logo, as the top bar draws it (App.tsx): the paths are public/favicon.svg's. */
function Logo() {
  return (
    <svg className="wordmark-logo" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M10 2h12l8 8v12l-8 8H10l-8-8V10z" fill="#071a1b" stroke="#2c5759" strokeWidth="1.5" />
      <path d="M13 9h6l4 4v6l-4 4h-6l-4-4v-6z" fill="#f5b82e" />
    </svg>
  );
}

const reload = () => window.location.reload();

export function CrashScreen({ error, when }: { error: unknown; when: CrashWhen }) {
  /** What came of saving a copy, in a sentence. */
  const [copied, setCopied] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Why the game could not be wiped. */
  const [stuck, setStuck] = useState<string | null>(null);

  // A lesson that was on when the game stopped may have left its marks on the page: nothing here is
  // locked or dimmed. And the game's sound stops with the game.
  useEffect(() => {
    for (const mark of ['data-lesson', 'data-lesson-dim', 'data-lesson-shut']) {
      document.documentElement.removeAttribute(mark);
    }
    try {
      getMusic().stop();
      stopVoice();
    } catch {
      // Sound that will not stop is no reason to lose this screen too.
    }
  }, []);

  const copy = async () => {
    let name: string | null = null;
    try {
      name = await saveCopy();
    } catch {
      name = null;
    }
    setCopied(name ? `Saved a copy as ${name}.` : 'There is no saved game in this browser to copy.');
  };

  const wipe = async () => {
    setBusy(true);
    // The page loads again on the empty game. It only comes back here when the browser would not do it.
    let done = false;
    try {
      done = await replaceGame(null);
    } catch {
      done = false;
    }
    if (!done) {
      setBusy(false);
      setAsking(false);
      setStuck(
        'This browser would not let the game wipe its saved game. Clear this site’s data in the browser’s settings instead.',
      );
    }
  };

  const k = (n: number) => ({ '--k': n }) as CSSProperties;
  return (
    <main className="home crash" data-lesson-free="" aria-labelledby="crash-title">
      <div className="home-corner crash-corner">
        <span className="wordmark crash-wordmark">
          <Logo />
          <span className="wordmark-text">Tickerbots</span>
        </span>
      </div>
      <div className="home-body">
        <div className="home-col">
          <h1 className="home-title crash-title" id="crash-title">
            The game has stopped
          </h1>
          <p className="home-line">{WHAT[when]}</p>
          <div className="home-menu crash-menu">
            <button type="button" className="btn btn-primary btn-big crash-reload" onClick={reload}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 2.5v11l9-5.5z" fill="currentColor" />
              </svg>
              Reload the game
            </button>
            <button type="button" className="home-item" style={k(1)} onClick={() => void copy()}>
              <span className="home-label">Save a copy of my game to a file</span>
              <span className="home-note" role="status">
                {copied ?? 'One file that holds your bots, stars, lessons and settings.'}
              </span>
            </button>
            {asking ? (
              <div className="crash-ask" role="alert">
                <p>
                  <strong>Wipe the game in this browser?</strong> Your bots, stars, lessons and settings are
                  deleted, and the game opens again empty. Save a copy first if you may want them back.
                </p>
                <span className="crash-ask-acts">
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busy}
                    onClick={() => void wipe()}
                  >
                    Wipe it and start again
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={busy}
                    onClick={() => setAsking(false)}
                  >
                    Keep my game
                  </button>
                </span>
              </div>
            ) : (
              <button type="button" className="home-item" style={k(2)} onClick={() => setAsking(true)}>
                <span className="home-label">Start again with an empty game</span>
                <span className="home-note" role="status">
                  {stuck ?? 'For when the game stops like this every time it opens. It asks first.'}
                </span>
              </button>
            )}
          </div>
        </div>
        {/* The logo with nothing at its centre: the gold is out. */}
        <div className="crash-mark" aria-hidden="true">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <path d="M10 2h12l8 8v12l-8 8H10l-8-8V10z" />
            <path d="M13 9h6l4 4v6l-4 4h-6l-4-4v-6z" />
          </svg>
        </div>
      </div>
      <footer className="home-foot crash-foot">
        <p className="crash-error">
          <span className="sr-only">The error: </span>
          {errorWords(error)}
        </p>
        <p className="crash-build">{versionLine()}</p>
      </footer>
    </main>
  );
}

/** The dev server's way to make the game throw while drawing, for the browser tests (main.tsx). */
let trip: ((message: string) => void) | null = null;

export function crashForTest(message: string): void {
  trip?.(message);
}

/** Throws while drawing when asked to. It is drawn on the dev server only. */
export function Tripwire(): null {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    trip = setMessage;
    return () => {
      trip = null;
    };
  }, []);
  if (message !== null) throw new Error(message);
  return null;
}

/**
 * The boundary round the whole game. When anything inside it throws while drawing, the game is taken
 * off the screen and the crash screen is shown in its place.
 */
export class CrashBoundary extends Component<{ children: ReactNode }, { error: unknown; crashed: boolean }> {
  override state = { error: null as unknown, crashed: false };

  static getDerivedStateFromError(error: unknown): { error: unknown; crashed: boolean } {
    return { error, crashed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('The game stopped while drawing the screen:', error, info.componentStack);
  }

  override render(): ReactNode {
    if (this.state.crashed) return <CrashScreen error={this.state.error} when="drawing" />;
    return this.props.children;
  }
}

/**
 * Listen for errors nothing else caught. `drawn` says whether the game is on screen. Until it is, such
 * an error means the game never started: `fatal` hears of it, once, and shows the crash screen. After
 * that the game is still on screen and still answers, so the error is logged and the game carries on:
 * a promise that nobody caught does not take the screen away.
 */
export function watchErrors(drawn: () => boolean, fatal: (error: unknown) => void): () => void {
  let told = false;
  const hear = (error: unknown, what: string) => {
    if (drawn()) {
      console.error(`The game carried on after ${what}:`, error);
      return;
    }
    if (told) return;
    told = true;
    fatal(error);
  };
  const onError = (e: ErrorEvent) => hear(e.error ?? e.message, 'an error');
  const onRejection = (e: PromiseRejectionEvent) => hear(e.reason, 'a promise that failed');
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
