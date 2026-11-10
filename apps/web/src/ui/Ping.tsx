/**
 * A locator ping: rings that pulse outward from the control to use next, with an
 * optional word for it. It fills its positioned parent unless given a place.
 */
import type { CSSProperties } from 'react';
import '../styles/ping.css';

export function Ping({
  label,
  side = 'above',
  className = '',
  style,
}: {
  label?: string;
  side?: 'above' | 'below' | 'left' | 'right';
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span className={`ping ${className}`} data-side={side} style={style} aria-hidden="true">
      <i />
      <i />
      {label && <em>{label}</em>}
    </span>
  );
}
