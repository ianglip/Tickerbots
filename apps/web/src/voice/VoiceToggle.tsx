/**
 * Turns the narrator on and off. The label says what the voice is: it is an
 * AI-generated voice, and players are told so wherever it is offered.
 */
import { useSyncExternalStore } from 'react';
import '../styles/voice.css';
import { setVoiceOn, subscribeVoice, voiceState } from './narrator.ts';

export function useVoice() {
  return useSyncExternalStore(subscribeVoice, voiceState);
}

export function VoiceToggle({ className = '' }: { className?: string }) {
  const { on, speaking } = useVoice();
  return (
    <button
      type="button"
      className={`voice-toggle ${className}`}
      aria-pressed={on}
      data-speaking={(on && speaking) || undefined}
      title="The narrator is an AI-generated voice"
      onClick={() => setVoiceOn(!on)}
    >
      <span className="voice-bars" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      AI voice
      <span className="voice-state" aria-hidden="true">
        {on ? 'on' : 'off'}
      </span>
    </button>
  );
}
