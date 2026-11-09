/** An inline trading term with a dotted underline: hover or focus it for the plain-English card. */
import type { ReactNode } from 'react';
import { GLOSSARY, type TermKey } from '../analyst/glossary.ts';
import { Tip } from './Tip.tsx';

export function Term({ k, children }: { k: TermKey; children?: ReactNode }) {
  const info = GLOSSARY[k];
  return (
    <Tip info={info}>
      <button type="button" className="term">
        {children ?? info.title}
      </button>
    </Tip>
  );
}
