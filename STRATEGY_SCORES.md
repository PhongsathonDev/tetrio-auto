# สรุปคะแนนเปรียบเทียบกลยุทธ์ (`tetrio-auto` v1.9.0 — Season 2 Sim)

บันทึกผลจากการจำลองผ่าน [sim.js](sim.js) แบบ **60 FPS** ตามกฎ TETR.IO Season 2+ (`Human / Balanced @ 135 ms`, `SDF = 6`, `SRS+`, `All-Mini+`, `B2B Surge`, `messiness = 0.7`, `garbageCap = 8` พร้อมระบบ DAS/ARR Finesse จาก `v1.8.0`) รวม **132 เกม**:
- **`40l`**: `6` เกม/กลยุทธ์ (`36` เกม)
- **`cheese`**: เติมขยะ `2` เส้นทุก `9` ชิ้น ที่ `messiness = 0.7` (`36` เกม)
- **`duel` (`matrix`)**: ดวล 1v1 พบกันหมด `15` คู่ คู่ละ `4` เกม (`60` เกม, `errors: 0` ทุกเกม)

---

## เกณฑ์การให้คะแนน (อิงตัวเลขจาก `sim.js`, เต็ม 10)

| หมวดคะแนน | น้ำหนัก | สูตรอ้างอิงจากผล `sim.js` |
|---|---:|---|
| **VS Duel (`Duel`)** | `30%` | Win Rate ใน Duel Matrix (75%) + Duel APM (25%) |
| **Offense (`Offense`)** | `20%` | 40L APM (45%) + Cheese Avg Attack (35%) + Duel APM (20%) |
| **Survival (`Survival`)** | `25%` | Cheese Avg Lines (50%) + อัตรารอดใน Cheese `(6 - Topouts)/6` (50%) |
| **Speed & Finesse (`Speed`)** | `15%` | 40L PPS (75%) + ความประหยัดปุ่ม `40L KPP` (25%) |
| **Reliability (`Reliab.`)** | `10%` | หักคะแนนตาม `Topouts` (`0.7`/ครั้ง) และ `StuckDrops` (`0.25`/ครั้ง) ใน 40L+Cheese |

---

## ตารางคะแนนรวม (เต็ม 10)

| อันดับ | กลยุทธ์ | VS Duel (30%) | Offense (20%) | Survival (25%) | Speed & KPP (15%) | Reliability (10%) | คะแนนรวม |
|---:|---|---:|---:|---:|---:|---:|---:|
| 1 | **`B2B Surge` (`surge`)** | 8.0 | 9.0 | 9.7 | 9.4 | **10.0** | **9.0 / 10** |
| 2 | **`TSD Hybrid / Downstack` (`hybrid`)** | **8.7** | 9.2 | 8.7 | 9.1 | 9.3 | **8.9 / 10** |
| 3 | **`Tetris / B2B` (`tetris`)** | 5.4 | 7.4 | 9.8 | **10.0** | **10.0** | **8.0 / 10** |
| 4 | **`T-Spin / B2B` (`tspin`)** | 6.3 | **9.7** | 4.8 | 9.1 | 6.2 | **7.0 / 10** |
| 5 | **`Clean / Downstack` (`clean`)** | 2.4 | 4.1 | **10.0** | **10.0** | **10.0** | **6.5 / 10** |
| 6 | **`TST / Openers` (`tst`)** | 2.9 | 5.6 | 3.9 | 9.3 | 5.0 | **4.9 / 10** |

---

## ตาราง VS Duel Matrix (1v1, 4 เกม/คู่)

| กลยุทธ์ | สถิติ (W-L-D) | Win Rate | Duel APM | Avg Cancel | `surge` | `hybrid` | `tspin` | `tetris` | `tst` | `clean` |
|---|---|---:|---:|---:|---|---|---|---|---|---|
| **`hybrid`** | **17-3-0** | **85.0%** | 22.02 | 8.80 | `2-2` | — | `3-1` | `4-0` | `4-0` | `4-0` |
| **`surge`** | 16-4-0 | 80.0% | 19.30 | 7.50 | — | `2-2` | `3-1` | `4-0` | `3-1` | `4-0` |
| **`tspin`** | 10-10-0 | 50.0% | **23.66** | 4.10 | `1-3` | `1-3` | — | `2-2` | `4-0` | `2-2` |
| **`tetris`** | 10-10-0 | 50.0% | 15.94 | **9.85** | `0-4` | `0-4` | `2-2` | — | `4-0` | `4-0` |
| **`tst`** | 4-16-0 | 20.0% | 13.68 | 4.50 | `1-3` | `0-4` | `0-4` | `0-4` | — | `3-1` |
| **`clean`** | 3-17-0 | 15.0% | 11.99 | 8.65 | `0-4` | `0-4` | `2-2` | `0-4` | `1-3` | — |

