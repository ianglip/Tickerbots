# Tickerbots

You design trading bots as visual behaviour trees, in the style of Gladiabots. The bots then compete in a shared virtual exchange pinned to **live US stock prices**, or on practice coin markets in the crypto campaign. Nobody can move the real market, but every bot competes for the same virtual liquidity. The full design is in [docs/design.md](docs/design.md).

Status: private alpha, under construction. No real orders are ever placed. Market data keys are used read-only, through a GET-only, allowlisted client.

## Setup

1. Install Node ≥ 22.18. It runs the TypeScript sources directly, with no build step.
2. Install dependencies and the Playwright test browsers:

   ```bash
   npm install
   npx playwright install chromium firefox webkit
   ```
3. Add your Alpaca keys with `npm run setup:alpaca`. Click the copy buttons next to the Key and the Secret on Alpaca's dashboard (or paste them), and it writes `.env` (mode 600) and checks the keys. They must come from a paper-trading account on the free Basic data plan. `.env` and `data/` never leave this machine.
4. Optional, for unattended live sessions: `npm run services:install` installs two systemd user services.
   - An always-on server that resumes recording if it starts during market hours.
   - A 09:29 New York timer that starts each session and keeps the PC awake until the feed stops.
   - Re-run it after moving the folder or changing Node versions.
   - Undo with `systemctl --user disable --now tickerbots-open.timer tickerbots-server.service`.

## Play

```bash
npm run dev -w @tb/web
```
Then open http://localhost:5317.

