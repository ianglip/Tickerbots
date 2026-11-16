/**
 * Analyst cards: one card per tool. A status light, the tool's question, one
 * plain sentence, and (when open) a chart and a move to try. Cards with a
 * problem open themselves; the player can open or fold any card.
 */
import { useState } from 'react';
import { DayBars, Delta, Meter, SplitBars } from '../ui/charts.tsx';
import { Explain } from '../ui/Explain.tsx';
import { dollars, signed, signedDollars } from '../ui/format.ts';
import { Term } from '../ui/Term.tsx';
import { InfoDot } from '../ui/Tip.tsx';
import type { Chart, Reading, Status, ToolId } from './tools.ts';

const GLYPH: Record<Status, string> = { good: '✓', fix: '!', note: '~', idle: '·' };
const STATUS_WORD: Record<Status, string> = {
  good: 'looks good',
  fix: 'needs work',
  note: 'worth a look',
  idle: 'nothing yet',
};

export function StatusLight({ status }: { status: Status }) {
  return (
    <span className="light" data-status={status} role="img" aria-label={STATUS_WORD[status]}>
      {GLYPH[status]}
    </span>
  );
}

function deltaFormat(unit: NonNullable<Reading['delta']>['unit']): (n: number) => string {
  switch (unit) {
    case 'usd':
      return signedDollars;
    case 'count':
      return (n) => signed(n, 1);
    case 'pct':
      return (n) => `${signed(n)} pts`;
    case 'shares':
      return (n) => `${signed(n)} sh`;
  }
}

function ChartView({ chart }: { chart: Chart }) {
  switch (chart.kind) {
    case 'days':
      return (
        <figure className="tool-figure">
          <DayBars
            values={chart.values}
            base={chart.base}
            threshold={chart.threshold}
            tone={chart.tone}
            label={chart.label}
            height={52}
          />
          <figcaption>{chart.caption}</figcaption>
        </figure>
      );
    case 'split':
      return (
        <SplitBars
          rows={chart.rows.map((r) => ({
            key: r.key,
            value: r.value,
            base: r.base,
            label: r.term ? <Term k={r.term}>{r.label}</Term> : r.label,
          }))}
        />
      );
    case 'meter':
      return (
        <figure className="tool-figure">
          <Meter
            value={chart.value}
            max={chart.max}
            mark={chart.mark}
            tone={chart.tone}
            label={chart.label}
          />
          <figcaption>{chart.caption}</figcaption>
        </figure>
      );
    case 'tickets':
      return (
        <ul className="ticket-use">
          {chart.rows.map((r) => (
            <li key={r.id} className={r.dead ? 'dead' : undefined}>
              <span className={`swatch ${r.kind}`} aria-hidden="true" />
              <span className="tu-label" title={r.label}>
                {r.label}
              </span>
              <span className="tu-track" aria-hidden="true">
                <span
                  className="tu-fill"
                  style={{ width: `${Math.max(r.share > 0 ? 2 : 0, r.share * 100)}%` }}
                />
              </span>
              <span className="tu-val">
                {r.dead ? 'never' : r.share < 0.01 ? '<1%' : `${Math.round(r.share * 100)}%`}
              </span>
            </li>
          ))}
        </ul>
      );
    case 'bars': {
      const max = Math.max(1, ...chart.rows.map((r) => r.value));
      return (
        <figure className="tool-figure">
          <div className="split-bars">
            {chart.rows.map((r) => (
              <div className="split-bar plain" key={r.key}>
                <span className="sb-label">{r.label}</span>
                <span className="sb-track" aria-hidden="true">
                  <span
                    className={`sb-fill ${r.tone ?? 'down'}`}
                    style={{ left: 0, width: `${(100 * r.value) / max}%` }}
                  />
                </span>
                <span className="sb-val">
                  {chart.unit === 'count' ? r.value.toFixed(1) : dollars(r.value)}
                </span>
              </div>
            ))}
          </div>
          <figcaption>{chart.caption}</figcaption>
        </figure>
      );
    }
    case 'goals':
      return (
        <ul className="goal-list">
          {chart.rows.map((g) => (
            <li key={g.label}>
              <span className={`star${g.status === 'good' ? ' on' : ''}`} aria-hidden="true">
                ★
              </span>
              <span className="goal-text">
                {g.label}
                <span className="goal-detail">{g.detail}</span>
              </span>
              <StatusLight status={g.status} />
            </li>
          ))}
        </ul>
      );
  }
}

export function ToolCard({
  reading,
  open,
  onToggle,
}: {
  reading: Reading;
  open: boolean;
  onToggle?: () => void;
}) {
  const r = reading;
  const bodyId = `tool-${r.id}-body`;
  return (
    <section className={`tool-card status-${r.status}${open ? ' open' : ''}`} aria-label={r.name}>
      <header className="tool-head">
        <StatusLight status={r.status} />
        {onToggle ? (
          <button
            type="button"
            className="tool-name"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={onToggle}
          >
            {r.name}
          </button>
        ) : (
          <h4 className="tool-name">{r.name}</h4>
        )}
        <InfoDot info={{ title: r.name, what: r.about, why: r.question }} label={`About ${r.name}`} />
        <span className="tool-value">
          {r.value && <span className="num">{r.value}</span>}
          {r.delta && (
            <Delta
              value={r.delta.value}
              better={r.delta.better}
              format={deltaFormat(r.delta.unit)}
              epsilon={r.delta.unit === 'usd' ? 0.5 : 0.05}
            />
          )}
        </span>
      </header>
      <p className="tool-headline">
        <Explain>{r.headline}</Explain>
      </p>
      {r.note && (
        <p className="tool-note">
          <Explain>{r.note}</Explain>
        </p>
      )}
      {open && (
        <div className="tool-body" id={bodyId}>
          {r.chart && <ChartView chart={r.chart} />}
          {r.try && (
            <p className="tool-try">
              <span className="sr-only">Try: </span>
              <span>
                <Explain>{r.try}</Explain>
              </span>
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * A column of tool cards. `pinned` cards are always open; problems ("fix") open
 * themselves until the player folds them.
 */
export function ToolStack({ readings, pinned = [] }: { readings: Reading[]; pinned?: ToolId[] }) {
  const [choice, setChoice] = useState<Partial<Record<ToolId, boolean>>>({});
  return (
    <div className="tool-stack">
      {readings.map((r) => {
        const auto = pinned.includes(r.id) || r.status === 'fix';
        const open = choice[r.id] ?? auto;
        return (
          <ToolCard
            key={r.id}
            reading={r}
            open={open}
            onToggle={() => setChoice((c) => ({ ...c, [r.id]: !open }))}
          />
        );
      })}
    </div>
  );
}

/** A grid of open cards, for the debrief. */
export function ToolGrid({ readings }: { readings: Reading[] }) {
  return (
    <div className="tool-grid">
      {readings.map((r) => (
        <ToolCard key={r.id} reading={r} open />
      ))}
    </div>
  );
}
