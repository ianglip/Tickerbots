/**
 * One glyph per part, drawn on a 16-unit grid with a 1.5 stroke, so the loadout,
 * the stage briefing and anything else that names a part can show it the same
 * way. Dots are zero-length strokes with round caps.
 */
const PATHS: Record<string, string> = {
  // Do
  take: 'M2.5 8h8M7.5 5l3 3-3 3M13.5 3v10',
  post: 'M4 14V2.5l8 3.25L4 9',
  quote: 'M6 4L2 8l4 4M10 4l4 4-4 4',
  cancel: 'M4 4l8 8M12 4l-8 8',
  close: 'M8.5 2.5h-5v11h5M6.5 8h7M11 5.5L13.5 8 11 10.5',
  hold: 'M5.5 3.5v9M10.5 3.5v9',
  // Check yourself
  position: 'M3 4.5h10M3 8h10M3 11.5h10',
  upnl: 'M8 2.5v6M5 5.5h6M5 12.5h6',
  pnl: 'M2.5 12.5l3.5-4 3 2.5 4.5-6.5M10.5 4.5h3v3',
  open_orders: 'M5.5 4h8M5.5 8h8M5.5 12h5M2.5 4h0M2.5 8h0M2.5 12h0',
  queue_ahead: 'M2.5 8h0M5.5 8h0M8.5 8h0M11 5l3 3-3 3',
  markout: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 8h0M8 .5v3M8 12.5v3',
  my_age: 'M4 2.5h8M4 13.5h8M5 2.5c0 3.5 6 3.5 6 5.5s-6 2-6 5.5M11 2.5c0 3.5-6 3.5-6 5.5s6 2 6 5.5',
  mem: 'M4.5 4.5h7v7h-7zM6.5 2v2.5M9.5 2v2.5M6.5 11.5V14M9.5 11.5V14M2 6.5h2.5M2 9.5h2.5M11.5 6.5H14M11.5 9.5H14',
  leverage: 'M2 10.5l12-5M8 8.5l-2.5 5h5z',
  liq_dist: 'M8 2.5L14 13H2zM8 7v3M8 11.5h0',
  // Check the clock
  clock: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 5v3l2 1.5',
  ticks_left: 'M8 4a5 5 0 1 0 0 10A5 5 0 0 0 8 4zM6.5 1.5h3M8 6.5V9M12 4l1 -1',
  phase: 'M1.5 8c1.6-4.5 3.4-4.5 5 0s3.4 4.5 5 0 1.8-2 3-1',
  // Check the real market
  ret: 'M3.5 12.5l9-9M6 3.5h6.5V10',
  ma_dist: 'M1.5 11.5c3-5 10-5 13 0M8 2.5v4.5M8 2.5h0',
  range_pos: 'M2.5 8h11M2.5 5v6M13.5 5v6M10 8h0',
  vol: 'M1.5 9.5l3-5 3 8 3-7 3 4.5',
  vwap_dist: 'M1.5 10.5h13M5 6.5h0M8 4.5v3.5M11 6.5h0',
  rvol: 'M3 13.5V9M6.3 13.5V6M9.7 13.5V10M13 13.5V3',
  // Check the book and tape
  spread: 'M2.5 3.5v9M13.5 3.5v9M5 8h6M6.5 6.5L5 8l1.5 1.5M9.5 6.5L11 8l-1.5 1.5',
  imbalance: 'M8 2.5v11M5 13.5h6M2.5 6l11-1.5M2.5 6l-1 3.5h2zM13.5 4.5l1 3.5h-2z',
  depth_to: 'M2.5 13.5h3v-3h3v-3h3v-3h2',
  tape_flow: 'M1.5 5h9M1.5 8h12M1.5 11h7M11 2.5l2.5 2.5L11 7.5',
  edge: 'M9.5 1.5L4 9h4l-1.5 5.5L12 7H8z',
  lot_repeat: 'M3 6.5h8.5L9.5 4.5M13 9.5H4.5l2 2',
  quote_age: 'M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v2.5H5M8 5.5V8l1.5 1',
  // Check the floor
  rivals_here:
    'M5.5 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM1.5 13.5c0-2.2 1.8-3.8 4-3.8s4 1.6 4 3.8M10.8 3.2a2 2 0 0 1 0 3.7M11.5 9.8c1.7.3 3 1.7 3 3.7',
  // Check the news desk
  signal: 'M2.5 3.5h9v9h-9zM11.5 6h2v5.5a1 1 0 0 1-2 0M4.5 6h5M4.5 8.5h5M4.5 11h3',
  signal_conf: 'M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4zM5.8 8l1.6 1.6 3-3.2',
  signal_age: 'M2.5 13.5h11M8 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM8 5v2l1.5 1',
  // Check the radio
  heard: 'M2.5 6.5H5l3.5-3v9L5 9.5H2.5zM11 6a3 3 0 0 1 0 4M12.8 4a6 6 0 0 1 0 8',
  heard_age: 'M2.5 6.5H5l3.5-3v9L5 9.5H2.5zM11 6l3 4M14 6l-3 4',
  // Check the coin market: a payment one way and back, the time to it, and a wave of forced selling
  funding: 'M2.5 5h9M9 2.5L11.5 5 9 7.5M13.5 11h-9M7 8.5L4.5 11 7 13.5',
  funding_in: 'M12.5 8A4.5 4.5 0 1 1 8 3.5h1.5M8 1.5l2 2-2 2M8 6v2.5l1.5 1',
  forced: 'M3.5 2.5v5M2 6l1.5 1.5L5 6M8 5v5M6.5 8.5 8 10l1.5-1.5M12.5 7.5v6M11 12l1.5 1.5L14 12',
  // Logic
  say: 'M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z',
  chance: 'M3 3h10v10H3zM5.8 5.8h0M10.2 10.2h0M8 8h0M10.2 5.8h0M5.8 10.2h0',
  memory:
    'M4.5 4.5h7v7h-7zM6.5 2v2.5M9.5 2v2.5M6.5 11.5V14M9.5 11.5V14M2 6.5h2.5M2 9.5h2.5M11.5 6.5H14M11.5 9.5H14',
};

const FALLBACK: Record<string, string> = {
  action: 'M4.5 3l8 5-8 5z',
  check: 'M8 2l6 6-6 6-6-6z',
  logic: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z',
};

export type PartKind = 'action' | 'check' | 'logic';

export function PartIcon({ id, kind }: { id: string; kind: PartKind }) {
  return (
    <svg className="part-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={PATHS[id] ?? FALLBACK[kind]} />
    </svg>
  );
}

/**
 * A part's icon in its ticket colour, on a small square of that colour: the mark
 * a part carries wherever it appears.
 */
export function PartMark({ id, kind }: { id: string; kind: PartKind }) {
  return (
    <span className="part-mark" data-kind={kind} aria-hidden="true">
      <PartIcon id={id} kind={kind} />
    </span>
  );
}
