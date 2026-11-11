/**
 * Plain-English cards. Hover or focus anything wrapped in <Tip> to read what it
 * is, why it matters for your score, and one thing to try. Cards render in a
 * portal so they are never clipped by scrolling panels, and Escape closes them.
 */
import {
  cloneElement,
  type FocusEvent,
  type FormEvent,
  type MouseEvent,
  type ReactElement,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

export interface TipInfo {
  title: string;
  /** What it is, in one or two plain sentences. */
  what: string;
  /** A second plain line: what this one says, with its own numbers. */
  also?: string;
  /** Numbers about the thing pointed at, as a label and a value each. */
  rows?: [string, string][];
  /** Why it matters for your score. */
  why?: string;
  /** One concrete move to try. */
  try?: string;
}

interface At {
  x: number;
  y: number;
  above: boolean;
}

const CARD_W = 300;

function TipCard({ info, id, at }: { info: TipInfo; id: string; at: At }) {
  return createPortal(
    <div
      className="tip-card"
      role="tooltip"
      id={id}
      style={{ left: at.x, top: at.y, transform: at.above ? 'translateY(-100%)' : undefined }}
    >
      <div className="tip-title">{info.title}</div>
      <div className="tip-line">{info.what}</div>
      {info.also && <div className="tip-line">{info.also}</div>}
      {info.rows && info.rows.length > 0 && (
        <dl className="tip-rows">
          {info.rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className="num">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {info.why && (
        <div className="tip-line">
          <strong>Why it matters:</strong> {info.why}
        </div>
      )}
      {info.try && <div className="tip-try">{info.try}</div>}
    </div>,
    document.body,
  );
}

type TriggerProps = {
  ref?: Ref<HTMLElement>;
  onMouseEnter?: (e: MouseEvent<HTMLElement>) => void;
  onMouseLeave?: (e: MouseEvent<HTMLElement>) => void;
  onFocus?: (e: FocusEvent<HTMLElement>) => void;
  onBlur?: (e: FocusEvent<HTMLElement>) => void;
  onInput?: (e: FormEvent<HTMLElement>) => void;
  'aria-describedby'?: string;
};

/** Attach a plain-English card to one element (a button, a tile, a number). */
export function Tip({ info, children }: { info: TipInfo | null | undefined; children: ReactElement }) {
  const id = useId();
  const el = useRef<HTMLElement | null>(null);
  const [at, setAt] = useState<At | null>(null);
  const show = useCallback(() => {
    const node = el.current;
    if (!node) return;
    const r = node.getBoundingClientRect();
    const above = window.innerHeight - r.bottom < 220 && r.top > 220;
    const x = Math.max(8, Math.min(r.left, window.innerWidth - CARD_W - 16));
    setAt({ x, y: above ? r.top - 8 : r.bottom + 8, above });
  }, []);
  const hide = useCallback(() => setAt(null), []);
  useEffect(() => {
    if (!at) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };
    // Tabbing to a word off screen scrolls it into view: the card follows the word it
    // belongs to. A card opened by pointing closes, since the page moved under the pointer.
    const onScroll = () => (el.current?.matches(':focus-visible') ? show() : hide());
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [at, show, hide]);
  if (!info) return children;
  const p = children.props as TriggerProps;
  const trigger = cloneElement(children as ReactElement<TriggerProps>, {
    ref: (node: HTMLElement | null) => {
      el.current = node;
    },
    onMouseEnter: (e) => {
      p.onMouseEnter?.(e);
      show();
    },
    onMouseLeave: (e) => {
      p.onMouseLeave?.(e);
      hide();
    },
    onFocus: (e) => {
      p.onFocus?.(e);
      show();
    },
    onBlur: (e) => {
      p.onBlur?.(e);
      hide();
    },
    // A field's card is read before typing: the first key puts it away, so it never sits over the
    // fields beside it while a number goes in.
    onInput: (e) => {
      p.onInput?.(e);
      hide();
    },
    'aria-describedby': at ? id : p['aria-describedby'],
  });
  return (
    <>
      {trigger}
      {at && <TipCard info={info} id={id} at={at} />}
    </>
  );
}

/** A small "i" button that opens a card: for headings and numbers that need a gloss. */
export function InfoDot({ info, label }: { info: TipInfo; label?: string }) {
  return (
    <Tip info={info}>
      <button type="button" className="info-dot" aria-label={label ?? `About ${info.title}`}>
        i
      </button>
    </Tip>
  );
}
