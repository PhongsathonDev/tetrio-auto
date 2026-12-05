# TETR.IO Auto (Solo + Online)

บอทเล่น **TETR.IO** อัตโนมัติ ใช้ heuristic แบบ Dellacherie ประเมินทุกการหมุนและทุกคอลัมน์
แล้วส่ง input ผ่านคิว input ของตัวเกมเอง (เหมือนรีเพลย์)

รองรับทั้งโหมด solo (40L / Blitz / Zen) และเกม **ออนไลน์**
ในโหมดออนไลน์บอทจะส่ง input ทีละ 1 ช่อง มี ack window 500ms และไม่ auto-retry

> ⚠️ TETR.IO ไม่ได้ออกแบบมาให้ใช้บอทใน ranked โดยเฉพาะ ใช้แล้วอาจมีผลกับ rating
> ถ้าโดน resync บอร์ด ให้ลดสปีดลงเป็น Chill/Normal

---

## วิธีติดตั้ง (Chrome / Edge)

1. เปิด `chrome://extensions`
2. เปิด **Developer mode** (มุมขวาบน)
3. กด **Load unpacked**
4. เลือกโฟลเดอร์ `tetrio-auto` นี้
5. เปิด <https://tetr.io/>

จะเห็น panel **TETR.IO AUTO** ที่มุมขวาล่างของหน้าเว็บ

## วิธีใช้

| ปุ่ม | ความหมาย |
|---|---|
| `START (Alt+B)` | เริ่ม / หยุดบอท (`Alt+B`) |
| `Mode` | `Bot` / `Human` (สลับเร็วด้วย `Alt+M`) พร้อม `Style`: Beginner / Casual / Balanced / Pro / Master |
| `Strategy` | กลยุทธ์วางตัว: `Clean / Downstack`, `Tetris / B2B`, `T-Spin / B2B`, `TST / Openers`, `TSD Hybrid / Downstack`, `B2B Surge`, `Stall / Attrition`, `All Clear / PC` |
| `Speed` | ปรับความเร็วแบบ `ms` ด้วยสไลเดอร์ (6–240 ms) พร้อมปุ่ม `-` / `+` และคีย์ลัด `Alt+[` / `Alt+]` |
| `2-ply` / `Tucks` | เปิด/ปิด การอ่านชิ้นถัดไปล่วงหน้า 1 ตัว และ การสไลด์เข้าช่องว่างใต้หลังคา |
| `Retry` | กด AGAIN/RETRY ให้อัตโนมัติเมื่อจบเกม (เฉพาะ solo) |
| ปุ่ม `-` | ย่อ panel |
| ลากหัว panel | ย้ายตำแหน่ง ได้ตำแหน่งจะถูกจำไว้ |

ขั้นตอนออนไลน์: เข้าเกม/ห้องให้เรียบร้อย → กด START → บอทจะเริ่มทำงานตอนนับถอยหลังจบ
ขั้นตอน solo: เข้าโหมด → กด START → เริ่มเกม

## ข้อควรรู้

- รองรับ `_type = keyboard` (solo) และ `_type = socket` (ออนไลน์)
  ดูรีเพลย์/สเปกเทตจะขึ้น `NO INPUT` เพราะบอทคุมไม่ได้
- **Quick Play / Zenith Tower** เป็นออนไลน์แต่ใช้ input แบบ `keyboard`
  บอทจึงจัดเป็นเส้นทางเร็ว (ส่งหลายช่องต่อ action) ไม่ใช่ 1 ช่องแบบ socket
- โหมดออนไลน์ไม่ auto-retry เพราะต้องรอผล/ล็อบบี้เอง
- ถ้าเจออาการชิ้นส่วนกระตุกหรือบอร์ดรีเซ็ต = server resync ให้ลด `Speed` ลง
- ไม่มีการส่งข้อมูลออกนอกเครื่อง
- ถ้า TETR.IO อัปเดตโครงสร้างภายในแล้วบอทหยุดทำงาน ให้รีเฟรชหน้าแล้วลองใหม่
- บอทอ่าน `gsm.board` / `gsm.falling` และส่ง event เข้า `esm` โดยตรง ไม่ต้องใช้ OCR

## ทดสอบแบบ Offline ด้วย Node Simulator

สามารถทดสอบบอททั้งระบบแบบ **60 FPS** (จำลองฟิสิกส์การตก, `SDF`, `locking 0..30`, SRS / SRS+ I-piece / 180° kicks, `esm.Push`, Hold, กฎ Season 2 B2B Surge / All-Mini+ / PC, คิวขยะ 1:1 cancel + 8-line cap, โหมดดวล 2 บอร์ด และเก็บสถิติ KPP / Finesse / JSON / CSV) โดยไม่ต้องต่อ TETR.IO จริง:

```bash
node sim.js --test-rules
node sim.js --strategy all --scenario 40l --seeds 4 --sdf 6 --baseline-check --verbose
node sim.js --strategy hybrid --scenario cheese --seeds 5 --sdf 6 --save sim_cheese.json
node sim.js --duel hybrid:tetris --seeds 6 --sdf 6 --verbose
```

## ไฟล์ในโปรเจกต์

- `manifest.json` — ตั้งค่า Chrome Extension (Manifest V3) โหลดสคริปต์ใน `extension/` เข้า `MAIN` world
- `package.json` — สคริปต์กลางสำหรับเช็ก syntax/กฎ (`npm run check`, `npm run test:rules`)
- `extension/` — โค้ดส่วนขยายแยกตามหน้าที่:
  - `extension/hook.js` — ดักจับ instance เกมของ TETR.IO และสถานะบอร์ด/input (`window.__TA`)
  - `extension/strategies.js` — นิยามกลยุทธ์การวางตัว (`window.__TA_STRATEGIES`)
  - `extension/config.js` — ค่าเริ่มต้น, น้ำหนัก Dellacherie, และโปรไฟล์ `Human Style`
  - `extension/planner.js` — ประเมินกระดาน, ตารางหมุนเตะ SRS, T-Spin, Adaptive 3-ply lookahead และ Exact PC Solver
  - `extension/executor.js` — state machine ส่งปุ่ม (`tick()`), ระบบ Hold และ `window.__TA_BOT`
  - `extension/ui.js` — panel UI แบบ Shadow DOM และคีย์ลัด
- `sim.js` + `sim/` — ตัวจำลอง TETR.IO แบบ 60 FPS (`engine.js`, `sandbox.js`, `duel.js`, `stats.js`, `test-rules.js`, `cli.js`)
- `rust/sim-app/` — ตัวจำลอง Native Rust ความเร็วสูง (โครงสร้าง `planner/{strategies,eval,search}.rs` ตรงกับ `extension/`)
- `AGENTS.md` — กติกาและข้อกำหนดสำหรับ AI ที่เข้ามาพัฒนา/ทดสอบโปรเจกต์
- `TETRIO_RULES.md` — คู่มือกฎกติกา TETR.IO (Season 2 Attack/B2B/Surge/Combo/All-Spins, SRS+, Garbage และพิกัด engine)
- `STRATEGY_SCORES.md` — สรุปคะแนนและผลทดสอบเปรียบเทียบกลยุทธ์ทั้ง 8 ตัว
- `ROADMAP.md` — แผนพัฒนาต่อยอดและความสามารถถัดไป