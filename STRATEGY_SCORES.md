# Strategy Benchmarks (`tetrio-auto` v1.13.2, Season 2 Sim)

Benchmark results from `rust/sim-app` (`sim-app.exe`) at **60 FPS** under TETR.IO Season 2+ rules (`Human / Balanced @ 135 ms`, `SDF = 6`, `SRS+`, `All-Mini+`, `B2B Surge`, `messiness = 0.7`, `garbageCap = 8`, with DAS/ARR finesse, adaptive 3-ply lookahead, 6-piece exact PC solver, and adaptive gear-shifting). Total: **208 games** (`0` top-outs across all 40L and Cheese runs).

> **Version note:** This benchmark was recorded on `v1.13.2` across the original 8 strategies. `Zenith 6-3 Surge` (`zenith`) was added later in `v1.17.x` and is not included in this matrix.

- **`40l`**: `6` games per strategy (`48` games, `0` top-outs)
- **`cheese`**: `2` garbage lines added every `9` pieces at `messiness = 0.7` (`48` games, `0` top-outs)
- **`duel` (`matrix`)**: round-robin 1v1 across all `28` pairs, `4` games per pair (`112` games)

## Scoring Criteria (out of 10)

| Category | Weight | Formula from Sim Output |
|---|---:|---|
| **VS Duel (`Duel`)** | `30%` | Duel Matrix Win Rate (75%) + Duel APM (25%) |
| **Offense (`Offense`)** | `20%` | 40L APM (45%) + Cheese Avg Attack (35%) + Duel APM (20%) |
| **Survival (`Survival`)** | `25%` | Cheese Avg Lines (50%) + Cheese Survival Rate `(6 - Topouts)/6` (50%) |
| **Speed & Finesse (`Speed`)** | `15%` | 40L PPS (75%) + 40L KPP efficiency (25%) |
| **Reliability (`Reliab.`)** | `10%` | Penalty for `Topouts` (`0.7` each) and `StuckDrops` (`0.25` each) in 40L + Cheese |

## Overall Scores (out of 10)

| Rank | Strategy | VS Duel (30%) | Offense (20%) | Survival (25%) | Speed & KPP (15%) | Reliability (10%) | Overall |
|---:|---|---:|---:|---:|---:|---:|---:|
| 1 | **`TSD Hybrid / Downstack` (`hybrid`)** | **9.4** | 9.2 | 9.9 | 9.0 | **10.0** | **9.5 / 10** |
| 2 | **`T-Spin / B2B` (`tspin`)** | 9.2 | **9.5** | 9.9 | 9.1 | **10.0** | **9.5 / 10** |
| 3 | **`B2B Surge` (`surge`)** | 7.6 | 9.3 | 9.8 | 9.2 | **10.0** | **8.9 / 10** |
| 4 | **`TST / Openers` (`tst`)** | 6.0 | 8.2 | 9.4 | 9.1 | **10.0** | **8.2 / 10** |
| 5 | **`Tetris / B2B` (`tetris`)** | 5.7 | 7.4 | 9.9 | 9.9 | **10.0** | **8.2 / 10** |
| 6 | **`All Clear / PC` (`allclear`)** | 4.3 | 7.6 | **10.0** | 9.8 | **10.0** | **7.8 / 10** |
| 7 | **`Stall / Attrition` (`stall`)** | 3.1 | 4.8 | **10.0** | **10.0** | **10.0** | **6.9 / 10** |
| 8 | **`Clean / Downstack` (`clean`)** | 1.8 | 4.2 | **10.0** | **10.0** | **10.0** | **6.4 / 10** |

## VS Duel Matrix (1v1, 4 games per pair)

