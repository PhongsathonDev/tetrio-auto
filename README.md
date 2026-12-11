# TETR.IO Auto

![Version](https://img.shields.io/badge/Version-1.19.6-blue?style=flat-square)
![Manifest](https://img.shields.io/badge/Manifest-V3-green?style=flat-square)
![Browser](https://img.shields.io/badge/Browser-Chrome_Edge-orange?style=flat-square)
![Simulator](https://img.shields.io/badge/Simulator-Rust_Node.js-red?style=flat-square)

A TETR.IO auto-play bot (Chrome and Edge Manifest V3 extension) paired with a 60 FPS offline physics simulator in Rust and Node.js. It reads `gsm.board` and `gsm.falling` directly from the game client and queues inputs into TETR.IO's internal `esm` system without OCR or screen capture.

> **Note:** TETR.IO is not built for automated play in ranked or online matches, and using bots online can affect your account or rating. When testing live, use `Human` mode with a safe human delay (`60-100 ms`), and raise `Speed (ms)` if the board ever resyncs.

## How it works

The planner evaluates placements using Dellacherie-based heuristics, SRS / SRS+ / 180-degree rotation kicks, T-Spin and All-Mini+ spin detection, gravity-aware BFS reachable path search, Hold-aware 2-ply / adaptive 3-ply & 4-ply lookahead, and an exact Perfect Clear (PC) solver.

- **Solo and online modes:** Runs in Solo (`40L`, `Blitz`, `Zen`), `Quick Play / Zenith Tower` (`keyboard` input), and online rooms (`socket` input with a 500 ms ack window, a 34 ms minimum delay clamp, and no auto-retry).
- **Humanized timing:** Includes `Bot` and `Human` modes with five `Human Style` levels (`Beginner`, `Casual`, `Balanced`, `Pro`, `Master`), quantized subframe key events, DAS/ARR finesse, and a `6-240 ms` speed slider.
- **100% client-side:** No game state or telemetry leaves your machine.
- **60 FPS offline simulators:** Test heuristics, kicks, Season 2 B2B Surge, All-Mini+, garbage cancellation (1:1 cancel and 8-line cap), incoming garbage (`vs`), 10-floor Quick Play / Zenith Tower (with Climb Speed, KOs, Fatigue, and Hyperspeed), and 2-board duels offline in Node.js (`sim.js`) or native Rust (`rust/sim-app`, roughly 32x-60x faster via bitboards and `rayon`).

## Strategies

All 11 strategies adapt to stack height, garbage holes, and incoming pressure, shifting into downstacking or survival when the board gets messy and returning to their main plan once the stack recovers.

| Strategy | Focus |
|---|---|
| `Clean / Downstack` | Low, flat stacking and clearing garbage holes |
| `Tetris / B2B` | Classic 9-0 well stacking for Back-to-Back Quads |
| `T-Spin / B2B` | T-Spin Doubles/Triples and Back-to-Back pressure |
| `TST / Openers` | Opener setups (TST, DT Cannon, C-Spin) transitioning into midgame |
| `TSD Hybrid / Downstack` | Opportunistic TSDs with automatic downstacking under pressure |
| `B2B Surge` | Building long B2B chains to fire Season 2 Surge attacks |
| `Stall / Attrition` | Low-profile defensive survival and combo cancelling |
| `All Clear / PC` | Perfect Clear hunting with the exact PC solver |
| `Zenith 6-3 Surge` | 6-3 stacking tuned for Zenith Tower and Surge pressure |
| `B2B Combo` | Sustained 9-0 B2B chains, All-Spin Minis, and combo chaining with 4-ply spin/downstack search |
| `Quick Play 5000+` | Zenith Tower climbing with controlled Surge releases and Fatigue-aware safe height |

## Installation (Chrome / Edge)

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode** in the top right.
3. Click **Load unpacked** and select this `tetrio-auto` folder.
4. Open <https://tetr.io/>.
5. *(Optional)* Import [config.ttc](config.ttc) in TETR.IO Config to match the recommended handling settings (`0F ARR`, `5.2F DAS`, `0F DCD`, `INF SDF`).

The **TETR.IO AUTO** panel appears in the bottom-right corner. You can drag the header to move it or click `−` to collapse it.

## Controls and hotkeys

| Control | Function |
|---|---|
| `START (Alt+B)` | Start or stop the bot (`Alt+B`) |
| `Mode` | Toggle `Bot` / `Human` (`Alt+M`) and pick a `Human Style` (`Beginner` to `Master`) |
| `Strategy` | Pick one of the 11 playstyle strategies |
| `Speed` | Adjust delay in `ms` (`6-240 ms`) with the slider, `−` / `+` buttons, or `Alt+[` / `Alt+]` |
| `2-ply` / `Tucks` | Toggle next-piece lookahead and underhang tucks |
| `Retry` | Automatically click `AGAIN` / `RETRY` after a game ends (Solo only) |
| `Copy Log (Alt+L)` | Copy the live session log and telemetry summary to clipboard (`Alt+L`) |

- **Solo:** Enter a mode, press `START (Alt+B)`, and start playing.
- **Online:** Join a room or match first, then press `START (Alt+B)`. The bot starts once the countdown finishes.
- **Quick Play / Zenith Tower:** Uses `keyboard` input over an online session, so the bot queues fast multi-column moves instead of single-step `socket` moves.

## Offline simulators

### Node.js (`sim.js`)

```bash
npm run check
npm run test:rules
node sim.js --strategy all --scenario 40l --seeds 4 --sdf 41 --baseline-check --verbose
node sim.js --strategy hybrid --scenario cheese --seeds 5 --save sim_cheese.json
node sim.js --strategy quickplay --scenario quickplay --seeds 5 --verbose
node sim.js --duel hybrid:tetris --seeds 6 --verbose
```

### Native Rust (`rust/sim-app`)

```bash
cargo test --manifest-path rust/sim-app/Cargo.toml
cargo build --release --manifest-path rust/sim-app/Cargo.toml
./rust/sim-app/target/release/sim-app --strategy all --seeds 10
./rust/sim-app/target/release/sim-app --strategy quickplay --scenario quickplay --seeds 5 --verbose
./rust/sim-app/target/release/sim-app --strategy b2bcombo --scenario vs --incoming-apm 80 --seeds 5 --verbose
./rust/sim-app/target/release/sim-app --duel matrix --seeds 6
```

## Project structure

- `manifest.json`: Chrome/Edge Manifest V3 config loading `extension/` into the `MAIN` world
- `package.json`: Syntax, manifest, and rule-parity scripts (`npm run check`, `npm run test:rules`)
- `config.ttc`: Recommended TETR.IO handling preset (`0F ARR`, `5.2F DAS`, `0F DCD`, `INF SDF`)
- `extension/hook.js`: TETR.IO game instance and input queue hook (`window.__TA`)
- `extension/strategies.js`: 11 adaptive playstyle presets (`window.__TA_STRATEGIES`)
- `extension/config.js`: Defaults, Dellacherie weights, and `Human Style` profiles (`window.__TA_CORE`)
- `extension/planner.js`: Board evaluation, SRS/SRS+ kicks, All-Mini+/T-Spin detection, gravity-aware BFS, lookahead, and Exact PC Solver (`window.__TA_CORE.planner`)
- `extension/executor.js`: Input queue state machine (`tick()`), Hold logic, telemetry logs, and `window.__TA_BOT`
- `extension/ui.js`: Shadow DOM control panel and keyboard shortcuts
- `extension/icons/`: Extension icon assets (`16`, `32`, `48`, `128` px)
- `sim.js` + `sim/`: 60 FPS Node.js simulator (`engine.js`, `quickplay.js`, `sandbox.js`, `duel.js`, `stats.js`, `test-rules.js`, `cli.js`)
- `rust/sim-app/`: Native Rust simulator (`bot.rs`, `engine.rs`, `quickplay.rs`, `rules.rs`, `planner/{strategies,eval,search}.rs`)
- `sim_units/` & `sim_planner/`: Bridge modules for `rust/sim-rules` and `rust/sim-planner` parity checks
- `TETRIO_RULES.md`: Verified TETR.IO Season 2 rules, kicks, and engine quirks
- `STRATEGY_SCORES.md`: Benchmark scores across strategies
- `ROADMAP.md`: Planned features and completed milestones
- `AGENTS.md`: Development, parity, and safe testing rules
