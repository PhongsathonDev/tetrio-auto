# TETR.IO Rules & Technical Reference (`tetrio-auto`)

Reference for TETR.IO Season 2+ rules, engine physics, rotation kicks (`SRS` / `SRS+` / `180`), attack/combo/Surge math, and garbage handling. Used as the source of truth for [extension/strategies.js](extension/strategies.js), [extension/planner.js](extension/planner.js), [extension/executor.js](extension/executor.js), [sim/engine.js](sim/engine.js), [sim_units/rules.js](sim_units/rules.js), and `rust/sim-app`.

## 1. Board & Coordinate System (`MAIN` World Engine)

- **Dimensions:** `10` columns (`0..9`), `40` rows (`boardHeight = 20` visible rows `20..39`, `boardBuffer = 20` hidden top rows `0..19`).
- **Y-axis:** `y = 0` is the top of the buffer; `y = 39` is the bottom floor.
- **Piece spawn (`piece.spawn`):** `x = 4`, `y ~= 17.97..17.99` (`sim/engine.js` uses `17.98`), `r = 0`.
- **Grid row conversion (`Math.ceil`):** Collision checks convert `piece.y` via `Math.ceil(piece.y)`. A piece resting on row `38` stops at `y = 37.98` (`floorY - 0.02`, so `Math.ceil(37.98) === 38`).
- **Lock delay:** `30` frames (`0.5 s` at `60 FPS`). While resting on the stack, `piece.locking` increments (`1..30`). Moving or rotating resets `locking` up to **`15` times** per piece.
- **Randomizer & Hold:** Standard `7-bag`, `1` Hold per falling piece (`S.holdlocked`).
- **Input modes (`esm._type`):**
  - `"keyboard"`: Solo modes (`40L`, `Blitz`, `Zen`, `Custom`) and `Quick Play / Zenith Tower`. Accepts batched inputs.
  - `"socket"`: Server-validated online rooms (`Tetra League`, `Custom`). Sends one column step per action (`strictNet`).
  - `"replay"`: Replay or spectator mode (`controllable === false`).
- **Soft drop (`SDF`):** `SDF = 41` (`INF`) drops to the floor in 1 frame; `SDF = 6` takes roughly `25-35` frames from spawn to floor.

## 2. Rotation Kicks (`SRS` / `SRS+` / `180`) & Spin Detection

- **Rotation states (`r`):** `0` = Spawn (North), `1` = CW (East), `2` = 180 (South), `3` = CCW (West).
- **JLSTZ / T Kick Table (screen coordinates, `y` down, matching [extension/planner.js](extension/planner.js) and [sim_units/rules.js](sim_units/rules.js)):**
  - `0 -> 1`: `[0,0], [-1,0], [-1,-1], [0,+2], [-1,+2]`
  - `1 -> 2`: `[0,0], [+1,0], [+1,+1], [0,-2], [+1,-2]`
  - `2 -> 3`: `[0,0], [+1,0], [+1,-1], [0,+2], [+1,+2]`
  - `3 -> 0`: `[0,0], [-1,0], [-1,+1], [0,-2], [-1,-2]`
  - *CCW (`d = 3`):* negate `[-dx, -dy]` of the reverse CW pair (`to -> from`).
- **SRS+ I-Piece Kick Table (screen coordinates, `y` down):**
  - `0 -> 1`: `[0,0], [+1,0], [-2,0], [-2,+1], [+1,-2]`
  - `1 -> 0`: `[0,0], [-1,0], [+2,0], [-1,+2], [+2,-1]`
  - `1 -> 2`: `[0,0], [-1,0], [+2,0], [-1,-2], [+2,+1]`
  - `2 -> 1`: `[0,0], [+1,0], [-2,0], [+1,+2], [-2,-1]`
  - `2 -> 3`: `[0,0], [-1,0], [+2,0], [-1,+2], [+2,-1]`
  - `3 -> 2`: `[0,0], [+1,0], [-2,0], [+1,-2], [-2,+1]`
  - `3 -> 0`: `[0,0], [+1,0], [-2,0], [+1,+2], [-2,-1]`
  - `0 -> 3`: `[0,0], [-1,0], [+2,0], [+2,+1], [-1,-2]`
- **180-Degree Kick Table (`KICKS_180`, `y` down):**
  - `r = 0 -> 2`: `[0,0], [0,-1], [+1,-1], [-1,-1], [+1,0], [-1,0]`
  - `r = 1 -> 3`: `[0,0], [+1,0], [+1,-2], [+1,-1], [0,-2], [0,-1]`
  - `r = 2 -> 0`: `[0,0], [0,+1], [-1,-1], [+1,-1], [-1,0], [+1,0]`
  - `r = 3 -> 1`: `[0,0], [-1,0], [-1,-2], [-1,-1], [0,-2], [0,-1]`
- **Test-5 TST Kick Rule (`k === 4`, kick `[±1, +2]`):**
  - Dropping 2 rows via a TST kick (`0->1`, `0->3`, `2->1`, `2->3`) requires sliding the `T` piece (`r = 0` or `r = 2`) under an overhang by `1-2` cells before rotating. Dropping straight down without an overhang passes `k = 1` (`[±1, 0]`) first and never reaches `k = 4`.
