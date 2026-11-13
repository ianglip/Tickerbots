import '@fontsource-variable/oxanium';
import '@fontsource-variable/atkinson-hyperlegible-next';
import './styles/base.css';
import './styles/audio.css';
import './styles/academy.css';
import './styles/workshop.css';
import './styles/analyst.css';
import './styles/pit.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { markOf, matches } from './guide/marks.ts';
import { atFront, startRouting } from './route.ts';
import { loadSaved, useStore } from './store.ts';
import { fitLists } from './ui/lists.ts';

// The browser tests read the game's state, and hold it against the lessons' marks, through this. It is
// there on the dev server only.
if (import.meta.env.DEV) Object.assign(window, { tickerbots: { useStore, markOf, matches } });

loadSaved(atFront()).then(() => {
  startRouting();
  fitLists();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
