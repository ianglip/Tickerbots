# AGENTS.md

Instructions for any coding agent working in this repository.

## Finishing a task

Every finished task ends with a commit and a push. Do not ask first.

1. Run the checks below and fix what they find.
2. Commit everything the task changed, with a message that says what changed and why.
3. Push to the branch you are on.
4. Say in the closing message what was committed and pushed. If a check fails and you cannot fix it, say
   so there, and do not push code that breaks `npm run check` or `npm test`.

Work on the current branch. Never create or propose a new branch unless one is named in the request.

Commit as `ianglip <143299156+ianglip@users.noreply.github.com>`:

```bash
git -c user.name=ianglip -c user.email=143299156+ianglip@users.noreply.github.com commit
```

## Checks

Run from the repository root.

- `npm run format` applies Biome's formatting and safe fixes.
- `npm run check` runs the typecheck in every workspace, Biome, and the determinism lint.
- `npm test` runs the unit tests.
- `npm run e2e` runs the Playwright tests of the web client, eight at a time (`E2E_WORKERS` sets how
  many). It uses a dev server already open on port 5317; `TB_WEB_PORT=5327 npm run e2e` starts one of its own. Run it when the web client changed. `apps/web/e2e/ladderkit.ts` runs the real competitive
  service on a database in memory for them.
- `npm run voice` records narrator lines that changed. Run it after editing `apps/web/src/voice/lines.ts`,
  a lab, or the words of a step of a lesson or of a level's hints (its `title` and `body`): `npm test`
  fails while a line has no up-to-date recording. The narrator reads a step as it is written, with only
  its signs said aloud (`apps/web/src/voice/speak.ts`: "P&L" is "P and L"). A sign the voice reads
  wrongly gets a rule there; a step gives a line of its own (`say`) only when its words cannot be read
  as they stand, and `npm test` holds that line to the step's words. The key is the repository's
  `INWORLD_API_KEY` Actions secret: without it in `.env`, push and run the Record narration workflow
  (`gh workflow run voice.yml --ref <branch>`), which records on GitHub's runner and commits the clips
  back to the branch. Pull before going on.
- `npm run marks` plays every lesson and every level's hints in a browser and writes the fund each step
  begins with to `apps/web/src/guide/marks.json`. Run it after changing what their steps build (a step
  added, removed or moved, another starting fund, a ghost move that builds something else):
  `npm run e2e` fails while one no longer builds what its marks say.
- `npm run house` writes the house bots' funds, the fund each level's lesson ends with, to
  `packages/ladder/src/house.json`. `npm run marks` runs it too; run it alone after choosing another
  lesson for a level in `scripts/house.ts`. `npm test` fails while the file is behind the marks.
- `npm run brand` draws the icons and the link-preview picture (`og.png`) into `apps/web/public` from the
  logo, `favicon.svg`, and the main menu's pit held still. Run it after changing the logo, that pit or the
  game's name, and commit the files: `npm test` fails while one is missing or the wrong size.
- `npm run dev:alpha` builds the hosted game and serves it with the alpha's Worker at
  http://127.0.0.1:8788, competitive play included. `npm run deploy:alpha -- --dry-run` checks, tests and
  builds the last commit as the alpha without uploading it. Deploying is for the owner to ask for.
- `npm run lab -- news` measures the house fund and writes its report under the git-ignored `data/lab/`.
  Run it after changing the news desk, its models, the practice news or the Newsroom fund.
- `node scripts/licences.ts` writes the licence notices of the fonts and packages a build carries to
  `apps/web/public/licences.txt`, from the list in `apps/web/src/ui/credits.ts`. Run it after a dependency
  of the web client is added, removed or updated, and credit a new one in credits.ts: `npm test` fails
  while the file is behind or a dependency has no credit.