- **T-Spin Detection:**
  1. The last successful action before locking must be a rotation (`rotate`), with no movement or drop afterward.
  2. At least **3 of the 4** diagonal corners around the `T` center must be occupied (left, right, and bottom board walls count as occupied).
  3. **Full T-Spin:** Both front corners (facing the `T` head) are occupied, **or** the rotation used the Test-5 kick (`k === 4`).
  4. **T-Spin Mini:** Conditions 1 and 2 pass, but condition 3 does not.
- **All-Spins (`All-Mini+` in Season 2):**
  - Non-`T` pieces (`I, J, L, S, Z, O`) rotated into a tight slot with no subsequent movement count as Mini Spins. They deal minimal base lines (`max(0, cleared - 1)`), **but start/continue B2B chains and charge Surge**.

## 3. Attack Table & Multipliers (TETR.IO Season 2+)

### Base Attack (before B2B and Combo)

| Line Clear | Base Attack | Keeps / Extends B2B |
|---|---:|:---:|
| **Single** | `0` | No *(breaks B2B)* |
| **Double** | `1` | No *(breaks B2B)* |
| **Triple** | `2` | No *(breaks B2B)* |
| **Quad / Tetris** | `4` | Yes |
| **T-Spin Mini Single (`TSMS`)** | `0` | Yes |
| **T-Spin Mini Double (`TSMD`)** | `1` | Yes |
| **T-Spin Single (`TSS`)** | `2` | Yes |
| **T-Spin Double (`TSD`)** | `4` | Yes |
| **T-Spin Triple (`TST`)** | `6` | Yes |
| **All-Spin Mini (`I, J, L, S, Z, O`)** | `max(0, cleared - 1)` | Yes |
| **All Clear / Perfect Clear (`PC`)** | `+5` bonus *(reduced from 10 in Season 2)* | Yes |

### Back-to-Back (B2B) & Surge

- **B2B Bonus (`b2bBonus`):** Starting from the second consecutive difficult clear (`newB2b > 1`, i.e., `b2bTier = newB2b - 1 >= 1`), adds **`+1`** to `Base Attack` before the combo multiplier.
- **Surge Charging:**
  - Once `b2bTier >= 4` (the 5th consecutive difficult clear, `newB2b >= 5`), Surge stores `newSurgeCharge = max(surgeCharge, b2bTier)` lines (starting at `4` lines at `b2bTier = 4`, `5` at `b2bTier = 5`, and so on).
  - **Surge Release:** When the B2B chain breaks on a non-B2B clear (Single, Double, or Triple), the stored `surgeCharge` fires in up to **3 consecutive waves** (`splitSurgeWaves(totalLines, 3)`).

### Combo Scaling (`sim_units/rules.js`)

Let `comboLevel = max(0, newCombo - 1)` (1st clear in a streak has `comboLevel = 0`):

- **Zero-base clears (`baseAtk === 0`, e.g., Single or TSMS):**
  - `attack = comboLevel > 0 ? floor(ln(1 + comboLevel * 1.25)) : 0` (logarithmic scaling to limit 4-wide single-only power).
- **Non-zero clears (`baseAtk > 0`, e.g., Double, Triple, Quad, TSS, TSD, TST, TSMD):**
  - `attack = floor((baseAtk + b2bBonus) * (1 + 0.25 * comboLevel))` (`+25%` per combo step).
- **Perfect Clear:** Adds `+5` after the combo calculation.

## 4. Garbage, Defense & Top-Out

- **Cancelling:** Incoming garbage waits in a queue before entering the board. Clearing lines on a piece cancels queued garbage `1:1`, and any excess attack is sent to the opponent.
- **Zero Passthrough:** Simultaneous attacks cancel cleanly against each other.
- **Garbage Cap:** By default, at most **`8` lines** of queued garbage enter the board per non-clearing piece placement; remaining lines stay in the queue for the next non-clearing piece.
- **Messiness:** Controls how often the garbage hole column changes between rows.
- **Top-Out & Clutch Clear:**
  - A player tops out when a newly spawned piece or pushed garbage overlaps occupied cells (`Block Out` / `Lock Out`).
  - **Clutch Clear:** If the final piece clears at least one line on placement, the top-out check is forgiven and play continues.

## 5. AI Design Guidelines

1. **VS / Survival (`hybrid`):** Maintain B2B with `TSD (4)` and `Quad (4)`, use **Donate TSDs** over wells without leaving long-term holes, and switch into **Auto-Downstack Combo -> Spike** whenever garbage holes or stack height spike.
2. **B2B Surge (`surge` / `zenith`):** Sustain `b2bTier >= 4` using Quads, TSDs, and All-Mini+ spins to charge Surge, then release on a clean downstack or finisher.
3. **Offline Verification:** Verify `Math.ceil(piece.y)`, `SDF = 6` / `41`, `locking 1..30`, and `15` lock resets in [sim.js](sim.js) and `rust/sim-app` before live testing under [AGENTS.md](AGENTS.md).
