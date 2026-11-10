/**
 * The tutorial's steps. Captions are one short line each: the narrator (see
 * `voice/lines.ts`, keyed by the step id) and the walkthrough animation
 * (`demos.ts`) carry the rest.
 */
export interface Step {
  /** Stable id: the narration line and the walkthrough are keyed by it. */
  id: string;
  title: string;
  body: string;
  /** The element to spotlight; scenes have none. */
  target?: string;
  /** Lit as well while the walkthrough plays, when it reaches outside the target. */
  stage?: string;
  /** The exact control inside the spotlight that the ping marks. */
  ping?: string;
  /** What the ping says, in two or three words. */
  pingLabel?: string;
  /** The primary button's word on this step. */
  next?: string;
}

export const STEPS: Step[] = [
  {
    id: 't1',
    title: 'You never press buy',
    body: 'You build a bot out of tickets. It trades for you while you watch.',
    next: 'Show me',
  },
  {
    id: 't2',
    title: 'Real prices, one shared pit',
    body: 'The price is real. Every bot fights for the same trades, so you win by outplaying them.',
  },
  {
    id: 't3',
    title: 'Your bot is a playbook',
    body: 'Each tick it reads from Start. The first action it reaches is its move.',
    target: '.tree-canvas',
    ping: '.ticket.root',
    pingLabel: 'Reads from here',
  },
  {
    id: 't4',
    title: 'Parts are your loadout',
    body: 'Click a part, or drag it, to add it to the board. Locked parts open with stars.',
    target: '.parts',
    stage: '.tree-pane',
    ping: '.part:not(.locked)',
    pingLabel: 'Click to add',
  },
  {
    id: 't5',
    title: 'Three stars a level',
    body: 'Finish well, play a certain way, survive hidden days.',
    target: '.goals',
  },
  {
    id: 't6',
    title: 'The analyst tests every edit',
    body: 'It replays your draft on 20 hidden days and says what to fix next.',
    target: '.analyst',
  },
  {
    id: 't7',
    title: 'Run it and watch the battle',
    body: 'Every bot gets a lane on one clock. See which of your tickets fired.',
    target: '.run-btn',
    ping: '.run-btn',
    pingLabel: 'Click to run',
  },
  {
    id: 't8',
    title: 'Then go live',
    body: 'Lock your bot in and it trades the real US session on its own.',
    target: '[data-tour="live"]',
    ping: '[data-tour="live"]',
    pingLabel: 'Live sessions',
  },
  {
    id: 't9',
    title: 'Start in the Academy',
    body: 'Every lesson is a lab: move a knob and the numbers answer.',
    next: 'Start lesson 1',
  },
];
