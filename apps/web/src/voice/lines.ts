/**
 * What the narrator says. The voice follows the action: a step opens with one
 * line, and the lines after it (`t3-read`, `t3-act`, ...) are beats the
 * walkthrough cues as its cursor makes each move. The captions stay on screen as
 * the transcript.
 *
 * The clips are generated ahead of time by `npm run voice` (scripts/voice.ts) with
 * an AI text-to-speech voice, and the game says so wherever the voice is offered.
 * Changing a line, its reading, or anything in voice.json's take, changes that
 * line's hash, and the next `npm run voice` re-records only what changed.
 *
 * A `|` in a line is a beat: a short pause the voice takes there. It never shows
 * in a caption, because captions are written separately.
 *
 * Pure data and pure functions: Node imports this file too.
 */
import settings from './voice.json' with { type: 'json' };

export type Delivery = 'STABLE' | 'BALANCED' | 'CREATIVE';

/** How a line is performed: what Inworld is asked for, minus the words. */
export interface Take {
  /** One of Inworld's stock voices. */
  voice: string;
  /** Speaking rate, 1 is the voice's own pace. */
  rate: number;
  delivery: Delivery;
  /** Steers the delivery. Never spoken. */
  direction: string;
  /**
   * Let Inworld read each line in its scene first and write that line's own
   * direction. The overall direction then rides along as context instead of a tag,
   * so it shapes every line without flattening them all into one reading.
   */
  reasoning: boolean;
}

/**
 * How one line departs from the take. Most lines have none: Inworld reads them in
 * their scene and directs them itself. A short command read that way comes out
 * slow and soft, so it carries a direction of its own. Whatever a reading sets
 * goes into that line's request, so into its hash and nobody else's.
 */
export interface Reading {
  /**
   * The line's own direction, in place of the take's. It rides in brackets in front
   * of the line, and Inworld is not asked to write one. Lower case, no punctuation,
   * one performance described in full: Inworld follows that best.
   */
  direction?: string;
  /** Times the take's rate, so the lab's speed dial still moves every line together. */
  pace?: number;
  /** Where the line is said, in place of the scene its id gives it. Only read when Inworld directs the line. */
  scene?: string;
  delivery?: Delivery;
  /** Whether Inworld directs the line. Left out, it does unless the line has its own direction. */
  reasoning?: boolean;
}

/** The mix the game puts the voice through as it plays: changing it never re-records anything. */
export interface Studio {
  /** Low-shelf lift in dB, for chest. */
  warmth: number;
  /** How much of a small room the voice sits in, 0 to 1. */
  room: number;
  /** The breath between two lines said back to back, in ms. */
  gap: number;
}

export const MODEL = 'inworld-tts-2';

/**
 * The settings the committed clips were recorded with. voice.json is data so the
 * dev-only voice lab can save to it; `npm run voice` then records what it says.
 */
export const VOICE: Take = settings.take as Take;
export const STUDIO: Studio = settings.studio;