---

## รายละเอียดแต่ละกลยุทธ์

### 1. `B2B Surge` (`surge`) — **9.0 / 10 (อันดับ 1 คะแนนรวม / แชมป์ 40L B2B & Surge)**
- **ผล `40l`**: เวลาเฉลี่ย `94.75s` (`1.22 pps`), `APM = 26.59`, `KPP = 3.33`, `Finesse = 91.65%`, `TSD = 7`, `TSS = 5`, `Quads = 32`, `Max B2B = 4.00`, `Surges = 3 (13 lines)`, `Avg Attack = 42.00`, `Topouts = 0/6`, `StuckDrops = 0`
- **ผล `cheese`**: เส้นเฉลี่ย `86.67`, `APM = 17.65`, `KPP = 3.28`, `Finesse = 92.42%`, `TSD = 5`, `TSS = 4`, `Quads = 8`, `Max B2B = 1.17`, `Avg Attack = 38.33`, `Topouts = 0/6`, `StuckDrops = 0`
- **ผล `duel`**: ชนะ `16-4-0` (`80.0%`), `Duel APM = 19.30`, `Avg Cancel = 7.50`, `Surges = 1`, `errors = 0`
- **จุดเด่น**: สร้างโซ่ B2B ด้วย `Quad + TSD + TSS` (ถึง `Max B2B = 4.00` สูงสุดและเป็นตัวเดียวที่ชาร์จ+ยิง **Surge** ใน 40L ได้สม่ำเสมอ) กวาด `clean`/`tetris` `4-0`, ชนะ `tspin`/`tst` `3-1`, เสมอ `hybrid` `2-2` และรอด `cheese` `0/6` topout

### 2. `TSD Hybrid / Downstack` (`hybrid`) — **8.9 / 10 (อันดับ 1 Win Rate ใน VS Duel)**
- **ผล `40l`**: เวลาเฉลี่ย `88.86s` (`1.19 pps`), `APM = 25.19`, `KPP = 3.40`, `Finesse = 92.13%`, `TSD = 32`, `TSS = 14`, `Quads = 3`, `Max B2B = 1.83`, `Avg Attack = 37.33`, `Topouts = 0/6`, `StuckDrops = 0`
- **ผล `cheese`**: เส้นเฉลี่ย `84.67`, `APM = 18.20`, `KPP = 3.40`, `Finesse = 89.53%`, `TSD = 13`, `TSS = 8`, `Quads = 2`, `Max B2B = 1.33`, `Avg Attack = 40.00`, `Topouts = 1/6`, `StuckDrops = 0`
- **ผล `duel`**: ชนะ **`17-3-0` (`85.0%`)**, `Duel APM = 22.02`, `Avg Cancel = 8.80`, `errors = 0`
- **จุดเด่น**: Win Rate สูงสุดใน VS Duel (`85.0%`) ด้วยการยิง TSD ต่อเนื่อง + Auto-Downstack เมื่อกองสูงหรือมีหลุมขยะ

### 3. `Tetris / B2B` (`tetris`) — **8.0 / 10 (สายเร็ว + 9-0 เสถียร)**
- **ผล `40l`**: เวลาเฉลี่ย `81.85s` (`1.30 pps`), `APM = 19.64`, `KPP = 3.08`, `Finesse = 90.43%`, `Quads = 23`, `Max B2B = 1.50`, `Avg Attack = 26.83`, `Topouts = 0/6`, `StuckDrops = 0`
- **ผล `cheese`**: เส้นเฉลี่ย `88.17`, `APM = 16.79`, `KPP = 3.22`, `Finesse = 90.03%`, `Quads = 12`, `Max B2B = 0.83`, `Avg Attack = 35.50`, `Topouts = 0/6`, `StuckDrops = 0`
- **ผล `duel`**: ชนะ `10-10-0` (`50.0%`), `Duel APM = 15.94`, `Avg Cancel = 9.85`, `errors = 0`
- **จุดเด่น**: ความเร็ว 40L เสมออันดับ 1 (`1.30 pps`, `KPP = 3.08`), รอด `cheese` `0/6`, และมี `Avg Cancel = 9.85` สูงสุดใน Duel

