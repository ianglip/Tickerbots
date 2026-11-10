/**
 * The voice lab dropdown beside the music control: a temporary, dev-only panel
 * for auditioning the narrator. A take (voice, speed, delivery, style) is made
 * by Inworld through the dev server and kept, so going back to one is instant; the
 * mix (warmth, room, breath) changes as you listen. "Make default" writes
 * voice.json, and `npm run voice` then commits the takes exactly as heard.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import '../styles/voicelab.css';
import { labState, labTakeActive, resetLab, saveLab, setStudio, setTake, subscribeLab } from './lab.ts';
import { type Delivery, LINES } from './lines.ts';
import { prepareLines, say, setVoiceOn, voiceState } from './narrator.ts';

/** Deep, grounded stock voices, lowest first, with the median pitch each measured on the same line. */
const SUGGESTED: [string, number][] = [
  ['Tristan', 92],
  ['Warren', 99],
  ['Wade', 100],
  ['Calvin', 101],
  ['Arthur', 101],
  ['Derek', 102],
  ['Elliot', 103],
  ['Tunde', 103],
  ['Harold', 107],
  ['Damon', 107],
  ['Hank', 110],
  ['Dennis', 112],
  ['Marcus', 117],
  ['Ethan', 118],
];

const STYLES: [string, string][] = [
  [
    'Grounded mentor',
    'grounded and unhurried, low and warm in the chest, a seasoned trader talking a friend through it, plain and conversational, natural pauses between thoughts, no sales pitch',
  ],
  [
    'Late-night radio',
    'low and relaxed, a late-night radio host close to the mic, smooth and easy, never rushed',
  ],
  ['Documentary', 'a measured documentary narrator, calm authority, clear and even, lets each sentence land'],
  [
    'Floor veteran',
    'a dry, wry veteran of the trading floor, matter-of-fact, a little gravel, understated humour',
  ],
  ['Quiet coach', 'a quiet coach at your shoulder, low-key and encouraging, speaks simply'],
  ['No direction', ''],
];

const DELIVERIES: [Delivery, string][] = [
  ['STABLE', 'Steady'],
  ['BALANCED', 'Balanced'],
  ['CREATIVE', 'Loose'],
];

/** Lines said back to back, to hear the flow between them, then every single line. */
const RUNS: [string, string[]][] = [
  ['First lesson, opening: three lines', ['fb-welcome', 'fb-pit', 'fb-playbook']],
  ['First lesson, the stop: four lines', ['fb-stop-add', 'fb-stop-set', 'fb-stop-act', 'fb-stop-first']],
  ['First lesson, stars: three lines', ['fb-stars', 'fb-slots', 'fb-analyst']],
  ['Dial demo: four lines', ['cue-watch', 'cue-answer', 'cue-back', 'cue-turn']],
];

const preview = (text: string) => {
  const plain = text.replaceAll(' | ', ' ');
  return plain.length > 44 ? `${plain.slice(0, 42)}…` : plain;
};

interface StockVoice {
  id: string;
  about: string;
}

