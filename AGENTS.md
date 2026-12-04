# Project Instructions for AI Agents (`tetrio-auto`)

Read and follow these rules on every task in this repository. Before modifying placement heuristics, rotation kicks, B2B/Surge/Combo/Garbage scoring, `sim.js`, or `rust/sim-app`, read [`TETRIO_RULES.md`](TETRIO_RULES.md) so you follow verified TETR.IO rules and engine quirks instead of guessing.

## 1. Safe Live Testing Speed (Anti-Disconnect / Anti-Cheat Rule)

- **NEVER** use fast `Bot` mode or low `speedMs` values when testing live on `https://tetr.io/` (especially with a signed-in account), because excessive speed or robotic timing triggers TETR.IO anti-cheat / disconnects / bans.
- Always test live in **`Human` mode** (`Balanced` or `Pro`) with `speedMs` in the safe human range **`100-125 ms`**.
- Always prototype, benchmark, and verify placement/kick heuristics offline in the Rust simulator (`rust/sim-app`) and/or Node simulator (`sim.js`) first before running a live browser test (see Section 5).
- When debugging live via `browse` MCP, inspect gameplay live (screenshots + temporary `[TA-...]` console logs + `FULL STATS`), and **always remove temporary debug logs** and close test tabs before finishing.

## 2. Version Bump on Every Change

- **Every time you modify extension behavior or files** (`hook.js`, `strategies.js`, `bot.js`, `manifest.json`), **always increment `"version"` in `manifest.json`** before finishing:
  - **Patch (`x.y.Z+1`)**: bug fixes, weight/heuristic tuning, UI tweaks, execution fixes.
  - **Minor (`x.Y+1.0`)**: new strategy in `strategies.js`, new feature, or major capability upgrade.
- After the final edit:
  - Verify `manifest.json` is valid JSON.
  - Run `node --check hook.js`, `node --check strategies.js`, and `node --check bot.js`.
  - Confirm no temporary `[TA-...]` debug `console.log` statements remain.
  - Remind the user to click **Reload** on the unpacked extension in `edge://extensions` (or `chrome://extensions`).

## 3. Architecture & UI Guardrails

- Extension files load into TETR.IO's `MAIN` world in order: `hook.js` -> `strategies.js` -> `bot.js`.
- Keep all placement strategies cleanly inside `window.__TA_STRATEGIES` in `strategies.js` without duplicating logic across strategies.
- Keep the UI flat monochrome dark (`#121214`), with `ms`-only speed slider (`6–240 ms`) and 5 `Human Style` levels (`Beginner`, `Casual`, `Balanced`, `Pro`, `Master`). Do **not** re-introduce `PPS` mode, `Profile`, `Panic`, `Preset`, or `Online` blocking toggles.

## 4. Git Commit & Push Workflow

- After completing and verifying a new feature, strategy, fix, or meaningful doc/simulator update (with `manifest.json` version bumped when extension files changed, checks passing, and all temporary `[TA-...]` debug logs removed), **commit and push directly to GitHub (`origin/main`)** as appropriate.
- Stage only clean project files (respect `.gitignore`; never commit temporary scratch scripts, debug logs, or OS junk like `desktop.ini`), write a clear concise commit message (e.g. `feat: ...`, `fix: ...`, `docs: ...`), and verify `git status -sb` is clean after pushing.

## 5. Fast Offline Simulation (`rust/sim-app` & `rust-anything`)

- **Prefer `rust/sim-app` for fast offline testing & benchmarks** (`~39x–60x` faster than `sim.js` via bitboards + `rayon` multi-threading):
  - Run `.\rust\sim-app\target\release\sim-app.exe` (e.g. `--strategy all --seeds 10`, `--duel matrix --seeds 6`, `--mode bot --speed 28 --seeds 5 --verbose`).
  - If `rust/sim-app/src/` is edited, run `cargo fmt`, `cargo test` (`10/10`), `cargo clippy --all-targets -- -D warnings`, and `cargo build --release --manifest-path rust/sim-app/Cargo.toml`.
  - If `cargo`/`rustc` are missing from the default shell `PATH` on Windows, prepend `C:\Users\paper\.cargo\bin` and set `CARGO_HOME=C:\Users\paper\.cargo` and `RUSTUP_HOME=C:\Users\paper\.rustup`.
- **Keep Rust and JS Extension in Sync (Parity Rule)**:
  - `rust/sim-app` is for offline speed; the browser extension still runs pure JS (`hook.js`, `strategies.js`, `bot.js`). Always port validated heuristic/execution improvements back into `strategies.js` / `bot.js` (keeping `rust/sim-app` and JS behavior aligned).
  - Verify parity with `node sim.js --test-rules` and matching deterministic `--mode bot` seed runs between `sim-app.exe` and `node sim.js`.
  - When updating `sim_units/rules.js`, `sim_planner/planner.js`, `strategies.js`, or `bot.js`, keep the `rust-anything` crates (`rust/sim-rules`, `rust/sim-planner`) re-recorded and passing `rust-anything gate` as needed.