- **Tutorial:** four hands-on lessons on level 1, opened from Tutorial on the main menu, which lists them with where you stopped in each. A strip under the top bar says the one thing to do next and rings the control for it; the step moves on when you have done it. While a step is open the rest of the game is locked and dimmed: only the ringed control answers, so you cannot wander off or break the bot the lesson is building, and a press anywhere else says what to press instead. "Show me" has a ghost cursor do the step on the real controls, "Start this step again" puts a step that went wrong back as it began (it is offered as soon as you have changed anything in the step), Back never holds you (Next answers on any step you have already been past, and a step you come back to can be put right), and the speaker before each step's title reads it aloud in an AI-generated voice when you click it. Between them the tutorial, the levels' hints and the two tours walk through everything you can set: tickets and their settings, every action, the board's options, trade types, the news desk, the radio, the pit, the Test arena, Competitive and the options menu.
  - Nothing opens by itself. On a first visit the main menu's gold button offers the tutorial, and Skip in the Tutorial row sets it aside for good; the lessons stay under Tutorial. A lesson is opened from that button, from Tutorial on the main menu, from level 1's workshop, or from the pit's results. The tours of the Test arena and Competitive are offered on those screens and listed under Tutorial. Options, How to play, opens the same list.
  - Pointing at things, scrolling, the cards on market words, the sound, "Leave lesson" and the tools that cannot change where a lesson is going (the pit's play, slider and speeds, the board's zoom and view, the analyst's cards) always work. In the pit the lesson holds the session's clock while a step is about something else, so a session never runs out under a step. When a lesson ends, the game is yours again.
  - A lesson put down part-way is picked up at the same step, with the bot the lesson expects there, so a slip at one step never follows you into the next.
  - A step keeps you from the slips that are hard to take back: a ticket you carry lands only where the step says, a list offers only the choice the step asks for, and a key that acts on a ticket waits until that ticket is the selected one.
  - What you build in a lesson is kept apart from your own bots. Leaving part-way keeps your place, and a finished lesson's bot becomes yours on that level if you have none there yet.
- **Hints:** from level 2, every level can show one way to play it, a step at a time, on the same strip as the tutorial. Hints are one switch for the whole campaign, off until you switch it on: Hints in any level's workshop, or "Hints on campaign levels" in the options. Nothing is locked, dimmed or covered: Back and Next always work, you can leave and come back to the same step, and what you build is your own fund, with 100 tickets a bot and stars as in any run.
  - On a level where you have already built something, the game asks once: start from the hints' fund, keep yours and read along, or not now. "Not now" leaves hints on and keeps them away on that level until you press "Show hints here".
  - Whatever the hints replace is kept whole (every bot, the trade types and the news desk), and "Put my fund back", on the strip and in the Board menu, restores it in one press.
- **Academy:** the library of labs. The front page lists 20 labs in six chapters with your progress (the sixth, Coin markets, is on the crypto campaign's levels: leverage, funding and waves of forced closes), and under each chapter the campaign levels where the same ideas are played with hints. A lab is an experiment, from P&L basics to advanced market making, sizing, skill vs luck and game theory: a ready-made bot with one or two knobs, re-tested on hidden days every time you move one. The explanation opens in three layers as you experiment, and each lab ends with an understanding run you have to pass. Nothing is locked.
- **Workshop:** build your bot as a tree of tickets for the campaign levels (the level title opens the level menu). From level 6 you run a fund: a tab for each bot, a trade type for each (cash only, margin, futures), and a news desk.
  - **News desk:** up to four readers. Each watches a source (the news wire, company filings, social chatter), tidies it with word filters and a drop-repeats window, reads every item with a model (any news, a word counter, a report reader, the house classifier or a language model), and writes a score to one of four signals that bots check like any other reading. The day's news is shown through the desk as you change it.
  - **Language models:** a reader can use a language model at OpenAI, Anthropic, Google, xAI, Mistral, Together, DeepSeek or OpenRouter, on the free house key (from `.env`, with a daily allowance) or on your own key (Options, AI keys). The game server holds the keys and makes the calls; start it with `npm run server`. Only the text of the news items a reader is shown is sent to the provider.
  - **Radio:** bots in one fund say a number on one of four channels, and teammates hear it a tick later.
  - Add parts from the Parts list; locked parts show the level that opens them. Drag tickets to rearrange them: dropped on or below an action, a ticket goes next after it in the same branch, and dropped far from every slot it is left loose on the board, where the bot does not read it. Right-click a ticket, a part or the grid for more (copy, paste, undo, zoom, share codes). The Board menu also saves and loads versions of a bot and starts over from the starter or an empty board. In the workshop each bot may have up to 100 tickets; a lesson of the tutorial keeps its level's own small limit, and hints do not.
  - A ticket can carry a note, be muted (the bot reads past it and everything under it) or be folded shut with what is under it. "Mute the others beside it" leaves one rule running alone. A branch can be saved as a part of your own and used on any level that has its pieces. Selecting Start names the bot. The Board menu also folds or unfolds every branch, unmutes every ticket, and goes back to the starter or to your last run.
  - Edit the selected ticket in the sentence bar under the tree. Moving, muting, copying and deleting a ticket are in its menu (right-click it); with a ticket selected, Alt and an arrow moves it and Delete removes it. An order's size is a percentage of your position cap, or a plain number of shares ("size in").
  - Point at a ticket, at any of its settings or at a choice in a list for a card that says what it means, with sizes worked out in shares for the level.
  - The mission bar forecasts each star for your current draft.
- **Analyst:** the right-hand column of the workshop. After every edit it re-measures the draft on the same 20 hidden days, in about 50 ms in a background worker. Its tools explain what changed in plain English:
  - Impact: this draft vs your last run, day by day, with a ± range.
  - Typical and worst day.
  - Where the money comes from, and how much is luck.
  - Picked off, inventory, fill style.
  - Ticket usage: each ticket also shows how often it fires.
  - Who takes your money.
- **Pit:** watch the battle: every fund on its own lane on one clock, strikes between lanes when one bot hits another (red when someone is picked off), your decision trace lit up live, then the debrief. On levels with no rivals a dashed lane shows your last run (or the starter bot) on the same market, so you can see what your edit changed.
- **Crypto campaign:** six coin levels in two chapters, switched to from the main menu's Campaign list (Stocks | Crypto). A coin market never shuts, so nothing closes a trade for you, and taking costs 0.03% of the trade. A bot trades Spot (the coin itself, long only) or a Perpetual (a contract on the price, long or short, with a leverage setting from 1× to 50× and isolated or cross margin). Perpetual holders pay or are paid funding every 60 ticks, a position whose margin runs out is closed by force, and waves of forced closes move the price. Bots get three new readings (Funding rate, Time to funding, Forced closes) and a reduce-only Post. The pit shows the funding rate, each payment, the room before a forced close and the waves; the analyst has a Funding card. Practice days only: on them the funding rate follows the day's script and a wave gives back about half its move, which a real market does not promise. The levels: Never Closes, Leverage, Funding, Cash and Carry, Cascade and The Exchange.
- **Competitive:** ranked play, on the main menu. Every campaign level's pit is an arena, the coin levels' too (a Stocks | Crypto switch over the list): join with a callsign, enter the fund you built for that level, and play ranked matches against other players' bots and the house bots. A match seats both funds in the same pit on three practice days, each run twice with either fund seated first; the higher score wins, and both ratings move by Elo from 1,200, by up to 32 a match. Any day of a match can be watched in the pit. The service that keeps the tables runs with the private alpha; `npm run dev:alpha` runs it on this computer, and the local game reaches it at port 8788 (`TB_LADDER_PORT`). On the same screen you can withdraw a bot from an arena and delete your callsign with everything kept under it. "What this keeps" lists what the service holds: a callsign, the bots you enter with their ratings and matches, and hashes of the sign-in code and of the session cookie. No email address, no password, no network address.
- **Main menu:** its entries are Tutorial, Campaign, Competitive, Academy, Test arena and Options. Above them it says what to do next, and the menu opens with the first of those selected, so Enter plays. While the tutorial is unfinished and not skipped that is one gold button, the lesson to take. After that it is two: a campaign goal (the level last played while it has a star to earn, with the next star as its note) and a Competitive build. Skip, in the Tutorial row, skips the tutorial; Tutorial and Campaign are always on the menu. Real practice sessions of the campaign the game is on play behind the menu at 180 times real time: the bot each level's lesson ends with, against the level's house traders and sometimes a second built bot, with the final standings at the end of each session. Options, Main menu pit, holds it still or turns it off.
- **Options:** sound, display, the board, AI keys (local game only), Hints, "Your saved game" (save a copy to a file, load one back, reset progress), Credits (with the licence notices, `/licences.txt`) and the version of the game (the commit and its day). If the game ever fails while drawing, a crash screen offers to reload, to save a copy of the game to a file, or to start again.
- **Addresses:** every screen has an address of its own: `/` is the main menu, then `/tutorial`, `/campaign`, `/competitive`, `/academy`, `/workshop`, `/pit` and `/test-arena`. The address bar and the tab's title follow the screen, so a reload stays where you are and the browser's Back and Forward move between the screens you visited. Back puts a lesson down, as "Leave lesson" does. An address names a screen and nothing more: the workshop opens on the level in play, and the pit's address opens the workshop until a session has been run. Any other address shows a "page not found" page with the way back to the menu.
- **Test arena:** lock in a bot for the real US session (22:30–05:00 Taipei). "Prices by the second" shows every symbol's live IEX price, quote and activity while the feed runs.

## Private alpha

The game also runs as a website for a few invited testers: the whole single-player game, saved in each
tester's browser, and competitive play between them. Live sessions on real prices and language-model
readers are left out (they need the game server on this computer). A Cloudflare Worker serves it, and
Cloudflare Access lets in only the testers' email addresses. `npm run deploy:alpha` builds the last commit
and puts it online, and `npm run dev:alpha` runs the same thing on this computer at http://127.0.0.1:8788.
[docs/alpha.md](docs/alpha.md) has the one-time setup and the rules of ranked play.

## Scripts

| Command                    | What it does                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------------- |
| `npm run check`            | Typecheck all workspaces (TypeScript 7), lint with Biome, then run the determinism lint         |
| `npm test`                 | Unit and property tests in Node                                                                 |
| `npm run e2e`              | Playwright tests of the web client; every push runs them on GitHub (`.github/workflows/ci.yml`) |
| `npm run test:browser`     | Determinism tests in Chromium, Firefox and WebKit                                               |
| `npm run data -- <cmd>`    | Market data CLI: clock, backfill, frames, record, news (`--rate N` slows a long backfill)       |
| `npm run lab -- <cmd>`     | Balance lab: tournaments, payoff/Nash, skill share, calibration, and `news` (the house fund)    |
| `npm run server`           | Local alpha server: live feed, live league, client WebSocket API                                |
| `npm run watch`            | Live prices by the second in the terminal (`-- --start iex` starts the feed)                    |
| `npm run build:alpha`      | Build the hosted web client for the private alpha into `apps/web/dist`                          |
| `npm run dev:alpha`        | Build the alpha and serve it with its Worker on this computer, competitive play included        |
| `npm run deploy:alpha`     | Check, test, build and upload the last commit as the alpha (`-- --dry-run` uploads nothing)     |
| `npm run house`            | Rewrite the house bots' funds from the lessons' marks (`npm run marks` runs it too)             |
| `npm run brand`            | Redraw the icons and the link-preview picture from the logo and the main menu's pit             |
| `npm run voice`            | Re-record the narrator's lines (needs `INWORLD_API_KEY`, or run the voice.yml workflow)         |
| `npm run setup:alpaca`     | Capture Alpaca keys into `.env` and check them                                                  |
| `npm run services:install` | Install the always-on server and the market-open timer (systemd user units)                     |

## Layout

| Path                  | Contents                                                                       |
| --------------------- | ------------------------------------------------------------------------------ |
| `packages/engine`     | Pure deterministic core: virtual exchange, NPCs, accounts, scoring, recording  |
| `packages/playbook`   | The bot language: schema, node catalog, compiler, interpreter, traces          |
| `packages/marketdata` | Alpaca adapters, 5-second frame builder, archive, market clock                 |
| `packages/desk`       | The news desk: practice news, readers, in-house models, grading                |
| `packages/content`    | Formats, rival and NPC playbooks, campaign levels, trade types, the house fund |
| `packages/ladder`     | Competitive play: the rules of a ranked match, house bots, and the service     |
| `apps/server`         | Gateway, recorder, live league runner, language-model readers and key vault    |
| `apps/alpha`          | The private alpha's Cloudflare Worker: the game's files and competitive play   |
| `apps/web`            | The game client                                                                |
| `tools/lab`           | Balance lab                                                                    |