export const LINES: Record<string, string> = {
  // The tour, by step id. A step's opener, then the beats its walkthrough cues.
  t1: 'Welcome to Tickerbots. | You never press buy in here. You build a bot, and the bot does the trading.',
  t2: "That price is real. | Every bot in the pit wants the same trades. You don't beat the market. | You beat them.",
  t3: "This is your bot's brain. A playbook.",
  't3-read': 'Every tick, it starts at the top and reads down.',
  't3-act': "First action it reaches, that's the move. Then it waits for the next tick.",
  t4: 'These are your parts.',
  't4-take': 'Watch. | I pick one up,',
  't4-drop': "and it lands on the board. That's all building is.",
  't4-back': "I'll take mine back off. The board is yours.",
  t5: 'Three stars on every level.',
  't5-1': 'One for finishing well.',
  't5-2': 'One for how you play it.',
  't5-3': "And one for surviving days you've never seen.",
  t6: "This is the analyst. Every edit, it replays your bot on twenty hidden days, then tells you what's broken.",
  t7: "When the playbook's ready, you hit run.",
  't7-lanes': "Every bot gets a lane, on one clock. You'll see which ticket fired, and when.",
  t8: 'Once it holds up, you lock it in here. It trades the real U.S. session without you.',
  t9: "First, the Academy. Every lesson is a lab. Move a dial, and the numbers answer. Let's get to work.",

  // The second tour, shown with the first level of chapter 2: the news desk, trade types and the radio.
  w1: "News moves prices. | A headline lands, and seconds later the price follows. Read it first, and you're ahead of the move.",
  w2: 'You run a fund now. A tab for every bot, and one for the news desk they share.',
  w3: "This is a reader. It watches a source, throws out what you don't want, reads the rest, and sends your bots a number.",
  w4: 'You choose who reads. A word counter is quick, and easy to fool. A classifier is sharper. Later, a language model reads like a person.',
  w5: "And this is its work. Today's news, with what your desk made of every item. | Read them yourself. Would you have called them the same?",
  w6: 'Every bot has a trade type. Cash can only buy. Margin borrows, and sells short. Futures swing hardest, and a bad trade gets closed by force.',
  w7: "The desk's signals are parts, like any other. Check the number, check how old it is. Then buy the good news, and short the bad.",
  w8: 'And your bots can talk. One says a number on the radio. A tick later the others hear it, and get out of the way.',
  w9: 'Then run it. Watch the news land, watch your desk call it, and see who was right.',

  // Lesson openers, by lesson id.
  a01: 'Mark to market. Your bot buys at the bell and holds. Change the size, and see what every move in price is worth to you.',
  a02: 'The spread is a toll. This bot never stops trading, and the Street collects every time. Find out what sets the toll.',
  a03: 'Stops and gaps. A stop sells when the loss gets too deep. Run it tight, run it loose, and see which days change.',
  a04: 'Sizing to survive. Two dials now: size and stop. Start from the loss you can live with, and work back.',
  a05: "Post, don't take. Rest your orders, and let the crowd pay you the spread. You choose how far back to wait.",
  a06: "Width is the maker's dial. Tight quotes trade often. Wide quotes stay safe. Find the width that scores.",
  a07: "Adverse selection. Bigger quotes don't bring more customers. Watch who shows up for the last shares.",
  a08: 'Inventory and skew. A maker ends up holding what nobody wanted. Lean your quotes, and bring it home.',
  a09: 'Sniping stale quotes. Lazy Larry leaves old prices lying around. Take only the ones that pay for the round trip.',
  a10: 'Exits decide the trade. Same snipes, but now the bot waits for its way out. You set its patience.',
  a11: 'Momentum, or mean reversion. Follow the move, or fade it. Then count what each trade cost you.',
  a12: 'Skill or luck. | This bot looks like a genius. | Find out how much of that it earned.',
  a13: 'When to be unpredictable. Mix a wide quote and a tight one at random, and see what a mix can do.',
  a14: 'News is a race. Give your desk a reader that takes a side. Then see how fast a signal goes stale.',
  a15: 'A false alarm costs real money. Every signal your desk sends is a trade. Make it speak only when something happened.',
  a16: 'Leverage cuts both ways. Borrow, and every win gets bigger. So does every loss. Find the size you can survive.',
  a17: 'Tell your teammate. The Scalper hears the news first. Decide what the Maker does when it calls, and for how long.',

  // Cues inside a lesson. The walkthrough cues watch, answer, back and second as it works the dials.
  'cue-predict': 'Before you touch anything, make the call.',
  'cue-right': 'Good call.',
  'cue-wrong': "Not this time. Here's why.",
  'cue-watch': "Watch the dial. I'll push it out.",
  'cue-answer': 'And the numbers answer. Every move is a fresh test.',
  'cue-back': 'Now back where it was.',
  'cue-second': 'Same again on the next dial.',
  'cue-turn': 'Your turn.',
  'cue-knob': 'Now take the dial yourself. Move it and watch the numbers.',
  'cue-layer': "A new layer just opened. Read it when you're ready.",
  'cue-goal': 'Now the understanding run. Find a setting where every goal holds.',
  'cue-close': 'Close. One goal still open.',
  'cue-pass': "That's a pass. The technical layer is open.",
};

/** The coach at your shoulder inside a lesson: one voice, said four ways. */
function coach(manner: string): Reading {
  return {
    direction: `${manner} low in the chest and level quick and clipped with short pauses a falling pitch and no smile`,
    pace: 1.1,
  };
}

/** A short command. */
export const ORDER = coach('brief and dry like a veteran trader giving a short order');
/** Praise: a nod, not a cheer. */
export const NOD = coach('brief and dry like a veteran trader giving a short nod');
/** A miss, said straight. */
export const GRAVE = coach('serious and plain like a veteran trader calling a loss');
/** A plain remark on what just happened. */
export const NOTE = coach('plain and matter of fact like a veteran trader pointing something out');
/** A direct line inside the tour: the tour's own warm voice, without the unhurried pauses. */
export const FIRM: Reading = {
  direction:
    'grounded and direct low and warm in the chest like a seasoned trader showing a friend the ropes ' +
    'plain and sure at a working pace with short pauses and a falling pitch',
  pace: 1.05,
};
/**
 * A lesson about losses. Inworld still directs it, in a scene that keeps it sober. A sober
 * reading comes out slower, so it is paced up to stay the length of the other openers.
 */
export const SOBER: Reading = {
  scene:
    'The opening of a short hands-on lesson in the Tickerbots Academy. This lesson is about losing money ' +
    'and living through it, so the narrator is serious: sober, exact and unsmiling, a veteran who has ' +
    'watched accounts get wiped out. The player is about to move dials on a simulated trading bot and ' +
    'watch the numbers answer.',
  pace: 1.05,
};

/**
 * The lines with a reading of their own, by line id. A cue with no entry is read
 * as a NOTE. Any other line with no entry follows the take.
 */
