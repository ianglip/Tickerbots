/**
 * The tours' steps. Captions are one short line each: the narrator (see
 * `voice/lines.ts`, keyed by the step id) and the walkthrough animation
 * (`demos.ts`) carry the rest.
 *
 * There are two tours. The basics open on a first visit. The wire opens with the
 * first level of chapter 2 and shows what is new there: the news desk, trade
 * types, signals as parts, and the radio.
 */
import type { Tour } from '../store.ts';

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
  /** What the workshop must be showing for this step: one bot's board, or the news desk. */
  view?: 'bot' | 'desk';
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

export const WIRE_STEPS: Step[] = [
  {
    id: 'w1',
    title: 'News moves prices',
    body: 'A headline lands and the price follows within seconds. A bot that reads it first is ahead of the move.',
    next: 'Show me',
  },
  {
    id: 'w2',
    title: 'You run a fund now',
    body: 'A tab for each bot, and one for the news desk they share.',
    target: '.fund-bar',
    ping: '.fund-tab',
    pingLabel: 'Your bots',
    view: 'bot',
  },
  {
    id: 'w3',
    title: 'A reader, in four steps',
    body: 'It watches a source, tidies it, reads each item with a model, and sends a number to a signal.',
    target: '.reader',
    view: 'desk',
  },
  {
    id: 'w4',
    title: 'Choose who reads',
    body: 'A word counter is fast and easy to fool. A classifier is sharper. Later, a language model reads like a person.',
    target: '.reader-step[aria-label="Read"]',
    ping: '.reader-step[aria-label="Read"] select',
    pingLabel: 'Pick a model',
    view: 'desk',
  },
  {
    id: 'w5',
    title: 'Check its work',
    body: 'Today’s news, with what your desk made of every item. Blue is good news for the price, vermilion is bad.',
    target: '.desk-preview',
    view: 'desk',
  },
  {
    id: 'w6',
    title: 'Every bot has a trade type',
    body: 'Cash can only buy. Margin borrows and can sell short. Futures swing hardest, and a losing trade can be closed by force.',
    target: '.trade-type',
    ping: '.trade-type .pick-seg',
    pingLabel: 'Pick one',
    view: 'bot',
  },
  {
    id: 'w7',
    title: 'Signals are parts',
    body: 'Check the signal and how old it is, like any other reading. Above zero is good news, below zero is bad.',
    target: '.part-group[aria-label="Check the news desk"]',
    view: 'bot',
  },
  {
    id: 'w8',
    title: 'Bots talk on the radio',
    body: 'One bot says a number on a channel. Its teammates hear it a tick later, and can act on it.',
    target: '.part-group[aria-label="Check the radio"]',
    view: 'bot',
  },
  {
    id: 'w9',
    title: 'Run it and watch the news land',
    body: 'In the pit, the News tab shows each headline as it arrives, and what your desk made of it.',
    target: '.run-btn',
    ping: '.run-btn',
    pingLabel: 'Click to run',
    view: 'bot',
    next: 'Got it',
  },
];

export const TOURS: Record<Tour, Step[]> = { basics: STEPS, wire: WIRE_STEPS };
