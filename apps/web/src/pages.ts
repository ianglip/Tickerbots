/**
 * The game's pages: every screen, and each list of the main menu, has an address of its own, with a
 * title and a description that say what is there.
 *
 * The address bar follows the screen (route.ts), and the page's file is served at each address with
 * that page's title and description already in it (scripts/site-pages.ts), so a search engine or a
 * link preview reads the right words without running the game. An address that is not listed here is
 * answered with the "page not found" page (404.html).
 *
 * The Vite config reads this file, so it imports nothing but types.
 */
import type { HomePanel, Screen } from './store.ts';

export interface Page {
  /** The address, from the site's root: lower case, no slash at the end. */
  path: string;
  /** The browser tab's title. Unique, and short enough for a search result to show whole. */
  title: string;
  /** One or two plain sentences on what the page is for: what a search result or a link preview shows. */
  description: string;
  screen: Screen;
  /** The list open beside the main menu at this address. */
  panel?: HomePanel;
  /** Needs the game server on the player's own computer: the hosted build has no such page. */
  local?: true;
}

export const SITE = 'Tickerbots';

const titled = (name: string): string => `${name} | ${SITE}`;

/** In the main menu's order, then the screens a level leads to. */
export const PAGES: Page[] = [
  {
    path: '/',
    title: `${SITE}: a game where you build trading bots`,
    description:
      'Build a trading bot from simple rules, then watch it trade against rival bots on a practice stock market. No real money, and no market knowledge needed.',
    screen: 'home',
  },
  {
    path: '/tutorial',
    title: titled('Tutorial'),
    description:
      'Hands-on lessons of about five minutes each. Build your first trading bot, watch it trade, and learn the tools of the workshop.',
    screen: 'home',
    panel: 'tutorial',
  },
  {
    path: '/campaign',
    title: titled('Campaign'),
    description:
      'Ten levels on stock markets and six on coin markets, from one bot that buys and holds to funds that read the news or trade with leverage. Three stars a level.',
    screen: 'home',
    panel: 'campaign',
  },
  {
    path: '/competitive',
    title: titled('Competitive'),
    description:
      'Ranked matches between players’ bots. Enter the fund you built for a level, play other players and the house bots, and move up the table by rating.',
    screen: 'ladder',
  },
  {
    path: '/academy',
    title: titled('Academy'),
    description:
      'Short labs on how trading works, from what a position is worth to telling skill from luck. Change one setting of a ready-made bot and see what it does.',
    screen: 'academy',
  },
  {
    path: '/workshop',
    title: titled('Workshop'),
    description:
      'Build a bot as a tree of tickets: checks, actions and logic. Every change is measured again on hidden practice days, with the result in plain English.',
    screen: 'workshop',
  },
  {
    path: '/pit',
    title: titled('Pit'),
    description:
      'Watch a session from the opening bell to the close: every fund on its own lane on one clock, each trade as it happens, and the results at the end.',
    screen: 'arena',
  },
  {
    path: '/test-arena',
    title: titled('Test arena'),
    description:
      'Run a bot through a whole session, on a practice day or on live prices from the game server on your own computer.',
    screen: 'live',
    local: true,
  },
];

/** What an address with no page says about itself. */
export const NOT_FOUND = {
  title: titled('Page not found'),
  description: 'There is no page of the game at this address.',
};

/** The pages a build has: the hosted one leaves out what needs the game server (hosted.ts). */
export function pagesOf(hosted: boolean): Page[] {
  return hosted ? PAGES.filter((p) => !p.local) : PAGES;
}

/** The page at an address, or null when there is none. A slash at the end is let through. */
export function pageAt(pathname: string, pages: Page[] = PAGES): Page | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return pages.find((p) => p.path === (path || '/')) ?? null;
}

/** The page of a screen, or null when the build has none for it. */
export function pageOf(screen: Screen, panel: HomePanel | null, pages: Page[] = PAGES): Page | null {
  const at = pages.filter((p) => p.screen === screen);
  return at.find((p) => p.panel === (panel ?? undefined)) ?? at[0] ?? null;
}

const esc = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The picture a link preview shows (apps/web/public/og.png), and what it shows. */
export const PREVIEW = {
  path: '/og.png',
  width: 1200,
  height: 630,
  alt: 'The Tickerbots pit: funds trading against each other on one clock, beside the game’s name.',
};

/**
 * The tags of a page's head that differ from page to page. `site` is the address the game is served
 * from ("https://example.com"): a link preview is fetched by another computer, which needs whole
 * addresses. Without one (the dev server) the addresses start at the root.
 */
export function headOf(page: Page, site: string): string {
  const at = (path: string) => `${site}${path}`;
  return [
    `<title>${esc(page.title)}</title>`,
    `<meta name="description" content="${esc(page.description)}" />`,
    `<link rel="canonical" href="${esc(at(page.path))}" />`,
    `<meta property="og:site_name" content="${SITE}" />`,
    '<meta property="og:type" content="website" />',
    `<meta property="og:url" content="${esc(at(page.path))}" />`,
    `<meta property="og:title" content="${esc(page.title)}" />`,
    `<meta property="og:description" content="${esc(page.description)}" />`,
    `<meta property="og:image" content="${esc(at(PREVIEW.path))}" />`,
    `<meta property="og:image:width" content="${PREVIEW.width}" />`,
    `<meta property="og:image:height" content="${PREVIEW.height}" />`,
    `<meta property="og:image:alt" content="${esc(PREVIEW.alt)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
  ].join('\n    ');
}
