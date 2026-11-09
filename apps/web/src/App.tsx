import { LEVELS } from '@tb/content';
import { Arena } from './arena/Arena.tsx';
import { Campaign } from './screens/Campaign.tsx';
import { Live } from './screens/Live.tsx';
import { Workshop } from './screens/Workshop.tsx';
import { type Screen, useStore } from './store.ts';
import { Tip } from './ui/Tip.tsx';

const NAV: { id: Screen; label: string }[] = [
  { id: 'campaign', label: 'Campaign' },
  { id: 'workshop', label: 'Workshop' },
  { id: 'arena', label: 'Pit' },
  { id: 'live', label: 'Live' },
];

function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <path d="M10 2h12l8 8v12l-8 8H10l-8-8V10z" fill="#000" stroke="#313843" strokeWidth="1.5" />
      <path d="M13 9h6l4 4v6l-4 4h-6l-4-4v-6z" fill="#F5B82E" />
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
        title: 'Campaign stars',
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

export function App() {
  const { screen, go, ready, run } = useStore();
  if (!ready) return null;
  return (
    <div className="app">
      <header className="topbar">
        <span className="wordmark">
          <Logo />
          <span className="wordmark-text">Tickerbots</span>
        </span>
        <nav className="nav" aria-label="Screens">
          {NAV.map((n) => (
            <button
              type="button"
              key={n.id}
              aria-current={screen === n.id ? 'page' : undefined}
              onClick={() => go(n.id)}
              disabled={n.id === 'arena' && !run}
            >
              {n.label}
            </button>
          ))}
        </nav>
        <span className="spacer" />
        {screen !== 'campaign' && <StarMeter />}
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
      </header>
      {screen === 'campaign' && <Campaign />}
      {screen === 'workshop' && <Workshop />}
      {screen === 'arena' && <Arena />}
      {screen === 'live' && <Live />}
    </div>
  );
}
