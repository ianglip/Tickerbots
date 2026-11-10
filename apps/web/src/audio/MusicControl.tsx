/** The top bar's music control: the on/off toggle, a volume slider and a live level meter under it. */
import { type ChangeEvent, type CSSProperties, useEffect, useRef, useState } from 'react';
import { useStore } from '../store.ts';
import { getMusic } from './music.ts';
import { clampVolume, litSegments, loadVolume, saveVolume, VOLUME_MAX } from './prefs.ts';

/** Segments in the level meter; audio.css draws the same number. */
const SEGMENTS = 12;
/** How fast the meter falls back after a peak, in meter-lengths per second. */
const FALL = 1.6;

export function MusicControl() {
  const muted = useStore((s) => s.musicMuted);
  const setMuted = useStore((s) => s.setMusicMuted);
  const [volume, setVolume] = useState(loadVolume);
  const [still] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const meter = useRef<HTMLSpanElement>(null);

  const toggle = () => {
    const m = !muted;
    setMuted(m);
    const music = getMusic();
    if (m) music.stop();
    else void music.start();
  };

  const onVolume = (e: ChangeEvent<HTMLInputElement>) => {
    const v = clampVolume(e.target.value);
    setVolume(v);
    getMusic().setVolume(v);
    saveVolume(v);
  };

  // The meter follows the music: quick up, slow down. It writes one CSS variable, and only
  // when the lit count changes. Music off empties it; with reduced motion it holds still
  // at the volume setting instead.
  const held = muted ? 0 : still ? litSegments(volume / VOLUME_MAX, SEGMENTS) : null;
  useEffect(() => {
    const el = meter.current;
    if (!el) return;
    if (held !== null) {
      el.style.setProperty('--lit', String(held));
      return;
    }
    const music = getMusic();
    let shown = -1;
    let level = 0;
    let last = performance.now();
    let frame = requestAnimationFrame(function draw(now) {
      level = Math.max(music.level(), level - (FALL * (now - last)) / 1000);
      last = now;
      const lit = litSegments(level, SEGMENTS);
      if (lit !== shown) {
        shown = lit;
        el.style.setProperty('--lit', String(lit));
      }
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [held]);

  return (
    <div className={`music${muted ? ' is-off' : ''}`}>
      <button
        type="button"
        className="icon-btn"
        aria-pressed={!muted}
        aria-label={muted ? 'Music off' : 'Music on'}
        title={muted ? 'Music off' : 'Music on'}
        onClick={toggle}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 6h2.5l3.5-3v10l-3.5-3H2.5z" fill="currentColor" />
          {muted ? (
            <path
              d="M11 6l3.5 4M14.5 6L11 10"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          ) : (
            <path
              d="M10.8 5.6a3.4 3.4 0 010 4.8M12.6 3.8a6 6 0 010 8.4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          )}
        </svg>
      </button>
      <span className="music-level">
        <input
          type="range"
          className="music-volume"
          min={0}
          max={VOLUME_MAX}
          step={1}
          value={volume}
          aria-label="Music volume"
          aria-valuetext={`${volume}%`}
          title={`Music volume ${volume}%`}
          style={{ '--vol': `${volume}%` } as CSSProperties}
          onChange={onVolume}
        />
        <span className="music-meter" ref={meter} aria-hidden="true" />
      </span>
    </div>
  );
}
