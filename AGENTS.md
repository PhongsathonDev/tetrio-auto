# Project Instructions for AI Agents (`tetrio-auto`)

Read and follow these rules on every task in this repository. Before modifying placement heuristics, rotation kicks, B2B/Surge/Combo/Garbage scoring, `sim/`, or `rust/sim-app`, read [`TETRIO_RULES.md`](TETRIO_RULES.md) so you follow verified TETR.IO rules and engine quirks instead of guessing.

## 1. Safe Live Testing Speed (Anti-Disconnect / Anti-Cheat Rule)

- **NEVER** use fast `Bot` mode or low `speedMs` values when testing live on `https://tetr.io/` (especially with a signed-in account), because excessive speed or robotic timing triggers TETR.IO anti-cheat / disconnects / bans.
- Always test live in **`Human` mode** (`Balanced` or `Pro`) with `speedMs` in the safe human range **`100-125 ms`**.
- Always prototype, benchmark, and verify placement/kick heuristics offline in the Rust simulator (`rust/sim-app`) and/or Node simulator (`sim.js` -> `sim/`) first before running a live browser test (see Section 5).
- When debugging live via `browse` MCP, inspect gameplay live (screenshots + temporary `[TA-...]` console logs + `FULL STATS`), and **always remove temporary debug logs** and close test tabs before finishing.

## 2. Version Bump on Every Change

- **Every time you modify extension behavior or files** (`extension/*.js`, `manifest.json`), **always increment `"version"` in `manifest.json`** (and keep `package.json` `"version"` aligned) before finishing:
  - **Patch (`x.y.Z+1`)**: bug fixes, weight/heuristic tuning, UI tweaks, refactors, execution fixes.
  - **Minor (`x.Y+1.0`)**: new strategy in `extension/strategies.js`, new feature, or major capability upgrade.
- After the final edit:
  - Run `npm run check` (validates `manifest.json` JSON and runs `node --check` on all extension, simulator, and unit JS files).
  - Run `npm run test:rules`.
  - Confirm no temporary `[TA-...]` debug `console.log` statements remain.
  - Remind the user to click **Reload** on the unpacked extension in `edge://extensions` (or `chrome://extensions`).

## 3. Architecture & UI Guardrails

- Extension files live in `extension/` and load into TETR.IO's `MAIN` world in the exact order defined by `manifest.json`:
  `extension/hook.js` -> `extension/strategies.js` -> `extension/config.js` -> `extension/planner.js` -> `extension/executor.js` -> `extension/ui.js`.
- Keep all placement strategies cleanly inside `window.__TA_STRATEGIES` in `extension/strategies.js` without duplicating logic across strategies.
- Keep module boundaries clean:
  - `extension/hook.js` — TETR.IO game instance capture (`window.__TA`)
  - `extension/strategies.js` — strategy presets (`window.__TA_STRATEGIES`)
  - `extension/config.js` — settings, `HUMAN_STYLES`, Dellacherie `WT` (`window.__TA_CORE`)
  - `extension/planner.js` — board evaluation, SRS kicks, T-spin & placement search (`window.__TA_CORE.planner`)
  - `extension/executor.js` — input queue sender, `tick()` state machine, `window.__TA_BOT`
  - `extension/ui.js` — Shadow DOM panel & hotkeys
- Keep the UI flat monochrome dark (`#121214`), with `ms`-only speed slider (`6–240 ms`) and 5 `Human Style` levels (`Beginner`, `Casual`, `Balanced`, `Pro`, `Master`). Do **not** re-introduce `PPS` mode, `Profile`, `Panic`, `Preset`, or `Online` blocking toggles.

## 4. Git Commit & Push Workflow

- After completing and verifying a new feature, strategy, fix, or meaningful doc/simulator update (with `manifest.json` version bumped when extension files changed, checks passing, and all temporary `[TA-...]` debug logs removed), **commit and push directly to GitHub (`origin/main`)** as appropriate.
- Stage only clean project files (respect `.gitignore`; never commit temporary scratch scripts, debug logs, `sim_*.json`/`sim_*.csv` exports, or OS junk like `desktop.ini`), write a clear concise commit message (e.g. `feat: ...`, `fix: ...`, `docs: ...`), and verify `git status -sb` is clean after pushing.

## 5. Fast Offline Simulation (`rust/sim-app` & `rust-anything`)

- **Prefer `rust/sim-app` for fast offline testing & benchmarks** (`~32x–60x` faster than `sim.js` via bitboards + `rayon` multi-threading):
  - Run `.\rust\sim-app\target\release\sim-app.exe` (e.g. `--strategy all --seeds 10`, `--duel matrix --seeds 6`, `--mode bot --speed 28 --seeds 5 --verbose`).
  - `rust/sim-app/src/planner/` mirrors the extension modules 1:1 (`strategies.rs` <-> `extension/strategies.js`, `eval.rs` + `search.rs` <-> `extension/planner.js`, `bot.rs` <-> `extension/executor.js`).
  - If `rust/sim-app/src/` is edited, run `cargo fmt`, `cargo test` (`10/10`), `cargo clippy --all-targets -- -D warnings`, and `cargo build --release --manifest-path rust/sim-app/Cargo.toml`.
  - If `cargo`/`rustc` are missing from the default shell `PATH` on Windows, prepend `C:\Users\paper\.cargo\bin` and set `CARGO_HOME=C:\Users\paper\.cargo` and `RUSTUP_HOME=C:\Users\paper\.rustup`.
- **Keep Rust and JS Extension in Sync (Parity Rule)**:
  - `rust/sim-app` is for offline speed; the browser extension still runs pure JS (`extension/*.js`). Always port validated heuristic/execution improvements back into `extension/` (keeping `rust/sim-app` and JS behavior aligned).
  - Verify parity with `npm run test:rules` and matching deterministic `--mode bot` seed runs between `sim-app.exe` and `node sim.js`.
  - `sim_units/rules.js` and `sim_planner/planner.js` are bridge contracts for `rust-anything` (`rust/sim-rules`, `rust/sim-planner`). Avoid reading the large generated `rust/*/cases.jsonl` files directly unless regenerating `rust-anything` cases.

## 6. Strategy Design Philosophy (Adaptive Human Playstyles)

- **Strategies represent human playstyles, NOT rigid fixed scripts**:
  - Every strategy in `extension/strategies.js` (`window.__TA_STRATEGIES`) and `rust/sim-app/src/planner/strategies.rs` must stay true to its **named identity/goal** (e.g., `B2B Surge` builds & fires Surge, `TSD Hybrid` pressures with TSDs, `All Clear / PC` hunts Perfect Clears, `Tetris / B2B` stacks 9-0 for Quads, `Stall / Attrition` plays low & defensive), **while dynamically adapting to the current board and match situation** like a real human player of that playstyle.
  - Never force a strategy to play one blind, unchanging pattern regardless of state: when the stack is pressured (high stack, garbage holes, incoming threat, or broken setup), each strategy should naturally shift gears (downstack, combo/cancel, clear holes, or take opportunistic T-Spins/Quads to survive and reset) and return to its core identity once the board recovers.

## 7. Pushback & Sanity-Check Rule

- **Always warn the user before executing unusual, risky, or counterproductive requests**:
  - If the user asks for something that risks anti-cheat disconnects/bans (e.g., disabling human input hygiene, forcing `Bot` mode or unsafe `speedMs` on live TETR.IO), contradicts TETR.IO physics/rules, or degrades bot survival/reliability without a clear reason, **stop and warn them clearly first** (explaining the exact risk or trade-off and proposing a safe alternative) instead of blindly complying.
