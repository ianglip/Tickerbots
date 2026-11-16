# Tickerbots design

Living design document. It started as the approved plan (2026-11-09) and is expanded as milestones land.

## 1. Game design

### Pillars

1. **Program → watch → debug → outsmart.** You never click Buy; your bots act on your logic.
2. **Real prices are the weather; other bots are the opponents.**
   - Nobody moves the real market.
   - All bots fight over the same virtual liquidity, so they crowd, counter and prey on each other.
3. **Skill must beat luck.**
   - Scores carry a risk charge.
   - Ranks are relative to the field on identical prices.
   - Paired A/B tests run over many real windows.
4. **Every decision and every fill is explainable.** You can see which branch fired, the sensor values, and why the fill price was what it was.
5. **Real market microstructure _is_ the rule set:** spread, impact, adverse selection, inventory risk, crowding.

### Two loops

- **Workshop (minutes, any time):**
  1. Edit a playbook.
  2. Run it on recorded real windows at 60–1000×, or run a paired A/B suite of about 20 windows that finishes in seconds.
  3. Watch with the tree trace live.
  4. Fix, and repeat.

  The campaign, ghost duels and sandbox live here.
- **Live (daily, during US hours):**
  - US hours are 22:30–05:00 Taipei now, and 21:30–04:00 during US daylight time.
  - Lock in your fund before the opening bell; your bots trade the live session against rival funds.
  - Spectate (the default is a 2-minute-delayed "broadcast" with a director), or wake up to results.
  - An "Opening Hour" round (22:30–23:30 Taipei) gives you a live match you can watch before bed.

### Virtual exchange: one 5-second batch per pit

**Rule: the book you saw is the book you trade.** Each tick:

