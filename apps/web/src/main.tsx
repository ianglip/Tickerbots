import '@fontsource-variable/oxanium';
import '@fontsource-variable/atkinson-hyperlegible-next';
import './styles/base.css';
import './styles/audio.css';
import './styles/academy.css';
import './styles/workshop.css';
import './styles/analyst.css';
import './styles/pit.css';
import { StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { App } from './App.tsx';
import { markOf, matches } from './guide/marks.ts';
import { atFront, startRouting } from './route.ts';
import { loadSaved, useStore } from './store.ts';
import { CrashBoundary, CrashScreen, crashForTest, Tripwire, watchErrors } from './ui/Crash.tsx';
import { fitLists } from './ui/lists.ts';

// The browser tests read the game's state, and hold it against the lessons' marks, through this. It is
// there on the dev server only. `crash` makes the game throw while drawing, to see the crash screen.
if (import.meta.env.DEV)
  Object.assign(window, { tickerbots: { useStore, markOf, matches, crash: crashForTest } });

const container = document.getElementById('root')!;
let root: Root | null = null;
/** The game is on screen. From then on an error nothing caught is logged, and the game carries on. */
let drawn = false;
/** The game failed before it was on screen: the crash screen is up, and the game is not drawn over it. */
let stopped = false;

/** The game never started: say so, in place of a page that stays empty. */
function showCrash(error: unknown): void {
  if (stopped) return;
  stopped = true;
  console.error('The game stopped while starting:', error);
  root ??= createRoot(container);
  root.render(<CrashScreen error={error} when="starting" />);
}

watchErrors(() => drawn, showCrash);

loadSaved(atFront())
  .then(() => {
    if (stopped) return;
    startRouting();
    fitLists();
    root = createRoot(container);
    // Whatever throws while the game draws a screen ends at the boundary, which shows the crash screen.
    root.render(
      <StrictMode>
        <CrashBoundary>
          {import.meta.env.DEV && <Tripwire />}
          <App />
        </CrashBoundary>
      </StrictMode>,
    );
    drawn = true;
  })
  .catch(showCrash);
