import '@fontsource-variable/big-shoulders-display';
import '@fontsource-variable/atkinson-hyperlegible-next';
import './styles/base.css';
import './styles/campaign.css';
import './styles/workshop.css';
import './styles/analyst.css';
import './styles/pit.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { loadSaved } from './store.ts';

loadSaved().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