### 4. `T-Spin / B2B` (`tspin`) — **7.0 / 10 (สายดาเมจเร็ว แต่เปราะต่อขยะสุ่ม)**
- **ผล `40l`**: เวลาเฉลี่ย `92.00s` (`1.18 pps`), `APM = 24.54`, `KPP = 3.40`, `Finesse = 86.78%`, `TSD = 38`, `TSS = 13`, `Max B2B = 1.33`, `Avg Attack = 37.67`, `Topouts = 0/6`, `StuckDrops = 0`
- **ผล `cheese`**: เส้นเฉลี่ย `57.17`, `APM = 25.82`, `KPP = 3.40`, `Finesse = 87.58%`, `TSD = 33`, `TSS = 23`, `Quads = 3`, `Max B2B = 2.00`, `Avg Attack = 46.17`, `Topouts = 4/6`, `StuckDrops = 4`
- **ผล `duel`**: ชนะ `10-10-0` (`50.0%`), `Duel APM = 23.66`, `Avg Cancel = 4.10`, `errors = 0`
- **จุดเด่น & ข้อจำกัด**: ทำ `Duel APM = 23.66` สูงสุด แต่ขาด Auto-Downstack จึงรอดยากเมื่อโดนขยะ `messiness = 0.7` (`topouts = 4/6`)

### 5. `Clean / Downstack` (`clean`) — **6.5 / 10 (สาย Sprint 40L และเอาตัวรอดสูงสุด)**
- **ผล `40l`**: เวลาเฉลี่ย `78.47s` (`1.30 pps`), `APM = 4.83`, `KPP = 3.08`, `Finesse = 90.77%`, `Max B2B = 0.17`, `Avg Attack = 6.33`, `Topouts = 0/6`, `StuckDrops = 0`
- **ผล `cheese`**: เส้นเฉลี่ย `92.50`, `APM = 14.41`, `KPP = 3.21`, `Finesse = 91.25%`, `Quads = 2`, `Max B2B = 0.50`, `Avg Attack = 30.00`, `Topouts = 0/6`, `StuckDrops = 0`
- **ผล `duel`**: ชนะ `3-17-0` (`15.0%`), `Duel APM = 11.99`, `Avg Cancel = 8.65`, `errors = 0`
- **จุดเด่น**: 40L เร็วที่สุด (`78.47s`, `KPP = 3.08`) และขุด `cheese` ได้ลึกที่สุด (`92.50` เส้น, `0/6` topout) แต่ขาดอาวุธจบเกมใน 1v1

### 6. `TST / Openers` (`tst`) — **4.9 / 10 (สายเปิดเกมและ TST เฉพาะทาง)**
- **ผล `40l`**: เวลาเฉลี่ย `96.63s` (`1.21 pps`), `APM = 16.06`, `KPP = 3.36`, `Finesse = 90.90%`, `TST = 5`, `TSD = 11`, `TSS = 7`, `Max B2B = 1.33`, `Avg Attack = 25.83`, `Topouts = 0/6`, `StuckDrops = 0`
- **ผล `cheese`**: เส้นเฉลี่ย `56.17`, `APM = 12.56`, `KPP = 3.50`, `Finesse = 84.48%`, `TST = 2`, `TSD = 3`, `TSS = 6`, `Quads = 1`, `Max B2B = 1.00`, `Avg Attack = 22.17`, `Topouts = 5/6`, `StuckDrops = 6`
- **ผล `duel`**: ชนะ `4-16-0` (`20.0%`), `Duel APM = 13.68`, `Avg Cancel = 4.50`, `errors = 0`
- **จุดเด่น**: เปิดตัวด้วย DT Cannon / C-Spin และทำ `TST` ได้สม่ำเสมอใน 40L (`5` ครั้ง) แต่กองสูงและหลุมค้างเยอะเมื่อโดนแรงกดดันขยะ
