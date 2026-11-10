/**
 * Read aloud: a speaker set just before the words it reads. Pointing at it says what it does; a click
 * reads the lines that go with the screen right now (narrator.ts `offer`), and a second click stops.
 * Nothing is read unless the player asks. The voice is AI-generated, and the tooltip says so.
 */
import { useId, useSyncExternalStore } from 'react';
import '../styles/voice.css';
import { readAloud, subscribeVoice, voiceState } from './narrator.ts';

export function useVoice() {
  return useSyncExternalStore(subscribeVoice, voiceState);
}

export function ReadAloud({ className = '' }: { className?: string }) {
  const { lines, speaking } = useVoice();
  const tip = useId();
  if (lines.length === 0) return null;
  const label = speaking ? 'Stop reading' : 'Read aloud';
  return (
    <span className={`read-aloud ${className}`}>
      <button
        type="button"
        className="read-aloud-btn"
        aria-label={label}
        aria-describedby={tip}
        data-speaking={speaking || undefined}
        onClick={readAloud}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path className="ra-cone" d="M3.5 7.6h2.8l4.2-3.4v11.6l-4.2-3.4H3.5z" />
          <path className="ra-wave" d="M13.2 7.3a3.8 3.8 0 0 1 0 5.4" />
          <path className="ra-wave ra-far" d="M15.6 5a7 7 0 0 1 0 10" />
        </svg>
      </button>
      <span className="read-aloud-tip" role="tooltip" id={tip}>
        <strong>{label}</strong>
        <span>AI-generated voice</span>
      </span>
    </span>
  );
}