| Strategy | Record (W-L-D) | Win Rate | Duel APM | `hybrid` | `tspin` | `surge` | `tetris` | `tst` | `allclear` | `stall` | `clean` |
|---|---|---:|---:|---|---|---|---|---|---|---|---|
| **`hybrid`** | **25-3-0** | **89.3%** | 23.20 | - | `3-1` | `3-1` | `4-0` | `3-1` | `4-0` | `4-0` | `4-0` |
| **`tspin`** | 24-4-0 | 85.7% | **23.76** | `1-3` | - | `4-0` | `3-1` | `4-0` | `4-0` | `4-0` | `4-0` |
| **`surge`** | 19-9-0 | 67.9% | 20.73 | `1-3` | `0-4` | - | `4-0` | `3-1` | `3-1` | `4-0` | `4-0` |
| **`tetris`** | 14-14-0 | 50.0% | 16.47 | `0-4` | `1-3` | `0-4` | - | `2-2` | `3-1` | `4-0` | `4-0` |
| **`tst`** | 14-14-0 | 50.0% | 18.93 | `1-3` | `0-4` | `1-3` | `2-2` | - | `2-2` | `4-0` | `4-0` |
| **`allclear`** | 9-18-1 | 32.1% | 15.46 | `0-4` | `0-4` | `1-3` | `1-3` | `2-2` | - | `2-1-1` | `3-1` |
| **`stall`** | 5-22-1 | 17.9% | 13.91 | `0-4` | `0-4` | `0-4` | `0-4` | `0-4` | `1-2-1` | - | `4-0` |
| **`clean`** | 1-27-0 | 3.6% | 12.15 | `0-4` | `0-4` | `0-4` | `0-4` | `0-4` | `1-3` | `0-4` | - |

## Per-Strategy Breakdown (`40L` & `Cheese`, `Balanced @ 135 ms`)

| Strategy | 40L Time / PPS | 40L APM / Atk | 40L KPP / Finesse | Cheese Lines / Atk | Cheese Topouts | Notes |
|---|---:|---:|---:|---:|---:|---|
| **`hybrid`** | `93.02s` (`1.16`) | `25.85` / `40.00` | `3.53` / `90.90%` | `90.17` / `42.17` | `0/6` | VS Duel winner (`89.3%`), chained TSDs + auto-downstack |
| **`tspin`** | `90.47s` (`1.18`) | `24.41` / `36.83` | `3.45` / `90.78%` | `90.50` / **`49.00`** | `0/6` | Highest Duel APM (`23.76`), `0/6` Cheese top-outs after `v1.13.2` downstack tuning |
| **`surge`** | `95.40s` (`1.19`) | **`27.03`** / **`43.00`** | `3.39` / `89.73%` | `88.33` / `44.67` | `0/6` | B2B chains + Surge releases (`40` Quads, `2` Surges in 40L) |
| **`tst`** | `95.56s` (`1.18`) | `21.31` / `33.50` | `3.44` / `88.63%` | `81.50` / `41.50` | `0/6` | DT Cannon / C-Spin openers (`12` TSTs in 40L) + adaptive midgame |
| **`tetris`** | `82.27s` (`1.29`) | `17.99` / `24.67` | **`3.09`** / `90.82%` | `91.00` / `35.83` | `0/6` | High speed, lowest keystrokes (`KPP = 3.09`), steady 9-0 stacking |
| **`allclear`** | `82.01s` (`1.28`) | `20.21` / `27.67` | `3.26` / `90.45%` | `91.83` / `34.17` | `0/6` | PCO side-box + 6-piece exact PC solver + garbage downstack fallback |
| **`stall`** | **`79.33s`** (`1.29`) | `7.88` / `10.50` | `3.10` / `90.72%` | **`92.83`** / `30.67` | `0/6` | Low stack profile and deepest Cheese clear (`92.83` lines) |
| **`clean`** | `79.87s` (**`1.30`**) | `6.15` / `8.17` | `3.11` / `89.22%` | `91.83` / `28.33` | `0/6` | Clean placement and fastest 40L Sprint (`1.30` PPS) |
