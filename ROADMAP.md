# แผนพัฒนาต่อยอด (`tetrio-auto` Roadmap)

เอกสารรวบรวมรายการพัฒนาต่อยอดจากเวอร์ชัน **`1.5.0`** โดยทุกหัวข้อให้ทำตามกติกาใน [AGENTS.md](AGENTS.md) (ทดสอบบน [sim.js](sim.js) หรือ `rust/sim-app` แบบ offline ก่อนเสมอ, ห้ามใช้ความเร็วสูงเกินไปบน TETR.IO จริง และอัปเดต `"version"` ใน [manifest.json](manifest.json) ทุกครั้งที่แก้โค้ด)

---

## ลำดับความสำคัญและรายการพัฒนา

### 1. โหมดจำลองสู้กัน 2 บอร์ด (`VS Duel`) ใน [sim.js](sim.js)
- **สถานะ**: `DONE` (รองรับแล้วใน [sim/duel.js](sim/duel.js) พร้อมกฎ Season 2: SRS+, All-Mini+, PC, B2B Surge, 1:1 Cancel, 8-line Cap, Lock Out / Clutch Clear)
- **เป้าหมาย**: จำลองการดวล 1v1 แบบ 60 FPS ระหว่าง 2 กลยุทธ์ (เช่น `hybrid` vs `tetris` vs `tst`) โดยรับ-ส่ง Attack / Garbage / Cancel ตามกติกา TETR.IO จริง
- **ไฟล์ที่เกี่ยวข้อง**: [sim.js](sim.js), [sim/duel.js](sim/duel.js)
- **เกณฑ์ผ่าน**:
  - รองรับคำสั่ง เช่น `node sim.js --duel hybrid:tetris --seeds 10` และ `node sim.js --duel matrix --seeds 6`
  - รายงานผล **Win Rate**, **APM**, **PPS**, **Max B2B / Surge**, **Avg Game Time**, **KPP / Finesse %** และ `errors: 0`

---

### 2. Hold-Aware Lookahead (อ่านคอมโบควบคู่กับชิ้นใน Hold)
- **สถานะ**: `DONE` (รองรับแล้วใน [extension/planner.js](extension/planner.js), [extension/executor.js](extension/executor.js) และ [extension/strategies.js](extension/strategies.js) — `v1.6.0`)
- **ปัญหาปัจจุบัน**: [`choosePlacement`](extension/planner.js) อ่านล่วงหน้าเฉพาะ `nextType` (`S.bag[0]`) แต่ยังไม่ประเมินกรณี *"วางชิ้นนี้แล้วกด Hold หยิบชิ้นใน Hold (`S.hold`) มายิงต่อทันที"*
- **เป้าหมาย**: ให้ [`choosePlacement`](extension/planner.js) พิจารณา `max(nextType, holdUpper)` (โดยคิด penalty ของการเสียโอกาสหรือเงื่อนไข `!S.holdlocked` รอบถัดไป) และเก็บผลคะแนนเพิ่มสำหรับจังหวะ **Donate TSD** กับ **DT Cannon / C-Spin / TST**
- **ไฟล์ที่เกี่ยวข้อง**: [extension/planner.js](extension/planner.js), [extension/executor.js](extension/executor.js), [extension/strategies.js](extension/strategies.js), [sim.js](sim.js)
- **เกณฑ์ผ่าน**:
  - `tst` ใน `sim.js` (`40l`, 10 seeds) ทำอัตรา **TST/เกม** สูงขึ้นจากเดิม (`~0.83 TST/เกม`) โดยไม่เพิ่ม `topouts`
  - `hybrid` ทำ **TSD + Donate + Quad B2B** ได้สม่ำเสมอขึ้นโดย `stuckDrops = 0`

---

