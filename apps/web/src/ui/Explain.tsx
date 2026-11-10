/**
 * Running text with its market words explained. Every word the glossary knows
 * becomes one you can point at for a plain-English card. With "Explain market
 * words" switched off in Options it is ordinary text.
 */
import { type ReactNode, useMemo } from 'react';
import { splitTerms } from '../analyst/terms.ts';
import { useStore } from '../store.ts';
import { Term } from './Term.tsx';

export function Explain({ children }: { children: string }): ReactNode {
  const on = useStore((s) => s.prefs.hints);
  const pieces = useMemo(() => (on ? splitTerms(children) : null), [on, children]);
  if (!pieces) return children;
  return pieces.map((p) =>
    p.term ? (
      <Term key={p.at} k={p.term}>
        {p.text}
      </Term>
    ) : (
      p.text
    ),
  );
}
