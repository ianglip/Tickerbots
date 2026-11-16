/**
 * What this browser entered, by player and arena: a short mark of each fund (words.ts, fundMark),
 * so the screen can say when the board has changed since. It is a convenience and holds nothing
 * secret. Another browser, or this one with its storage cleared, simply does not know.
 */
const KEY = 'tickerbots/ladder-entered';

type Marks = Record<string, string>;

function read(): Marks {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
    const data: unknown = raw ? JSON.parse(raw) : null;
    return typeof data === 'object' && data !== null ? (data as Marks) : {};
  } catch {
    // Storage can be blocked outright, or hold something that is not ours.
    return {};
  }
}

const slot = (playerId: string, levelId: string) => `${playerId}/${levelId}`;

/** The mark of the fund this browser last entered for the player in the arena, or null. */
export function enteredMark(playerId: string, levelId: string): string | null {
  const mark = read()[slot(playerId, levelId)];
  return typeof mark === 'string' ? mark : null;
}

export function rememberEntered(playerId: string, levelId: string, mark: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [slot(playerId, levelId)]: mark }));
  } catch {
    // Without storage the screen says less; nothing else depends on it.
  }
}

/** Drop the player's mark for one arena (a bot withdrawn), or every mark of theirs (a callsign deleted). */
export function forgetEntered(playerId: string, levelId?: string): void {
  try {
    const gone = (key: string) =>
      levelId === undefined ? key.startsWith(`${playerId}/`) : key === slot(playerId, levelId);
    const kept = Object.fromEntries(Object.entries(read()).filter(([key]) => !gone(key)));
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Nothing to drop where nothing could be kept.
  }
}