1. **Frame t arrives** with the reference price R(t), real volume and volatility σ.
   - The Street NPC re-centres its depth ladder on R(t).
   - Half-spread h = max(1¢, the symbol's base spread, k·σ), widened when the feed is stale.
   - Depth is proportional to an EMA of real volume; consumed depth refills over a few ticks.
2. **Bots due this tick decide** on R(t), book(t−1), the tape and the floor.
3. **Takers hit book(t−1) + Street(t), level by level.** Takers are:
   - bot `Take` orders (immediate-or-cancel);
   - uninformed retail market orders: count ∝ real volume, heavy-tailed sizes, never filling beyond R±2h;
   - scripted NPC dumps.

   Resting orders fill oldest first, with the Street last. Takers share each level by **water-filling**: smallest requests fill fully first, the rest split evenly, with a seeded tie-break. So oversizing buys nothing.
4. **Arb sweep.** Player quotes still through Street(t) are swept at their own price. Scalpers in step 3 get the first shot at them.
5. **Makers act.**
   - Cancels and replaces apply.
   - New `Post`/`Quote` orders are post-only, clamped inside the Street. New posts that cross each other clear in a mini single-price cross nearest R.
   - Everything else rests for the next batch.
   - Every quote therefore rides out one real price jump, so spreads must price volatility.
6. **Settle at R(t):** fills, fees (the rebate is always smaller than the taker fee), and the risk charge.

**Guards:**

- **Orders:**
  - Self-trades are blocked at fund level.
  - Each unit may hold at most 2 open orders per side.
  - Orders priced beyond R±4h are rejected.
  - The imbalance sensor reads only the top 2 levels.
- **Halts and stale data:**
  - A halt freezes the pit: orders are cancelled, retail stops, and the pit reopens with a single-price cross.
  - A pit also freezes after N stale seconds.
- **End of session and losses:**
  - Positions flatten at the closing R plus a fixed fee.
  - Exposure caps taper over the last 10 minutes.
  - Losses beyond a unit's capital slice hit the fund.
  - The slice has position caps only; margin and leverage come later.

### Scoring

- **Score** = fund P&L marked at R − fees − **risk charge**.
  - Risk charge = λ·Σ_ticks(β-netted exposure·σ)².
  - Hedges count, and luck from carried inventory is taxed.
- **Rank points:** sessions award rank points; seasons add up points, not dollars.
- **Every debrief splits P&L into:**
  - Spread
  - Swept
  - Impact
  - Fees
  - Weather (inventory × real move)
  - Risk charge

  So skill and luck are visible separately.
- **Anti-idling:**
  - Makers must quote both sides within 2h of R on at least 70% of ticks.
  - Open Pit has a minimum turnover.
  - Retail flow is tuned so the median fund nets above zero.

### Units, counter web, roster rules

| Class                  | Decides every           | Prey                                                                             | Predators                                                                      |
| ---------------------- | ----------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **Scalper** (slice)    | tick                    | Makers' quotes on price jumps; stale Strategist limits; repeated Executor slices | Makers who widen when volatility rises or fills turn toxic; Executors who bait |
| **Maker** (slice)      | tick                    | Retail and every taker (spread)                                                  | Scalpers on price jumps; trends                                                |
| **Executor** (later)   | 3 ticks                 | Liquidity from Makers; front-runners forced to dump into its bids                | Front-runners who detect its slices; same-side crowding                        |
| **Strategist** (later) | 6 ticks; watches 3 pits | Margin-call dumps, Panic Pam, the Whale; it β-hedges the fund                    | Makers' spread; chop                                                           |

- **Rosters:**
  - Open Pit uses a mirrored one-of-each roster with 15–40% of capital per unit.
  - Maker Cup and Block use fixed rosters.
  - This follows Gladiabots' lesson: team composition must not outweigh AI quality.
- **Floor (later):** each ticker is a pit, and units can only trade where they stand. Moving takes the class's switch time, and rivals can see it.

### NPC personalities with "tells"

NPCs are ordinary playbooks. Their parameters are jittered each session, their budgets are finite, and together they supply at most about ⅓ of the profit available. No NPC ever sees the future.

- **Lazy Larry:** a maker that re-quotes only every 4 ticks. Prey for Scalpers.
- **Quick Quinn:** a sniper. A predator of Makers.
- **Panic Pam:** dumps after a −2σ move over 6 ticks.
- **Momentum Mo (later):** buys 3 frames late.
- **The Whale (later):** a hidden time-sliced (TWAP) parent order, given away by its lot size and rhythm.

### Formats

- **Maker Cup (slice): a skill contest against the house.** Each entry fields one Maker in its own copy of the market against the house cast (Larry, Maya, Wade, Penny Pete, Quick Quinn). Players never meet; everyone faces the same prices, retail draws and house jitter, so scores compare like golf scores.
  - A **card** is 4 rounds on 4 different days, each round the mean of 4 parallel runs (run 1 is the one broadcast). A bot built for one kind of day cannot win on that day's luck.
  - Quoting obligation enforced; scored with the risk charge.
  - Live, a round is a session: the cup runs over four sessions.
- **Pit Fight (slice):** one pit. Each fund fields a Scalper and a Maker, against rival funds and NPCs.
- **Open Pit (later):** several pits, all classes, units moving across the floor.
- **Block Trade (later):** each fund gets a hidden client order to buy or sell.
  - Scored in bps vs R at each fill, plus a 60-second markout.
  - Fills must track the real-volume schedule within ±15%.
  - Whatever is left over is forced at the deadline at R±(h+3σ), plus a penalty.
  - The big skill swing is finding the hidden counterparty and crossing with it.
- **Survival (later):** leverage on. Margin calls knock units out, and each call is announced as a dump spread over several ticks.

### Playbook language v1

- **Evaluation:**
  - Explicit list order, not Gladiabots' ambiguous angle-based ordering.
  - Depth-first; the first Action reached ends evaluation. Memory actions continue.
  - No action → Hold, and resting orders stay.
  - Each unit re-evaluates on its class cadence.
- **Node kinds:**
  - `Condition`: compares a sensor with a value or with sensor×k; can be inverted.
  - `Select`: ticker set → filter → sort → first. It sets the target for its subtree.
  - `Action`.
  - `Memory`: flags and counters, per unit or per fund.
  - `Chance(p)`: seeded randomness, so mixed strategies are possible.
  - Sub-playbooks come in v1.1.
- **25 sensors:**
  - Real market: `ret(N)`, `ema_dist(N)`, `range_pos(N|open)`, `vol(N)`, `vwap_dist`, `rvol`, `mkt_ret`.
  - Book and tape: `spread`, `imbalance`, `depth_to(px)`, `tape_flow(N)`, `edge` (best quote vs R), `lot_repeat(N)`, `quote_age`.
  - Floor: `rivals_here(class)`, `alert(margin|halt|dump)`.
  - Self: `position`, `upnl`, `margin`, `open_orders`, `queue_ahead`, `markout(N)`.
  - Time and contract: `clock`, `contract_left`, `schedule_gap`.
- **9 actions:**
  - `Take` (IOC, max slippage)
  - `Post` (offset, TTL, display size)
  - `Quote` (two-sided + skew)
  - `Cancel`
  - `Close` (%, by taking or posting)
  - `Slice` (+jitter)
  - `Move`
  - `Hedge` (β via SPY)
  - `Hold`
- **Kits and budgets:**
  - Each class gets a kit of about 10 nodes.
  - Each format sets a node budget, which also drives the "elegance" star.
- **Debugger:**
  - Per-tick trace: green / red / faded nodes with sensor values.
  - Fill explainer: ladder walk, water-fill share, sweep.
  - Click a chart marker to jump to that decision.
  - **The paired A/B suite is the main feedback,** e.g. "+$41 ± 12 over 20 windows". It fixes Gladiabots' "takes 20+ games to judge an edit".
  - Version history and diff.

### Spectacle

- **Heartbeat:** each 5-second batch is a heartbeat. Orders converge, then resolve in one reveal.
- **Broadcast director:** dead time at 120×, events at 1× or bullet-time.
- **Effects:**
  - lightning through stale quotes on a price jump
  - "SNIPED" chips flying to the predator
  - margin-call sirens with circling vultures
  - Whale fins on the tape
  - undercut wars drawn as shrinking rings
- **Cent-scale ladder around R,** so 3¢ looks big.
- **Race and commentary:** P&L race bars, lead-change stingers, generated commentary.
- **Your node glows** the moment it pays.

### Campaign (curated real windows, shown at 60×)

| Level             | Window                                                       | Starts with → unlocks                          | ★ / ★★ / ★★★                                                             |
| ----------------- | ------------------------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------ |
| L1 Ring the Bell  | SPY 2025-04-09 13:00–13:40 (tariff-pause headline ~13:18 ET) | "If flat, Buy 100" → position, upnl, Close     | profit / ≤4 nodes / no hidden window loses more than $Y (needs a stop)   |
| L2 Spread Bites   | AAPL, a quiet 20 min midday                                  | churn bot → Post, Cancel, spread               | P&L ≥ 0 / ≥60% passive fills / hidden mean ≥ 0                           |
| L3 Quote Machine  | MSFT, 30 min with a volatility burst                         | quote at Street width → skew, vol, markout     | profit / inventory within ±300 / 7 of 10 hidden windows positive         |
| L4 Sniper         | TSLA 2024-08-05 open, vs Lazy Larry                          | Hold → edge, quote_age, Take                   | profit / no snipes that lose after fees / beat jittered Larrys 8 of 10   |
| L5 Don't Be Larry | NVDA 2025-01-27 open: your L3 Maker vs Quick Quinn           | your L3 playbook → Memory, Chance, rivals_here | profit / sniped ≤3 times / 7 of 10 hidden; unlocks the live Opening Hour |

- **Later chapters:**
  2. Stops & Sizing: risk, not prediction.
  3. Predators: Pam, Mo, the Whale; mixed strategies.
  4. The Block.
  5. Trends & Ranges: honest that technical analysis nets about zero after costs; covers hedging and regimes.
- **Anti-overfitting:**
  - ★★★ is pass/fail over hidden windows drawn from a pool of at least 200.
  - Dates are revealed only after you lock in.
  - Every scored run gets a fresh seed.

### Balance method ("the lab")

- **Tournaments:**
  - Run the archetype pool across the session library in paired tournaments.
  - Build a payoff matrix and solve for the Nash equilibrium: at least 3 strategies in its support, no dominant strategy.
  - Count intransitive cycles.
- **Gates:**

| Target                                                                    | Block | Maker Cup (per card)   | Pit Fight / Open Pit |
| ------------------------------------------------------------------------- | ----- | ---------------------- | -------------------- |
| Strategy's share of score variance (ICC)                                  | ≥0.7  | ≥0.6                   | 0.35–0.5             |
| Top archetype beats the median (one session; one card for the Maker Cup)  | ≥75%  | ≥75%                   | ≥60%                 |
| Rival sensitivity: the rival field's share of a fixed playbook's variance | ≥30%  | ≥30% (the house)       | ≥30%                 |
| No dominant strategy; Nash support ≥ 3                                    | –     | – (players never meet) | required             |
| Roster composition's share vs the playbook's share                        | ≤⅓    | –                      | ≤⅓                   |

- **Calibration:**
  - The virtual price stays within X bps of R.
  - Doing nothing = 0.
  - Buy & hold ≈ the real return − costs.
  - Naive technical-analysis rules ≤ 0.
  - A skilled maker ends above zero, and the median fund ends above zero.
- **House contests are judged on the whole card** (rounds × runs), because that is what decides them. Averaging runs only removes retail and jitter luck; most of a single day's noise is strategy × day ("today suited your bot"), which only more rounds remove.
- **Biggest risk: "solitaire against noise."** Players could end up tuning against the NPCs and riding real-price luck instead of outplaying rivals. The mitigations are the rival-sensitivity gate, the P&L split in every debrief, and A/B tests with confidence intervals.

---

## 2. Market data: our own gateway over a licensed feed

Prices originate at exchanges and reach us through a vendor; scraping breaks terms and is brittle. What we build is our own **Market Data Gateway**:

- vendor adapters → frame builder → archive → fan-out to the engine and the web client.
- Alpaca allows **one stream connection per account**, so exactly one ingester runs: the server. The browser never talks to Alpaca, and keys stay server-side in `.env`. You create the account and keys; I don't handle credentials.
- **No real orders, ever.** The HTTP client is GET-only with an allowlist (`/v2/stocks/*`, `/v2/clock`, `/v2/calendar`). No brokerage endpoints exist in the code.

**Vendor: Alpaca free Basic plan.**

- Real-time IEX-only WebSocket (≤30 symbols).
- 200 REST calls/min.
- IEX and SIP (consolidated tape) history; SIP excludes the latest 15 minutes.
- A 24/7 `FAKEPACA` test stream (`/v2/test`).
- No sub-minute bars, so frames are built from raw trades.
- **Upgrade path:** Algo Trader Plus ($99/mo) for real-time SIP, which switches live and history to SIP together. It's still personal use only.

**Frames:**

- Windows of `[09:30 + 5k s, +5 s)` ET: 4,680 per day, and 2,520 on 13:00 early closes (next ones: 2026-11-27 and 2026-12-24).
- Fields: R, OHLC, VWAP, volume, trade count, volume scale, bid/ask, flags (STALE, HALT).
- **Trade filter:** a condition table built from the CTA/UTP "updates last sale" rules. Odd lots count toward volume; whether they may set R is behind a flag.
- **Sealing:** a frame is sealed at its boundary plus an adaptive grace delay (~300 ms). Sealed frames never change; late trades are logged.

**Where R comes from.**

- Order of preference: IEX quote mid (two-sided, sane) → eligible-trade VWAP → carry the last R (STALE).
- In M2 we measure what IEX quote history costs to backfill. If it's too heavy, live and replay both use IEX-venue trade VWAP, and replay frames are simulated from SIP trades filtered to the IEX venue (`x='V'`, "iexsim"). Either way, practice matches live.

**Volume scaling (IEX is about 2–3% of volume).**

- A prior S(symbol, 30-min bucket) = median of SIP volume ÷ IEX-venue volume, taken from the backfill.
- Live, an EWMA correction comes from the 15-minute-delayed SIP 1Min bars.
- The scale used is recorded in each frame.

**Halts.**

- Live: the `statuses`/`lulds` channels, probed at connect, with a trade-gap heuristic as fallback.
- History: a curated `halts.json` plus the same heuristic.

**Backfill.**

- Call `/v2/stocks/{sym}/trades?feed=sip&limit=10000` with page tokens.
- Resumable checkpoints: write to a temp file, then rename. De-duplicate by trade id.
- Clamp the end time to now − 16 min.
- One shared token bucket at 190 calls/min, prioritised live > finalize > backfill.
- The limit of 200 calls/min is per account, and a CLI run is its own process with its own bucket. `npm run data -- backfill --rate 150` keeps a long backfill under the limit while the live server is using the same keys.
- Alpaca answers a page of an old, busy symbol-day slowly (about 10 s for NVDA, 1 s for most others), so a long backfill pages many symbol-days side by side (`--concurrency 16`) and lets the bucket set the pace.
- About 1,000 calls per day of 12 symbols, so 20 days takes roughly 2–3 hours.
- Validation: roll 5-second frames up to 1 minute and compare with Alpaca's SIP 1Min bars.

**Live ingest.**

- `wss://stream.data.alpaca.markets/v2/iex`, trades and quotes.
- Ping every 10 s. After 30 s of silence, reconnect with backoff and jitter, then fill the gap via REST with `feed=iex`.

**Universe:** about 12 liquid symbols — SPY, QQQ, AAPL, MSFT, NVDA, AMD, GOOGL, META, AMZN, TSLA, JPM, XOM.

**Library.**

- About 120 recent days plus curated famous days.
- Windows are classified by volatility and volume.
- At least 200 hidden windows per window type.

**Archive layout** (the same keys go to R2 later). JSON header + varint/zigzag-delta columns, compressed with fflate.

- `data/sip/{date}/{sym}.tb1.gz`
- `data/iex/{date}/{sym}/{HHmm}.tb1.gz`
- `data/frames/{sip|iexsim|live}/{date}.tf1.gz`
- `data/rec/{date}/{id}/`
- `data/lib/index.json`

`data/` is git-ignored, and vendor data never goes into git, CI, or anyone else's hands.

**Recorder.** Every live session's frames are archived, so live matches replay exactly and the library keeps growing.

**Replay-as-live.** A recorded day runs through the production gateway, league and WebSocket at 1–60× on a scaled clock. Its frames must be byte-identical to the offline builder's.

**Licensing gate before any tester joins.**

- Alpaca data can't be redistributed. Options for testers:
  - each tester links their own free Alpaca account (Alpaca Connect OAuth, not yet confirmed as acceptable);
  - Alpaca's written OK.
- Public-launch options:
  - Tiingo display redistribution (~$250/mo for startups);
  - IEX TOPS direct ($500–1,000/mo);
  - Massive (formerly Polygon) Business ($2,499/mo);
  - 15-minute-delayed display with real-time fills on the server.
- CT Plan fees change in April 2027. A licensing lawyer reviews before public launch.

---

## 3. Architecture

### Tooling

- **Workspaces:** npm workspaces; each package exports `src/index.ts`, with no build step.
- **Running TypeScript:**
  - Node 22.23 strips types itself. Settings: `erasableSyntaxOnly`, `verbatimModuleSyntax`, `.ts` import suffixes.
  - Vite 8 builds the web app.
- **TypeScript 7.0 (native)** is used only for `tsc --noEmit`, one config per workspace.
  - It ships no JS API, so typescript-eslint, ts-node, vite-plugin-checker and Vitest typecheck are out.
  - Lint with **Biome** plus `scripts/detlint.ts` (oxc-parser).
  - **Fallback:** alias `typescript` to TS 6 if anything breaks.

### Repo layout

| Path                  | Key files and responsibility                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/engine`     | `det/{fixed,math,tables,rng,hash,codec}`, `street`, `book`, `batch`, `retail`, `account`, `scoring`, `units`, `events`, `engine`, `record`, `formats/`. Pure and synchronous: `lib:["es2023"]`, `types:[]`, so DOM and Node globals fail the type check |
| `packages/playbook`   | `schema` (zod), `catalog` (one source of truth for sensors and actions: impl, args, unlock, kit, help), `compile`, `interp`, `refInterp`, `trace`, `validate`                                                                                           |
| `packages/marketdata` | `alpaca/{http,ws}`, `calendar`, `conditions`, `frames`, `volscale`, `archive` (runs in browser and Node), `sources/{iex,fakepaca,replay,synth}`                                                                                                         |
| `packages/content`    | `formats/`, `rivals/` (Larry, Quinn, Pam + archetypes), `campaign/` (L1–L5), `library.json`, `halts.json`                                                                                                                                               |
| `apps/server`         | `main`, `gateway`, `scheduler`, `league`, `recorder`, `db`, `blobs`, `ws`, `systemd/`                                                                                                                                                                   |
| `apps/web`            | `engine.worker`, `editor/`, `viewer/` (Pixi floor + terminal), `debugger/`, `suite/`, `campaign/`, stores, `idb`                                                                                                                                        |
| `tools/lab`           | `tournament`, `nash`, `variance`, `calibrate`, `evolve` (later), `report`                                                                                                                                                                               |

### Engine

- **Event-sourced:** `step(state, frame, intents) → events`, and only `apply()` mutates state. The recorder, viewer, spectators and crash-resume all reuse `apply()`.
- **Book:** per side, a best-first `Level{px, fifo}[]` plus `Map<id, Order>`. Cancels are lazy, and expiries are bucketed by tick.
- **Street (parametric, not explicit orders):**
  - Per side `{best, depth(i) = base·(1 + slope·i), deficit}`.
  - best = R ± h, rounded outward to the cent.
  - `deficit` decays each tick by a Q16 factor ρ (resilience).
- **Matching:**
  - Merge-walk player levels and Street levels from the best price.
  - Resting orders fill oldest first, Street last, at the resting price.
  - Takers share by water-filling, with a seeded rank tie-break.
  - Retail flow is one aggregated taker per side.
  - Cost is O(levels touched × takers).
- **Accounts:**
  - Integers, 1 unit = $0.0001. Track cash, position and cost basis; equity is marked at R.
  - Fees and rebates are per share.
  - NPC and fee-sink accounts make cash and share conservation exact.
  - `mulDiv` asserts every product stays below 2^53.
- **RNG: Threefry-4x32-20,** counter-based and stateless.
  - Counter = (tick, entity, stream, draw); key = (seed, salt).
  - Checked against Random123's known-answer vectors.
- **Determinism:**
  - Safe integers only.
  - Allowed: `+ − * / %` and `Math.{floor,ceil,trunc,abs,min,max,sign,imul,clz32}`.
  - Banned: all other `Math.*`, `**`, `Date`, `Intl`, locale APIs, timers/async, and `sort()` without a comparator.
  - Replacements: integer square root (`isqrt`), rational EMAs, Q16 decay constants, and lookup tables (Poisson, normal quantiles, heavy-tailed sizes) pinned by hash.
  - **Guards:** `detlint` enforces the rules. Golden per-tick hashes must match in Node, Chromium, Firefox and WebKit, under TZ=Asia/Taipei and UTC.
- **Recording:**
  - Header: engine version, rules hash, format, seed, roster/playbook hashes, frames hash.
  - Per-tick events with an xxh32 hash chain, which pinpoints the first divergent tick.
  - 1-minute compressed chunks, and a keyframe every 120 ticks.
  - PvP later: a public replay plus each fund's private trace, with playbook hash commitments.

### Playbook

- **Schema:** zod `{v, id, cls, root, nodes:{[id]:{kind, ch?, p}}, mem}`. Decimals are stored as strings and scaled to fixed point at compile time.
- **Compile:**
  - validate → flatten in preorder into `kind: Uint8Array` + `end: Uint16Array` + closures.
  - Evaluation: a passing node does `i++`; a failing one does `i = end[i]`.
  - Sensor values are cached per tick.
- **Memory** is double-buffered. Writes apply after all units decide, in unit-index order.
- **`Chance`** passes when `rng(seed, CHANCE, t, unit‖node) mod 10⁴ < pBps`.
- **Trace:**
  - Per decision: outcome bits in visit order + select indices + terminal node. That is 2–6 bytes, or 1 byte when it repeats the previous decision.
  - Sensor values come on demand: the worker re-simulates that tick with an instrumented evaluation that must reproduce the same bits.
  - A reference interpreter is the test oracle.

### Server (local alpha)

- **Process:**
  - One Node process bound to 127.0.0.1: Hono (`@hono/node-server`) + `ws`.
  - It runs the gateway, scheduler, league, recorder and fan-out.
  - Storage: `node:sqlite` in WAL mode, with D1-compatible SQL behind a `Db` interface. Blobs live in files. Fallback: better-sqlite3.
- **Scheduler:** absolute timers per frame boundary; missed frames catch up in order; a clock-skew alarm.
- **League day (ET):**
  1. 09:00 prepare.
  2. 09:25 lock funds.
  3. Ticks through the session.
  4. Flatten at the close.
  5. 16:20 SIP finalize and morning report.
- **Crash-resume:** re-run the recorded frames, backfill the gap, continue.
- **systemd user units** (linger is already enabled):
  - `tickerbots.service`, always on.
  - `tickerbots-open.timer`: `Mon..Fri *-*-* 09:00:00 America/New_York`, Persistent, AccuracySec=1s. Verified on this machine: it fires at 22:00 Taipei.
  - A finalize timer, and a nightly lab timer.
  - Holidays are skipped using the calendar.
  - `systemd-inhibit --what=sleep` holds during sessions; your PC must stay on overnight until the cloud move.
- **Client WebSocket:**
  - JSON control: `hello`, `sub{session, fromSeq}`, `trace{fund, unit}`.
  - Binary data: `[type u8][seq u32][chunk]`, with types DELTA, KEYFRAME, TRACE and RT.
  - A 10-minute ring buffer allows resume.
- **Cloud later:**
  - The same Node image runs in a Cloudflare Container. A scheduler DO alarm starts it, with a cron as backup, and `renewActivityTimeout()` is called per tick.
  - Ingestion stays out of Durable Objects, because an outbound WebSocket only keeps a DO alive for 15 minutes.
  - A SessionHub DO with WebSocket Hibernation sends batched broadcasts every 50–100 ms.
  - R2 per-minute write-once keys; D1 behind the same `Db` interface; Pages for the web client.

### Web

- **Stack:**
  - React 19 + Zustand.
  - PixiJS 8 scenes updated imperatively from store subscriptions.
  - The engine runs in a Comlink worker (`run`, `stateAt`, `sensors`) with transferred buffers.
- **Editor: custom tree + @dnd-kit (core + sortable), with a d3-hierarchy tidy layout.**
  - Numbered child badges, drop slots between siblings, keyboard reordering.
  - Not @xyflow/react: its free positioning would bring back Gladiabots' ordering ambiguity.
  - Stable per-node DOM makes trace highlighting a simple class toggle, even at 1000×.
- **Playback:**
  - The worker computes the whole window (about 0.2 s), producing events plus typed-array chart series.
  - Scrubbing = nearest keyframe plus at most 119 `apply` calls.
  - Tween at low speed; aggregate effects at high speed.
  - Jump-to-decision follows fill → order → (unit, tick, node).
- **A/B suite:**
  - A pool of min(cores−1, 8) workers runs 20 windows × {A, B} on common seeds.
  - Reports paired mean, 95% t-confidence interval and win rate.
  - Results are cached by hash.
- **IndexedDB** (idb-keyval): playbooks with append-only versions, runs (LRU at 200 MB), cached frames. Call `navigator.storage.persist()`.

### Lab

- **Runner:** piscina with 8 workers by default (only about 5 GB of RAM is free on this machine); results go to `lab.db`.
- **Payoff matrix and Nash:**
  - Run each pair head-to-head in a neutral NPC field over a day × seed grid. This gives an antisymmetric payoff matrix.
  - Solver: a hand-rolled dense simplex LP (n ≤ 64) with an exploitability check.
  - Report support size, entropy and intransitive 3-cycles.
- **Skill vs luck:**
  - Crossed ANOVA on score[strategy, day, seed] gives the ICC.
  - Bootstrap P(the better bot wins a best-of-5).
  - Swap the rival field to measure rival sensitivity.
- **Calibration:**
  - |virtual price − R| at p50 and p95.
  - TWAP cost vs real VWAP, and the square-root impact slope.
  - Sweep rates (including those caused by bid-ask bounce), stale-frame rate, retail rate.
  - Baselines.
- **Report:** a static HTML file with inline SVG, published as a private Artifact for your review.
- **Later:** a PSRO-lite exploit search, using a (μ+λ) evolution strategy over playbooks against the Nash mixture, confirmed on held-out days.

---

## 4. Build order: the first vertical slice is steps 1–8

1. **M0 Scaffold.**
   - Work: folder picker → repo, workspaces, tsconfigs, Biome, Vitest (+ browser mode on 3 engines), `docs/design.md` (this design, expanded), `.env.example`. You create an Alpaca account and data keys.
   - **Done when:** `npm run check` and `npm test` are green, and a read-only `/v2/clock` call works with your keys.
2. **M1 Deterministic core.**
   - Work: `det/` (fixed-point, `isqrt`, lookup tables, Threefry, codec, hash chain) and detlint.
   - **Done when:**
     - the RNG known-answer vectors pass;
     - golden hashes match in Node and all 3 browsers;
     - detlint rejects a deliberately planted `Math.exp`.
3. **M2 Data, offline + live recorder.**
   - Work: SIP backfill → `sip` and `iexsim` frames → library index; R-source spike; IEX/FAKEPACA stream → frames → recorder on the systemd timer.
   - **Done when:**
     - `kill -9` mid-backfill resumes with nothing lost or duplicated;
     - 1-minute rollups match the SIP bars;
     - a 1-hour FAKEPACA soak with forced disconnects has no gaps;
     - a real US session is recorded unattended;
     - its live frames line up with the next-day `iexsim` frames.
4. **M3 Engine, one pit.**
   - Work: Street, retail, book, batch (the tick above), accounts with position caps, scoring (risk charge + P&L split), Maker Cup + Pit Fight, scripted baselines.
   - **Done when:**
     - property tests pass;
     - a full session takes ≤150 ms per pit in Node;
     - baselines are sane on real windows.
5. **M4 Playbook + NPCs.**
   - Work: schema, v1 catalog (25 sensors / 9 actions + Memory, Chance, Select), compile, interp, reference interpreter, trace; Larry, Quinn, Pam plus an archetype pool of about 8.
   - **Done when:** the comparison with the reference interpreter passes and the rivals rank sensibly.
6. **M5 Lab v1 + first tuning.**
   - Work: tournaments, payoff/Nash, ICC, rival sensitivity, calibration; tune Street, retail and fees.
   - **Done when:** the Maker Cup and Pit Fight gates pass on the real library and the report is published for you.
7. **M6 Web practice slice.**
   - Work: editor (kits, unlocks, budgets), single-pit floor + terminal, broadcast director, debugger, fill explainer, A/B suite, P&L-split debrief, L1–L5, saves.
   - **Done when:**
     - a Playwright test builds a bot, runs L1, sees the trace light up, clicks a fill, and lands on the decision with sensor values;
     - the A/B suite finishes in ≤3 s and reproduces on rerun;
     - you can play L1–L5.
8. **M7 Live Pit (solo league).**
   - Work: league day flow, client WebSocket, web spectating with a 2-minute broadcast delay, morning report, crash-resume.
   - **Done when:**
     - a real session runs unattended against NPC rival funds;
     - `kill -9` mid-session resumes;
     - the offline re-simulation hash equals the live hash.
9. **Later:**
   - Executor and Block Trade.
   - Strategist and Open Pit with floor movement.
   - Margin and Survival.
   - Mo and the Whale.
   - Campaign chapters 2–5.
   - Seasons, boss funds, and weekly adaptive rivals.
   - Sub-playbooks.
   - PSRO-lite exploit search.
   - Sound.
   - Cloudflare deployment and testers (after the licensing gate), then PvP.

## 5. Verification

- **Commands:**
  - `npm run check`: typecheck in every workspace + Biome + detlint.
  - `npm test`
  - `npm run test:browser`: determinism on 3 engines.
  - `npm run e2e`
  - `npm run bench`
  - `npm run lab -- calibrate --gate`
- **Property tests (fast-check):**
  - No trade-through; oldest-first priority with the Street last.
  - Water-filling sums to min(available, requested), and no taker gets more than it asked.
  - Cash and share conservation; no crossed book; self-trade prevention.
  - snapshot → restore → continue gives the same hash as an uninterrupted run.
  - Change in equity = realised + unrealised − fees.
- **Other tests:**
  - Codec round-trips.
  - Frame fixtures covering DST changes and early closes.
- **Performance budgets** (this Ryzen 9900X; CI gets 3× slack):

| Workload                        | Budget                                     |
| ------------------------------- | ------------------------------------------ |
| Full session, 12 pits × 8 funds | ≤1.5 s in Node, ≤2.5 s in a browser worker |
| Single tick, p99                | ≤1 ms                                      |
| Recording size                  | ≤2 MB                                      |
| Seek                            | ≤10 ms                                     |
| A/B suite                       | ≤3 s                                       |
| Frame build, one SIP day        | ≤30 s                                      |
| Rendering at 1000×              | 60 fps                                     |

- **CI (once a GitHub remote exists):** CI uses synthetic frames only, because vendor data never leaves this machine. Real-data gates run on the local nightly lab timer.
  - `ci`
  - `determinism` (3 browsers)
  - `e2e`
  - `nightly` (bench + gates)
  - `live-smoke` (manual, FAKEPACA)
  - Built so far (2026-11-16): `ci` and `e2e`, the two jobs of `.github/workflows/ci.yml`. `determinism`, `nightly` and `live-smoke` are not built.
- **Visual checks** of the floor, editor and debugger in the built-in browser.

## 6. Cost and risks

- **Cost:**
  - $0 for the alpha: Alpaca free plan, running on your PC.
  - Optional $99/mo for SIP fidelity.
  - Later, Cloudflare runs about $5/mo for Workers Paid plus about $1–2/mo for the container.
- **Risks and mitigations:**

| Risk                    | Mitigation                                                   |
| ----------------------- | ------------------------------------------------------------ |
| Solitaire against noise | Lab gates, P&L split, A/B confidence intervals               |
| Sparse IEX prices       | R-source spike, staleness widening and freezes, SIP upgrade  |
| TypeScript 7 tooling    | Biome + detlint; TS 6 alias fallback                         |
| WebKit math divergence  | Transcendental functions are banned; 3-browser golden hashes |
| Licensing               | Gate before any tester                                       |
| Overnight uptime        | systemd-inhibit; Cloudflare later                            |

---

## 7. Design log (findings while building)

- **Bots act before the crowd.** Within a batch, bot takers match before retail flow. Otherwise uninformed retail shares the windfall from stale quotes and dilutes the Scalper's role.
- **Take limits are measured from the Street price by default**, or from the real price for snipes ("only take quotes ≥ X¢ better than real").
  - With limits in raw cents, a naive momentum bot could only ever fill against stale quotes. It profited for the wrong reason.
- **The Street's spread-to-volatility ratio (`street.kSigmaQ16`) moves profit between Makers and Scalpers.**
  - At 1.0, makers are viable and snipers lose to exit costs. At ≤ 0.6 the reverse holds.
  - Target: both roles are marginal and skill-dependent. The lab decides.
- **Flatten exploit (open).** Flattening at the close costs 0.5¢/share, while crossing the Street mid-session costs a half-spread. So holding inventory to the bell dodges exit costs.
  - Planned fix: flatten at the Street touch plus the taker fee.
- **Campaign stars are cumulative across attempts**, Human Resource Machine style. Separate solutions may earn separate stars.
- **L2 stars are reframed around "posting beats taking".** The churn starter loses about $13.7k; good posting loses about $1k.
- **Every level is verified solvable** by a scripted solution search (`content` + lab).
- **L1 ★★★ teaches that stops do not protect against gaps.** It needs smaller size as well as a stop.

### Balance pass 1 (lab v1, synthetic windows)

- **Key mechanic added: penny-jumping.** Quote can now price against the best rival quote: step `improve` cents in front of it, never closer to R than `floor` half-spreads.
  - It undercuts the rival's offset from R at the time they posted, re-applied to R now. Jumping a rival's stale price instead lands too tight after a move and gets sniped.
  - This one change turned a flat, dominated meta into a cyclic one.
- **New cast.**
  - **Penny Pete** (floor 1.0): the undercutter.
  - **Sly Sam:** a sniper who exits by posting at the Street price.
  - Quick Quinn exits by taking again: her passive exits at R were stealing makers' retail flow.
  - Lazy Larry quotes 6% (was 15%).
- **Close** gains "post at the Street price" (patient, and it does not undercut makers).
- **Pit Fight passes every gate on 24 windows:**
  - no dominant strategy;
  - Nash support 3 (smart 80%, Pete 17%, Sam 2%);
  - ICC 0.37;
  - rival sensitivity 55%;
  - skilled makers > 0 and median player fund > 0.
  - In a focused maker/sniper pool, support grows to 5 (effective 4.2 strategies) with 37 intransitive 3-cycles. None has every edge ≥ 2 SE yet.
- **The Maker Cup fails by construction.** Makers-only is a Bertrand price game: the best response to any quote is to undercut it to the profitability floor. Penny Pete is strictly dominant at every Street width tried (1.0σ, 1.1σ and 1.25σ).
  - Its own rules now apply: Street 1.25σ, 3× retail, quoting obligation enforced at $200 per point short of 70%.
  - Decided: it became a skill contest against the house (see "House contests" below).
- **Gate definitions corrected.**
  - The median fund is measured over player archetypes. NPCs are prey by design.
  - The idle check is on P&L, since idling is penalised where an obligation applies.
- **Every campaign star is verified earnable** (`content/test/campaign.test.ts`).
  - L4 now teaches exits: sniping pays only when you get out at the Street price, not by paying the spread back.
- **Tooling lesson:** never run the formatter on a file that does not parse. Biome's error recovery rewrote one into broken code.

### House contests (2026-11-10): the Maker Cup decision

- **The Maker Cup is now a skill contest against the house** (`contest: 'house'` in `FormatDef`). `buildLanes` gives every entry its own lanes against the house cast on common random numbers, and `cardScore` adds up rounds of averaged runs.
- **Why a card of rounds, not just averaged runs.** The variance split for one 720-tick session:
  - strategy 33%, strategy × window 41%, residual 8%, window 17%;
  - so averaging 8 runs of one day only lifts the ICC from 0.41 to 0.44;
  - a 4-round × 4-run card lifts it to 0.76.
- **Gates (24 windows, 8 seeds, 12 cards), all pass:**
  - card ICC 0.76 (one session 0.41);
  - the top archetype beats the median on 100% of cards;
  - house sensitivity 42% of a card's variance for the skilled maker (`smart`; one session 33%).
  - The sensitivity reference is `smart` because Maya is part of this house. Lanes never hold another player, so only the house varies in that experiment.
- **Known risks, reported but not gated:**
  - `tight` (joins the Street touch) is nearly house-proof: the house is only 17% of its card variance. A bolder Pete (floor 0.6) cuts `tight` from $4.2k to $1.9k a session and lets the adaptive `smart` beat it, but would change Pit Fight's Pete too.
  - Copying Pete ($5.0k a session) still trails the house's own Pete ($5.5k). No archetype in the pool beats the whole house yet: "beat Pete" is a stretch goal, not a given.
  - The median archetype loses money, mostly to the quoting obligation (Maya quotes wide and pays $9.6k in penalties).
- **Pit Fight is unchanged**: the field contest where players meet, gated on Nash support and no dominant strategy.

### Live feed by the second (2026-11-10)

- **The server owns one feed** (`apps/server/src/live/feed.ts`), the single Alpaca stream connection: raw archive, sealed 5-second frames, and a per-second pulse. Live leagues attach to it through `FeedSource` and can come and go; the feed records with or without a bot.
- **Pulse** (`packages/marketdata/src/pulse.ts`): every second, each symbol's last R-eligible trade, IEX bid and ask, shares, prints and quote updates. Messages are bucketed by exchange time and released after the recorder's grace delay; stragglers count in the oldest open second.
- **Where you see it:**
  - the Live screen's "Prices by the second" board (one cell per symbol, a 2-minute per-second sparkline, a tint on every tick up or down);
  - `npm run watch` in a terminal (`--start iex` or `--start fake` starts the feed first);
  - `GET /api/feed/pulses` for the last 15 minutes;
  - a tile's card, and the stock's day below the board (see "A stock's day on the Live screen" below).
- **Unattended (systemd user units, `npm run services:install`):**
  - `tickerbots-server.service` is always on. With `TB_AUTOFEED=1`, a start or restart during market hours resumes recording from the day's frames file, so a crash or reboot loses seconds, not the session.
  - `tickerbots-open.timer` (09:29 New York, Mon–Fri) starts the feed, plus the locked-in bot if any. It holds a sleep inhibitor exactly while the feed records (`hold.ts`), so early closes release it at 13:00.
  - The units are templates (`@ROOT@`, `@NODE@`) filled in by the installer, so they follow the folder.
- **Keys:** `npm run setup:alpaca` captures the paper Key ID and Secret from the clipboard as you click Alpaca's copy buttons (or a paste), writes `.env` with mode 600, clears the clipboard and checks the keys with two read-only calls. Live-trading (`AK…`) keys are refused.

### Battle lanes, the Academy, the tour and music (2026-11-10)

- **Battle lanes replace the octagon floor** (`apps/web/src/arena/Battle.tsx`, Pit and Live). Every fund gets a lane on one clock, P&L drawn on a shared signed-square-root scale, so who is ahead reads at a glance and quiet funds still move.
  - A trade between two bots is a strike from the taker's lane to the maker's. Fresh strikes flash at the cursor, red when the maker was picked off, with a "SNIPED" call-out on the victim's lane; older pick-offs stay as red marks on the victim's lane.
  - A crown marks the leader. The HUD strips (P&L, rank, market; position, fills, picked off) sit above and below. Pixi is gone.
- **No campaign screen.** The workshop's level title opens a level menu (stars, or what unlocks a level).
- **The Academy** (`apps/web/src/academy/`) is the tutorial proper: lessons as labs.
  - A lesson is one campaign market plus one or two knobs that build a ready-made bot. Every change re-tests it on 12 hidden days (variants 301–312) in the background worker, about 30 ms.
  - Readouts come from `metrics.ts` (average day, worst day, consistency, spread earned, picked off, risk charge, luck share and more). Every setting tried is a dot on an experiment plot against the lesson's main metric, so the player finds the curve.
  - Explanation in three layers: a first look; the mechanism after `explore` distinct settings; the technical layer (formulas, how professionals do it) once the understanding run passes. Some lessons ask for a prediction before the first run.
  - Lessons unlock in order; progress is saved. `apps/web/test/academy.test.ts` proves every lesson's start setting fails and a known setting passes.
- **First-visit tour** (`apps/web/src/tutorial/`): two scenes over a live miniature of the battle lanes, then a spotlight on the playbook, parts, stars, analyst, Run session and Live, ending in the Academy. Skip sits bottom-right; Esc skips; "How to play" reopens it.
- **Music** (`apps/web/src/audio/music.ts`): an original generative score in Web Audio. Its pad, arp and bass are played on recordings of a real organ (see The sound world); the rest is synthesized. It is calm while building and drives harder in the Pit and Live. It starts on the first click (browser autoplay rules), and the top bar toggles it.

### No cards (2026-11-10): a game HUD

- **Rule:** nothing floats in a bordered box. Content sits on the floor; structure comes from rails, hairlines, alignment and full-width selection bands. Tooltips and form controls are the only framed things left.
- **Campaign is a stage select.** The signage numerals on the rail are the level buttons (a tab list), and the chosen level's briefing opens below: market, lesson, the three stars as objectives, rivals by their initials, new parts with their icons, and Play.
- **Parts is a loadout.** One row per part, with its own 16-unit glyph in its ticket colour (`apps/web/src/ui/PartIcon.tsx`, also used in the briefing). Locked parts dim and carry a short tag (L2, Makers, Later).
- **The analyst is a readout.** Name on the left, the number in signage type on the right, one plain line under it. Problems burn red at the row's edge; an open row becomes a full-width band. In the debrief, notes run in columns under hairlines.
- **One signature:** the main call to action (Run session, Play, Edit playbook) has two corners cut. Tags are flat tiles, not outlined pills.

### Front-end overhaul (2026-11-10): a game, not an essay

- **Black board.** The page is true black, and every screen is a grid of panels on 1px rules. Colour is semantic only:
  - gold = you;
  - blue = helps you (or buy);
  - vermilion = hurts you (or sell);
  - ice / canary / pink = check, action and logic tickets.

  Tokens live in `apps/web/src/styles/base.css`, with one stylesheet per area.
- **Every edit is measured.** `profile()` (`apps/web/src/sim/compute.ts`) runs the draft on the A/B suite's 20 hidden days (variants 101–120) plus the shown day, in a second worker (`labWorker`).
  - It takes about 50 ms per level and is cached in an LRU, so the baseline is free.
  - It returns per-day `DayStats`: the split rounded so it sums exactly to P&L and score, who picked you off, and per-ticket usage from the traces.
  - It replaces the manual "Test vs last version" button.
- **The analyst** (`apps/web/src/analyst/tools.ts`) is a deterministic toolset. Each tool turns measurements into a status, one plain sentence, a chart and a next move.
  - The tools: impact (paired, with a t-interval), stars, typical day, worst day, skill or luck, picked off, inventory, fill style, ticket usage, and who takes your money.
  - No model calls: every sentence traces to a number on screen, which keeps pillar 4 ("every decision is explainable").
- **Stars are forecast live in the mission bar.**
  - Stars judged on the shown day use that day's exact `RunMetrics`, so they match `evaluateStars`.
  - Hidden-day stars are forecast from the 20 practice days, never from the real star days (1–10), so the third star cannot be tuned against.
- **Found while building it:** the "obvious" L1 stop placed after the entry makes the bot buy straight back in after every stop-out, costing about −$11.7k a day on hidden days. The worst-day tool now detects this churn (Take running more than 3 times a day alongside a stop) and points to the clock gate.
- **Replay director:** pauses on pick-offs are capped at one every 2.5 s. At 1000×, L5 had about 100 pick-offs at 0.9 s each, roughly 90 s of holds.

### Two-piece score and a volume control (2026-11-10)

- **The sound world.** The music is cinematic, space-themed ambient electronica, written for the game and played live in Web Audio (`apps/web/src/audio/`): warm detuned pads through a low-pass that never sits still, plucked arps in a dotted-eighth ping-pong delay, felt-piano bells, a round sub and a 4.6 s procedural hall. The bells, sub, drums and air are synthesized. The synth voice (the pad, the arp and the bass) is a real instrument, sampled: a Unitra B-11 transistor organ, from the Caveman Cosmonaut samples by Karoryfer Samples (CC0, github.com/sfzinstruments/karoryfer.caveman-cosmonaut). A synthesized saw was the first synth voice and sounded generic. `npm run organ -- <folder of those samples>` (`scripts/organ.ts`) measures each recording's true pitch (the file names are off), cuts the tremolo stop (the only stop that is an oscillator: odd harmonics that keep their shape across pitch; the others are single fixed-pitch formants) and the 8 foot bass stop into notes about every third semitone, finds loops that join without a click and writes `public/audio/organ.wav` (one file, 1.4 MB) and `src/audio/organ.json`. `organ.ts` plays a note by changing the playback rate of the nearest recording; the file is fetched when the page loads, and a saw plays instead if it cannot be (`Shared.organ` is null). The organ voices are levelled to the saw's loudness (`ORGAN_*` in kit.ts), and the pad's cutoff is lower and a quiet triangle is added under it, because the reed's fundamental is weak. It follows a genre, not anyone's tune: every note comes from seeded generators.
- **Two pieces, one key.** Both are in D lydian, so a crossfade between them is always consonant.
  - `menu.ts` (84 BPM, no drums) floats: pads, sparse bells, a slow arp, breaths of air. It plays in the Academy, the workshop and the tour.
  - `game.ts` (104 BPM) drives: soft kick with the pad and bass ducking under it, a bass ostinato, a faster arp, brushed hats. It plays in the Pit and Live. Eight-bar sections (rise, drive, peak, break) are chained by seeded chance, so it builds and breaks without an audible loop.
- **Switching.** `pieceFor(screen, tutorialOpen)` picks the piece. The Pit keeps the game piece while paused, so pausing never swaps the music. A change crossfades over about two seconds. Each piece has its own clock and comes in on a musical boundary; the piece already playing is never restarted.
- **Volume and meter.** The top bar's toggle gains a slider (0 to 100, squared to gain so equal moves sound equal) and a twelve-segment level meter fed by an analyser on the output, lit in gold.
  - The volume is saved in `localStorage` (`tickerbots/music-volume`); on/off stays in the saved game state.
  - With reduced motion the meter holds still at the volume setting.
  - Below 1000px the bar has no room for the slider and keeps only the toggle.
- **Cheap to run.** Notes are scheduled 200 ms ahead from a 25 ms timer. The arp and the bass each share one filter, and hats and snare are one noise loop behind two gates, so a hit builds at most an oscillator and a gain. Voices end on exact zero and disconnect. Music off, or a hidden tab, fades out and suspends the AudioContext; coming back carries on from the same bar.

### Narrated walkthroughs, a hands-on board and a line to race (2026-11-10)

- **Narration** (`apps/web/src/voice/`). A short spoken line goes with every lesson step and Academy beat. Since 2026-11-11 it is read aloud only when asked (see "Read aloud" below).
  - The voice is Inworld's stock voice `Tristan` on `inworld-tts-2` at its own pace (1.0×): deep and grounded, the lowest and least hurried of the 22 male stock voices measured on the same line (median pitch 92 Hz; Ethan was 118 Hz). It is an AI-generated voice and the read-aloud tooltip says so ("AI-generated voice"); keep that disclosure. Since 2026-11-11 the take is the one tuned in the voice lab: 1.3×, balanced delivery, a short plain direction, no reasoning, a light warmth, no room and no pause between lines.
  - **Performance.** Each line is written for the ear, with `|` marking a beat that becomes a 300 ms `<break>`. It is recorded knowing the two lines said before it (`previousRequests`), and with Inworld's reasoning on: the model reads the line in its scene (tour, lesson opener or aside) and writes that line's own direction, with the overall direction (`voice.json`) as context. A single bracketed direction on every line made every line sound the same.
  - **Studio** (`voice/studio.ts`). Lines play through Web Audio, not an audio element. Each clip is decoded as soon as it is queued, the model's dead air at either end is trimmed, and its speech level is matched to the rest. A shared chain (high-pass, a low shelf for warmth, a little presence, a de-esser, a gentle compressor and a small dark room) makes every clip one voice in one room. Lines said back to back get one breath between them (260 ms), and a line that is cut off fades in 30 ms rather than stopping dead.
  - Nothing is synthesized at runtime in a build. `npm run voice` (`scripts/voice.ts`) records every line in `voice/lines.ts` with the take in `voice/voice.json` to `apps/web/public/voice/` and writes `voice/manifest.json` (file and length per line); the clips are committed. It needs `INWORLD_API_KEY` in `.env`, which the browser never sees.
  - **Voice lab** (temporary, `npm run dev` only). A dropdown beside the music control switches voice, speed, delivery, style and reasoning, and the studio mix live. `scripts/voice-lab.ts` is a Vite plugin: the dev server makes each take with the key and keeps it in `data/voice-lab/` under the hash of its request, so a take is paid for once. "Make default" writes `voice.json`; `npm run voice` then commits the kept takes exactly as heard and records only lines nobody has auditioned. Remove the plugin and `VoiceLab` once the voice is settled.
  - The music ducks to 30% under a line and comes back over about a second.
  - `apps/web/test/voice.test.ts` checks that every line has a clip and that no clip is orphaned.
- **Less to read.** Tour steps and lesson briefs are one or two sentences. In the Academy the longer explanation sits behind "Read" tiers that open as the player experiments.
- **Walkthroughs** (`apps/web/src/tutorial/ghost.ts`, `demos.ts`). Every tour step from the playbook on is first demonstrated by a ghost cursor on the real workshop: it glides to real controls, presses them, carries a part to the board and rings what matters.
  - **Read aloud.** Nothing is said on its own. Each screen offers the lines that go with what it shows (`offer` in `voice/narrator.ts`): a lesson step's line, the finale, an Academy lab's intro and its next move. A speaker (`voice/ReadAloud.tsx`) sits just before the words it reads: in the lesson strip before the step's title, beside a scene card's heading, at the start of a lab's coach line. Pointing at it shows "Read aloud" with "AI-generated voice" under it; a click reads the offered lines, a second click stops, and a reading stops when the screen offers new lines. The old "AI voice" switch and the Narrator switch in Options are gone. The ghost no longer waits on the voice: its moves play at a steady pace.
  - Anything a walkthrough changes is put back before the player takes over, however the run ends.
  - Locator pings are slow and soft (a 4.2 s breath), and still under reduced motion.
- **The workshop board.** Tickets can be dragged and snap into place between siblings or under a branch; parts drag in from the list.
  - Dropping a ticket on or just below an action puts it next after that action in the same branch (an arrow points down from the action while it is carried). Dropped more than 150 px from every slot, a ticket or a part is left loose on the board: the playbook keeps it in `loose` with its board position, validation checks it like any ticket and counts its slots, and the bot never reads it until it is dragged back into the tree.
  - Right-click on a ticket, a part or the empty grid (or the menu key on a ticket or a part) opens a menu in the game's style: add, duplicate, copy, cut, paste, move earlier or later, move in or out a level, delete; on the grid, undo and redo, zoom, grid dots, compact tickets, firing meters, saving and loading versions, share codes, an empty board and reset to the starter. The workshop allows 100 tickets for each bot (`WORKSHOP_SLOTS`); a lesson keeps its level's own small `budget`, since fitting a few rules in a few slots is part of what it teaches. Every run saves a version of the board (the last 30 are kept); "Save a version" adds one by hand and "Load a version" lists them, newest first.
  - Shortcuts: Ctrl+Z / Ctrl+Shift+Z, Ctrl+C / X / V / D, Del, Alt+arrows. The board pans by dragging the grid and zooms from the toolbar or with Ctrl + wheel.
- **A line to race.** Levels with no rival funds used to show one lane and "1st of 1". The Pit now adds a dashed lane for another run on the same market (`RunView.pace`): the player's last run of that level this visit, or the level's starter bot on a first run with an edited playbook.
  - It never trades in the pit, so no strikes land on it. The HUD shows the gap ("Against your last run"), the standings rank it, and the debrief replaces the lone rank with "Vs last run" or "Vs starter bot".
  - Both runs see the same prices and the same seed, so the gap is down to the playbook.
- **Decision pane.** The trace tree uses compact, wide tickets and scales to fit its pane (never below 72%), so the whole tree is visible without scrolling on a desktop. Its caption is one sentence: what the bot did at that tick, or which check stopped it.
- **Narrow screens.** Below 1020px the top bar drops the star meter's segments; below 960px the fill jumps keep only their arrows. On phones the transport is two rows (play, jumps and clock, then scrubber and speeds) and the Live screen scrolls as one page. The pit stage is positioned, so labels placed inside it scroll with it instead of stretching the page.
- **Music level.** Full volume is half of what it was (`MASTER = 0.28`).

### The wire: a news desk, trade types, a radio and a house fund (2026-11-10)

The goal was a much higher skill ceiling: more to configure, models and news in the loop, bots that work together, and a fund that proves the whole framework. What was built, and what the lab found.

- **Signals are data, never calls.** A match stays deterministic because no model runs inside it. A news desk is run over the day's news beforehand (`packages/desk`, `runDesk`) and hands the engine a list of `SignalEvent`s: a score from −100 to 100 and a confidence, on one of four signals (A to D), delivered a fixed number of ticks after the item. The same match always plays the same way.
- **The desk** (`DeskSpec`, up to four readers). A reader is a line of four steps: a source (the connector), filters (the transformers: only this stock, keep-words, drop-words, drop repeats), a model, and the signal it writes to with a minimum score and confidence.
  - **Models**, each with a fixed delay and a price per item: any news (0 ticks, free, takes no side), a word counter (1 tick, $1), a report reader for filings (1 tick, $2, reads the numbers in the body), the house classifier (2 ticks, $3, naive Bayes over words and word pairs) and a language model (4 ticks, $10). Reading the full text costs a tick and doubles the price.
  - **Practice news** (`synthWire`) is about six made-up companies, so no invented headline is ever about a real one. A day mixes true stories, stories worded to fool a word counter, loud stories about nothing, repeats, quarterly reports whose headline says nothing, and rumours on social chatter, most of them false. On practice days a story starts to move the price a few ticks after it is published. That lead is a rule of the practice days, and every number below depends on it.
- **Language models** (`apps/server/src/ai/`). A reader can use a model at eight providers, on a house key from `.env` (a short list of cheap models and a daily allowance) or on the player's own key.
  - The server holds the keys and makes the calls. A player's key is sealed with AES-256-GCM under `data/vault/`; no route returns it and the page is told only its last four characters. The routes answer only pages served from this machine.
  - Every provider call is checked against an allowlist of hosts and paths before any network I/O. There is no custom base URL.
  - The item is sent as text to read, not instructions to follow. Answers are cached on disk by provider, model, prompt version, instructions and text, so a headline is paid for once.
  - The simulation worker gathers the readings a run needs before it starts (`apps/web/src/sim/readings.ts`). If the server is down or has no key, the reader says nothing, the run counts the items as unread, and the debrief says why.
  - Sending news text to a provider is the one case where vendor data may leave the machine, and only for recorded real headlines, only when the player picks a language model. Prices are never sent. This needs the same licence review as showing vendor data to testers.
- **Trade types** (`packages/content/src/accounts.ts`), one per bot: the pit account of chapter 1, cash only (no short selling), margin (2×, short selling, a borrow fee and interest per tick, a forced close under 30% of the position) and futures (20×, no carrying cost, a forced close under 3%). A forced close happens at the real price, charges a fee and benches the bot for 30 ticks. New readings: leverage, and room before a forced close. Options contracts are not built.
- **Radio.** A `say` ticket puts a number, or one of the bot's readings times a factor, on one of four channels. Teammates hear it from their next decision on (`heard`, `heard_age`). It is the only way a bot with no line to the desk learns of the news.
- **Chapter 2, "The Wire"** (`packages/content/src/chapter2.ts`): L6 read the wire, L7 short it, L8 second opinion, L9 two bots, one fund, L10 the Newsroom, where every source, model and trade type is open. A level is played with a `Loadout`: a playbook and a trade type per bot, and the desk. New star kinds judge the desk's calls, forced closes and each bot's own result.
- **The client.** The workshop gains a fund bar (a tab per bot and one for the desk, the bot's trade type), a desk editor that shows the day's news through the desk as it changes, three analyst tools (news desk, borrowing, the team) and comparisons between two readings. The pit gains a news and radio feed where the tape is, signal marks on the chart, a leverage readout, and a bot switch. The debrief accounts for every bot and reader, and shows what each story really did. A second narrated tour opens with level 6. Options holds the AI keys.
- **The house fund** (`packages/content/src/newsroom.ts`): the Newsroom. Three readers (classifier on the wire, report reader on filings, word counter on chatter with a hype filter), a Scalper on futures that trades each signal both ways and calls it on the radio, and a Maker on margin that never reads the desk: it hears the call, closes what the news is about to hurt and steps aside.
- **What the lab found** (`npm run lab -- news`, 120 held-out practice days, seeds from 700000; full tables in `data/lab/news.md`).
  - The Newsroom made $42,029 a day (± $1,878), in profit on 120 of 120 days, worst day $8,483, first in the pit on 99% of days, with no forced close. The same two bots with no desk lost $16,964 a day and were never in profit.
  - Each part is worth something, day for day: a word counter over nothing +$38,431, the classifier over the word counter +$9,852, filters +$2,453, filings +$2,456, chatter +$5,801, the radio +$11,526 (ahead on every day).
  - **The profit is the lead.** With the move starting on the tick the headline lands, the fund makes $18,456 a day. With no lead at all (the price jumps as the headline lands) it loses $9,219 a day and is in profit on 6 days of 120. The practice days are a game about reading and acting quickly, not a claim about real markets.
  - **Language models now call the stories the classifier calls.** Under version 3 of the reader's prompt the two house models were almost never wrong but silent on many true stories: at the default call score of 20, `gpt-6-luna` called 204 of 474 plain stories and `claude-haiku-5-5` called 369. The prompt was rewritten as version 4 (`apps/server/src/ai/prompt.ts`). An item that moves nothing scores 0 and real news scores 30 or more either way, doubt goes into the confidence and not into a smaller score, and a repeat is known by its label. On the same 120 days and 1,786 headlines, with version 3's numbers in brackets: `gpt-6-luna` is right on 473 (204) of 474 plain stories and 122 (29) of 126 tricky ones, `claude-haiku-5-5` on 474 (369) and 123 (102). Neither made a wrong call, or a false call on the 239 loud headlines about nothing, under either version, and their false calls on the 284 repeats fell from 120 and 232 to none. The classifier is right on 474 and 104, wrong on 18, and calls 49 loud headlines and 277 repeats when no filter stands in front of it. The words were chosen from seven drafts, each tried on up to 249 practice headlines from seeds the lab does not use, and the lab's days were then read once. Those headlines come from the same phrase book, so this shows the models following the scale on this wire and says nothing about real news.
  - **The classifier still wins its seat.** With a language model in the classifier's seat the fund makes $36,384 a day with `gpt-6-luna` and $36,599 with `claude-haiku-5-5` ($13,021 and $27,703 under version 3), in profit on 120 of 120 days. That is $1,542 (± $499) and $1,757 (± $465) more than a stand-in that hands over the classifier's own readings at a language model's delay and price, and $5,644 (± $594) and $5,429 (± $564) less than the Newsroom. The seat itself costs $7,187 a day, two ticks later at $10 a headline, and reading better wins back less than a quarter of that. As a second opinion beside the classifier the models make $48,351 and $48,477 a day: $6,322 and $6,448 more than the Newsroom, and $828 (± $311) and $955 (± $295) more than a second opinion that only repeats the classifier. A call score chosen on 24 other days changes nothing now, so the desk editor no longer lowers a language-model reader's minimum score.
  - **Real days: no reader made money.** No edge that pays was found. `npm run lab -- news --real` reads the recorded real days: 133 sessions from 2026-05-01 to 2026-11-09, six symbols (SPY, AAPL, MSFT, NVDA, TSLA, AMD) and 7,144 headlines published during the session, each read no earlier than its last edit. Every error is by day, not by headline. Every reader is traded beside coin-flip twins, bots told the same calls at the same moments with each direction decided by a coin, so reader minus twin is what the reader's directions were worth. At the shipped call score of 20 every setting of the four readers lost money after the pit's costs and the desk's bill: the best was the word counter at −$954 a day (± $175), and a bot with no desk makes $0. Each reader's call score and holding time were then chosen on one half of its days and judged on the other, both ways round, so that every day is judged at a setting chosen without it. The best that way was the word counter at −$51 a day (± $54), which at a score of 60 calls so rarely that it hardly trades.
  - **Real days: the classifier's calls lean the right way, by less than it costs to trade them.** Judged the same way, the house classifier's calls at a score of 60 or more beat their twins by $665 a day (± $230, t 2.9); chance gives the best of four readers a lead that clear 0.9% of the time. That is $47 a call where trading a call costs $72, so the classifier lost $520 a day (± $220). Ten minutes after such a call the price had gone the called way by 1.6 hundredths of a percent (± 0.7). It is not a firm finding, for three reasons. At the shipped score of 20 the lead is $390 a day (± $221), no more than chance gives. It is uneven: $962 a day (± $335) on the later 67 days and $363 (± $314) on the earlier 66. The later half holds the 44 days that were downloaded first and looked at while the test was being built, and the first cut of the test judged that half alone; judging both ways round was added when the lead turned out to sit there. And with the bot deaf through the first half hour of the session, when prices move two to three times as far as later in the day and about one call in fifteen is made, the lead is $218 a day (± $155).
  - **Real days: the language models did no better than a coin.** Under version 4 of the prompt, sent the ticker and the headline and nothing else, `gpt-6-luna` and `claude-haiku-5-5` have read all 133 days, 7,134 headlines each. At the shipped score they call about 9 headlines a day, and ten minutes after a call the price had gone the called way by −0.6 (± 1.1) and 0.9 (± 1.0) hundredths of a percent. Holding for five minutes they lost $1,475 (± $167) and $1,327 (± $175) a day, $536 of it the desk's bill at $10 a headline. Against their twins that is $105 behind (± $162) and $74 ahead (± $173). The twins lost $1,370 and $1,401 a day, so a reader must lead by that much to break even, and two errors above what was measured is about $220 and $420: a lead that pays is ruled out, a small one is not. With the bot deaf through the first half hour, where most of the classifier's lead was made, they trailed their twins by $294 (± $108) and $161 (± $105): there was no lead later in the day either. With the setting chosen as above (a score of 40 for both models and both halves) they trailed their twins by $146 (± $136) and $24 (± $48) and lost $1,078 (± $152) and $680 (± $52). By halves: on the later 67 days, held for the 70 seconds the earlier half chose, −$56 (± $67) and +$43 (± $32); on the earlier 66, held for the ten minutes the later half chose, −$237 (± $265) and −$93 (± $90). The earlier 66 days also test what this entry said at first. The models read the newest days first, 5,000 reads a day on the house keys, and when they had read only their latest 41 and 42 days a score of 40 held ten minutes led the twins by $486 (± $359) and $392 (± $229), which forty days could neither show nor rule out. On the 66 earliest days, read later, that setting did not lead: it trailed by the $237 and $93 above.
- **Not built:** options contracts, SEC filings and RSS as live sources, and news in the live pit.

### Lessons on the real screens (2026-11-11)

The two narrated tours pointed at the screen and the Academy's labs turned dials, but nothing walked a player through building a bot. The tutorial is now fourteen hands-on lessons (242 steps) played in the workshop, the pit and Live. The tours are gone.

- **The lessons**, by unit:
  1. Foundations: Your first bot, Watch it trade, Edit faster, Make the board yours (level 1).
  2. Making markets: Orders that wait (level 2), Quote both sides (level 3).
  3. Signals and edge: Hunt stale quotes (level 4).
  4. Risk, skill and the game: Chance and memory (level 5).
  5. News, borrowing and teamwork: Read the wire (level 6), Short it (level 7), A desk you can trust (level 8), Two bots, one radio (level 9), A model of your own (level 10).
  6. Going live: Lock in for the real session (the Live screen and the options).
- Each lesson builds something that works. Scored the way the campaign scores a run, the funds the lessons end with earn all three stars on levels 1, 2, 3, 4, 8 and 10, two on levels 5, 6 and 9, and one on level 7. Those stars count, so a player who finishes every lesson has 25 of the campaign's 30.

- **A lesson is data** (`apps/web/src/guide/walks/`, one file each). A step is a scene (a full-screen card that opens a lesson), something to look at, or something to do. A step says where it happens, what to ring, what must be true for it to count as done, and how the ghost would do it.
  - Checks look at the game's state (the playbook on the board, the fund, the run), never at how the player got there: a ticket added from the parts list, pasted or dragged counts the same. A step with several checks shows them as a tick list.
  - "Show me" plays the step's moves on the real controls: clicks, choices from a list, typing, right-click menus, keys and drags (`guide/auto.ts`). It never reaches into the store, so what is shown is exactly what the player can do, and the step's own checks decide whether it worked.
  - Controls are named the way the player reads them (`guide/find.ts`): the field labelled "Test", the button "Run session", the ticket whose sentence contains "Open P&L". A class name can change without breaking a lesson.
- **The coach** (`guide/Coach.tsx`) is a strip under the top bar, not a window over the game. It keeps one height from step to step so the screen under it does not jump. Until 2026-11-11 every other control kept working while a step was open; see "The lesson's lock" below for why that changed.
  - A step that asks for something moves on by itself a beat after its checks hold, and not while the player is still typing. A step that was already done on arrival waits for Next.
  - The ring follows the control for the step's next move and never takes a click. If the step's control is not on screen (a lesson picked up after a reload, say), the strip offers to start the step again.
  - A step can be passed over when it does not apply (`skip`): the ones that need the game server while it is off, for example.
  - The options menu is a modal dialog everywhere else. While a lesson plays it opens as a sheet down the side, so the strip, the ring and the ghost stay in reach.
- **A save space of its own.** Everything built in a lesson is kept under the lesson's own prefix (`walkSpace`), so a lesson never changes the player's campaign bots. Leaving keeps the place, and the main menu's Continue picks it up at the same step. A step in the pit needs a run, so a lesson picked up there goes back to the step that makes one. A finished lesson's fund becomes the player's own on that level if they have nothing there yet. Stars earned by a lesson's run count.
- **Where lessons are opened.** The first one opens by itself on a first visit. After that: the Academy's front page, the level a lesson is played on ("Lesson: ..." in the workshop), the pit's results, Live, and Continue or How to play on the main menu. Nothing is locked.
- **The Academy** is now the place lessons and labs are opened from (`academy/Hub.tsx`): six units, each with its hands-on lessons and its labs, and one card for the lesson to take next. The labs keep their own view, with a way back. Labs no longer unlock in order.
- **Everything a player can set is taught.** `guide/coverage.ts` lists it all: the board, a ticket's settings, every action, the mission bar, the fund, the news desk, the pit, Live and the options. Each lesson names the entries it teaches, and a test fails when an entry has no lesson. A new control needs an entry and a step.
- **More to set on the board.** A ticket can carry a note, be muted, or be folded shut with what is under it. "Mute the others beside it" leaves one rule running alone. A branch can be saved as a part of the player's own. Selecting Start names the bot. The Board menu folds or unfolds every branch, unmutes every ticket, and goes back to the starter or to the last run.
- **Narration.** Each step has a spoken line of 26 words or fewer beside its words on screen, recorded with the rest (`npm run voice`), and played only when the player presses the step's speaker. A lesson's lines are recorded knowing the two before them. With the labs' lines that is 273 clips, 36 minutes and 26 MB.
  - A step's line is said plainly (the `FIRM` reading), so its length is predictable. A lesson's opening card is left to the voice's own direction, which can linger: one of them ran to 16 seconds and was given the plain reading too.
  - In `npm run dev` the narrator asks the voice lab for each line, and the lab records any line it has not heard. The lesson tests shut the lab out, so a test run never sends a new line to be spoken.
  - The voice lab plugin used to import the narrator's lines, which made every lesson file part of the Vite config: one edit to a lesson restarted the dev server. It now loads the lines through the dev server (`ssrLoadModule`).
- **Tests.**
  - `apps/web/test/guide.test.ts`: every lesson is well formed, every step that asks for something has checks and can be shown, the coverage list is met, and a lesson's save space stays apart from the campaign.
  - `apps/web/e2e/lessons.spec.ts` plays every lesson from its first step to its last in a browser: "Show me" where a step asks for something, Next where it does not. The game server is stood in for, so no language model is asked anything and no bot is locked in for a real session.
  - With `LESSON_SHOTS=<folder>` the same run keeps a picture of every step, the height of the strip and the place of the ring at each one, and the saved game each lesson leaves. That is how the strip's height, the rings and the stars above were checked.
  - A browser test that needs a saved game writes it from an empty page of the same site and then opens the game (`apps/web/e2e/seed.ts`). The game now saves a moment after a first visit starts, and a saved game written into the running game could be written over.

### The lesson's lock, marks, and cards on everything (2026-11-11)

A player could wander out of a lesson, and often did. A test that presses four things the step did not ask for at every step of every lesson (`apps/web/e2e/stray.spec.ts`) stopped 12 of the 14 lessons before they finished: the main menu button ended the lesson without a word, a duplicated ticket put the bot over its slots, a deleted ticket left the ghost with nothing to press, and a click during "Show me" sent the ghost astray. "Take me back" only fixed being on the wrong screen.

- **The lock** (`guide/lock.ts`). While a step is open, only what the step is about answers the player.
  - A step that asks for something lets through the control with the ring on it, the entries of a menu the step opens, the keys its ghost presses, and whatever else the step names in `also` (the Ctrl+Z its words offer beside the Undo button). A step that only shows something lets nothing through. So does a step that is being shown, and one that is done.
  - It listens on the document before the game does (capture), and stops a real press or key there. What the ghost does is let through: its events are made by the page, not by a hand (`isTrusted`).
  - A ticket that may be pressed may not be carried, right-clicked or deleted unless the step's ghost does that too. A press that was let through as a click never becomes a drag: the board does not hear the pointer move.
  - Never locked: the lesson's own strip and its list of steps and lessons, pointing and scrolling, the cards on market words, the sound, the options button, the sound rows and Resume inside the options. The board's shortcuts stay locked even when one of those has the focus, because the workshop hears them wherever focus is.
  - A stopped press says so beside the pointer ("Not part of this step. Use the control with the gold ring."), the ring flashes, and a locked control loses its hand pointer before it is pressed (see below).
  - `npm run e2e` holds the lock to the lessons two ways. Every control the ghost uses must be one the lock lets a player use, and the first lesson is played from end to end with a real mouse and keyboard (`e2e/lock.spec.ts`).
  - When the lesson ends, nothing is locked.
- **Marks** (`guide/marks.ts`, `marks.json`): the fund every step of every lesson begins with, as the lesson's own ghost builds it. `npm run marks` writes them.
  - A lesson picked up part-way begins its step from the mark. Before, it began with whatever the player had left, so one slip was carried through every later step.
  - "Start this step again" puts the mark back. It is offered when a step's control is not on screen, and when a step was shown and is still not done.
  - "Show me" that cannot find its control puts the mark back and shows the step once more, so it works from any state.
  - The lesson test fails when a lesson no longer builds what its marks say. A step that was passed over when the marks were written has none, and begins with the next step's.
  - The step a lesson is picked up at waits 0.9 s before deciding whether to be passed over (`skip`), with its buttons held. The news desk has not yet heard from the game server at that moment, and the step for "the server is on" used to be passed over as if it were off.
  - The stray test also puts each lesson down and picks it up again at steps of its choosing.
- **The ring** is drawn on the part of a control that can be seen. It used to be drawn at a control's place whatever lay over it: across an open menu, or out on the analyst's column for a menu entry that had scrolled out of the menu.
  - It is cut off where the control's own panel cuts the control off, and hidden when something lies over the control's middle.
  - It sits under whatever opens over the game (the options sheet, the strip, a menu) and over one of those only when its control is inside it.
  - Menus are as tall as the window allows, so the whole Board menu shows without scrolling. In a short window the menu scrolls to the ringed entry by itself.
  - Menus were at layer 60, under the lesson's strip at 950. They are now over the strip and the ring, and under the cards that explain their entries. The ghost's cursor is over menus.
- **The browser tests run side by side**, eight at a time (`E2E_WORKERS`): every test has a profile and a saved game of its own. One or two at a time, the 28 lesson and stray tests took 9 to 13 minutes; they now take under 3.
- **The tests share the dev server.** A browser test reads the game's store through `window.tickerbots`, which `main.tsx` sets on the dev server only. The stray test leaves the voice lab alone: it is a tool of the dev server's, drawn over the strip, and an open lab hid "Show me" from the test for five minutes at a time.
- **Cards on tickets and settings** (`editor/explain.ts`). Pointing at a ticket's sentence says what it does in a sentence, with its size worked out: "Buys 25% of your cap, about 481 shares here, at once, at the Street price." Every field of the ticket editor has a card, and so has each choice in a list: "the Street price" and "the real price" say what they are and what the limit means against each.
  - The cap is the bot's money over the stock's price, times what its trade type lends. It is "about" because a day's opening price differs a little from day to day.
- **Size in shares.** Take, Post and Quote have a "size in" setting: percent of your cap, or shares. A ticket without the setting is a percentage, as before, so no saved bot or share code changes. In shares the size is a whole number up to a million, cut to what the cap leaves room for. It is taught in "Orders that wait".

### Plain words, the list of lessons, and the pointer (2026-11-11)

- **Plain words.** Lesson titles, step text, narrator lines and level briefs had drifted into figures of speech: "This board is the bot's whole brain", "the spread eats it alive", "a storm", "drowning in inventory", "run over by every story". A player who knows nothing about markets has to translate those twice. They now say what a thing is and what it does: "This board is your bot's playbook: the rules it trades by", "pays the spread on every trade and loses money all day", "the price starts to jump", "holds far too much". Level names (Ring the Bell, Spread Bites, Sniper) stay: they are names, and lessons and tests refer to them.
- **The list of lessons** (`guide/LessonMap.tsx`). The lesson's name on the strip, and the count line on a lesson's opening card, open a list: every step of this lesson on the left, every lesson by unit on the right, each with Finished, Carry on at step n, or Not started.
  - A step can be gone back to or skipped ahead to. It opens with the fund the lesson has built by then (its mark), as a lesson picked up from the menu does, so skipping ahead never leaves the player without the tickets the step talks about.
  - Another lesson opens as it would from the Academy: where it was left, or from the start once finished. The lesson being left keeps the furthest step reached.
  - Esc and a press outside close the list. Esc does not also open the options.
  - The list is one of the things the lock never stops (`.coach-map` in `lock.ts`).
- **The pointer.** Market words, the small i buttons and the chips under a level's name showed the question-mark pointer, and a locked control showed a no-entry sign. Both read as warnings. The words keep their dotted underline and show the ordinary arrow; a locked control loses its hand pointer and shows the arrow too, and a press on it still says why beside the pointer.

### A stock's day on the Live screen (2026-11-11)

- **Cards on the price board.** Pointing at a tile of "Prices by the second" opens a card of its numbers: the change since the previous session's close, the day's range, the change and range since the board's first second, the best bid and offer with the spread in cents and basis points, the shares of the last minute, trades a second and the day's shares. Counts are IEX's alone, and the card says so. Outside market hours the few quotes left stand dollars apart, so the card says "far apart" instead of printing a spread that means nothing.
- **A stock's day** (`apps/web/src/live/SymbolDetail.tsx`). Clicking a tile opens its day below the board, in place of the pit; a session keeps playing behind it. A click no longer chooses the lock-in symbol: the day has a button for that.
  - Panels: today's price (with the day's running VWAP and the previous close), the day in numbers, the stock against the market (SPY, or QQQ for SPY itself), headlines, the last 15 minutes by the second, the biggest one-minute moves with any headline from the 15 minutes before each, trading volume by the minute, and the spread through the day.
  - The player arranges them: drag by the grip (or Space and the arrow keys), a size button that steps through small, wide, big, full width and tall, a button to hide one, and a Panels menu to bring panels back or reset the layout. The layout is kept with the settings (`prefs.market`).
- **Where the numbers come from** (`apps/server/src/live/market.ts`): this machine's archive. The recorder rewrites the day's 5-second frames file every minute while the market is open; the server rolls it up to minute bars, finds the previous close in the frames of the session before (live, then SIP), and reads the last four news files for the stock's headlines. With the market-data keys set it also asks the vendor's news endpoint (a GET on the allowlist) for headlines newer than the archive, at most every five minutes a stock.
  - `GET /api/market/summary` (every stock's day) and `GET /api/market/symbol/:sym` (one stock in detail) answer only pages served from this machine, like the language-model routes: the data is the vendor's.
  - The always-on server serves them only after a restart.
- **New market words:** IEX, trading volume, VWAP, previous close.
- **Taught** in the go-live lesson: open a day, change a panel's size, close it (`live.detail`). The lessons' stand-in server sends two minutes of the feed and a made-up day, so the steps play in the browser tests (`e2e/market.spec.ts` holds the board on its own).
- "Against the market" compares the change since each one's first trade of the day. "Typical one-minute move" is one standard deviation of the minute-to-minute changes, in basis points.

### The private alpha, ranked matches and the menu's pit (2026-11-11)

- **A hosted build** (`apps/web/src/hosted.ts`, `VITE_HOSTED=1`). The game as a website for a few testers: static files from a Cloudflare Worker, saves in each tester's browser. What needs the game server on the owner's computer is left out, because vendor prices never leave that computer and model keys live there: the live screen, language-model readers, their keys and their two lessons. Its headers forbid eval, framing, indexing and other origins; zod now parses without eval for that reason. `docs/alpha.md` has the setup and the rules.
- **Deploys build the last commit, never the folder** (`scripts/deploy-alpha.ts`): a fresh worktree at HEAD, the checks and the unit tests, then the upload. The shared checkout often holds another session's half-finished edits.
- **Competitive is a pit, not a score table.** The first draft ranked each bot's score against the house on fixed days. The owner's steer: player bots against one another for Elo. So a ranked match seats two players' funds in a level's pit together, with the level's house traders as the market they both feed on (`runLevel` takes `guests`). On most levels the two change each other's day: two snipers halve each other's take, and a maker earns more when the other fund churns against it.
  - A match is three practice days, each run twice with either fund seated first. The seat turned out to matter very little (a fund against its own copy scores within a few dollars in either seat), and playing both removes what is left.
  - Every campaign level's pit is an arena, with its level's rules and its level's own slot limit. Ratings are per arena; the overall table adds up each player's gains over 1,200.
  - **House bots** keep every arena populated from the first minute: the level's starter, the fund its lesson ends with, and two of that with its numbers nudged (`jitter`). They carry made-up callsigns and a "House bot" mark. Never present them as people.
- **The service plays every match itself** (`packages/ladder/src/service.ts`): a browser sends a fund, never a score. A match costs 20 to 60 ms. It is one fetch-style function over SQLite, run inside a Durable Object on the alpha and on Node's SQLite in the tests, including the browser tests (`apps/web/e2e/ladderkit.ts`).
  - Signing in is a callsign and a sign-in code shown once. No passwords, no email addresses; hashes only.
  - Known gap: a match's answer carries both funds so the player's browser can replay any day in the pit. The game never shows the other bot's tickets, but developer tools would.
- **The Competitive screen** (`screens/Competitive.tsx`): join, pick an arena, enter the bot on your board, play, read the match run by run, watch any day in the pit. In the pit a ranked day shows the match in place of the level's stars and earns none.
  - In text a player reads it is never "the ladder": that word is the price ladder's. The pit's depth ladder also owns the class names `.ladder` and `.ladder-head`, so `styles/ladder.css` writes those two with their elements.
- **The pit behind the main menu is the real pit** (`ui/Backdrop.tsx`, `ui/pitShow.ts`). It plays real sessions from the simulation worker at 180 times real time: each level's lesson fund, sometimes against a second built bot, under made-up callsigns, with the final standings at each closing bell. It is inert and hidden from screen readers. Options, Main menu pit, holds it still or turns it off.
  - The days are chosen: a session tries up to 12 practice days in a row and plays the first on which the bot in focus ends in profit and ahead of every house trader. Unfiltered, the bots of levels 1, 2, 3 and 5 trail on most days. Every session is still a real simulation of a practice day, and says so.
- **Practice days in use:** 0 is a level's shown window, 1 to 20 its hidden days, 101 to 120 the analyst's, 70,000 and up ranked matches, 80,000 to 89,999 the menu's pit.
- **Stars say "or more".** "The star needs 8 of 10" read as exactly eight beside a bot that won ten.

### The lock, seen; free tools; the pit's clock (2026-11-11)

- **What is locked looks locked.** A locked control used to look no different until it was pressed. Now everything a step does not let through is drawn at half strength, and what the step is about keeps its full strength. A panel with nothing of the step's in it dims as a whole; one that holds the step's control stays lit and its other controls dim one by one.
  - Half strength keeps body text at 4.6 to 1 or better. Small muted text gets faint, so a step can name what its words ask the player to read (`read`), and that stays bright.
  - The coach marks what is bright (`guide/dim.ts`) and the styles dim the rest, in about 0.16 ms a pass. A step that is done keeps what it lit until the next step, so nothing flashes between steps.
- **Tools that cannot change where a lesson is going answer at every step** (`TOOLS` in `lock.ts`): the pit's play, fill jumps, slider and speeds, a click on the chart, the feed's tabs, the Test arena's slider and Follow live, the board's zoom and view switches, and opening and shutting the analyst's cards.
  - Folding, the results' Close and Show results, and "which bot to follow" stay locked, because each can hide or change what a later step rings.
- **The lesson holds the pit's clock.** A session used to play on under the lesson, reach its bell and open the results over whatever the step had ringed. Each step in the pit now says what it wants of the session (`pit` on the step), and the coach sets it as the step begins. A step about something else has the clock held and the results kept away, even when the player runs the session out. A step about the results has them open whatever the transport does. A step that asks for the session to be played out is passed over when it already has been.
- **Found on the way:** "Show me" could not drag on a board zoomed in past what fits (the ghost now fits the board first); Undo and Redo steps picked up with no history could not be done; a step done on arrival, undone and done again waited for Next for ever.

### Tutorial on the menu, hints in the campaign, labs in the Academy (2026-11-11)

- **The main menu** is Tutorial, Campaign, Competitive, Academy, Test arena, Options. "Continue" is cut: it went where Campaign goes. Tutorial takes its place and lists the four lessons of level 1 and the two screen tours, each with where the player stopped.
- **The nine level lessons became their level's hints** (`Walk.kind: 'hints'`, `guide/hints.ts`). The owner's steer: a short tutorial, then freedom, with the teaching available rather than imposed. Hints are off until the player switches them on, and they are the same steps on the same strip, but:
  - Nothing is locked or dimmed, Next is never disabled, and a step's place and pit scene are set when the player arrives at it and never held.
  - They are read on the player's own campaign fund for the level, with the workshop's slot limit and stars as in any run: `walk` stays null, so there is no separate save space.
  - A fund is put on the board only when the player asks, exactly as the step's mark keeps it, so marks.json is unchanged and the lessons' tests hold the same funds.
  - Every step id, narrator line and mark stayed valid, so nothing was re-recorded but one line that leaned on "the lesson before".
- **One switch.** Hints were first a switch on each level with a default in the options. That was dropped the same day: a player who switched hints on at level 2 met level 3 without them. `prefs.levelHints` is now the one setting, in a level's workshop and in the options.
  - On a level where the player has built something, the game asks once: start from the hints' fund, keep theirs and read along, or not now. "Not now" keeps the strip away on that level until "Show hints here".
- **The fund hints replace is kept whole.** Versions hold playbooks only, so "saved as a version" lost a player's news desk and trade types. The kept fund is a mark of the level's own save keys (`hintsAt[level].mine`), restored with `putMark` by "Put my fund back". It is the fund from before the hints first replaced it.
- **No opening card in hints.** A lesson's full-screen card is too much for an optional aid: in hints a `scene` step is an ordinary strip step, and nothing covers the workshop.
- **Taught** in the tutorial's second lesson (`tp-hints`, `level.hints`): a step that says what hints are and where the switch is. The switch itself is not on level 1, so the step rings the options button.
- **The Academy is the library of labs.** Its front page lists labs by chapter and, under each chapter, the campaign levels where the same ideas are played with hints. It lists no lessons.
- **Old saves:** progress part-way through one of the nine former lessons, kept in that lesson's own save space, is no longer read.

### Going back, slips, and words with two senses (2026-11-13)

The owner played the tutorial and reported five things. Four are here; the narrator's lines follow in their own entry.

- **Back locked the player in.** Back keeps the fund, so a step gone back to was done already, but a check on something passing (which ticket is selected, a word that was pointed at) no longer held, and Next stayed shut until the step was done over. The lesson now keeps the furthest step its fund has been taken to (`walk.far`): Next answers on any step before it.
  - A step found done on the way back used to answer on nothing ("This step is already done"), so a typo in a note or a number could never be put right. It now answers on everything its ghost uses, and does not move on by itself. Undone by the player's own hand, Next waits until it is put right or started again.
  - A step opened from the list of steps starts from its mark, with nothing later built, so it is the furthest again. So is the step that makes a run, when a step in the pit finds the run gone.
- **A list would not take a choice from the mouse.** This was not the lock. A browser says a choice from an open list twice: `input`, then `change`. The list's card (`Tip`) is put away on `input`, which drew the list again with the old choice before React heard `change`, and the choice was lost. It happened whenever the card was still showing, in or out of a lesson; the arrow keys got through on the second press, once the card was gone. The editor's lists now take the choice on whichever of the two comes first.
  - Playwright's `selectOption` says both in one breath and never showed it. It was found by driving the installed Chrome with a real pointer on a private X display, and `e2e/mend.spec.ts` now chooses the way a browser does.
- **A slip could not be taken back.** The lock decided which control answered, not what it could do. In "Edit faster" a part let go in the wrong slot stayed there: the next ring was on a field, the ticket could not be carried or deleted, and two steps later the bot was over its slots for good.
  - A step that carries a ticket now says where it lands, with the `drag` move its ghost already had: before, after or under another ticket. The workshop asks before anything lands (`guide/gate.ts`). Anywhere else no slot lights up, the ticket goes back, and the strip says why. A click on a part that the step means to be carried is not added either.
  - A list the step asks for a choice from offers that choice only: the others are shut while the step is open (`narrow` in `guide/dim.ts`).
  - A key the ghost presses on a ticket answers only while that ticket is the selected one, and not on another ticket that has the focus. Ctrl+V pressed before the new check was clicked used to paste beside the ticket just copied.
  - "Start this step again" is offered as soon as the fund has changed under an open step, not only after "Show me" has failed. At the furthest step it puts the mark back; on a step the player came back to it puts back what they found there.
  - The other way round was considered and dropped: letting a player edit or delete the tickets they added. It needs the lock to know whose each ticket is, and it still lets a lesson's bot drift from what the later steps point at.
- **Words with two senses** got the market's card in their everyday sense: "tick Invert", "show a tick", "share code", "the desk they share", "a rule that takes a profit", "takes rating points", "click it again to stop", "the slot just after the stop", "the size button", "the trade type caps it". Every marked word of the lessons and the labs (1,623) was listed with its context, and the words that have a second sense were read one by one; the everyday phrasings are now plain (`PLAIN` in `analyst/terms.ts`). A phrase that keeps only its verb plain ("takes" in "takes every ticket off") leaves the market word after it to be marked.

### Lists, menus and fewer words (2026-11-13)

The owner asked for lists and menus that look like the rest of the game, for the editor to lose the buttons the ticket's menu already has, and for the words a lesson already says to come off the screens.

- **Lists are the game's own.** A browser drew every `<select>`: its own chevron against the right edge and, open, a grey system list. Lists are now styled once, on the element, in `base.css`, so a list added later looks the same without being told to. Closed, a list is a field like the others, with the game's chevron (the corner of a square, as on a branch's fold tab) 12 px clear of the edge. Open, it is a card like the plain-English ones: a deck, a hairline, a gold top edge, corners cut to the octagon; the choice made is ticked in gold, a shut choice is faint, and the chevron turns over. This uses Chrome's `appearance: base-select`. A browser without it keeps its own open list and still gets the closed field and a chevron drawn in the background.
  - While a list is open, the card of the field under it is put away: the list's entries carry their own explanations, and the card only peeked out from behind it.
  - A styled list is only as wide as the choice it shows, where the browser's list was as wide as its widest choice; it would grow and shrink with the choice and move the fields beside it. `ui/lists.ts` measures every list's choices in its own type and gives it its widest width again (within a pixel of the browser's), and watches for lists added later.
  - An open list is now part of the page, so a test can click an entry in it the way a player does (`e2e/mend.spec.ts`). The earlier lost-choice fault would have shown there.
- **Menus are cards too.** The options menu, the level menu and a lesson's list of steps take one frame (`.pop`), the same as the plain-English cards. A ticket's menu opens with that ticket's head, drawn as on the board: its kind's colour down the left edge, "If" or "Do", and its sentence. Entries are tiles on the deck that light with a gold notch, shortcuts sit in a hairline chip like a ticket's note mark, and the second-page chevrons are the same as a list's.
- **The editor is the ticket's settings and nothing else.** Muted, Move earlier, Move later and Delete were in the ticket's menu too; they are gone from the editor. The settings keep their spacing; the Note, with the buttons gone from its row, takes the rest of the row, and a row of its own when less than 340 px is left.
  - Spreading the settings over an even grid across the editor was tried and dropped at the owner's word: it moved every field the lessons' steps point at.
  - The lessons and hints that pressed Move earlier, or ticked Muted, now right-click the ticket and choose the entry: "Your first bot" (its first use of the menu, which "Edit faster" then builds on), "Board tools", and the hints of levels 3, 7 and 9. Level 4's hints, which pressed the editor's Delete, now press the Delete key.
- **Words a lesson already says are off the screens.** The line over the playbook ("Each tick your bot reads from Start, top to bottom...", which also said top to bottom of a board read left to right), the line under Parts, the note on Start in the editor, the second half of the empty editor's line, and the main menu's "Practice markets, modelled on real sessions. No real money, no real orders." The first lesson pointed at "tick" in the playbook's line to show a word's card; it now points at "tick" in its own sentence. The empty editor's i card now names the ticket's menu.

### The narrator reads the step (2026-11-13)

A step's spoken line was a second text: 26 words or fewer, written beside the words on screen. A player who pressed the speaker and read along heard something else than they read ("Click the pale ticket. It's a check." under "Click the pale ticket that says Position = 0%. A pale ticket is a check: ..."). The owner asked for the voice to match the text.

- **A step is read as it is written** (`voice/speak.ts`): its title as a sentence, then its words. The 258 hand-written lines are gone, and a step's line can no longer drift from its text, because there is one text.
- **Only the signs are said aloud.** "P&L" is "P and L", "-20" is "minus 20", "50bp" is "50 basis points", "Position = 0%" is "Position equals 0 percent", "Ctrl+Z" is "Control Z", "1000×" is "1000 times", "1¢" is "1 cent". The tests of a ticket are said in the editor's own words: "is above", "is below", "equals". Money, counts and times of day go to the voice as they stand.
  - A step can still give a line of its own (`say`), for words that cannot be read as they stand. None does. The test holds such a line to the step: 85% of the words on screen, in order.
- **Longer clips.** A step runs to 69 words where the old line ran to 26, so a step's clip may be up to 40 seconds; a cue still has to fit its move in 14. The lessons’ lines come to about 10,300 words in place of 4,700, so recording them again is a little over twice the minutes.
- A lab's opener and the cues are unchanged: they have no words of their own on screen.

### Finishing, and the crypto campaign (2026-11-16)

The owner asked for the game to be finished and for a crypto mode with its own trading settings. An audit
listed what a finished game lacked (a black page on any error, saves read unchecked, a run that could hang,
no credits, no CI, figures of speech in the words); that is all done, and so is a second campaign.

- **The engine learns a coin market's rules**, all off by default so that a stock pit plays bit for bit as
  before (`packages/engine`, `test/coin.test.ts`):
  - fees as a share of a trade's value beside the fees per share (`takerPpm`, `makerPpm`, `flattenPpm`,
    held below one another so no rebate loop is possible);
  - no wind-down, and a close at the Street's price where there is no closing price (`flattenAtTouch`);
  - funding: every `fundingEvery` ticks a unit on a perpetual account pays or is paid the frame's rate
    on its position (`AccountSpec.perp`; a new `funding` part of the P&L split);
  - isolated margin beside cross: only the margin set aside for a position, its cost over the leverage,
    stands behind it (`AccountSpec.isolated`, `marginBehind`);
  - reduce-only orders, cut back to the position they would close and pulled when there is none;
  - synthetic days that carry a funding rate (scripted steps, and a lean on the recent trend) and waves
    of forced closes (traded volume, a column the bots can read) with a rebound after each.
- **Lots.** The engine counts whole lots and prices a lot, so a coin trades at a price like a stock's: a lot
  is 0.01 BTC, 0.1 ETH, 1 SOL, 1,000 DOGE. Nothing a player reads says "lot": `apps/web/src/ui/market.ts`
  shows coins and the price of one coin, and a ticket's distances are price steps ($1 on BTC).
- **Six levels in two chapters** (`packages/content/src/crypto.ts`). Each starter fails for the reason the
  level teaches, and funds that earn every star are pinned in `packages/content/test/cryptoFunds.ts`:
  - C1 Never Closes (BTC, spot): buy and hold gives a rally back; a rule to get out earns every star.
  - C2 Leverage (ETH, perpetual): 20× is closed by force by a squeeze inside the fall; 5× is not, and a
    guard on the room left makes 20× safe.
  - C3 Funding (SOL): the long pays more in funding than the rise gives; the short is paid it.
  - C4 Cash and Carry (BTC, two bots): the coin held against a short perpetual earns the funding; a 6%
    squeeze closes the short on 20× isolated margin, not on cross.
  - C5 Cascade (DOGE): buying the fall is closed by force; waiting until the forced selling stops (ten quiet
    ticks, not two: a wave comes in two legs) earns every star.
  - C6 The Exchange (BTC, Scalper and Maker, up to 50×): everything at once.
- **Words.** Coin market, spot, perpetual, funding, leverage setting, isolated and cross margin, price step,
  wave of forced closes, squeeze and reduce-only order are in the glossary. On practice days the funding
  rate follows the day's script and a wave gives back about half its move; every number that shows money
  from either says so beside it.
- **The client.** `prefs.campaign` is the campaign the game is on, switched in the Campaign list and over
  Competitive's arenas; levels are numbered within their campaign (`levelName`). The workshop's fund bar
  has a perpetual's leverage and margin, the parts list a "Check the coin market" group, the analyst a
  Funding card; the pit a funding readout and payments, the room before a forced close, and a band on the
  chart for each wave. The coin levels have hints, their arenas house bots, and the Academy a sixth chapter.
  The last level of either campaign says which campaign is finished and, while the other has a star to
  earn, offers its first open level beside Competitive.
- **The main menu.** The tutorial is optional: Skip sits in the Tutorial row, and nothing opens by itself on
  a first visit. Above the entries the menu offers the lesson while the tutorial is on, then a campaign
  goal (the next star to earn) and a Competitive build. "Continue" never came back.
- **A game that does not die silently.** A crash screen in place of a black page; saved games versioned and
  checked part by part (`save/read.ts`), with an unreadable one put aside; a strip when the browser will not
  save; one tab never writes over another's newer game; a copy of the game in a file; every failure of the
  simulation worker ends in a sentence and a way to try again; the version in the options.
- **Also:** checks, unit tests and browser tests on GitHub for every push; Competitive keeps no network
  address and lets a player withdraw a bot or delete a callsign; Credits with the licence notices; the
  audit's 25 figures of speech in plain words; a `<main>` and a heading on every screen, a skip link, and
  the focus on a new screen's heading.
- **Hints and labs for the coin levels.** Each of C1 to C6 has hints that build, on the real screens, a fund
  that earns all three stars, and that fund is the arena's house bot. Between them they teach the leverage
  setting (C2, C6), cross margin (C4), the reduce-only Post (C6) and the coin readings; C1's first step
  says what the crypto campaign is, and C6's hints begin with the bot C5's hints build. The Academy's
  sixth chapter, Coin markets, has labs on the room a leverage setting leaves (a18), who pays funding and
  what stepping out of a payment costs (a19), and waiting out the pause between a wave's legs (a20).
- **Not built:** coins on real prices (the Test arena stays on US stocks), hidden bots in Competitive (a
  match's answer still carries both funds), and Firefox and WebKit in the browser tests.
