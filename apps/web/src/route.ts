/**
 * The address bar. Every screen has an address (pages.ts): the address follows the screen, the tab's
 * title says where the player is, and the browser's Back and Forward move between the screens visited.
 *
 * An address names a screen and nothing else. What the screen shows is the game's own state: the
 * workshop opens on the level in play, and the pit has nothing to show until a session has been run,
 * so its address opens the workshop until then.
 */
import { HOSTED } from './hosted.ts';
import { type Page, pageAt, pageOf, pagesOf } from './pages.ts';
import { useStore } from './store.ts';

const HERE = pagesOf(HOSTED);

/** Set while the game is being moved to an address, so the move is not written back as a new visit. */
let showing = false;

/** Put the address bar and the tab's title where the game is. */
function write(replace: boolean): void {
  const s = useStore.getState();
  const page = pageOf(s.screen, s.screen === 'home' ? s.homePanel : null, HERE);
  if (!page) return;
  if (pageAt(location.pathname, HERE) !== page) {
    if (replace) history.replaceState(null, '', page.path);
    else history.pushState(null, '', page.path);
  }
  document.title = page.title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', page.description);
}

/** Move the game to a page. */
function show(page: Page): void {
  showing = true;
  try {
    const s = useStore.getState();
    // Back and Forward put a lesson down where it is, as "Leave lesson" does: Tutorial picks it up.
    if (s.walk) s.endWalk(false);
    const screen = page.screen === 'arena' && !s.run ? 'workshop' : page.screen;
    if (s.screen !== screen) s.go(screen);
    if (screen === 'home') s.setHomePanel(page.panel ?? null);
  } finally {
    showing = false;
  }
  write(true);
}

/**
 * Start following the address bar, once the saved game is loaded. The game opens on the page of the
 * address it was asked for.
 */
export function startRouting(): void {
  const page = pageAt(location.pathname, HERE);
  // A first visit to the front page has already opened the first lesson: that is a visit of its own,
  // so Back leaves the lesson for the main menu.
  if (useStore.getState().walk) write(false);
  else if (page) show(page);
  else write(true);

  window.addEventListener('popstate', () => {
    const to = pageAt(location.pathname, HERE);
    if (to) show(to);
  });

  useStore.subscribe((s, was) => {
    if (showing || (s.screen === was.screen && s.homePanel === was.homePanel)) return;
    // A list opening beside the main menu, and a lesson moving between its screens, are not visits of
    // their own: Back leaves the menu, or the lesson, in one press.
    write(s.screen === was.screen || (s.walk !== null && was.walk !== null));
  });
}

/** Whether the game was opened at its front page: only there does the first lesson open by itself. */
export function atFront(): boolean {
  return pageAt(location.pathname, HERE)?.path === '/';
}
