/**
 * Competitive: ranked matches between players' bots.
 *
 * Every campaign level's pit is an arena. A player joins with a callsign, enters the fund they built
 * for a level, and asks for a ranked match: the service picks another bot of that arena, plays the
 * match itself and moves both ratings. The page keeps nothing of its own but the last match of this
 * visit: the tables, the entries and who is signed in all live with the service (ladder/api.ts).
 *
 * Every region of the screen is always drawn, signed in or not, and when the service is out of reach:
 * a lesson can point at any of them.
 */
import { LEVEL_BY_ID, type LevelDef, levelNumber, levelsOf, type Market, marketOf } from '@tb/content';
import {
  type ArenaBoard,
  type ArenaRow,
  checkFund,
  cleanName,
  K_FACTOR,
  type LadderState,
  ladderLevel,
  MATCH_DAYS,
  type MatchResult,
  type MatchSide,
  NAME_MAX,
  NAME_MIN,
  type Player,
  SESSION_DAYS,
  START_RATING,
} from '@tb/ladder';
import { type FormEvent, type ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { GLOSSARY } from '../analyst/glossary.ts';
import { lessonAbout, openWalk } from '../guide/start.ts';
import { HOSTED } from '../hosted.ts';
import * as api from '../ladder/api.ts';
import { enteredMark, forgetEntered, rememberEntered } from '../ladder/entered.ts';
import { refreshLadder, watchDay } from '../ladder/play.ts';
import {
  ago,
  botLines,
  change,
  classesOf,
  daysOf,
  fundMark,
  leaderOf,
  nth,
  outcomeWords,
  plainProblems,
  ratingChange,
  recentWords,
  whole,
} from '../ladder/words.ts';
import { loadoutOf, spaceOf, useStore } from '../store.ts';
import '../styles/ladder.css';
import { Explain } from '../ui/Explain.tsx';
import { dollars, plural } from '../ui/format.ts';
import { InfoDot, Tip, type TipInfo } from '../ui/Tip.tsx';

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const inWords = (n: number) => NUMBER_WORDS[n] ?? String(n);

const HOW: TipInfo = {
  title: 'How a match works',
  what: `Your bot and the other bot trade in the same pit on ${inWords(MATCH_DAYS)} practice days. Each day is run twice, once with either bot seated first, so neither gains from its seat. The higher total score over all the runs wins.`,
  also: `Ratings start at ${whole(START_RATING)}. A match moves both by up to ${K_FACTOR}: more for beating a higher-rated bot, less for beating a lower-rated one.`,
  rows: [
    ['Practice days in a match', String(MATCH_DAYS)],
    ['Runs in a match', String(MATCH_DAYS * 2)],
    ['Starting rating', whole(START_RATING)],
    ['Most a match moves it', String(K_FACTOR)],
  ],
};

const POINTS: TipInfo = {
  title: 'Points',
  what: `Your rating gained over ${whole(START_RATING)}, added up over the arenas where it is a gain. An arena where your rating is under ${whole(START_RATING)} adds nothing and takes nothing away.`,
  why: 'Playing in more arenas can only add points, so the overall table rewards a player who is good in many pits.',
};

/** What competitive play keeps of a player, and how to remove it. The service's own account is in packages/ladder/src/service.ts. */
const KEEPS: TipInfo = {
  title: 'What this keeps',
  what: `Competitive play keeps your callsign, the bots you enter, and their ratings and matches with the time of each. A cookie keeps this browser signed in for ${SESSION_DAYS} days.`,
  also: 'Your sign-in code and that cookie are kept only as hashes. A hash is worked out from the real thing and cannot be turned back into it. New callsigns and wrong codes are counted for up to two days under a hash of your network address and a secret that stays with the game.',
  rows: [
    ['Email address', 'Never asked for'],
    ['Password', 'There is none'],
    ['Network address', 'Not kept'],
  ],
  try: 'Once you have joined, Delete this callsign removes all of it. A match against another player stays in that player’s list, as a match against a withdrawn bot.',
};

const NOTHING = 'There is nothing to show.';
const CHECKING = 'Checking the tables…';

/** What is under way: one thing at a time. */
type Busy =
  | 'join'
  | 'signin'
  | 'signout'
  | 'code'
  | 'delete'
  | 'enter'
  | 'withdraw'
  | 'play'
  | `watch${number}`
  | null;

/** What the service said no to, and beside which part of the screen to say it. */
interface Fault {
  at: 'account' | 'entry';
  text: string;
  problems: string[];
}

function HouseChip() {
  return (
    <Tip info={GLOSSARY.houseBot}>
      <button type="button" className="tip-btn chip-tag ladder-house">
        House bot
      </button>
    </Tip>
  );
}

/** A name on a table: the callsign, a mark for a house bot, and one for the player's own row. */
function Who({ name, house, you }: { name: string; house?: boolean; you?: boolean }) {
  return (
    <span className="ladder-who">
      <span className="ladder-name">{name}</span>
      {you && <span className="chip-tag ladder-you">You</span>}
      {house && <HouseChip />}
    </span>
  );
}

/** The note on what competitive play keeps of a player: a card behind its own words. */
function Keeps() {
  return (
    <Tip info={KEEPS}>
      <button type="button" className="tip-btn ladder-keeps">
        What this keeps
      </button>
    </Tip>
  );
}

/* ── The head: what this is, and the three things to do ────── */

function Head({ ladder }: { ladder: LadderState | null }) {
  const walk = useStore((s) => s.walk);
  const walks = useStore((s) => s.walks);
  // The lesson about this screen, offered until it has been played.
  const lesson = walk ? null : lessonAbout('ladder', walks);
  const joined = !!ladder?.me;
  const entered = !!ladder?.arenas.some((a) => a.mine);
  const played = !!ladder?.arenas.some((a) => (a.mine?.played ?? 0) > 0);
  const steps = [
    { text: 'Join with a callsign', done: joined },
    { text: 'Enter a bot in an arena', done: entered },
    { text: 'Play a ranked match', done: played },
  ];
  const now = steps.findIndex((s) => !s.done);
  return (
    <header className="ladder-head">
      <div className="ladder-heading">
        <h2>Competitive</h2>
        <InfoDot info={HOW} label="How a match works" />
        {lesson && (
          <button
            type="button"
            className="btn btn-quiet level-lesson"
            title={`A hands-on lesson: ${lesson.blurb}`}
            onClick={() => openWalk(lesson.id)}
          >
            Lesson: {lesson.title}
          </button>
        )}
      </div>
      <p className="ladder-lead">
        <Explain>
          Put a bot you built into an arena and play ranked matches against other players’ bots. A win raises
          your rating there, and a loss lowers it.
        </Explain>
      </p>
      <p className="ladder-fine">
        Every arena is open, whatever your campaign has unlocked. Nothing here changes your stars.
      </p>
      <ol className="ladder-steps" aria-label="What to do">
        {steps.map((s, k) => (
          <li key={s.text} data-state={s.done ? 'done' : k === now ? 'now' : 'todo'}>
            <span className="ladder-step-n" aria-hidden="true">
              {s.done ? '✓' : k + 1}
            </span>
            {s.text}
            <span className="sr-only">{s.done ? ', done' : k === now ? ', next' : ''}</span>
          </li>
        ))}
      </ol>
    </header>
  );
}

/* ── The account: a callsign, and the code that brings it back ─ */

function CodeCard({ code, onDone }: { code: string; onDone: () => void }) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied('yes');
    } catch {
      // No clipboard here (a page that is not secure, or a refusal): the code is on screen, and a
      // press on it selects all of it.
      setCopied('no');
    }
  };
  return (
    <div className="ladder-code">
      <span className="ladder-label">Your sign-in code</span>
      <div className="ladder-code-row">
        <code className="ladder-code-text" data-code="">
          {code}
        </code>
        <button type="button" className="btn" onClick={() => void copy()}>
          {copied === 'yes' ? 'Copied' : 'Copy'}
        </button>
      </div>
      {copied === 'no' && (
        <p className="ladder-hint" role="status">
          This browser would not copy it. Select the code and copy it by hand.
        </p>
      )}
      <p className="ladder-note">
        This code is shown once. It is the only way to use this callsign in another browser, so keep it
        somewhere safe.
      </p>
      <button type="button" className="btn btn-quiet ladder-code-done" onClick={onDone}>
        I have kept it
      </button>
    </div>
  );
}

