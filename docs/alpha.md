# The private alpha

The alpha is the game as a website, for a few invited testers. It needs no server of its own. A Cloudflare
Worker serves the built web client as static files and answers the one thing a browser cannot do alone,
competitive play. Each tester's browser runs the game, and Cloudflare Access lets in only the email
addresses on its list.

## What testers get

The whole single-player game: every campaign level on its practice market, the workshop and the analyst,
the pit, the Academy's labs, and the hands-on lessons. Saves stay in each tester's browser (IndexedDB), so
another browser or computer starts afresh, and clearing the site's data wipes them. The top bar says
"Private alpha", and its card says this.

Competitive play: a tester joins with a callsign, enters a bot in an arena and plays ranked matches against
other testers' bots (see below).

What needs the game server on your own computer is left out (`apps/web/src/hosted.ts`):

- **Live sessions on real prices.** They use the market-data vendor's prices, and vendor data never leaves
  this computer. That screen is gone from the top bar and the main menu, and so is its lesson.
- **Language-model readers and AI keys.** Models are reached through the server's allowlist, and the house
  key is spent there. The news desk offers every other model, Options has no AI keys group, and the
  lesson about language models is left out.

The page makes no network calls besides its own files and `/api/ladder`. Its headers
(`apps/web/public/_headers`) forbid anything else, framing, and indexing by search engines.

## Addresses, and what a link shows

Every screen has an address of its own (`/campaign`, `/workshop`, `/academy`, `/competitive` and so on,
listed in `apps/web/src/pages.ts`), so a tester can reload, use the browser's Back and Forward, and send
somebody a link to a screen. Each address is answered with a file that already holds that page's title and
description. Any other address gets the game's "page not found" page with the status 404, and an unknown
path under `/api` gets a short JSON answer from the Worker.

A link to the game can show a preview: the page's title and description and one picture,
`apps/web/public/og.png` (1200 by 630, the main menu's pit beside the game's name). A preview is fetched by
the chat program's own computers, which need whole addresses, so `npm run build:alpha` is told where the
alpha lives: `TB_SITE_URL`, set in that script in `package.json`. Change it there when the address
changes. While Cloudflare Access is on, those computers are shown its sign-in page like anyone else who is
not on the list, so a link to the alpha shows no preview. The tags are there for the day the game is
public.

`npm run brand` draws the icons and the preview picture afresh; the files are committed.

## Competitive play

Rules are in `packages/ladder/src/rules.ts`, and the game's page and the service both run that file.

- **Arenas.** Every campaign level's pit is an arena with a table of its own. A player enters the fund they
  built for that level. It must pass the level's own check with the level's own slot limit (the workshop
  allows 100 tickets in free play; a ranked bot is a small one), and no reader may use a language model:
  a model's answers cannot be replayed.
- **A match.** The service seats both funds in the arena's pit with its house traders, on three practice
  days that no other part of the game plays, each day twice so that either fund sits first once. The
  higher score over the six runs wins. The service plays every match itself: a browser never reports a
  score.
- **Ratings.** Elo, from 1,200, at most 32 points a match. Both ratings move, the challenger's and the
  bot's they met. A new bot takes over its player's rating and record in that arena.
- **Who you meet.** Another player's bot within 300 points when there is one, else a house bot, and never
  the same bot twice running when there is anyone else.
- **House bots.** Each arena starts with four: the level's starter fund, the fund its lesson ends with
  (`packages/ladder/src/house.json`, from the lessons' marks), and two of that with its numbers nudged.
  Their callsigns are made up (`packages/ladder/src/names.ts`), every table marks them "House bot", and no
  player may take their names.
- **Signing in.** A callsign, and a sign-in code the service makes and shows once. The browser keeps a
  session cookie (HttpOnly, SameSite=Strict, 180 days). The service keeps hashes of the code and the
  session, no passwords and no email addresses. A new code retires the old one and signs other browsers
  out.
- **Limits.** Six new callsigns from one address a day; a match every two seconds and 400 a day for a
  player; 30 wrong sign-in codes from one address a day.

The service is `handleLadder` in `packages/ladder/src/service.ts`: web Request in, web Response out, over
SQLite. The Worker (`apps/alpha/src/worker.ts`) runs it inside one Durable Object, whose own SQLite
database holds everything, so requests are handled one after another. `npm test` runs the same function on
Node's SQLite.

What a tester can see of another's bot: a match's answer carries both funds, because the tester's own
browser replays the days they watch. The game never shows the other bot's tickets, but a tester who opens
the browser's developer tools can read them. Closing that means recording the run on the service and
sending the recording instead.

## Putting it online

Once, on this computer:

1. `npx wrangler login`. It opens Cloudflare in the browser; sign in and allow Wrangler.
2. `npm run deploy:alpha`. It builds the last commit in a fresh worktree, so edits that are not committed
   never reach the testers. It runs `npm run check` and `npm test` there, then uploads the Worker
   `tickerbots-alpha` with the game's files. The address it prints ends in `workers.dev`.
3. Straight away, in the Cloudflare dashboard: Workers & Pages, `tickerbots-alpha`, Settings, Domains &
   Routes. Next to `workers.dev`, choose **Enable Cloudflare Access**, then **Manage Cloudflare Access**,
   and put the testers' email addresses in its policy. Until then the address is public, though unlisted
   and kept out of search engines.

A tester opens the address, types their email, and gets a one-time code by email. Nothing to install, no
password. Inside, the callsign they choose is their name on the tables.

After that, `npm run deploy:alpha` puts the newest commit online. `npm run deploy:alpha -- --dry-run` does
everything but the upload. A deploy keeps the tables: the Durable Object's database stays, and the house
bots take their funds from the new version and keep their ratings.

To try the whole thing on this computer first: `npm run dev:alpha` builds the alpha and serves it with the
Worker at http://127.0.0.1:8788, with a database of its own under `.wrangler/`. The local game
(`npm run dev -w @tb/web`) reaches that service too while it runs.

## Cost

Nothing at this size. Requests for a Worker's static files are free and unlimited. The service's requests
count against the free plan's 100,000 a day, and a Durable Object with SQLite storage is on the free plan.
Cloudflare Access is free for up to 50 users. If a match is ever refused for running too long, the Worker
has outgrown the free plan's processing limit, and the paid plan (5 USD a month) lifts it.

## Later

- **Language models for testers:** a Worker route in front of the providers, with the house key as a
  Worker secret, the same allowlist, and a daily allowance per tester (Access tells the Worker who is
  asking). It spends real money, so it waits for a decision.
- **Saves that follow a tester:** keep a tester's bots with their callsign.
- **Hidden bots:** record match runs on the service, so a browser never receives another player's fund.
- **Seasons:** reset or decay ratings on a schedule, and keep each season's final table.
