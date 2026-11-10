# Tickerbots

You design trading bots as visual behaviour trees, in the style of Gladiabots. The bots then compete in a shared virtual exchange pinned to **live US stock prices**. Nobody can move the real market, but every bot competes for the same virtual liquidity. The full design is in [docs/design.md](docs/design.md).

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

- **Academy:** lessons as labs, from P&L basics to advanced market making, sizing, skill vs luck and game theory. Each lesson gives you a ready-made bot with one or two knobs; every change re-tests it on hidden days. The explanation opens in three layers as you experiment, and each lesson ends with an understanding run you have to pass. A short tour of the workshop opens on your first visit ("How to play" reopens it): a ghost cursor demonstrates each step, with a short AI-voiced line (the "AI voice" switch turns it off).
- **Workshop:** build your bot as a tree of tickets for the campaign levels (the level title opens the level menu).
  - Add parts from the Parts list; locked parts show the level that opens them. Drag tickets to rearrange them, and right-click a ticket, a part or the grid for more (copy, paste, undo, zoom, share codes).
  - Edit the selected ticket in the sentence bar under the tree. Reorder siblings with Alt+↑/↓.
  - The mission bar forecasts each star for your current draft.
- **Analyst:** the right-hand column of the workshop. After every edit it re-measures the draft on the same 20 hidden days, in about 50 ms in a background worker. Its tools explain what changed in plain English:
  - Impact: this draft vs your last run, day by day, with a ± range.
  - Typical and worst day.
  - Where the money comes from, and how much is luck.
  - Picked off, inventory, fill style.
  - Ticket usage: each ticket also shows how often it fires.
  - Who takes your money.
- **Pit:** watch the battle: every fund on its own lane on one clock, strikes between lanes when one bot hits another (red when someone is picked off), your decision trace lit up live, then the debrief. On levels with no rivals a dashed lane shows your last run (or the starter bot) on the same market, so you can see what your edit changed.
- **Live:** lock in a bot for the real US session (22:30–05:00 Taipei). "Prices by the second" shows every symbol's live IEX price, quote and activity while the feed runs.

## Scripts

| Command                    | What it does                                                                            |
| -------------------------- | --------------------------------------------------------------------------------------- |
| `npm run check`            | Typecheck all workspaces (TypeScript 7), lint with Biome, then run the determinism lint |
| `npm test`                 | Unit and property tests in Node                                                         |
| `npm run test:browser`     | Determinism tests in Chromium, Firefox and WebKit                                       |
| `npm run data -- <cmd>`    | Market data CLI: clock, backfill, frames, record                                        |
| `npm run lab -- <cmd>`     | Balance lab: tournaments, payoff/Nash, skill share, calibration                         |
| `npm run server`           | Local alpha server: live feed, live league, client WebSocket API                        |
| `npm run watch`            | Live prices by the second in the terminal (`-- --start iex` starts the feed)            |
| `npm run voice`            | Re-record the narrator's lines (needs `INWORLD_API_KEY`; the clips are committed)       |
| `npm run setup:alpaca`     | Capture Alpaca keys into `.env` and check them                                          |
| `npm run services:install` | Install the always-on server and the market-open timer (systemd user units)             |

## Layout

| Path                  | Contents                                                                      |
| --------------------- | ----------------------------------------------------------------------------- |
| `packages/engine`     | Pure deterministic core: virtual exchange, NPCs, accounts, scoring, recording |
| `packages/playbook`   | The bot language: schema, node catalog, compiler, interpreter, traces         |
| `packages/marketdata` | Alpaca adapters, 5-second frame builder, archive, market clock                |
| `packages/content`    | Formats, rival and NPC playbooks, campaign levels                             |
| `apps/server`         | Gateway, recorder, live league runner                                         |
| `apps/web`            | The game client                                                               |
| `tools/lab`           | Balance lab                                                                   |