### 3. ปรับปรุง Finesse / ลด KPP (เร็วขึ้นโดยไม่ลด `speedMs`)
- **สถานะ**: `DONE` *(คืนชีพและปรับใหม่บนฐาน `pushHumanKey` ของ `v1.7.4` ใน **`v1.8.0`**)*
- **ผลการปรับปรุง**:
  - คืนค่า `findDasTarget` / `startDasHold` / `releaseMoveKey` โดยวิ่งผ่าน `pushHumanKey` + `lastKeyupMap` (`subframe` 1 ตำแหน่ง `{0.0..0.9}`, dwell `>= 2` เฟรม, re-press gap `>= 20 ms`) และลด `overshootX` / `preMoves` ที่สิ้นเปลืองใน [extension/executor.js](extension/executor.js) และ [extension/config.js](extension/config.js)
  - ออฟไลน์ (`clean`, `Balanced @ 135 ms`, 5 seeds): **`avgKpp: 3.04`** (จาก `4.45`), **`avgFinessePct: 91.96%`** (จาก `43.70%`), `avgPps: 1.30`, `errors: 0` และผ่าน `npm run test:rules` **`12/12`**
  - ไลฟ์ **Quick Play** (`TSD Hybrid`, `Balanced @ 105 ms`): เล่นต่อเนื่องถึง **`7:54` (607 ชิ้น, 286 แถว, 806.7 M)** โดย **ไม่โดนเตะ**
- **ไฟล์ที่เกี่ยวข้อง**: [extension/executor.js](extension/executor.js), [extension/config.js](extension/config.js), [sim/engine.js](sim/engine.js), [sim/test-rules.js](sim/test-rules.js)

---

### 4. ปลดล็อก Soft Drop / T-Spin บนโหมดออนไลน์ `socket` (`strictNet`)
- **สถานะ**: `DONE (Verified Offline in sim; ready for Custom Room socket test)` *(รวมใน **`v1.8.0`**)*
- **ผลการปรับปรุง**:
  - ปลดล็อก `allowSoftDrop = typeof piece.y === "number"` ใน [extension/executor.js](extension/executor.js) พร้อม lock-safety (`lk >= 3` early abort, `lk >= 25` auto-lock guard บน `strictNet`), หน่วง `softDrop` อย่างน้อย `2.0` เฟรม, และส่ง `keydown`/`keyup` ผ่าน `pushHumanKey` + `canPressHumanKey`
  - ออฟไลน์ (`hybrid`, `--net socket --sdf 6 --speed 135`, 3 seeds): ทำ **`totalTSD: 18`, `totalTSS: 6`, `totalQuads: 1`**, `avgFinessePct: 89.93%`, `stuckDrops: 0`, `errors: 0` และผ่านเทส `Human replay input hygiene` ใน [sim/test-rules.js](sim/test-rules.js) (หมายเหตุ: โหมด Quick Play ใช้ `esm._type === "keyboard"` จึงใช้ T-Spin ได้อยู่แล้ว ส่วนโหมด `socket` จริงสามารถทดสอบเพิ่มเติมในห้อง Custom Room ส่วนตัว)
- **ไฟล์ที่เกี่ยวข้อง**: [extension/executor.js](extension/executor.js), [sim/engine.js](sim/engine.js), [sim/test-rules.js](sim/test-rules.js)

---

### 5. กลยุทธ์ใหม่: `B2B Surge` (`surge`)
- **สถานะ**: `DONE` *(เพิ่มใน [extension/strategies.js](extension/strategies.js), `rust/sim-app`, และ [sim/cli.js](sim/cli.js) ใน **`v1.9.0`**)*
- **ผลการปรับปรุง**:
  - สร้างกลยุทธ์ `B2B Surge` (`surge`) เลี้ยงโซ่ B2B ด้วย `Quad + TSD + TSS` (ป้องกันการตัดโซ่ด้วย Single/Double/Triple และเร่งต่อโซ่ถึง `B2B >= 5` เพื่อชาร์จ Surge) พร้อมระบบควบคุมการปล่อย Surge เมื่อกองสูง/มีหลุมขยะ หรือเมื่อชาร์จเกิน `B2B >= 6..8`
  - ผลบน [sim.js](sim.js) (`Human / Balanced @ 135 ms`, `v1.9.0`): **`40l` ทำ `APM = 26.59`, `Avg Attack = 42.00`, `Max B2B = 4.00` (อันดับ 1), `Surges = 3 (13 lines)`**, **`cheese` รอด `0/6` (`Avg Attack = 38.33`, `Finesse = 92.42%`)**, **`duel matrix` ชนะ `16-4-0` (`80.0%`)** ได้คะแนนรวมอันดับ 1 (`9.0 / 10`) เทียบกับทุกกลยุทธ์ใน [STRATEGY_SCORES.md](STRATEGY_SCORES.md)