- `.github/workflows/ci.yml` runs `npm run check`, `npm test` and `npm run e2e` on GitHub for every push
  and pull request, on a clean checkout with no `.env` and no `data/`: nothing a check or a test needs may
  come from either. On a runner (`CI` is set) a browser test gets 180 seconds in place of 60 and two more
  tries (`playwright.config.ts`). A commit that the Record narration workflow pushes starts no run: start
  one with `gh workflow run ci.yml --ref <branch>`. `npm run deploy:alpha` does not run the browser tests,
  and says so.

## Rules that always hold

- **No real orders, ever.** The market-data client only makes GET requests to an allowlist of data
  endpoints. Do not add brokerage endpoints.
- **Secrets stay out of the repository and out of output.** Keys live in the git-ignored `.env` and in
  GitHub Actions secrets. Never print `.env`, never put a key in browser code, a commit or a log. A
  player's own model key is sealed in the server's vault under `data/vault/`; no route returns it, and
  the browser is only ever told its last four characters.
- **Vendor market data never leaves this machine.** `data/` is git-ignored; keep it that way. There is one
  exception, and the player chooses it: a news desk reader set to a language model sends the text of the
  news items it reads to that model's provider. Prices are never sent anywhere.
- **Model calls go through the server's allowlist.** A language-model reader reaches only the provider
  hosts listed in `apps/server/src/ai/providers.ts`, each checked by `assertAllowedAiRequest` before any
  network call. There is no custom base URL. The routes that spend money or hold keys answer only pages
  served from this machine.
- **The engine is deterministic.** `packages/engine`, `packages/playbook` and `packages/desk` use safe
  integers only; `npm run detlint` enforces it. No model runs inside a match: a desk's readings are worked
  out beforehand and handed to the engine as data, so the same match always plays the same way.
- **The competitive service trusts nothing a browser sends.** A fund is parsed and held to its arena's
  rules before it is kept (`checkFund` in `packages/ladder/src/rules.ts`), and the service plays every
  ranked match itself: no route takes a score or a rating. It keeps hashes of sign-in codes and sessions,
  and no passwords, email addresses or network addresses: the limits by address count under a hash of the
  address and a secret kept in the service's own database (`fromOf` in service.ts), which no route sends.
  A player can withdraw a bot (`/withdraw`) and delete their callsign with everything under it
  (`/delete`); a match they played stays in the other player's list as a match against "a withdrawn
  bot", with nothing that ties it to them. House bots are marked as the house's on every table.
- **The hosted build leaves the game server out.** With `VITE_HOSTED=1` (`apps/web/src/hosted.ts`) the
  page calls nothing but its own files and `/api/ladder`: no live prices, no language models, no keys.
  Its headers (`apps/web/public/_headers`) forbid eval and other origins, so do not add either.
- **Say what the practice days are.** On practice days a story starts to move the price a few ticks after
  it is published, by construction. Any number that shows a news bot's profit says so beside it. On the
  coin levels the funding rate follows the day's script and a wave of forced closes gives back about half
  its move, by construction too: any number that shows money from funding or from a wave's rebound says
  so beside it (`practiceWords` in arena/panels.tsx, `COIN_PRACTICE` in analyst/tools.ts).

## The web client

- The player may know nothing about markets. Text is plain English, in sentence case, and literal: say
  what a thing is and does, without figures of speech ("the spread eats it alive", "a storm").
- Every market word has an entry in `apps/web/src/analyst/glossary.ts`. Running text goes through
  `<Explain>` (`apps/web/src/ui/Explain.tsx`), which turns those words into ones the player can point at
  for a definition. A new word needs a glossary entry and a pattern in `apps/web/src/analyst/terms.ts`.
  A word with an everyday sense as well (to tick a box, a share code, to take a profit) gets its card
  only in the market's sense: the everyday phrasings are listed as `PLAIN` in terms.ts. Add the phrase
  there when a new text uses such a word the other way, and a line to `apps/web/test/terms.test.ts`.
