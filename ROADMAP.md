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
- **สถานะ**: `TODO` (Priority: กลาง-สูง) *(หมายเหตุ: แนวทาง DAS-hold ข้ามเฟรมใน `v1.7.0–1.7.1` ถูกเซิร์ฟเวอร์ TETR.IO ตัดการเชื่อมต่อ `REASON: your play looks hacked` จึงย้อนกลับเป็นพฤติกรรม `v1.6.2` ใน `v1.7.2`)*
- **ปัญหาปัจจุบัน**: สถิติจากเกมจริง (`40 LINES`, `Human / Balanced @ 135 ms`) ได้ `finesse % = 43.70%` (`161` faults, `4.45` keys/piece)
- **เป้าหมาย**:
  - ลด `overshootX` / `preMoves` ที่สิ้นเปลืองใน [extension/executor.js](extension/executor.js)
  - ปรับการเดินระยะไกล (3–5 ช่อง) ให้ลื่นและเนียนขึ้นในโหมด `Human` โดยยังรักษา human variance เพื่อไม่ให้ระบบกันโกงมองเป็นบอท
- **ไฟล์ที่เกี่ยวข้อง**: [extension/executor.js](extension/executor.js), [sim/engine.js](sim/engine.js) *(เพิ่มตัวนับ `kpp`, `finesseFaults`, `finessePct`, `execFaults` แล้ว)*
- **เกณฑ์ผ่าน**:
  - `PPS` เพิ่มขึ้นอย่างน้อย ~10–20% ที่ค่า `speedMs = 135` เท่าเดิม และ KPP ลดลงชัดเจนโดยไม่โดนตัดการเชื่อมต่อ

---

### 4. ปลดล็อก Soft Drop / T-Spin บนโหมดออนไลน์ `socket` (`strictNet`)
- **สถานะ**: `TODO` (Priority: กลาง) *(หมายเหตุ: การเปิด `allowSoftDrop` บน `socket` ใน `v1.7.0–1.7.1` ควบคู่กับ DAS-hold ถูกเซิร์ฟเวอร์ TETR.IO ตัดการเชื่อมต่อ `REASON: your play looks hacked` จึงย้อนกลับ `allowSoftDrop = !strictNet` ใน `v1.7.2`)*
- **ปัญหาปัจจุบัน**: [`tick`](extension/executor.js) กำหนด `allowSoftDrop = !strictNet` ทำให้ในห้องออนไลน์แบบ `socket` กลยุทธ์ `tspin`, `tst` และ `hybrid` ยิง T-Spin ไม่ได้ (`TSD = 0, TST = 0` ในผล `sim.js --net socket`)
- **เป้าหมาย**: ออกแบบลำดับ `softDrop` + รอ server ack ให้รองรับ `socket` latency และ `SDF` อย่างเสถียร
- **ไฟล์ที่เกี่ยวข้อง**: [extension/executor.js](extension/executor.js), [sim/engine.js](sim/engine.js)
- **เกณฑ์ผ่าน**:
  - `node sim.js --strategy hybrid --net socket --sdf 6 --speed 135 --seeds 5` ทำ `TSD > 0` โดยที่ `stuckDrops = 0`, `errors = 0`
  - ทดสอบจริงในโหมดออนไลน์ความเร็วปลอดภัย (`125–145 ms`) แล้วไม่ desync/disconnect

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

## บันทึกอ้างอิงปัจจุบัน (`v1.6.2`)
- คะแนนกลยุทธ์ทั้ง 5 ตัวล่าสุด: [STRATEGY_SCORES.md](STRATEGY_SCORES.md)
- เครื่องจำลอง 60 FPS: [sim.js](sim.js) / [sim/engine.js](sim/engine.js) และ `rust/sim-app`
- กติกาการทำงานสำหรับ AI: [AGENTS.md](AGENTS.md)