- **ไฟล์ที่เกี่ยวข้อง**: [extension/strategies.js](extension/strategies.js), `rust/sim-app/src/planner/strategies.rs`, [sim/cli.js](sim/cli.js), [README.md](README.md), [STRATEGY_SCORES.md](STRATEGY_SCORES.md)

---

## รายการที่ทำแล้ว (`Completed`)

- **ปรับโครงสร้างโมดูล (`v1.6.2`)**: แยก `bot.js` ออกเป็น `extension/{hook,strategies,config,planner,executor,ui}.js`, แยก `sim.js` ออกเป็น `sim/{engine,sandbox,duel,stats,test-rules,cli}.js`, แยก Rust `planner.rs` เป็น `planner/{strategies,eval,search}.rs` พร้อม `package.json`
- **Hold-Aware Lookahead (`v1.6.0`)**:
  - [`choosePlacement`](extension/planner.js) ประเมินคู่ `max(nextType, holdType/nextNextType)` (พร้อมขยาย beam เมื่อมี `T` หรือ Hold เพื่อไม่ให้ตกหล่นท่า **Donate TSD / TST**)
  - [`tick`](extension/executor.js) ส่งข้อมูล `altTspinLv` / `altLinesCleared` ให้ `holdMarginAdjust` ใน [extension/strategies.js](extension/strategies.js) เพื่อดึง `T`/`I` ออกจาก Hold มายิง TSD/TST/Quad ได้ทันที
- **แก้ไขกฎและฟิสิกส์ใน Simulator ให้ตรงตาม [TETRIO_RULES.md](TETRIO_RULES.md)**:
  - จุดเกิดชิ้น `17.98` (`ceil = 18`) + fallback ขึ้น 1 แถวเมื่อถูกขวาง
  - ตารางหมุนเตะ `SRS+` ของชิ้น `I` แบบสมมาตร และแก้พิกัด `KICKS_180` (`1->3`, `3->1`, `2->0`)
  - รีเซ็ต `lockResets = 0` เมื่อชิ้นลงแถวล่างใหม่, ล้างสถานะหมุนเมื่อชิ้นตกข้ามแถว, จำกัด Test-5 TST เฉพาะการหมุน 90°
  - รองรับ Season 2+: **All-Mini+**, **Perfect Clear (+5)**, **B2B Surge** (ชาร์จที่ `B2B >= 4` และปล่อย 3 ระลอก), **Combo** (Single logarithmic vs ท่าใหญ่ multiplier), **Garbage Queue** (1:1 cancel, 8-line cap, messiness, Lock Out, Clutch Clear)
- **โหมดจำลองสู้กัน 2 บอร์ด (`VS Duel`)** (`--duel <A:B | matrix>`): รายงาน Win Rate, APM, PPS, Max B2B, Surges, KPP, Avg Game Time
- **ระบบเก็บข้อมูลและเทียบผล**: ตัวนับ `kpp`, `finesseFaults`, `finessePct`, `execFaults`, `--telemetry` รายชิ้น, `--save` (JSON/CSV), `--baseline-check` (เทียบ [STRATEGY_SCORES.md](STRATEGY_SCORES.md)), `--compare`, และชุดทดสอบกฎ `--test-rules` (`12/12` ผ่าน รวม `Human replay input hygiene` และ `DAS/ARR finesse`)

---

## บันทึกอ้างอิงปัจจุบัน (`v1.9.0`)
- คะแนนกลยุทธ์ทั้ง 6 ตัวล่าสุด: [STRATEGY_SCORES.md](STRATEGY_SCORES.md)
- เครื่องจำลอง 60 FPS: [sim.js](sim.js) / [sim/engine.js](sim/engine.js) และ `rust/sim-app`
- กติกาการทำงานสำหรับ AI: [AGENTS.md](AGENTS.md)