export const READINGS: Record<string, Reading> = {
  't4-take': FIRM,
  t9: FIRM,
  a03: SOBER,
  a04: SOBER,
  a16: SOBER,
  'cue-predict': ORDER,
  'cue-right': NOD,
  'cue-wrong': GRAVE,
  'cue-watch': ORDER,
  'cue-answer': NOTE,
  'cue-back': ORDER,
  'cue-second': ORDER,
  'cue-turn': ORDER,
  'cue-knob': ORDER,
  'cue-layer': NOTE,
  'cue-goal': ORDER,
  'cue-close': GRAVE,
  'cue-pass': NOD,
};

/** How a line is read. */
function reading(id: string): Reading {
  return READINGS[id] ?? (id.startsWith('cue-') ? NOTE : {});
}

/** Lines that follow one another when played. Each is recorded knowing the two before it, so the delivery carries on. */
const RUNS: string[][] = [
  Object.keys(LINES).filter((k) => /^t\d/.test(k)),
  Object.keys(LINES).filter((k) => /^w\d/.test(k)),
  ['cue-watch', 'cue-answer', 'cue-back', 'cue-turn'],
];

/** The lines said just before this one, oldest first. */
export function leadIn(id: string): string[] {
  const run = RUNS.find((r) => r.includes(id));
  if (!run) return [];
  const k = run.indexOf(id);
  return run.slice(Math.max(0, k - 2), k).map((prev) => LINES[prev]!);
}

/** cyrb53: a small, well-mixed string hash. Not for secrets; it only names clips. */
function cyrb53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Where a line is said, for the voice to read it in. Never spoken. */
function scene(id: string): string {
  if (/^t\d/.test(id))
    return (
      'The first minute of Tickerbots, a game where you build trading bots instead of trading by hand. ' +
      'The narrator walks a newcomer around the screen while a cursor shows each move.'
    );
  if (/^w\d/.test(id))
    return (
      'The start of the second chapter of Tickerbots, a game where you build trading bots. The player ' +
      'already knows the basics. The narrator shows what is new: a news desk that reads headlines for ' +
      'the bots, trade types that borrow and sell short, and bots that talk to each other.'
    );
  if (/^a\d/.test(id))
    return (
      'The opening of a short hands-on lesson in the Tickerbots Academy. The player is about to move ' +
      'dials on a simulated trading bot and watch the numbers answer.'
    );
  return 'A short aside in the middle of a lesson, from a coach at your shoulder. Direct and level, said once.';
}

/** The words of a line, without its beats. */
export function words(id: string): string[] {
  return (LINES[id] ?? '').split(/\s+/).filter((w) => w !== '|');
}

/** The pause a `|` becomes. */
const BEAT = '<break time="300ms" />';

/** A line's speaking rate, kept inside what Inworld accepts. */
function paced(rate: number, pace: number | undefined): number {
  if (pace === undefined) return rate;
  return Math.min(1.5, Math.max(0.5, Math.round(rate * pace * 100) / 100));
}

/** The full Inworld request for one line performed one way. Both the recorder and the voice lab send exactly this. */
export function takeRequest(id: string, take: Take) {
  const how = reading(id);
  const line = (LINES[id] ?? '').replace(/\s*\|\s*/g, ` ${BEAT} `);
  const own = how.direction?.trim();
  const direction = own || take.direction.trim();
  // A line with its own direction is said that way: Inworld is not asked to write another.
  const reasoning = how.reasoning ?? (!own && take.reasoning);
  const before = leadIn(id);
  const context = {
    ...(before.length > 0
      ? { previousRequests: before.map((text) => ({ text: text.replace(/\s*\|\s*/g, ' ') })) }
      : {}),
    ...(reasoning
      ? {
          reasoning: 'REASONING_ON',
          reasoningContext:
            `${how.scene ?? scene(id)}${direction ? ` Overall voice: ${direction}.` : ''}`.slice(0, 600),
        }
      : {}),
  };
  return {
    // Without reasoning, the direction rides in front of the line in brackets and is not spoken.
    text: reasoning || !direction ? line : `[${direction}] ${line}`,
    voiceId: take.voice,
    modelId: MODEL,
    deliveryMode: how.delivery ?? take.delivery,
    timestampType: 'WORD',
    audioConfig: {
      audioEncoding: 'MP3',
      sampleRateHertz: 48000,
      bitRate: 96000,
      speakingRate: paced(take.rate, how.pace),
    },
    ...(Object.keys(context).length > 0 ? { synthesisContext: context } : {}),
  };
}

/** Names a take: the same request always gives the same hash. */
export function takeHash(id: string, take: Take): string {
  return cyrb53(JSON.stringify(takeRequest(id, take)));
}

/** Names the committed recording of a line. */
export function clipHash(id: string): string {
  return takeHash(id, VOICE);
}

/** Two takes ask Inworld for the same thing. */
export function sameTake(a: Take, b: Take): boolean {
  return (
    a.voice === b.voice &&
    a.rate === b.rate &&
    a.delivery === b.delivery &&
    a.direction.trim() === b.direction.trim() &&
    a.reasoning === b.reasoning
  );
}

/** One recorded clip, as listed in manifest.json. */
export interface Clip {
  file: string;
  hash: string;
  /** How long the clip runs, in seconds. */
  secs: number;
}
