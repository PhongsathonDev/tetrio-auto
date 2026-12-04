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
- **สถานะ**: `DONE` (รองรับแล้วใน [extension/executor.js](extension/executor.js), [extension/config.js](extension/config.js), [sim/engine.js](sim/engine.js) และ `rust/sim-app` — `v1.7.0`)
- **ปัญหาปัจจุบัน**: สถิติจากเกมจริง (`40 LINES`, `Human / Balanced @ 135 ms`) ได้ `finesse % = 43.70%` (`161` faults, `4.45` keys/piece)
- **สิ่งที่ทำ**:
  - เพิ่ม **DAS-to-wall / DAS + tap-back** (`findDasTarget`, `startDasHold`, `releaseMoveKey`) เมื่อเป้าหมายอยู่ชิดผนังหรือห่างผนัง 1 ช่อง (`|dx| >= 3` และทางโล่ง) พร้อมจำลอง `DAS/ARR` ใน `sim/engine.js` และ `rust/sim-app`
  - ลด `overshootChance` / `moveFirstChance` และเพิ่ม `use180Chance` ใน `HUMAN_STYLES` ([extension/config.js](extension/config.js)), ปรับจังหวะสลับมือหมุน->เดิน และ double-tap โดยคง human jitter/variance
- **ผลทดสอบ (`40l`, `Human / Balanced @ 135 ms`, `sim.js` 5 seeds)**:
  - `clean`: `1.39 pps` (`+14.9%`), `KPP = 2.94` (เดิม `4.11`), `Finesse = 96.7%`, `stuckDrops = 0`
  - `tetris`: `1.36 pps`, `KPP = 3.01` (เดิม `4.09`), `Finesse = 97.18%`, `stuckDrops = 0`
  - `hybrid`: `1.26 pps` (`+14.5%` จาก `1.10`), `KPP = 3.34` (เดิม `4.44`), `Finesse = 95.6%`, `stuckDrops = 0`

---

### 4. ปลดล็อก Soft Drop / T-Spin บนโหมดออนไลน์ `socket` (`strictNet`)
- **สถานะ**: `DONE` (รองรับแล้วใน [extension/executor.js](extension/executor.js) และ `rust/sim-app` — `v1.7.0`)
- **ปัญหาปัจจุบัน**: [`tick`](extension/executor.js) กำหนด `allowSoftDrop = !strictNet` ทำให้ในห้องออนไลน์แบบ `socket` กลยุทธ์ `tspin`, `tst` และ `hybrid` ยิง T-Spin ไม่ได้ (`TSD = 0, TST = 0` ในผล `sim.js --net socket`)
- **สิ่งที่ทำ**:
  - ปลดล็อก `allowSoftDrop` บน `strictNet` พร้อมคุมขั้นต่ำเวลาค้าง `softDrop` (`>= 34 ms`), ส่ง `keyup` ที่ `subframe: 0.05` และรอ settle ก่อน `slide`/`spin`, แยก `thoughtSerial` เพื่อไม่ให้ replan กลางอากาศค้างทับ lock delay, และปล่อยให้ล็อกอัตโนมัติอย่างปลอดภัยเมื่อ `locking >= 25` บน `strictNet`
- **ผลทดสอบ (`--net socket --sdf 6 --speed 135 --seeds 5`)**:
  - `node sim.js --strategy hybrid --net socket --sdf 6 --speed 135 --seeds 5`: `TSD = 22`, `TSS = 9`, `APM = 21.65`, `KPP = 3.25`, `Finesse = 96.16%`, `stuckDrops = 0`, `errors = 0`
  - `rust/sim-app` (`--duel matrix --net socket --sdf 6 --speed 135 --seeds 4`): `hybrid` ชนะ `15-1-0` (`0` errors) และ `tst` ทำ `TST = 4, TSD = 14` บน `40l --net socket` (`stuckDrops = 0`)

---

### 5. กลยุทธ์ใหม่: `B2B Surge` หรือ `4-Wide / Combo`
- **สถานะ**: `TODO` (Priority: ตามต้องการ)
- **แนวคิด**:
  - **`B2B Surge`**: ต่อโซ่ `B2B >= 4` (ผสม Quad + TSD) เพื่อปลดปล่อย **Surge** ใน TETR.IO Season 2 VS พร้อมระบบปล่อยโซ่เมื่อกองสูง
  - **`4-Wide / Combo`**: ก่อกำแพงเหลือช่องว่าง 4 คอลัมน์แล้วไล่คอมโบต่อเนื่อง (เลือกเล่นแบบ Center หรือ Side 4-Wide)
- **ไฟล์ที่เกี่ยวข้อง**: [extension/strategies.js](extension/strategies.js), [README.md](README.md), [STRATEGY_SCORES.md](STRATEGY_SCORES.md)
- **เกณฑ์ผ่าน**: มีชุดทดสอบเปรียบเทียบใน `sim.js` (`40l` + `cheese` + `duel`) และบันทึกคะแนนเทียบใน [STRATEGY_SCORES.md](STRATEGY_SCORES.md)

---

## รายการที่ทำแล้ว (`Completed`)

- **DAS Finesse, KPP Reduction & Socket Soft-Drop / T-Spin (`v1.7.0`)**:
  - เพิ่ม DAS-to-wall (`findDasTarget`, `startDasHold`, `releaseMoveKey`) และปรับ human movement flow ลด `overshootX` / `preMoves` / double-CW (`KPP` ลด ~25–29%, `PPS` เพิ่ม ~14–18% ที่ `135 ms`, `Finesse ~95–97%`)
  - ปลดล็อก `softDrop` / `T-Spin` / `tuck` บนโหมดออนไลน์ `socket` (`strictNet`) พร้อมระบบกันค้าง lock delay และ frame-safe keyup settle (`TSD = 22`, `stuckDrops = 0`, `errors = 0`)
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
- **ระบบเก็บข้อมูลและเทียบผล**: ตัวนับ `kpp`, `finesseFaults`, `finessePct`, `execFaults`, `--telemetry` รายชิ้น, `--save` (JSON/CSV), `--baseline-check` (เทียบ [STRATEGY_SCORES.md](STRATEGY_SCORES.md)), `--compare`, และชุดทดสอบกฎ `--test-rules` (10/10 ผ่าน)

---

## บันทึกอ้างอิงปัจจุบัน (`v1.7.0`)
- คะแนนกลยุทธ์ทั้ง 5 ตัวล่าสุด: [STRATEGY_SCORES.md](STRATEGY_SCORES.md)
- เครื่องจำลอง 60 FPS: [sim.js](sim.js) / [sim/engine.js](sim/engine.js) และ `rust/sim-app`
- กติกาการทำงานสำหรับ AI: [AGENTS.md](AGENTS.md)
