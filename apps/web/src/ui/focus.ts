/**
 * Where a screen starts, for the keyboard and for a screen reader: its heading, or its main region
 * when it has none. The skip link goes there, and so does the focus when the screen changes (App.tsx),
 * so a player who cannot see the page is told where they are, and Tab goes on into the screen.
 */

/** The start of the screen that is open, or null before anything is drawn. */
function screenStart(): HTMLElement | null {
  const main = document.querySelector<HTMLElement>('.app main');
  return main?.querySelector<HTMLElement>('h1, h2') ?? main;
}

/** Put the focus at the start of the screen. Nothing scrolls: the screen is already in view. */
export function focusScreen(): void {
  const start = screenStart();
  if (!start) return;
  // A heading takes the focus only when it is asked to: it is never a stop of its own for Tab.
  if (!start.hasAttribute('tabindex')) start.tabIndex = -1;
  start.focus({ preventScroll: true });
}

/**
 * Whether the focus is already where it should stay when the screen changes: on something the new
 * screen put it on itself (the main menu selects its first button), in a dialog that is open, or on
 * the lesson's strip.
 */
export function focusIsPlaced(): boolean {
  const at = document.activeElement;
  return at instanceof HTMLElement && at.closest('main, dialog, [role="dialog"], .coach') !== null;
}
