# TETR.IO Auto — AI Bot Extension & 60 FPS Simulator

![Version](https://img.shields.io/badge/version-1.17.7-blue?style=flat-square)
![Manifest](https://img.shields.io/badge/Manifest-V3-green?style=flat-square)
![Browser](https://img.shields.io/badge/Browser-Chrome%20%7C%20Edge-orange?style=flat-square)
![Simulator](https://img.shields.io/badge/Simulator-Rust%20%2B%20Node.js%20(60%20FPS)-red?style=flat-square)

An intelligent **TETR.IO auto-play AI bot** (Chrome / Edge Manifest V3 extension) and **60 FPS offline physics simulator** written in **JavaScript** and **Rust**. Uses Dellacherie-based board evaluation, SRS / SRS+ / 180° rotation kicks, T-Spin & All-Spin detection, adaptive 3-ply lookahead, and an exact Perfect Clear (PC) solver, injecting inputs directly through the game's internal input queue (`esm`) without OCR or screen capture.

> **Disclaimer:** TETR.IO is not designed for bot usage in ranked/online play and using automation online may affect your account or rating. If you experience board resyncs, switch to **Human mode** and increase `Speed (ms)` (e.g. `100–125 ms`).

---

## Key Features

- **Direct Engine Integration (No OCR):** Reads `gsm.board` / `gsm.falling` and dispatches inputs directly into TETR.IO's internal `esm` queue.
- **Solo & Online Support:** Works in Solo modes (`40L`, `Blitz`, `Zen`), `Quick Play / Zenith Tower` (`keyboard` input), and Online multiplayer (`socket` input with 500ms ack window).
- **Humanized Input & Anti-Resync:** `Bot` and `Human` modes with 5 `Human Style` profiles (`Beginner`, `Casual`, `Balanced`, `Pro`, `Master`) and adjustable `6–240 ms` speed slider.
- **9 Adaptive Playstyle Strategies:** Dynamically switches between stacking, T-Spins, Surge building, Perfect Clears, and defensive downstacking based on board state.
- **Advanced Search & Solver:** 2-ply / Adaptive 3-ply lookahead, Tucks/underhangs, Hold optimization, and Exact Perfect Clear (PC) solver.
- **60 FPS Offline Simulators:** Full TETR.IO Season 2 physics & rules simulator in both **Node.js** (`sim.js`) and **native Rust** (`rust/sim-app`, ~32x–60x faster via bitboards & `rayon`).

---

## Playstyle Strategies (9 Modes)

| Strategy | Focus & Behavior |
|---|---|
| `Clean / Downstack` | Low, clean stacking and aggressive garbage hole clearing |
| `Tetris / B2B` | Classic 9-0 well stacking for Back-to-Back Quads |
| `T-Spin / B2B` | T-Spin Doubles/Triples and Back-to-Back pressure |
| `TST / Openers` | Opener setups (e.g., TST, DT Cannon, C-Spin) transitioning into midgame |
| `TSD Hybrid / Downstack` | Opportunistic TSDs with automatic downstacking when pressured |
| `B2B Surge` | Builds high B2B chains and fires Season 2 Surge attacks |
| `Stall / Attrition` | Low-profile defensive survival, combo cancelling, and attrition |
| `All Clear / PC` | Perfect Clear hunting using the exact PC solver |
| `Zenith 6-3 Surge` | 6-3 stacking tuned for Zenith Tower / Surge pressure |

---

## วิธีติดตั้ง (Installation — Chrome / Edge)

1. เปิด `chrome://extensions` (หรือ `edge://extensions`)
2. เปิด **Developer mode** (มุมขวาบน)
3. กด **Load unpacked**
4. เลือกโฟลเดอร์ `tetrio-auto` นี้
5. เปิด <https://tetr.io/>

จะเห็น panel **TETR.IO AUTO** ที่มุมขวาล่างของหน้าเว็บ (สามารถลากย้ายตำแหน่งและย่อหน้าต่างได้)

---

## วิธีใช้และคีย์ลัด (Controls & Hotkeys)

| ปุ่ม / เมนู | ความหมาย |
|---|---|
| `START (Alt+B)` | เริ่ม / หยุดการทำงานของบอท (`Alt+B`) |
| `Mode` | สลับ `Bot` / `Human` (`Alt+M`) พร้อมเลือก `Human Style`: `Beginner`, `Casual`, `Balanced`, `Pro`, `Master` |
| `Strategy` | เลือกกลยุทธ์การวางตัวทั้ง 9 รูปแบบ |
| `Speed` | ปรับความเร็วแบบ `ms` ด้วยสไลเดอร์ (`6–240 ms`) พร้อมปุ่ม `-` / `+` และคีย์ลัด `Alt+[` / `Alt+]` |
| `2-ply` / `Tucks` | เปิด/ปิด การอ่านชิ้นถัดไปล่วงหน้า และการสไลด์เข้าช่องว่างใต้หลังคา |
| `Retry` | กด `AGAIN` / `RETRY` ให้อัตโนมัติเมื่อจบเกม (เฉพาะโหมด solo) |
| ปุ่ม `-` / ลากหัว panel | ย่อ panel หรือย้ายตำแหน่ง (ตำแหน่งจะถูกจำไว้) |

- **โหมด Solo:** เข้าโหมดที่ต้องการ → กด `START (Alt+B)` → เริ่มเกม
- **โหมด Online:** เข้าเกม/ห้องให้เรียบร้อย → กด `START (Alt+B)` → บอทจะเริ่มทำงานเมื่อจบการนับถอยหลัง

### ข้อควรรู้เพิ่มเติม

- รองรับทั้ง `_type = keyboard` (Solo / Quick Play / Zenith Tower) และ `_type = socket` (Online room)
- ไม่มีข้อมูลใดๆ ถูกส่งออกนอกเครื่อง (100% client-side)
- โหมดออนไลน์ไม่ auto-retry เพื่อหลีกเลี่ยงปัญหาระหว่างรอผล/ล็อบบี้
- หากเจออาการชิ้นส่วนกระตุกหรือบอร์ดรีเซ็ต (server resync) ให้ลดความเร็ว (`Speed ms` สูงขึ้น)

---

## Offline Simulators & Benchmarks (Rust & Node.js)

สามารถทดสอบบอททั้งระบบแบบ **60 FPS** (จำลองฟิสิกส์การตก, `SDF`, `locking 0..30`, SRS / SRS+ I-piece / 180° kicks, `esm.Push`, Hold, กฎ Season 2 B2B Surge / All-Mini+ / PC, คิวขยะ 1:1 cancel + 8-line cap และโหมดดวล 2 บอร์ด) โดยไม่ต้องต่อ TETR.IO จริง:

### Node.js Simulator (`sim.js`)

```bash
npm run check
npm run test:rules
node sim.js --strategy all --scenario 40l --seeds 4 --sdf 6 --baseline-check --verbose
node sim.js --strategy hybrid --scenario cheese --seeds 5 --sdf 6 --save sim_cheese.json
node sim.js --duel hybrid:tetris --seeds 6 --sdf 6 --verbose
```

### Native Rust Simulator (`rust/sim-app`)

```bash
cargo build --release --manifest-path rust/sim-app/Cargo.toml
./rust/sim-app/target/release/sim-app --strategy all --seeds 10
./rust/sim-app/target/release/sim-app --duel matrix --seeds 6
```

---

## Project Structure

- `manifest.json` — Chrome/Edge Extension (Manifest V3) config loading `extension/` into `MAIN` world
- `package.json` — Syntax & rule-parity scripts (`npm run check`, `npm run test:rules`)
- `extension/` — Modular browser extension scripts:
  - `extension/hook.js` — TETR.IO game instance & input queue hook (`window.__TA`)
  - `extension/strategies.js` — 9 adaptive playstyle presets (`window.__TA_STRATEGIES`)
  - `extension/config.js` — Defaults, Dellacherie weights, and `Human Style` profiles (`window.__TA_CORE`)
  - `extension/planner.js` — Board evaluation, SRS/SRS+ kicks, T-Spin, lookahead & Exact PC Solver (`window.__TA_CORE.planner`)
  - `extension/executor.js` — Input queue state machine (`tick()`), Hold logic & `window.__TA_BOT`
  - `extension/ui.js` — Shadow DOM control panel & keyboard shortcuts
- `sim.js` + `sim/` — 60 FPS Node.js TETR.IO simulator (`engine.js`, `sandbox.js`, `duel.js`, `stats.js`, `test-rules.js`, `cli.js`)
- `rust/sim-app/` — High-speed native Rust simulator (`planner/{strategies,eval,search}.rs` mirrored 1:1 with `extension/`)
- `TETRIO_RULES.md` — Verified TETR.IO Season 2 rules, kicks, and engine quirks reference
- `STRATEGY_SCORES.md` — Benchmark scores and comparisons across all strategies
- `ROADMAP.md` — Development roadmap and planned capabilities
- `AGENTS.md` — Development, parity, and safe testing guidelines