function Account({
  me,
  code,
  deleted,
  busy,
  fault,
  down,
  onJoin,
  onSignIn,
  onSignOut,
  onNewCode,
  onCodeDone,
  onDelete,
}: {
  me: Player | null;
  /** A sign-in code to show, just after joining or asking for a new one. */
  code: string | null;
  /** The callsign this browser has just deleted, to say so once. */
  deleted: string | null;
  busy: Busy;
  fault: Fault | null;
  down: boolean;
  onJoin: (name: string) => void;
  onSignIn: (code: string) => void;
  onSignOut: () => void;
  onNewCode: () => void;
  onCodeDone: () => void;
  onDelete: () => void;
}) {
  const [mode, setMode] = useState<'join' | 'code'>('join');
  const [name, setName] = useState('');
  const [typed, setTyped] = useState('');
  const [ask, setAsk] = useState<'code' | 'out' | 'delete' | null>(null);
  const nameId = useId();
  const codeId = useId();
  const hintId = useId();
  const check = cleanName(name);
  const empty = name.trim() === '';
  const bad = !empty && 'error' in check;
  const said = fault?.at === 'account' ? fault.text : null;

  if (me) {
    return (
      <section className="ladder-account" aria-label="Your callsign" data-signed-in="">
        <div className="ladder-me">
          <span className="ladder-label">Playing as</span>
          <strong className="ladder-callsign">{me.name}</strong>
        </div>
        {code && <CodeCard code={code} onDone={onCodeDone} />}
        {ask === 'code' ? (
          <fieldset className="ladder-ask">
            <legend className="sr-only">A new sign-in code</legend>
            <p>A new code replaces the old one, which stops working at once. Make a new code?</p>
            <div className="ladder-btns">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy !== null}
                onClick={() => {
                  setAsk(null);
                  onNewCode();
                }}
              >
                Make a new code
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => setAsk(null)}>
                Keep the old one
              </button>
            </div>
          </fieldset>
        ) : ask === 'out' ? (
          <fieldset className="ladder-ask">
            <legend className="sr-only">Sign out</legend>
            <p>
              To come back to this callsign you will need its sign-in code. If you have not kept one, ask for
              a new code first.
            </p>
            <div className="ladder-btns">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy !== null}
                onClick={() => {
                  setAsk(null);
                  onSignOut();
                }}
              >
                Sign out now
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => setAsk(null)}>
                Stay signed in
              </button>
            </div>
          </fieldset>
        ) : ask === 'delete' ? (
          <fieldset className="ladder-ask">
            <legend className="sr-only">Delete this callsign</legend>
            <p>
              Deleting {me.name} removes the callsign, its sign-in code, every bot you have entered, and your
              ratings and matches. A match against another player stays in that player’s list, as a match
              against a withdrawn bot. Your campaign and the bots on your boards stay in this browser.
            </p>
            <p className="ladder-final">This cannot be undone.</p>
            <div className="ladder-btns">
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy !== null}
                onClick={() => {
                  setAsk(null);
                  onDelete();
                }}
              >
                Yes, delete it
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => setAsk(null)}>
                Keep my callsign
              </button>
            </div>
          </fieldset>
        ) : (
          <div className="ladder-btns">
            <button type="button" className="btn" disabled={busy !== null} onClick={() => setAsk('code')}>
              {busy === 'code' ? 'Making a code…' : 'New sign-in code'}
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              disabled={busy !== null}
              onClick={() => setAsk('out')}
            >
              {busy === 'signout' ? 'Signing out…' : 'Sign out'}
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              disabled={busy !== null}
              onClick={() => setAsk('delete')}
            >
              {busy === 'delete' ? 'Deleting…' : 'Delete this callsign'}
            </button>
          </div>
        )}
        {said && (
          <p className="ladder-fault" role="alert">
            {said}
          </p>
        )}
        <Keeps />
      </section>
    );
  }

  const submitJoin = (e: FormEvent) => {
    e.preventDefault();
    if ('name' in check && busy === null) onJoin(check.name);
  };
  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (typed.trim() !== '' && busy === null) onSignIn(typed);
  };
  return (
    <section className="ladder-account" aria-label="Your callsign">
      {mode === 'join' ? (
        <form className="ladder-form" onSubmit={submitJoin}>
          <label className="ladder-label" htmlFor={nameId}>
            Choose a callsign
          </label>
          <div className="ladder-field">
            <input
              id={nameId}
              type="text"
              value={name}
              maxLength={NAME_MAX * 2}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-describedby={hintId}
              aria-invalid={bad || undefined}
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!('name' in check) || busy !== null || down}
            >
              {busy === 'join' ? 'Joining…' : 'Join'}
            </button>
          </div>
          <p id={hintId} className="ladder-hint" data-bad={bad || undefined} role="status">
            {empty
              ? `The name other players see beside your bots: ${NAME_MIN} to ${NAME_MAX} characters.`
              : 'error' in check
                ? check.error
                : `Other players will see you as ${check.name}.`}
          </p>
        </form>
      ) : (
        <form className="ladder-form" onSubmit={submitCode}>
          <label className="ladder-label" htmlFor={codeId}>
            Your sign-in code
          </label>
          <div className="ladder-field">
            <input
              id={codeId}
              type="text"
              value={typed}
              maxLength={200}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-describedby={hintId}
              onChange={(e) => setTyped(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={typed.trim() === '' || busy !== null || down}
            >
              {busy === 'signin' ? 'Signing in…' : 'Sign in'}
            </button>
          </div>
          <p id={hintId} className="ladder-hint">
            The code you were shown when you joined, or the newest one you asked for since.
          </p>
        </form>
      )}
      {said && (
        <p className="ladder-fault" role="alert">
          {said}
        </p>
      )}
      {deleted && !said && (
        <p className="ladder-hint" role="status">
          {deleted} has been deleted, with its bots, its ratings and its sign-in code.
        </p>
      )}
      <button
        type="button"
        className="btn btn-quiet ladder-switch"
        onClick={() => setMode(mode === 'join' ? 'code' : 'join')}
      >
        {mode === 'join' ? 'I have a sign-in code' : 'Join with a new callsign instead'}
      </button>
      <Keeps />
    </section>
  );
}

