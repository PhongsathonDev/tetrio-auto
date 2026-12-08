# TETR.IO Auto

![Version](https://img.shields.io/badge/version-1.17.7-blue?style=flat-square)
![Manifest](https://img.shields.io/badge/Manifest-V3-green?style=flat-square)
![Browser](https://img.shields.io/badge/Browser-Chrome%20%7C%20Edge-orange?style=flat-square)
![Simulator](https://img.shields.io/badge/Simulator-Rust%20%2B%20Node.js%20(60%20FPS)-red?style=flat-square)

A TETR.IO auto-play bot (Chrome and Edge Manifest V3 extension) paired with a 60 FPS offline physics simulator in Rust and Node.js. It reads `gsm.board` and `gsm.falling` directly from the game client and queues inputs into TETR.IO's internal `esm` system without OCR or screen capture.

> **Note:** TETR.IO is not built for automated play in ranked or online matches, and using bots online can affect your account or rating. If the board resyncs, switch to `Human` mode and raise `Speed (ms)` (for example, `100-125 ms`).

## How it works

The planner evaluates every rotation and column with Dellacherie-based heuristics, SRS / SRS+ / 180-degree rotation kicks, T-Spin and All-Spin detection, 2-ply / adaptive 3-ply lookahead, Hold optimization, and an exact Perfect Clear (PC) solver.

- **Solo and online modes:** Runs in Solo (`40L`, `Blitz`, `Zen`), `Quick Play / Zenith Tower` (`keyboard` input), and online rooms (`socket` input with a 500 ms ack window and no auto-retry).
- **Humanized timing:** Includes `Bot` and `Human` modes with five `Human Style` levels (`Beginner`, `Casual`, `Balanced`, `Pro`, `Master`) and a `6-240 ms` speed slider.
- **100% client-side:** No game state or telemetry leaves your machine.
- **60 FPS offline simulators:** Test placement heuristics, kicks, Season 2 B2B Surge, All-Mini+, garbage cancellation (1:1 cancel and 8-line cap), and 2-board duels offline in Node.js (`sim.js`) or native Rust (`rust/sim-app`, roughly 32x-60x faster via bitboards and `rayon`).

## Strategies

All 9 strategies adapt to stack height, garbage holes, and incoming pressure, shifting into downstacking or survival when the board gets messy and returning to their main plan once the stack recovers.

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

## Installation (Chrome / Edge)

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode** in the top right.
3. Click **Load unpacked** and select this `tetrio-auto` folder.
4. Open <https://tetr.io/>.

The **TETR.IO AUTO** panel appears in the bottom-right corner. You can drag the header to move it or click `-` to collapse it.

## Controls and hotkeys

| Control | Function |
|---|---|
| `START (Alt+B)` | Start or stop the bot (`Alt+B`) |
| `Mode` | Toggle `Bot` / `Human` (`Alt+M`) and pick a `Human Style` (`Beginner` to `Master`) |
| `Strategy` | Pick one of the 9 playstyle strategies |
| `Speed` | Adjust delay in `ms` (`6-240 ms`) with the slider, `-` / `+` buttons, or `Alt+[` / `Alt+]` |
| `2-ply` / `Tucks` | Toggle next-piece lookahead and underhang tucks |
| `Retry` | Automatically click `AGAIN` / `RETRY` after a game ends (Solo only) |

- **Solo:** Enter a mode, press `START (Alt+B)`, and start playing.
- **Online:** Join a room or match first, then press `START (Alt+B)`. The bot starts once the countdown finishes.
- **Quick Play / Zenith Tower:** Uses `keyboard` input over an online session, so the bot queues fast multi-column moves instead of single-step `socket` moves.

## Offline simulators

### Node.js (`sim.js`)

```bash
npm run check
npm run test:rules
node sim.js --strategy all --scenario 40l --seeds 4 --sdf 6 --baseline-check --verbose
node sim.js --strategy hybrid --scenario cheese --seeds 5 --sdf 6 --save sim_cheese.json
node sim.js --duel hybrid:tetris --seeds 6 --sdf 6 --verbose
```

### Native Rust (`rust/sim-app`)

```bash
cargo build --release --manifest-path rust/sim-app/Cargo.toml
./rust/sim-app/target/release/sim-app --strategy all --seeds 10
./rust/sim-app/target/release/sim-app --duel matrix --seeds 6
```

## Project structure

- `manifest.json`: Chrome/Edge Manifest V3 config loading `extension/` into the `MAIN` world
- `package.json`: Syntax and rule-parity scripts (`npm run check`, `npm run test:rules`)
- `extension/hook.js`: TETR.IO game instance and input queue hook (`window.__TA`)
- `extension/strategies.js`: 9 adaptive playstyle presets (`window.__TA_STRATEGIES`)
- `extension/config.js`: Defaults, Dellacherie weights, and `Human Style` profiles (`window.__TA_CORE`)
- `extension/planner.js`: Board evaluation, SRS/SRS+ kicks, T-Spin detection, lookahead, and Exact PC Solver (`window.__TA_CORE.planner`)
- `extension/executor.js`: Input queue state machine (`tick()`), Hold logic, and `window.__TA_BOT`
- `extension/ui.js`: Shadow DOM control panel and keyboard shortcuts
- `sim.js` + `sim/`: 60 FPS Node.js simulator (`engine.js`, `sandbox.js`, `duel.js`, `stats.js`, `test-rules.js`, `cli.js`)
- `rust/sim-app/`: Native Rust simulator (`planner/{strategies,eval,search}.rs` mirrored 1:1 with `extension/`)
- `TETRIO_RULES.md`: Verified TETR.IO Season 2 rules, kicks, and engine quirks
- `STRATEGY_SCORES.md`: Benchmark scores across all strategies
- `ROADMAP.md`: Planned features and improvements
- `AGENTS.md`: Development, parity, and safe testing rules