- Colours, type and spacing come from the tokens at the top of `apps/web/src/styles/base.css`.
- Every `<select>` is styled once, on the element, under Lists in base.css: the closed field with the
  game's chevron, and the open list (`appearance: base-select`) framed like the cards. `ui/lists.ts`
  keeps each one as wide as its widest choice, as a browser's own list is. A new list needs no styles
  of its own beyond a `max-width`; do not give one a native look back. Whatever else pops up over
  the game (a menu, a card, a list of steps) takes the class `pop` for its frame.
- A screen does not carry standing instructions that a lesson already teaches (how the board is read,
  how a part is added, what a right-click does). Put such words in a card behind a small i, or leave
  them to the lesson.
- The ticket editor holds the selected ticket's settings and nothing else. Moving, muting, copying and
  deleting a ticket are in its menu (`ticketMenu` in Workshop.tsx); a lesson step that asks for one
  rings the ticket, then the menu's entry, with a ghost `menu` move.
- It is a desktop game. Do not spend work on phone layouts.
- There are two campaigns: ten stock levels (L1 to L10) and six coin levels (C1 to C6, "crypto mode",
  `packages/content/src/crypto.ts`). `prefs.campaign` is the one the game is on, switched in the main
  menu's Campaign list and over Competitive's arenas. `LEVELS` holds both: number, list and step through a
  level with `levelNumber`, `levelName`, `levelsOf`, `nextLevel` and `previousLevel` from @tb/content,
  never with `LEVELS.indexOf` or `id.slice(1)`. A coin level never shuts (no bell, no wind-down), charges
  a share of a trade's value, and offers Spot and Perpetual; a perpetual has a leverage setting and a
  margin mode of the bot's own (`Setup.dials` in the store). The engine counts lots so that every coin
  trades at a price like a stock's; a player never reads "lot": prices are a coin's, sizes are coins and a
  ticket's distances are price steps, all through `apps/web/src/ui/market.ts`. `describe`, `ticketInfo`,
  `settingInfo`, `partInfo`, the analyst's tools and the pit take the level's coin, and without it say a
  stock level's words unchanged. On a coin level the pit reads `run.coin` (funding, payments, forced
  closes, and each bot's room before a forced close).
- From chapter 2 a level is played with a fund: a playbook and a trade type for each bot, and a news desk
  (a `Loadout`, in `packages/content/src/campaign.ts`). Anything that runs or measures a level takes the
  whole fund, not one playbook.
- Hands-on teaching is a set of walks, one file each in `apps/web/src/guide/walks/`, played on the real
  screens under the coach's strip (`apps/web/src/guide/Coach.tsx`). Each has a kind (`Walk.kind`): the
  four `tutorial` lessons of level 1, listed under Tutorial on the main menu; a `tour` of one screen,
  offered on that screen; and the `hints` of a campaign level, off until the player switches Hints on:
  from the second level of the stock campaign, and on every level of the crypto campaign, which has no
  tutorial of its own (C1 to C6, `guide/coinkit.ts` holds their helpers). A step that asks for something is judged on the game's state, never on how the
  player got there, and "Show me" does it on the real controls. `npm run e2e` plays every lesson and
  every level's hints from the first step to the last; keep it passing when a screen one of them uses
  changes.
- Hints (`apps/web/src/guide/hints.ts`) are one setting for the whole campaign, `prefs.levelHints`, off
  by default: the Hints switch in a level's workshop and the row in the options are the same switch. On,
  every level from the second shows its walk of kind `hints` on the coach's strip, in its workshop and
  its own pit. What is kept by level (`hintsAt` in the store) is only where the player is there: the
  step, whether they have started, whether the strip is put away there, and a fund of theirs the hints
  replaced.
- Hints lock nothing, dim nothing and hold nothing, and a `scene` step is an ordinary strip step in
  them. They are read on the player's own fund for that level, with the workshop's slot limit and stars
  as in any run. They put a fund on a level only when the player asks. First the whole fund there is
  kept (`hintsAt[level].mine`) and each bot saved as a version, and "Put my fund back" on the strip and
  in the Board menu restores it. Never replace a player's fund any other way. In the pit a hint sets its
  step's `pit` scene when the player arrives at the step and never holds it.
  `apps/web/e2e/hints.spec.ts` holds this: keep it passing.