export function VoiceLab() {
  const lab = useSyncExternalStore(subscribeLab, labState);
  const [open, setOpen] = useState(false);
  const [voices, setVoices] = useState<StockVoice[] | null>(null);
  const [sample, setSample] = useState('fb-welcome');
  const [note, setNote] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  // The panel hangs from its button but lives on the page's top layer, over the lesson strip and the
  // workshop's panels, which sit above the top bar.
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = wrap.current?.getBoundingClientRect();
      if (r) setAt({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  useEffect(() => {
    if (!open || voices) return;
    fetch('/voice-lab/voices')
      .then((r) => (r.ok ? (r.json() as Promise<StockVoice[]>) : []))
      .then(setVoices)
      .catch(() => setVoices([]));
  }, [open, voices]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!wrap.current?.contains(t) && !panel.current?.contains(t)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const { take, studio } = lab;
  const style = STYLES.find(([, d]) => d === take.direction.trim())?.[0] ?? 'Custom';
  const about = voices?.find((v) => v.id === take.voice)?.about;
  const others = (voices ?? []).filter((v) => !SUGGESTED.some(([s]) => s === v.id));

  const play = () => {
    if (!voiceState().on) setVoiceOn(true);
    say(sample.split(','));
  };

  const save = async () => {
    try {
      await saveLab();
      setNote('Saved to voice.json. Run npm run voice to commit these takes.');
    } catch (e) {
      setNote(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="vlab-wrap" ref={wrap}>
      <button
        type="button"
        className="icon-btn"
        aria-expanded={open}
        aria-controls={id}
        aria-pressed={labTakeActive()}
        aria-label="Voice lab"
        title="Voice lab: audition the AI narrator"
        onClick={() => setOpen(!open)}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M3 2.5v11M8 2.5v11M13 2.5v11"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
            opacity="0.5"
          />
          <rect x="1.5" y="8.5" width="3" height="2.4" rx="0.6" fill="currentColor" />
          <rect x="6.5" y="4" width="3" height="2.4" rx="0.6" fill="currentColor" />
          <rect x="11.5" y="10" width="3" height="2.4" rx="0.6" fill="currentColor" />
        </svg>
      </button>
      {open &&
        at &&
        createPortal(
          <section
            ref={panel}
            className="vlab"
            id={id}
            aria-label="Voice lab"
            style={{ top: at.top, right: at.right, maxHeight: `calc(100vh - ${at.top + 16}px)` }}
          >
            <header className="vlab-head">
              <h2>Voice lab</h2>
              <p>Temporary, for tuning the AI voice. Only the dev server has it.</p>
            </header>

            <div className="vlab-group">
              <label className="vlab-row">
                <span>Voice</span>
                <select value={take.voice} onChange={(e) => setTake({ voice: e.target.value })}>
                  <optgroup label="Deep and grounded">
                    {SUGGESTED.map(([v, hz]) => (
                      <option key={v} value={v}>
                        {v} ({hz} Hz)
                      </option>
                    ))}
                  </optgroup>
                  {others.length > 0 && (
                    <optgroup label="Every stock voice">
                      {others.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.id}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>
              {about && <p className="vlab-about">{about}</p>}

              <label className="vlab-row">
                <span>Speed</span>
                <input
                  type="range"
                  min={0.7}
                  max={1.3}
                  step={0.05}
                  value={take.rate}
                  onChange={(e) => setTake({ rate: Number(e.target.value) })}
                />
                <output>{take.rate.toFixed(2)}×</output>
              </label>

              <fieldset className="vlab-row vlab-seg">
                <legend>Delivery</legend>
                {DELIVERIES.map(([value, label]) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name={`${id}-delivery`}
                      checked={take.delivery === value}
                      onChange={() => setTake({ delivery: value })}
                    />
                    {label}
                  </label>
                ))}
              </fieldset>

              <label className="vlab-row">
                <span>Style</span>
                <select
                  value={style}
                  onChange={(e) => {
                    const d = STYLES.find(([n]) => n === e.target.value);
                    if (d) setTake({ direction: d[1] });
                  }}
                >
                  {STYLES.map(([n]) => (
                    <option key={n}>{n}</option>
                  ))}
                  {style === 'Custom' && <option>Custom</option>}
                </select>
              </label>
              <textarea
                className="vlab-direction"
                rows={3}
                maxLength={500}
                aria-label="Direction"
                value={take.direction}
                onChange={(e) => setTake({ direction: e.target.value })}
              />
              <label className="vlab-check">
                <input
                  type="checkbox"
                  checked={take.reasoning}
                  onChange={(e) => setTake({ reasoning: e.target.checked })}
                />
                Let the model read each line in its scene first
              </label>
            </div>

            <div className="vlab-group">
              <p className="vlab-sub">Mix, changes as you listen</p>
              <label className="vlab-row">
                <span>Warmth</span>
                <input
                  type="range"
                  min={-2}
                  max={6}
                  step={0.5}
                  value={studio.warmth}
                  onChange={(e) => setStudio({ warmth: Number(e.target.value) })}
                />
                <output>
                  {studio.warmth > 0 ? '+' : ''}
                  {studio.warmth} dB
                </output>
              </label>
              <label className="vlab-row">
                <span>Room</span>
                <input
                  type="range"
                  min={0}
                  max={0.6}
                  step={0.02}
                  value={studio.room}
                  onChange={(e) => setStudio({ room: Number(e.target.value) })}
                />
                <output>{Math.round(studio.room * 100)}%</output>
              </label>
              <label className="vlab-row">
                <span>Breath</span>
                <input
                  type="range"
                  min={0}
                  max={800}
                  step={20}
                  value={studio.gap}
                  onChange={(e) => setStudio({ gap: Number(e.target.value) })}
                />
                <output>{studio.gap} ms</output>
              </label>
            </div>

            <div className="vlab-group">
              <label className="vlab-row">
                <span>Line</span>
                <select value={sample} onChange={(e) => setSample(e.target.value)}>
                  <optgroup label="Back to back">
                    {RUNS.map(([name, ids]) => (
                      <option key={name} value={ids.join(',')}>
                        {name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="One line">
                    {Object.entries(LINES).map(([lineId, text]) => (
                      <option key={lineId} value={lineId}>
                        {preview(text)}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
              <div className="vlab-actions">
                <button type="button" className="btn btn-primary" onClick={play}>
                  Play
                </button>
                <button
                  type="button"
                  className="btn btn-quiet"
                  title="Make every line with these settings now, so the tour plays without waiting"
                  onClick={() => prepareLines(Object.keys(LINES))}
                >
                  Take every line
                </button>
              </div>
              <p className="vlab-status" aria-live="polite">
                {lab.error
                  ? `Inworld refused that take: ${lab.error}`
                  : lab.busy > 0
                    ? `Making ${lab.busy} take${lab.busy === 1 ? '' : 's'}…`
                    : labTakeActive()
                      ? 'Playing lab takes. Each one is kept, so going back is instant.'
                      : 'Playing the committed clips.'}
              </p>
              {take.reasoning && lab.reading && (
                <p className="vlab-reading">
                  The model read {lab.reading.id} as <q>{lab.reading.text.replace(/^\[|\]$/g, '')}</q>
                </p>
              )}
            </div>

            <footer className="vlab-foot">
              <button type="button" className="btn btn-quiet" onClick={resetLab}>
                Reset
              </button>
              <button type="button" className="btn" onClick={save}>
                Make default
              </button>
            </footer>
            {note && <p className="vlab-note">{note}</p>}
          </section>,
          document.body,
        )}
    </div>
  );
}
