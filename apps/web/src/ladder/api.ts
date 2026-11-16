/**
 * The client side of competitive play: one function for each route of the service (the contract is
 * packages/ladder/src/types.ts). Every request goes to this page's own address, under /api/ladder.
 *
 * Who is signed in is a cookie the service sets and the page cannot read. Nothing secret is kept
 * here: a sign-in code passes through `join` and `newCode` to be shown once, and is never stored.
 *
 * A call that fails throws a LadderFailure, and says which of two things happened. "refused": the
 * service answered no, with a sentence fit to show the player and sometimes a list of what is wrong
 * with the fund. "unreachable": there was no service to answer, so the screen has nothing to show.
 */
import type { Loadout } from '@tb/content';
import type { ArenaBoard, JoinResult, LadderState, MatchResult, Player } from '@tb/ladder';

export type FailureKind = 'refused' | 'unreachable';

/** Said when the service cannot be reached. */
export const UNREACHABLE = 'Competitive play cannot be reached right now.';

export class LadderFailure extends Error {
  override name = 'LadderFailure';
  readonly kind: FailureKind;
  /** What is wrong with the fund, a sentence each. Empty unless the service listed any. */
  readonly problems: string[];
  /** The answer's HTTP status; 0 when no answer came. */
  readonly status: number;

  constructor(kind: FailureKind, message: string, status = 0, problems: string[] = []) {
    super(message);
    this.kind = kind;
    this.status = status;
    this.problems = problems;
  }
}

/** Whether a failed call found no service to answer it. Anything that is not a refusal counts. */
export function unreachable(err: unknown): boolean {
  return !(err instanceof LadderFailure) || err.kind === 'unreachable';
}

/** The sentence to show for a failed call. */
export function failureText(err: unknown): string {
  return err instanceof LadderFailure ? err.message : UNREACHABLE;
}

const ROOT = '/api/ladder';

async function call<T>(path: string, body?: unknown): Promise<T> {
  const init: RequestInit =
    body === undefined
      ? { method: 'GET', credentials: 'same-origin', cache: 'no-store' }
      : {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        };
  let res: Response;
  try {
    res = await fetch(`${ROOT}${path}`, init);
  } catch {
    // The request never arrived: no network, or nothing listening.
    throw new LadderFailure('unreachable', UNREACHABLE);
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    // Not the service's answer: a dev server whose proxy found nothing behind it, or a host that
    // serves the game's page for every address it does not know.
    throw new LadderFailure('unreachable', UNREACHABLE, res.status);
  }
  if (res.ok) {
    if (typeof data !== 'object' || data === null)
      throw new LadderFailure('unreachable', UNREACHABLE, res.status);
    return data as T;
  }
  const said = (data as { error?: unknown; problems?: unknown } | null) ?? {};
  // A refusal carries the service's own sentence. Without one, something else answered in its place.
  if (typeof said.error !== 'string' || said.error.trim() === '')
    throw new LadderFailure('unreachable', UNREACHABLE, res.status);
  const problems = Array.isArray(said.problems)
    ? said.problems.filter((p): p is string => typeof p === 'string')
    : [];
  throw new LadderFailure('refused', said.error, res.status, problems);
}

/** Who is signed in, every arena's table, the overall table and the player's latest matches. */
export function getState(): Promise<LadderState> {
  return call<LadderState>('/state');
}

/** Take a callsign and sign this browser in. The code in the answer is shown once and never kept. */
export function join(name: string): Promise<JoinResult> {
  return call<JoinResult>('/join', { name });
}

/** Sign this browser in with a callsign's sign-in code. */
export function signIn(code: string): Promise<{ player: Player }> {
  return call<{ player: Player }>('/signin', { code: code.trim() });
}

export function signOut(): Promise<{ ok: true }> {
  return call<{ ok: true }>('/signout', {});
}

/** Ask for a new sign-in code. The old one stops working. */
export function newCode(): Promise<{ code: string }> {
  return call<{ code: string }>('/code', {});
}

/** Make a fund the player's bot in an arena. */
export function enter(levelId: string, fund: Loadout): Promise<{ arena: ArenaBoard }> {
  return call<{ arena: ArenaBoard }>('/enter', { levelId, fund });
}

/** Take the player's bot out of an arena. Its rating and its record there go with it. */
export function withdraw(levelId: string): Promise<{ arena: ArenaBoard }> {
  return call<{ arena: ArenaBoard }>('/withdraw', { levelId });
}

/**
 * Delete the signed-in callsign and everything the service keeps under it. It cannot be undone. `name`
 * is the callsign the page shows: the service deletes that one, or nothing.
 */
export function deleteCallsign(name: string): Promise<{ ok: true }> {
  return call<{ ok: true }>('/delete', { name });
}

/** Play a ranked match in an arena against another entrant, chosen by the service. */
export function play(levelId: string): Promise<MatchResult> {
  return call<MatchResult>('/play', { levelId });
}