- The Academy (`apps/web/src/academy/`) is the library of labs. It lists no lessons. Its sixth chapter, Coin
  markets (`academy/coinLabs.ts`), runs on the crypto campaign's levels. Every tier of a lab that cites a
  funding or rebound number carries the practice-day sentence (`FUNDING_DAYS`, `WAVE_DAYS`), and
  academy.test.ts holds it there.
- While a step of a lesson or a tour is open the rest of the game is locked (`apps/web/src/guide/lock.ts`): only the control
  the step rings answers the player, besides the tools that cannot change where a lesson is going
  (`TOOLS` in lock.ts: the pit's transport, the board's zoom and view, the analyst's cards). What is
  locked is dimmed: `apps/web/src/guide/dim.ts` marks what is bright, and `styles/coach.css` dims the
  rest. A control the step's words offer besides the ringed one goes in the step's `also`; something its
  words only ask the player to read goes in `read`. A new free tool goes in `TOOLS`, and a new panel in
  the list of panels in coach.css. `npm run e2e` fails when a step's ghost uses a control its lock keeps
  from the player, or when a locked control is not dimmed or a bright one is, and
  `apps/web/e2e/stray.spec.ts` presses everything else at every step: keep them passing.
- What a lesson's step lets through cannot be done in the wrong place or with the wrong setting. A step
  that carries a ticket says where it lands with its ghost's `drag` move, and the workshop asks
  `apps/web/src/guide/gate.ts` before anything lands: anywhere else the ticket goes back, and a clicked
  part is not added. A list the step asks for a choice from offers only the choices its ghost makes
  (`narrow` in dim.ts), and a key its ghost presses on a ticket answers only while that ticket is the
  selected one (`KeyPass` in lock.ts). So a new step that carries, chooses or presses a key needs no
  lock of its own: write the ghost's move, and the player is held to the same.
- Going back never holds the player. `walk.far` (the store) is the furthest step the fund in hand has
  been taken to: Next answers on any step before it, and a step found done on the way back answers on
  everything its ghost uses, so a setting made there can be put right. A step opened from the list of
  steps starts from its mark and is the furthest again. "Start this step again" is offered as soon as
  the fund has changed under an open step: at the furthest step it puts the mark back, on a step the
  player came back to it puts back what they found. `apps/web/e2e/mend.spec.ts` holds this and the
  bullet above: keep it passing.
- A step in the pit says what it wants of the session with `pit` (`PitScene` in `guide/types.ts`): the
  clock held, running or left alone, the tick to begin at, and the results kept away, left to the bell,
  or held open. Said nothing, the session is held and the results kept away, so a session never runs out
  under a step that is about something else. The transport is the player's at every step, so every pit
  step must still make sense after the session has been run to the bell. The strip's
  list of steps and lessons (`apps/web/src/guide/LessonMap.tsx`) is never locked.
- Competitive play (`apps/web/src/screens/Competitive.tsx`) talks to its service only through
  `apps/web/src/ladder/api.ts`. The session is the service's cookie; a sign-in code is shown once and
  never stored. A day of a ranked match in the pit (`ranked` in the store) earns no stars and never
  changes campaign progress. In text a player reads it is never "the ladder", which is the price ladder:
  say Competitive, arena, table, rating, ranked match. The pit's depth ladder owns the class names
  `.ladder` and `.ladder-head`, so `styles/ladder.css` writes those two with their elements. The account
  panel's "What this keeps" card (`KEEPS` in Competitive.tsx) is the game's privacy note: when the
  service keeps something new or stops keeping something, change the card in the same commit.
  Withdrawing a bot and deleting a callsign each ask first and say that it cannot be undone.
- The pit behind the main menu (`apps/web/src/ui/Backdrop.tsx`) plays real sessions from the simulation
  worker: each level's lesson fund on practice days 80,000 to 89,999, chosen by
  `apps/web/src/ui/pitShow.ts`, under made-up callsigns. It is a picture: keep it inert, hidden from
  screen readers and out of the pointer's way. A `RunView` with `owner` set is somebody else's session:
  the pit's panels then name the fund in focus instead of calling it "You". It plays the levels of
  `prefs.campaign` that have a house fund (`showLevels` in ui/pitShow.ts).
- Every screen is a page with an address, a title and a description of its own, listed in
  `apps/web/src/pages.ts`; a new screen needs a page there, and `npm test` holds the titles and
  descriptions to be unique and to fit a search result. `apps/web/src/route.ts` keeps the address bar and
  the tab's title on the screen the game shows, and moves the game when the browser goes Back or Forward.
  An address names a screen and nothing else: what the screen shows stays the game's own state. A list
  opening beside the main menu and a lesson moving between its screens are not visits of their own, so
  Back leaves the menu, or puts the lesson down, in one press. `scripts/site-pages.ts`, a Vite plugin,
  answers each address with that page's tags already in the file, and any other address with `404.html`
  and the status 404, as the host does for a build. `404.html` is a plain file with no script: it takes
  the main menu's styles and its list of pages from `pages.ts`. `apps/web/e2e/pages.spec.ts` holds all of
  this: keep it passing.
- The main menu says what to do next above its entries, as buttons that say what a press does (`offers`
  in `apps/web/src/screens/Home.tsx`). While the tutorial is neither finished nor skipped and the player
  is still on its level there is one gold button, the lesson to take, in words that name the tutorial.
  After that there are two, one above the other: a campaign goal on the gold plate (the level last played
  while it has a star to earn, else the first open level of its campaign that has, with the next star in
  the star's own words) and a Competitive build as a gold outline. The first is selected when the menu
  opens and both sit above the fold in a small laptop window; keep it so when the menu's column changes.
  The tutorial is optional: Skip is a button of its own in the Tutorial entry's row, never a button inside
  a button, and sets `tutorialSkipped` in the saved game. Tutorial and Campaign are entries whatever the
  progress, and nothing opens by itself on a first visit. `apps/web/e2e/menu.spec.ts` holds this: keep it
  passing.
- Every screen is a `<main>` with one `h1`, hidden from sight where the screen has no room for one. When
  the screen changes, App.tsx puts the focus on the new screen's heading (`apps/web/src/ui/focus.ts`),
  unless the screen placed it itself, a dialog is open or a lesson is being played. "Skip to the game" is
  the first stop for Tab and is one of the lock's free tools. `apps/web/e2e/reader.spec.ts` holds this.
- A saved game is read through `apps/web/src/save/read.ts`, which checks every part before the game takes
  it: a part that does not parse is left out and said, and only a save that is no saved game, or that a
  newer copy wrote, is refused whole. A new field of the saved game needs its check in `readSave` and its
  name in `READ_FIELDS` (`npm test` fails until it has both, unless it is a plain switch); a change of
  shape raises `SAVE_VERSION` and adds a step to `MIGRATIONS`. Nothing a player made is thrown away
  unseen: put it aside first (`putAside` in `save/keep.ts`). The keeper in `save/keep.ts` writes the game,
  never fails quietly and never writes over a newer game from another tab (`apps/web/e2e/save.spec.ts`).
- Whatever calls the simulation worker catches its failure and ends in a sentence and a way to try again
  (`simFailure` in `apps/web/src/sim/client.ts`; `apps/web/e2e/worker.spec.ts`). A throw while drawing
  ends at the crash screen (`apps/web/src/ui/Crash.tsx`); on the dev server `window.tickerbots.crash()`
  makes the game throw, for `apps/web/e2e/crash.spec.ts`. `index.html` carries the words shown before the
  game loads and with scripts off, and no script of its own.
- Everything a player can set is listed in `apps/web/src/guide/coverage.ts`, and a walk of some kind
  teaches each entry. A new control needs an entry there and a step in a walk: `npm test` fails until it
  has both.
