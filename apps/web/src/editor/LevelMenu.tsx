/**
 * The level switch in the workshop's mission bar: the level's numeral and title
 * open a menu of every level of its campaign with its stars, or what unlocks it,
 * so you never leave the workshop to change levels. A coin level lists the coin
 * campaign's levels, numbered from 1 like the stock campaign's.
 */
import { CAMPAIGNS, type LevelDef, levelNumber, levelsOf, marketOf } from '@tb/content';
import { Fragment, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { isUnlocked, type Stars, useStore } from '../store.ts';
import { levelTag } from '../ui/format.ts';

const NO_STARS: Stars = [false, false, false];

function Chevron() {
  return (
    <svg className="lm-chevron" viewBox="0 0 12 12" aria-hidden="true">
      <path
        d="M2.5 4.5L6 8l3.5-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Lock() {
  return (
    <svg className="lm-lock" viewBox="0 0 12 12" aria-hidden="true">
      <path
        d="M3.5 5V3.8a2.5 2.5 0 015 0V5M2.5 5h7v5.5h-7z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      />
    </svg>
  );
}

export function LevelMenu({ lv }: { lv: LevelDef }) {
  const progress = useStore((s) => s.progress);
  const openLevel = useStore((s) => s.openLevel);
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const market = marketOf(lv);
  const levels = levelsOf(market);
  const n = levelNumber(lv);
  const earned = levels.reduce((k, l) => k + (progress[l.id] ?? NO_STARS).filter(Boolean).length, 0);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    const current = levels.indexOf(lv);
    items.current[current]?.focus();
    return () => document.removeEventListener('pointerdown', away);
  }, [open, lv, levels]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      setOpen(false);
      root.current?.querySelector<HTMLButtonElement>('.level-switch')?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const enabled = items.current.filter((b): b is HTMLButtonElement => !!b && !b.disabled);
    const at = enabled.indexOf(document.activeElement as HTMLButtonElement);
    const next = enabled[(at + (e.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length];
    next?.focus();
  };

  return (
    <div className="level-menu" ref={root}>
      <h2>
        <button
          type="button"
          className="level-switch"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && open) setOpen(false);
          }}
        >
          <span className="level-badge num" aria-hidden="true">
            {n}
          </span>
          <span className="level-title">
            <span className="sr-only">
              {lv.coin ? 'Crypto level' : 'Level'} {n}:{' '}
            </span>
            {lv.title}
          </span>
          <Chevron />
        </button>
      </h2>
      {open && (
        <div className="lm-pop pop" id={id} role="menu" aria-label="Levels" onKeyDown={onKey}>
          <p className="lm-head">
            <span>{market === 'crypto' ? 'Crypto campaign' : 'Campaign'}</span>
            <span className="lm-count">
              <span className="num">{earned}</span> of {levels.length * 3} stars
            </span>
          </p>
          {CAMPAIGNS[market].map((ch) => (
            <Fragment key={ch.n}>
              <p className="lm-chapter">{ch.title}</p>
              {ch.levels.map((l) => {
                const k = levels.indexOf(l);
                const unlocked = isUnlocked(l.id, progress);
                const stars = progress[l.id] ?? NO_STARS;
                const current = l.id === lv.id;
                return (
                  <button
                    key={l.id}
                    type="button"
                    role="menuitem"
                    ref={(el) => {
                      items.current[k] = el;
                    }}
                    className="lm-item"
                    data-current={current || undefined}
                    disabled={!unlocked}
                    aria-current={current ? 'true' : undefined}
                    onClick={() => {
                      setOpen(false);
                      if (!current) openLevel(l.id);
                    }}
                  >
                    <span className="lm-num num">{k + 1}</span>
                    <span className="lm-text">
                      <span className="lm-title">{l.title}</span>
                      <span className="lm-sub">{levelTag(l)}</span>
                    </span>
                    {unlocked ? (
                      <span
                        className="lm-stars"
                        role="img"
                        aria-label={`${stars.filter(Boolean).length} of 3 stars`}
                      >
                        {stars.map((on, j) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: three fixed star slots
                          <span key={j} className={`star${on ? ' on' : ''}`} aria-hidden="true">
                            ★
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="lm-locked">
                        <Lock />
                        Needs a star in level {k}
                      </span>
                    )}
                  </button>
                );
              })}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