/* ── The arenas ────────────────────────────────────────────── */

/** What a player calls an arena: "Arena 3" among the stock levels, "Crypto arena 3" among the coin ones. */
export function arenaName(l: LevelDef): string {
  return `${l.coin ? 'Crypto arena' : 'Arena'} ${levelNumber(l)}`;
}

const MARKET_NAME: Record<Market, string> = { stocks: 'Stocks', crypto: 'Crypto' };

function Arenas({
  boards,
  selected,
  market,
  onPick,
  onMarket,
}: {
  boards: readonly ArenaBoard[];
  selected: string;
  /** The campaign whose arenas are listed. */
  market: Market;
  onPick: (id: string) => void;
  onMarket: (m: Market) => void;
}) {
  return (
    <nav className="ladder-arenas" aria-label="Arenas">
      <div className="ladder-sec-head">
        <h3>Arenas</h3>
        <fieldset className="pick-seg ladder-market" aria-label="Campaign">
          {(['stocks', 'crypto'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={m === market} onClick={() => onMarket(m)}>
              {MARKET_NAME[m]}
            </button>
          ))}
        </fieldset>
        <span className="meta">One for every level of the campaign</span>
      </div>
      <ol className="ladder-arena-list">
        {levelsOf(market).map((l, k) => {
          const board = boards.find((b) => b.levelId === l.id);
          const mine = board?.mine ?? null;
          const leader = leaderOf(board);
          return (
            <li key={l.id}>
              <button
                type="button"
                className="ladder-arena"
                data-level={l.id}
                data-entered={mine ? '' : undefined}
                aria-pressed={l.id === selected}
                onClick={() => onPick(l.id)}
              >
                <span className="ladder-arena-n num" aria-hidden="true">
                  {k + 1}
                </span>
                <span className="ladder-arena-text">
                  <span className="ladder-arena-title">
                    <span className="sr-only">{arenaName(l)}: </span>
                    {l.title}
                  </span>
                  <span className="ladder-arena-sub">{classesOf(l)}</span>
                </span>
                {mine && board ? (
                  <span className="ladder-arena-side" data-mine="">
                    <span className="num ladder-arena-rating">{whole(mine.rating)}</span>
                    <span>
                      <span className="sr-only">your rating, </span>
                      {nth(mine.rank)} of {board.entrants}
                    </span>
                  </span>
                ) : leader ? (
                  <span className="ladder-arena-side">
                    <span className="num ladder-arena-rating">{whole(leader.rating)}</span>
                    <span>{leader.name} leads</span>
                  </span>
                ) : (
                  <span className="ladder-arena-side">
                    <span>No table</span>
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/* ── The selected arena: what is on the board, and the way in ─ */

function Entry({
  level,
  board,
  me,
  busy,
  fault,
  down,
  onEnter,
  onWithdraw,
  onPlay,
}: {
  level: LevelDef;
  board: ArenaBoard | undefined;
  me: Player | null;
  busy: Busy;
  fault: Fault | null;
  down: boolean;
  onEnter: () => void;
  onWithdraw: () => void;
  onPlay: () => void;
}) {
  const drafts = useStore((s) => s.drafts);
  const setups = useStore((s) => s.setups);
  const walk = useStore((s) => s.walk);
  const openLevel = useStore((s) => s.openLevel);
  // Whether withdrawing is being asked about. The panel is made anew for each arena, so choosing
  // another arena puts the question away.
  const [asking, setAsking] = useState(false);
  const titleId = useId();
  const space = spaceOf({ walk });
  const fund = useMemo(() => loadoutOf({ drafts, setups }, level.id, space), [drafts, setups, level, space]);
  const bots = useMemo(() => botLines(level, fund), [level, fund]);
  // The same check the service makes, so what cannot be entered is said before it is sent.
  const problems = useMemo(
    () => plainProblems(checkFund(level, JSON.parse(JSON.stringify(fund))).problems, level),
    [level, fund],
  );
  const mine = board?.mine ?? null;
  const tickets = bots.reduce((n, b) => n + b.tickets, 0);
  const mark = fundMark(fund);
  const kept = me && mine ? enteredMark(me.id, level.id) : null;
  // Another browser entered it, or this one forgot: the slot count is all there is to go by.
  const differs = mine !== null && (kept !== null ? kept !== mark : mine.tickets !== tickets);
  const same = mine !== null && kept !== null && kept === mark;
  const one = bots.length === 1 && !level.desk;
  const readers = fund.desk.readers.length;
  const refused = fault?.at === 'entry' ? fault : null;
  const canEnter = me !== null && problems.length === 0 && busy === null && !down;
  const canPlay = me !== null && mine !== null && busy === null && !down;
  const thing = one ? 'bot' : 'fund';
  const status =
    me === null
      ? 'It follows the rules here, so it can be entered once you have joined.'
      : mine === null
        ? 'You have nothing entered here yet.'
        : differs
          ? `You entered a bot here ${ago(mine.enteredAt, Date.now())}, and your board has changed since. Enter it again to play with what you have now.`
          : same
            ? `Entered ${ago(mine.enteredAt, Date.now())}. It is the ${one ? 'bot' : 'fund'} on your board.`
            : `Entered ${ago(mine.enteredAt, Date.now())}, with ${plural(mine.tickets, 'slot')} used.`;
  const why = down
    ? 'Competitive play cannot be reached, so no match can be played.'
    : me === null
      ? 'Join with a callsign first. Then you can enter this bot and play.'
      : mine === null
        ? 'Enter a bot in this arena first.'
        : 'The game picks another bot in this arena, plays the match and moves both ratings.';
  return (
    <section className="ladder-entry" aria-labelledby={titleId} data-level={level.id}>
      <div className="ladder-sec-head">
        <h3 id={titleId}>
          {arenaName(level)}: {level.title}
        </h3>
        <span className="chip-tag">
          <strong>{level.scenario.synth.symbol}</strong> practice days
        </span>
        <span className="chip-tag">{classesOf(level)}</span>
        <span className="chip-tag">{level.budget} slots a bot</span>
        {board && <span className="chip-tag">{plural(board.entrants, 'bot')} entered</span>}
      </div>
      <div className="ladder-entry-body">
        <div className="ladder-board">
          <h4>On your board</h4>
          <ul className="ladder-bots">
            {bots.map((b, k) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a fund's bots are in a fixed order
              <li key={k} data-over={b.over || undefined}>
                <span className="ladder-bot-name">{b.name}</span>
                <span className="ladder-bot-cls">{b.cls}</span>
                <span className="ladder-bot-slots">
                  <span className="num ladder-bot-n">{b.tickets}</span> of {b.limit} slots
                </span>
              </li>
            ))}
            {level.desk && (
              <li>
                <span className="ladder-bot-name">News desk</span>
                <span className="ladder-bot-cls" />
                <span className="ladder-bot-slots">{plural(readers, 'reader')}</span>
              </li>
            )}
          </ul>
          {problems.length > 0 ? (
            <div className="ladder-problems" role="status">
              <p>{one ? 'This bot cannot be entered yet:' : 'This fund cannot be entered yet:'}</p>
              <ul>
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="ladder-status" role="status" data-differs={differs || undefined}>
              <Explain>{status}</Explain>
            </p>
          )}
          {refused && (
            <div className="ladder-problems" role="alert">
              <p>{refused.text}</p>
              {refused.problems.length > 0 && (
                <ul>
                  {plainProblems(refused.problems, level).map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
        <div className="ladder-acts">
          {mine !== null && asking ? (
            <fieldset className="ladder-ask">
              <legend className="sr-only">Withdraw this {thing}</legend>
              <p>
                Withdrawing takes your {thing} off this arena’s table and removes its rating and its record
                here. A {thing} you enter here later starts again at {whole(START_RATING)}. Other players keep
                their matches against it, as matches against a withdrawn bot.
              </p>
              <p className="ladder-final">This cannot be undone.</p>
              <div className="ladder-btns">
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={busy !== null || down}
                  onClick={() => {
                    setAsking(false);
                    onWithdraw();
                  }}
                >
                  Yes, withdraw it
                </button>
                <button type="button" className="btn btn-quiet" onClick={() => setAsking(false)}>
                  Leave it entered
                </button>
              </div>
            </fieldset>
          ) : (
            <div className="ladder-btns">
              <button
                type="button"
                className={`btn ladder-enter${me !== null && mine === null ? ' btn-primary' : ''}`}
                disabled={!canEnter}
                onClick={onEnter}
              >
                {busy === 'enter' ? 'Entering…' : one ? 'Enter this bot' : 'Enter this fund'}
              </button>
              <button type="button" className="btn btn-quiet ladder-edit" onClick={() => openLevel(level.id)}>
                Edit in the workshop
              </button>
              {mine !== null && (
                <button
                  type="button"
                  className="btn btn-quiet ladder-withdraw"
                  disabled={busy !== null || down}
                  onClick={() => setAsking(true)}
                >
                  {busy === 'withdraw' ? 'Withdrawing…' : `Withdraw this ${thing}`}
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            className="btn btn-primary btn-big ladder-play"
            disabled={!canPlay}
            onClick={onPlay}
          >
            {busy === 'play' ? 'Playing the match…' : 'Play a ranked match'}
          </button>
          <p className="ladder-why">
            <Explain>{why}</Explain>
          </p>
        </div>
      </div>
    </section>
  );
}

/* ── The last match ────────────────────────────────────────── */

function RatingLine({ label, side }: { label: ReactNode; side: MatchSide }) {
  const moved = ratingChange(side);
  return (
    <div className="ladder-rating">
      <dt>{label}</dt>
      <dd>
        <span className="ladder-was">{whole(side.before)}</span>
        <span aria-hidden="true"> → </span>
        <span className="sr-only"> to </span>
        <span className="num ladder-rating-n">{whole(side.after)}</span>{' '}
        <span className={`num ladder-rating-n ladder-moved${moved > 0 ? ' up' : moved < 0 ? ' down' : ''}`}>
          {change(moved)}
        </span>
      </dd>
    </div>
  );
}

function Result({
  match,
  busy,
  onWatch,
}: {
  match: MatchResult | null;
  busy: Busy;
  onWatch: (day: number) => void;
}) {
  const titleId = useId();
  if (!match) {
    return (
      <section className="ladder-result" aria-labelledby={titleId}>
        <div className="ladder-sec-head">
          <h3 id={titleId}>Your last match</h3>
        </div>
        <p className="ladder-none">
          <Explain>
            You have not played a match in this visit. When you do, every run of it shows here, and you can
            watch each day of it in the pit.
          </Explain>
        </p>
      </section>
    );
  }
  const level = LEVEL_BY_ID.get(match.levelId);
  const days = daysOf(match.legs);
  const them = match.them.name;
  return (
    <section className="ladder-result" aria-labelledby={titleId} data-outcome={match.outcome}>
      <div className="ladder-sec-head">
        <h3 id={titleId}>Your last match</h3>
        <span className="meta">{level ? `${arenaName(level)}: ${level.title}` : ''}</span>
      </div>
      <div className="ladder-result-body">
        <div className="ladder-verdict">
          <p className="ladder-outcome">
            {outcomeWords(match)}
            {match.them.house && <HouseChip />}
          </p>
          <dl className="ladder-totals">
            <div>
              <dt>Your score</dt>
              <dd className={`num${match.you.scoreUsd < 0 ? ' down' : ''}`}>{dollars(match.you.scoreUsd)}</dd>
            </div>
            <div>
              <dt>{them}</dt>
              <dd className={`num${match.them.scoreUsd < 0 ? ' down' : ''}`}>
                {dollars(match.them.scoreUsd)}
              </dd>
            </div>
          </dl>
          <dl className="ladder-ratings">
            <RatingLine label="Your rating" side={match.you} />
            <RatingLine label={`${them}’s rating`} side={match.them} />
          </dl>
          <fieldset className="ladder-watch">
            <legend>Watch a day of it in the pit</legend>
            {days.map((d) => (
              <button
                key={d.n}
                type="button"
                className="btn"
                aria-label={`Watch day ${d.n} in the pit`}
                disabled={busy !== null}
                onClick={() => onWatch(d.n)}
              >
                {busy === `watch${d.n}` ? 'Setting up…' : `Day ${d.n}`}
              </button>
            ))}
          </fieldset>
        </div>
        <div className="ladder-runs">
          <table className="ladder-grid">
            <caption className="sr-only">The runs of the match</caption>
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col">Seated first</th>
                <th scope="col" className="n">
                  You
                </th>
                <th scope="col" className="n">
                  {them}
                </th>
              </tr>
            </thead>
            <tbody>
              {match.legs.map((leg, k) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a match's runs are in a fixed order
                <tr key={k}>
                  <td>{days.find((d) => d.variant === leg.variant)?.n}</td>
                  <td>{leg.home ? 'You' : them}</td>
                  <td className={`n${leg.youUsd < 0 ? ' down' : ''}`}>{dollars(leg.youUsd)}</td>
                  <td className={`n${leg.themUsd < 0 ? ' down' : ''}`}>{dollars(leg.themUsd)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={2}>
                  All {inWords(match.legs.length)} runs
                </th>
                <td className={`n num${match.you.scoreUsd < 0 ? ' down' : ''}`}>
                  {dollars(match.you.scoreUsd)}
                </td>
                <td className={`n num${match.them.scoreUsd < 0 ? ' down' : ''}`}>
                  {dollars(match.them.scoreUsd)}
                </td>
              </tr>
            </tfoot>
          </table>
          {level?.desk && (
            <p className="ladder-note">
              <Explain>
                These scores are from practice days, where a story starts to move the price a few ticks after
                it is published.
              </Explain>
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

/* ── The tables ────────────────────────────────────────────── */

/** What a table says in place of its rows. */
function Empty({ ladder, down, children }: { ladder: LadderState | null; down: boolean; children: string }) {
  return <p className="ladder-none">{down ? NOTHING : ladder === null ? CHECKING : children}</p>;
}

function ArenaTable({
  level,
  board,
  ladder,
  down,
}: {
  level: LevelDef;
  board: ArenaBoard | undefined;
  ladder: LadderState | null;
  down: boolean;
}) {
  const titleId = useId();
  const rows: readonly ArenaRow[] = board?.rows ?? [];
  return (
    <section className="ladder-table" aria-labelledby={titleId}>
      <div className="ladder-sec-head">
        <h3 id={titleId}>{level.title}: the table</h3>
        {board && rows.length > 0 && (
          <span className="meta">
            {rows.length < board.entrants
              ? `The top of ${plural(board.entrants, 'bot')}`
              : plural(board.entrants, 'bot')}
          </span>
        )}
      </div>
      {rows.length === 0 ? (
        <Empty ladder={ladder} down={down}>
          No bot has been entered in this arena yet.
        </Empty>
      ) : (
        <table className="ladder-grid">
          <thead>
            <tr>
              <th scope="col" className="n">
                Rank
              </th>
              <th scope="col">Player</th>
              <th scope="col" className="n">
                Rating
              </th>
              <th scope="col" className="n">
                Played
              </th>
              <th scope="col" className="n">
                Won
              </th>
              <th scope="col" className="n">
                Lost
              </th>
              <th scope="col" className="n">
                Drawn
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, k) => (
              <tr
                key={`${r.rank}-${r.name}`}
                data-you={r.you || undefined}
                data-gap={k > 0 && r.rank > rows[k - 1]!.rank + 1 ? '' : undefined}
              >
                <td className="n">{r.rank}</td>
                <th scope="row">
                  <Who name={r.name} house={r.house} you={r.you} />
                </th>
                <td className="n num">{whole(r.rating)}</td>
                <td className="n">{r.played}</td>
                <td className="n">{r.won}</td>
                <td className="n">{r.lost}</td>
                <td className="n">{r.drawn}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Overall({ ladder, down }: { ladder: LadderState | null; down: boolean }) {
  const titleId = useId();
  const rows = ladder?.overall ?? [];
  return (
    <section className="ladder-overall" aria-labelledby={titleId}>
      <div className="ladder-sec-head">
        <h3 id={titleId}>Overall</h3>
        <InfoDot info={POINTS} label="About points" />
        <span className="meta">Players only, over every arena</span>
      </div>
      {rows.length === 0 ? (
        <Empty ladder={ladder} down={down}>
          No player has entered a bot yet. Enter one, and you are on this table.
        </Empty>
      ) : (
        <table className="ladder-grid">
          <thead>
            <tr>
              <th scope="col" className="n">
                Rank
              </th>
              <th scope="col">Player</th>
              <th scope="col" className="n">
                Points
              </th>
              <th scope="col" className="n">
                Arenas
              </th>
              <th scope="col" className="n">
                Best rating
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.rank}-${r.name}`} data-you={r.you || undefined}>
                <td className="n">{r.rank}</td>
                <th scope="row">
                  <Who name={r.name} you={r.you} />
                </th>
                <td className="n num">{whole(r.points)}</td>
                <td className="n">{r.arenas}</td>
                <td className="n">{whole(r.best)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

const MARK: Record<MatchResult['outcome'], { letter: string; status: string; word: string }> = {
  win: { letter: 'W', status: 'good', word: 'Won' },
  loss: { letter: 'L', status: 'fix', word: 'Lost' },
  draw: { letter: 'D', status: 'note', word: 'Drawn' },
};

function Recent({ ladder, down }: { ladder: LadderState | null; down: boolean }) {
  const titleId = useId();
  const rows = ladder?.recent ?? [];
  const now = Date.now();
  return (
    <section className="ladder-recent" aria-labelledby={titleId}>
      <div className="ladder-sec-head">
        <h3 id={titleId}>Your latest matches</h3>
        <span className="meta">The ones you asked for, and the ones played against your bot</span>
      </div>
      {rows.length === 0 ? (
        <Empty ladder={ladder} down={down}>
          {ladder?.me
            ? 'No matches yet. Play one and it shows here, with any that other players start against your bot.'
            : 'Join to see your matches here.'}
        </Empty>
      ) : (
        <ol className="ladder-matches">
          {rows.map((m) => {
            const mark = MARK[m.outcome];
            return (
              <li key={m.id}>
                <span className="light" data-status={mark.status} aria-hidden="true">
                  {mark.letter}
                </span>
                <span className="ladder-match-text">
                  {recentWords(m, LEVEL_BY_ID.get(m.levelId)?.title ?? 'an arena')}
                  {m.them.house && <HouseChip />}
                </span>
                <span className="ladder-match-when">{ago(m.at, now)}</span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/* ── The screen ────────────────────────────────────────────── */

export function Competitive() {
  const ladder = useStore((s) => s.ladder);
  const downText = useStore((s) => s.ladderDown);
  const levelId = useStore((s) => s.levelId);
  const arenaId = useStore((s) => s.arenaId);
  const lastMatch = useStore((s) => s.lastMatch);
  const setArena = useStore((s) => s.setArena);
  const setLastMatch = useStore((s) => s.setLastMatch);
  const [busy, setBusy] = useState<Busy>(null);
  const [fault, setFault] = useState<Fault | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [deleted, setDeleted] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);

  // The tables are asked for every time the screen opens.
  useEffect(() => {
    void refreshLadder();
  }, []);

  const down = downText !== null;
  const me = ladder?.me ?? null;
  // The arenas listed are the campaign the game is on: the arena last opened when it is one of them,
  // else the level in play when it is, else the campaign's first.
  const campaign = useStore((s) => s.prefs.campaign);
  const setPrefs = useStore((s) => s.setPrefs);
  const inCampaign = (l: LevelDef | null) => (l && marketOf(l) === campaign ? l : null);
  const level =
    inCampaign(ladderLevel(arenaId)) ?? inCampaign(ladderLevel(levelId)) ?? levelsOf(campaign)[0]!;
  const board = ladder?.arenas.find((a) => a.levelId === level.id);

  /** Do one thing with the service, say what it refused beside where it was asked, then ask where things stand. */
  const act = async (what: Exclude<Busy, null>, at: Fault['at'], fn: () => Promise<void>) => {
    if (busy !== null) return;
    setBusy(what);
    setFault(null);
    let failed: unknown = null;
    try {
      await fn();
    } catch (err) {
      failed = err ?? new Error('failed');
    }
    await refreshLadder();
    // With the service out of reach the screen already says so, once, at the top.
    if (failed !== null && (!api.unreachable(failed) || useStore.getState().ladderDown === null)) {
      setFault({
        at,
        text: api.failureText(failed),
        problems: failed instanceof api.LadderFailure ? failed.problems : [],
      });
    }
    setBusy(null);
  };

  const join = (name: string) =>
    void act('join', 'account', async () => {
      const out = await api.join(name);
      setCode(out.code);
      setDeleted(null);
    });
  const signIn = (typed: string) =>
    void act('signin', 'account', async () => {
      await api.signIn(typed);
      setCode(null);
      setDeleted(null);
    });
  const signOut = () =>
    void act('signout', 'account', async () => {
      await api.signOut();
      setCode(null);
      setLastMatch(null);
    });
  const newCode = () =>
    void act('code', 'account', async () => {
      const out = await api.newCode();
      setCode(out.code);
    });
  const remove = () =>
    void act('delete', 'account', async () => {
      if (!me) return;
      await api.deleteCallsign(me.name);
      forgetEntered(me.id);
      setCode(null);
      setLastMatch(null);
      setDeleted(me.name);
    });
  const enter = () =>
    void act('enter', 'entry', async () => {
      const s = useStore.getState();
      const fund = loadoutOf(s, level.id, spaceOf(s));
      await api.enter(level.id, fund);
      if (me) rememberEntered(me.id, level.id, fundMark(fund));
    });
  const withdraw = () =>
    void act('withdraw', 'entry', async () => {
      await api.withdraw(level.id);
      if (me) forgetEntered(me.id, level.id);
      // The match on show was this bot's: it is no longer in the player's record.
      if (lastMatch?.levelId === level.id) setLastMatch(null);
    });
  const play = () =>
    void act('play', 'entry', async () => {
      setLastMatch(await api.play(level.id));
    });
  const watch = (day: number) => {
    if (!lastMatch || busy !== null) return;
    setBusy(`watch${day}`);
    setFault(null);
    void watchDay(lastMatch, day)
      // A day that could not be replayed says why where the match is shown.
      .then((why) => why && setFault({ at: 'entry', text: why, problems: [] }))
      .finally(() => setBusy(null));
  };

  return (
    <main className="ladder" aria-label="Competitive">
      <div className="ladder-wrap">
        <div className="ladder-top">
          <Head ladder={ladder} />
          <Account
            me={me}
            code={code}
            deleted={deleted}
            busy={busy}
            fault={fault}
            down={down}
            onJoin={join}
            onSignIn={signIn}
            onSignOut={signOut}
            onNewCode={newCode}
            onCodeDone={() => setCode(null)}
            onDelete={remove}
          />
        </div>

        {down && (
          <section className="ladder-offline" role="status">
            <div className="ladder-offline-text">
              <p>{downText}</p>
              {!HOSTED && downText === api.UNREACHABLE && (
                <p className="ladder-offline-how">
                  In the local game, <code>npm run dev:alpha</code> starts the service on this computer.
                </p>
              )}
            </div>
            <button
              type="button"
              className="btn"
              disabled={retrying}
              onClick={() => {
                setRetrying(true);
                void refreshLadder().finally(() => setRetrying(false));
              }}
            >
              {retrying ? 'Trying…' : 'Try again'}
            </button>
          </section>
        )}

        <div className="ladder-mid">
          <Arenas
            boards={ladder?.arenas ?? []}
            selected={level.id}
            market={campaign}
            onPick={(id) => {
              setArena(id);
              setFault((f) => (f?.at === 'entry' ? null : f));
            }}
            onMarket={(m) => {
              setPrefs({ campaign: m });
              setFault((f) => (f?.at === 'entry' ? null : f));
            }}
          />
          <div className="ladder-main">
            <Entry
              key={level.id}
              level={level}
              board={board}
              me={me}
              busy={busy}
              fault={fault}
              down={down}
              onEnter={enter}
              onWithdraw={withdraw}
              onPlay={play}
            />
            <Result match={lastMatch} busy={busy} onWatch={watch} />
            <ArenaTable level={level} board={board} ladder={ladder} down={down} />
          </div>
        </div>

        <div className="ladder-low">
          <Overall ladder={ladder} down={down} />
          <Recent ladder={ladder} down={down} />
        </div>
      </div>
    </main>
  );
}
