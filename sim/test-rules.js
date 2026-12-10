"use strict";

const assert = require("assert");
const { getKickTable } = require("../sim_units/rules");
const { TetrioSimEngine } = require("./engine");
const { createSandbox } = require("./sandbox");

function runRuleTests() {
  const results = [];
  const test = (name, fn) => {
    try {
      fn();
      results.push({ name, pass: true });
    } catch (err) {
      results.push({ name, pass: false, error: err && err.message ? err.message : String(err) });
    }
  };

  test("Spawn height mirrors TETR.IO (~17.98, ceil=18)", () => {
    const e = new TetrioSimEngine({ seed: 42 });
    assert.strictEqual(e.falling.x, 4);
    assert.strictEqual(Math.ceil(e.falling.y), 18);
    assert(e.falling.y > 17 && e.falling.y < 18.01);
  });

  test("SRS+ I-piece 0->1 and 1->0 kicks are symmetric", () => {
    const e = new TetrioSimEngine({ seed: 1 });
    assert.deepStrictEqual(getKickTable("i", 0, 1), [
      [0, 0], [1, 0], [-2, 0], [-2, 1], [1, -2]
    ]);
    assert.deepStrictEqual(getKickTable("i", 1, 0), [
      [0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]
    ]);
    e.board[37][3] = "g";
    e.board[38][3] = "g";
    e.board[39][3] = "g";
    e.board[38][4] = "g";
    e.falling = { type: "i", x: 1, y: 37.98, r: 0, locking: 0, lockResets: 0, lowestRow: 38 };
    e.board[37][2] = "g";
    e.board[37][3] = 0;
    e.board[38][3] = 0;
    e.board[39][3] = 0;
    assert.strictEqual(e.rotatePiece(1), true);
    assert.strictEqual(e.falling.x, 2);
  });

  test("180-degree kicks (1->3 and 3->1) kick upward in screen coords", () => {
    const ew = getKickTable("t", 1, 3);
    const we = getKickTable("t", 3, 1);
    assert.deepStrictEqual(ew, [[0, 0], [1, 0], [1, -2], [1, -1], [0, -2], [0, -1]]);
    assert.deepStrictEqual(we, [[0, 0], [-1, 0], [-1, -2], [-1, -1], [0, -2], [0, -1]]);
    const sn = getKickTable("t", 2, 0);
    assert.deepStrictEqual(sn, [[0, 0], [0, 1], [-1, -1], [1, -1], [-1, 0], [1, 0]]);
  });

  test("T-Spin detection requires no fall after rotate & Test-5 TST requires 90-deg rotate", () => {
    const e = new TetrioSimEngine({ seed: 1 });
    for (let c = 0; c < 10; c++) {
      if (c !== 4) e.board[39][c] = "g";
      if (c < 3 || c > 5) e.board[38][c] = "g";
    }
    e.board[37][3] = "g";
    e.falling = { type: "t", x: 4, y: 37.98, r: 0, locking: 0, lockResets: 0, lowestRow: 38 };
    assert.strictEqual(e.rotatePiece(1), true);
    assert.strictEqual(e.rotatePiece(1), true);
    e.lockPiece(false);
    assert.strictEqual(e.stats.tspinDoubles, 1);

    const e2 = new TetrioSimEngine({ seed: 1, gravity: 1.0 });
    for (let c = 0; c < 10; c++) {
      if (c !== 4) e2.board[39][c] = "g";
      if (c < 3 || c > 5) e2.board[38][c] = "g";
    }
    e2.falling = { type: "t", x: 4, y: 36.5, r: 1, locking: 0, lockResets: 0, lowestRow: 37 };
    assert.strictEqual(e2.rotatePiece(1), true);
    assert.strictEqual(e2.lastActionWasRotate, true);
    e2.stepFrame(16);
    assert.strictEqual(e2.lastActionWasRotate, false);
  });

  test("All-Mini+ detects immobile non-T spin and maintains B2B", () => {
    const e = new TetrioSimEngine({ seed: 1 });
    for (let c = 0; c < 10; c++) {
      e.board[39][c] = "g";
      if (c !== 4 && c !== 5) e.board[38][c] = "g";
    }
    e.board[37][4] = "g";
    e.board[37][7] = "g";
    e.board[36][5] = "g";
    e.board[36][6] = "g";
    e.board[39][5] = 0;
    e.board[37][4] = 0;
    e.falling = { type: "s", x: 5, y: 37.98, r: 3, locking: 0, lockResets: 0, lowestRow: 38 };
    assert.strictEqual(e.rotatePiece(1), true);
    e.lockPiece(false);
    assert.strictEqual(e.stats.allSpinMinis, 1);
    assert.strictEqual(e.b2b, 1);
  });

  test("Perfect Clear adds +5 bonus and keeps B2B", () => {
    const e = new TetrioSimEngine({ seed: 1 });
    for (let c = 0; c < 10; c++) {
      if (c < 3 || c > 6) e.board[39][c] = "g";
    }
    e.falling = { type: "i", x: 4, y: 38.98, r: 0, locking: 0, lockResets: 0, lowestRow: 39 };
    e.lockPiece(false);
    assert.strictEqual(e.stats.perfectClears, 1);
    assert.strictEqual(e.attack, 5);
    assert.strictEqual(e.b2b, 1);
  });

  test("Season 2 B2B Surge charges at B2B>=4 and fires 3 waves on normal clear", () => {
    const e = new TetrioSimEngine({ seed: 1 });
    for (let q = 0; q < 5; q++) {
      for (let r = 36; r < 40; r++) {
        for (let c = 0; c < 9; c++) e.board[r][c] = "g";
      }
      e.falling = { type: "i", x: 8, y: 36.98, r: 1, locking: 0, lockResets: 0, lowestRow: 37 };
      e.lockPiece(false);
    }
    assert.strictEqual(e.b2b, 5);
    assert.strictEqual(e.surgeCharge, 4);

    e.board[37][0] = "g";
    for (let r = 38; r < 40; r++) {
      for (let c = 0; c < 10; c++) {
        if (c !== 4 && c !== 5) e.board[r][c] = "g";
      }
    }
    e.falling = { type: "o", x: 4, y: 37.98, r: 0, locking: 0, lockResets: 0, lowestRow: 38 };
    e.drainOutgoingAttacks();
    e.lockPiece(false);
    assert.strictEqual(e.stats.surgesFired, 1);
    assert.strictEqual(e.stats.surgeLines, 4);
    assert.strictEqual(e.b2b, 0);
    const packets = e.drainOutgoingAttacks();
    assert.deepStrictEqual(packets, [2, 2, 1, 1]);
  });

  test("Combo scaling: Single logarithmic vs Quad multiplier", () => {
    const e = new TetrioSimEngine({ seed: 1 });
    for (let i = 0; i < 3; i++) {
      e.board[38][0] = "g";
      for (let c = 0; c < 10; c++) {
        if (c < 3 || c > 6) e.board[39][c] = "g";
      }
      e.falling = { type: "i", x: 4, y: 38.98, r: 0, locking: 0, lockResets: 0, lowestRow: 39 };
      e.lockPiece(false);
    }
    assert.strictEqual(e.combo, 3);
    assert.strictEqual(e.attack, 1);

    e.board[35][0] = "g";
    for (let r = 36; r < 40; r++) {
      for (let c = 0; c < 9; c++) e.board[r][c] = "g";
    }
    e.falling = { type: "i", x: 8, y: 36.98, r: 1, locking: 0, lockResets: 0, lowestRow: 37 };
    const before = e.attack;
    e.lockPiece(false);
    assert.strictEqual(e.attack - before, 7);
  });

  test("Garbage queue: 1:1 cancel, 8-line cap, Lock Out, and Clutch Clear", () => {
    const e = new TetrioSimEngine({ seed: 1, messiness: 0 });
    e.queueIncomingGarbage(10, 0, 0);
    e.board[35][0] = "g";
    for (let r = 36; r < 40; r++) {
      for (let c = 0; c < 9; c++) e.board[r][c] = "g";
    }
    e.falling = { type: "i", x: 8, y: 36.98, r: 1, locking: 0, lockResets: 0, lowestRow: 37 };
    e.lockPiece(false);
    assert.strictEqual(e.stats.linesCancelled, 4);
    assert.strictEqual(e.getPendingGarbageCount(), 6);

    e.queueIncomingGarbage(5, 0, 0);
    e.falling = { type: "o", x: 4, y: 37.98, r: 0, locking: 0, lockResets: 0, lowestRow: 38 };
    e.lockPiece(false);
    assert.strictEqual(e.stats.garbageReceived, 8);
    assert.strictEqual(e.getPendingGarbageCount(), 3);

    const e2 = new TetrioSimEngine({ seed: 1 });
    e2.board[19][4] = "g";
    for (let c = 0; c < 10; c++) {
      if (c < 3 || c > 6) e2.board[18][c] = "g";
    }
    e2.falling = { type: "i", x: 4, y: 17.98, r: 0, locking: 0, lockResets: 0, lowestRow: 18 };
    e2.lockPiece(false);
    assert.strictEqual(e2.playing, true);
    assert.strictEqual(e2.stats.clutchClears, 1);

    const e3 = new TetrioSimEngine({ seed: 1 });
    e3.board[19][4] = "g";
    e3.board[19][5] = "g";
    e3.falling = { type: "o", x: 4, y: 17.98, r: 0, locking: 0, lockResets: 0, lowestRow: 18 };
    e3.lockPiece(false);
    assert.strictEqual(e3.playing, false);
    assert.strictEqual(e3.gameoverreason, "lockout");
  });

  test("Lock delay resets lockResets when dropping to a new lowest row", () => {
    const e = new TetrioSimEngine({ seed: 1, gravity: 0.5 });
    e.board[38][4] = "g";
    e.falling = { type: "o", x: 4, y: 36.98, r: 0, locking: 10, lockResets: 12, lowestRow: 37 };
    e.movePiece(2);
    e.stepFrame(16);
    assert.strictEqual(e.falling.lowestRow, 38);
    assert.strictEqual(e.falling.lockResets, 0);
  });

  test("Human replay input hygiene: quantized subframes, multi-frame dwell & positive re-press gap", () => {
    const auditStyle = (opts) => {
      const e = new TetrioSimEngine({
        seed: 42,
        scenario: "40l",
        maxPieces: opts.maxPieces || 60,
        net: opts.net || "keyboard",
        sdf: opts.sdf != null ? opts.sdf : 6
      });
      const events = [];
      const origPush = e.pushInput.bind(e);
      e.pushInput = (type, data) => {
        events.push({ frame: e.simFrame, type, key: data && data.key, subframe: data && data.subframe });
        return origPush(type, data);
      };
      const sb = createSandbox(e, {
        mode: "human",
        style: opts.style,
        strategy: opts.strategy || "clean",
        speedMs: opts.speedMs,
        lookahead: true,
        tucks: true
      });
      let virtualNow = 0;
      const frameMs = 1000 / 60;
      while (e.playing && virtualNow < 120000) {
        virtualNow += frameMs;
        sb.step(virtualNow);
      }

      const downs = new Map();
      const lastUp = new Map();
      let prevFrame = -1;
      let prevSub = -1;
      let count = 0;
      for (const ev of events) {
        count++;
        assert(typeof ev.subframe === "number", "Missing subframe");
        assert.strictEqual(
          Math.abs(ev.subframe * 10 - Math.round(ev.subframe * 10)) < 1e-6,
          true,
          `Non-tenth subframe ${ev.subframe} on ${ev.key}`
        );
        assert(
          !(ev.frame === prevFrame && ev.subframe < prevSub),
          `Backward subframe in frame ${ev.frame}: ${ev.subframe} < ${prevSub}`
        );
        prevFrame = ev.frame;
        prevSub = ev.subframe;

        const exact = ev.frame + ev.subframe;
        if (ev.type === "keydown") {
          assert(!downs.has(ev.key), `Double keydown on ${ev.key}`);
          if (lastUp.has(ev.key)) {
            const gapMs = (exact - lastUp.get(ev.key)) * frameMs;
            assert(gapMs >= 20, `Too-short re-press gap ${gapMs.toFixed(2)}ms on ${ev.key}`);
          }
          downs.set(ev.key, { frame: ev.frame, exact });
        } else if (ev.type === "keyup") {
          const d = downs.get(ev.key);
          assert(d, `Orphan keyup on ${ev.key}`);
          downs.delete(ev.key);
          assert(ev.frame > d.frame, `Same-frame down+up on ${ev.key} at frame ${ev.frame}`);
          const dwellFrames = exact - d.exact;
          assert(
            dwellFrames >= 1.99,
            `Dwell under 2 frames (${dwellFrames.toFixed(2)}) on ${ev.key}`
          );
          lastUp.set(ev.key, exact);
        }
      }
      assert(count > 80, `Expected sufficient recorded events, got ${count}`);
      return e;
    };

    auditStyle({ style: "balanced", speedMs: 95 });
    auditStyle({ style: "pro", speedMs: 100 });
    auditStyle({ style: "balanced", strategy: "hybrid", net: "socket", sdf: 6, speedMs: 120, maxPieces: 80 });
  });

  test("DAS/ARR finesse: holding moveLeft reaches wall with 1 key and 0 faults", () => {
    const e = new TetrioSimEngine({ seed: 1, dasMs: 133, arrMs: 33 });
    e.falling = { type: "o", x: 4, y: 17.98, r: 0, locking: 0, lockResets: 0, lowestRow: 18 };
    e.pushInput("keydown", { key: "moveLeft", subframe: 0.2 });
    let t = 0;
    for (let i = 0; i < 20; i++) {
      t += 1000 / 60;
      e.stepFrame(t);
    }
    e.pushInput("keyup", { key: "moveLeft", subframe: 0.5 });
    e.pushInput("keydown", { key: "hardDrop", subframe: 0.7 });
    e.stepFrame(t + 1000 / 60);
    assert.strictEqual(e.stats.moveKeys, 1);
    assert.strictEqual(e.stats.finesseFaults, 0);
  });

  test("Quick Play: climb speed, floor progression, and Fatigue solid garbage", () => {
    const { QuickPlaySim } = require("./quickplay");
    const e = new TetrioSimEngine({ seed: 42, scenario: "zen" });
    const qp = new QuickPlaySim(42, { incomingApm: 0 });
    const frameMs = 1000 / 60;
    for (let i = 1; i <= 60; i++) {
      qp.step(e, i * frameMs, frameMs);
    }
    assert(Math.abs(qp.altitude - 0.25) < 0.01, `Expected ~0.25m, got ${qp.altitude}`);
    assert.strictEqual(qp.floor, 1);

    e.attackSent += 200;
    qp.step(e, 1000 + frameMs, frameMs);
    assert(qp.altitude >= 50, `Expected >= 50m, got ${qp.altitude}`);
    assert(qp.floor >= 2, `Expected floor >= 2, got ${qp.floor}`);
    assert(qp.kos >= 1, `Expected kos >= 1, got ${qp.kos}`);

    // Floor 6+ crosses >= 0.25G (exercising high-gravity BFS), scaling up to 0.48G at Floor 10.
    assert(e.gravity >= 0.25 - 1e-6 && qp.floor < 10);
    e.attackSent += 4000;
    qp.step(e, 2000 + frameMs, frameMs);
    assert.strictEqual(qp.floor, 10);
    assert(e.gravity >= 0.45, `Expected Floor 10 gravity >= 0.45, got ${e.gravity}`);

    qp.step(e, 480000, frameMs);
    assert.strictEqual(qp.fatigueStage, 1);
    assert(e.board[e.totalRows - 1].every((v) => v === "#"));
    assert(e.board[e.totalRows - 2].every((v) => v === "#"));

    e.falling = {
      type: "o",
      x: 4,
      y: e.totalRows - 4 - 0.02,
      r: 0,
      locking: 0,
      lockResets: 0,
      lowestRow: e.totalRows - 4
    };
    e.lockPiece(false);
    assert(e.board[e.totalRows - 1].every((v) => v === "#"));
    assert(e.board[e.totalRows - 2].every((v) => v === "#"));

    // Fatigue stages 2..5 (9:00..12:00) -> 1.50x mult and 10 total solid rows
    qp.step(e, 540000, frameMs);
    assert.strictEqual(qp.fatigueStage, 2);
    assert(Math.abs(qp.garbageMult - 1.25) < 1e-6);
    qp.step(e, 600000, frameMs);
    assert.strictEqual(qp.fatigueStage, 3);
    qp.step(e, 660000, frameMs);
    assert.strictEqual(qp.fatigueStage, 4);
    assert(Math.abs(qp.garbageMult - 1.5) < 1e-6);
    qp.step(e, 720000, frameMs);
    assert.strictEqual(qp.fatigueStage, 5);
    for (let r = e.totalRows - 10; r < e.totalRows; r++) {
      assert(e.board[r].every((v) => v === "#"));
    }

    // Expert mode ignores cancel bonus
    const eExp = new TetrioSimEngine({ seed: 7, scenario: "zen" });
    const qpExp = new QuickPlaySim(7, { expert: true, incomingApm: 0 });
    eExp.stats.linesCancelled += 20;
    qpExp.step(eExp, frameMs, frameMs);
    assert(Math.abs(qpExp.climbSpeed - 1.0) < 1e-6);
  });

  test("All-Mini+ planner placements set tspin spec (not tuck=1) and never stall at gravity=0", () => {
    const fs = require("fs");
    const path = require("path");
    const vm = require("vm");
    const e = new TetrioSimEngine({ seed: 1, gravity: 0 });
    for (let c = 0; c < 10; c++) {
      e.board[39][c] = "g";
      if (c !== 4 && c !== 5) e.board[38][c] = "g";
    }
    e.board[37][7] = "g";
    e.board[36][5] = "g";
    e.board[36][6] = "g";
    e.board[39][5] = 0;
    const gameObj = e.asGameObject();
    const win = {
      __TA: { findGame: () => gameObj, getState: () => ({ controllable: true, playing: true }) },
      localStorage: { getItem: () => null, setItem() {} },
      addEventListener() {},
      performance: { now: () => 0 }
    };
    const doc = { body: null, addEventListener() {} };
    const ctx = vm.createContext({
      window: win,
      document: doc,
      localStorage: win.localStorage,
      performance: win.performance,
      console,
      Math,
      Number,
      String,
      Array,
      Map,
      Set,
      Object,
      JSON,
      Infinity,
      setTimeout: () => 1,
      clearTimeout() {}
    });
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "..", "manifest.json"), "utf8")
    );
    for (const rel of manifest.content_scripts[0].js) {
      if (rel.endsWith("hook.js") || rel.endsWith("ui.js")) continue;
      vm.runInContext(fs.readFileSync(path.resolve(__dirname, "..", rel), "utf8"), ctx);
    }
    const cands = win.__TA_BOT._internal.placements(
      gameObj,
      e.board,
      "s",
      0,
      "quickplay",
      true,
      { allowTSpin: true, prevHoles: 1, prevStackHeight: 4 }
    );
    const mini = cands.find((c) => c.tspinLv === 1);
    assert(mini, "Expected an All-Mini+ placement candidate");
    assert.strictEqual(mini.tuck, null);
    assert(mini.tspin && Number.isFinite(mini.tspin.entryX) && Number.isFinite(mini.tspin.entryY));
  });

  test("Stop/Start mid-game anchors basePieces/baseLines and clears pending inputs", () => {
    const fs = require("fs");
    const path = require("path");
    const vm = require("vm");
    const e = new TetrioSimEngine({ seed: 42, scenario: "zen", gravity: 0 });
    const gameObj = e.asGameObject();
    let virtualNow = 0;
    const timers = new Map();
    let nextId = 1;
    const win = {
      __TA: {
        findGame: () => gameObj,
        getState: () => ({
          controllable: true,
          playing: e.playing,
          solo: true,
          socket: false,
          pieces: e.stats.piecesplaced,
          lines: e.stats.lines
        })
      },
      localStorage: {
        getItem: () => JSON.stringify({ mode: "human", humanStyle: "balanced", strategy: "clean", speedMs: 100 }),
        setItem() {}
      },
      addEventListener() {},
      performance: { now: () => virtualNow }
    };
    const doc = { body: null, addEventListener() {} };
    const ctx = vm.createContext({
      window: win,
      document: doc,
      localStorage: win.localStorage,
      performance: win.performance,
      console,
      Math,
      Number,
      String,
      Array,
      Map,
      Set,
      Object,
      JSON,
      Infinity,
      setTimeout: (fn, delay = 0) => {
        const id = nextId++;
        timers.set(id, { at: virtualNow + Math.max(0, delay), fn });
        return id;
      },
      clearTimeout: (id) => timers.delete(id)
    });
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "..", "manifest.json"), "utf8")
    );
    for (const rel of manifest.content_scripts[0].js) {
      if (rel.endsWith("hook.js") || rel.endsWith("ui.js")) continue;
      vm.runInContext(fs.readFileSync(path.resolve(__dirname, "..", rel), "utf8"), ctx);
    }
    const stepMs = (targetNow) => {
      virtualNow = targetNow;
      for (;;) {
        let bestId = null;
        let best = null;
        for (const [id, t] of timers.entries()) {
          if (t.at <= virtualNow && (!best || t.at < best.at)) {
            bestId = id;
            best = t;
          }
        }
        if (!best) break;
        timers.delete(bestId);
        const saved = virtualNow;
        virtualNow = best.at;
        best.fn();
        virtualNow = saved;
      }
      e.stepFrame(virtualNow);
    };

    win.__TA_BOT.start();
    const frameMs = 1000 / 60;
    while (e.stats.piecesplaced < 10 && virtualNow < 20000) {
      stepMs(virtualNow + frameMs);
    }
    assert.strictEqual(e.stats.piecesplaced, 10);
    win.__TA_BOT.stop();
    const piecesAtStop = e.stats.piecesplaced;
    const linesAtStop = e.stats.lines;
    win.__TA_BOT.start();
    stepMs(virtualNow + frameMs);
    assert.strictEqual(win.__TA_BOT.bot.basePieces, piecesAtStop);
    assert.strictEqual(win.__TA_BOT.bot.baseLines, linesAtStop);
    while (e.stats.piecesplaced < 20 && virtualNow < 40000) {
      stepMs(virtualNow + frameMs);
    }
    assert.strictEqual(e.stats.piecesplaced, 20);
  });

  test("High-gravity BFS avoids mid-air L/R oscillations and always hard-drops cleanly", () => {
    const e = new TetrioSimEngine({ seed: 1000, gravity: 0.5, maxPieces: 40, recordTelemetry: true });
    const sb = createSandbox(e, {
      mode: "human",
      style: "balanced",
      strategy: "hybrid",
      speedMs: 110,
      lookahead: true,
      tucks: true
    });
    let virtualNow = 0;
    const frameMs = 1000 / 60;
    while (e.playing && virtualNow < 60000) {
      virtualNow += frameMs;
      sb.step(virtualNow);
    }
    const res = sb.summarize(virtualNow, 60000);
    assert.strictEqual(res.pieces, 40);
    assert.strictEqual(res.stuckDrops, 0);
    const noHd = res.telemetry.filter((t) => !t.keys.includes("hd"));
    assert.strictEqual(noHd.length, 0, `Expected every piece to hardDrop, got ${noHd.length} without hd`);
    const spins = res.telemetry.filter(
      (t) => t.keys.filter((k) => k === "cw" || k === "ccw" || k === "r180").length >= 3
    );
    assert.strictEqual(spins.length, 0, `Unexpected spin loops: ${JSON.stringify(spins.map((s) => s.keys))}`);
  });

  test("findReachablePlacements orders rotate-before-DAS and blocks open-sky L-R-L zigzags", () => {
    const fs = require("fs");
    const path = require("path");
    const vm = require("vm");
    const e = new TetrioSimEngine({ seed: 1002, gravity: 0.3, maxPieces: 5 });
    const gameObj = e.asGameObject();
    const win = {
      __TA: {
        findGame: () => gameObj,
        getState: () => ({
          controllable: true,
          playing: e.playing,
          solo: true,
          socket: false,
          pieces: e.stats.piecesplaced,
          lines: e.stats.lines
        })
      },
      localStorage: { getItem: () => null, setItem() {} },
      addEventListener() {},
      performance: { now: () => 0 }
    };
    const doc = { body: null, addEventListener() {} };
    const ctx = vm.createContext({
      window: win,
      document: doc,
      performance: win.performance,
      localStorage: win.localStorage,
      console,
      Math,
      Number,
      String,
      Array,
      Uint8Array,
      Map,
      Set,
      Object,
      JSON,
      Infinity,
      setTimeout: () => 1,
      clearTimeout() {}
    });
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "..", "manifest.json"), "utf8")
    );
    for (const rel of manifest.content_scripts[0].js) {
      if (rel.endsWith("hook.js") || rel.endsWith("ui.js") || rel.endsWith("executor.js")) continue;
      vm.runInContext(fs.readFileSync(path.resolve(__dirname, "..", rel), "utf8"), ctx);
    }
    const candsJ = win.__TA_CORE.planner.findReachablePlacements(
      gameObj,
      e.board,
      "j",
      "quickplay",
      { combo: 0, b2b: 0, prevHoles: 0, prevStackHeight: 0 },
      { curX: 4, curY: 18, curR: 0, fallPerStep: 1, allow180: true, maxFloorSteps: 8, maxPathLen: 16 }
    );
    const wallJ = candsJ.find((c) => c.x === 9 && c.r === 3);
    assert(wallJ && Array.isArray(wallJ.path), "Expected J wall placement (x=9, r=3)");
    assert.strictEqual(
      wallJ.path[0],
      "rotateCCW",
      `Expected rotateCCW first for DAS wall path, got ${JSON.stringify(wallJ.path)}`
    );
    assert(
      wallJ.path.slice(1).every((k) => k === "moveRight"),
      `Expected trailing moveRight steps after rotateCCW, got ${JSON.stringify(wallJ.path)}`
    );

    const candsT = win.__TA_CORE.planner.findReachablePlacements(
      gameObj,
      e.board,
      "t",
      "quickplay",
      { combo: 0, b2b: 0, prevHoles: 0, prevStackHeight: 0 },
      { curX: 4, curY: 18, curR: 0, fallPerStep: 1, allow180: true, maxFloorSteps: 8, maxPathLen: 16 }
    );
    for (const c of candsT) {
      const dirs = c.path.filter((k) => k === "moveLeft" || k === "moveRight");
      let revs = 0;
      for (let i = 1; i < dirs.length; i++) if (dirs[i] !== dirs[i - 1]) revs++;
      assert.strictEqual(revs, 0, `Open-sky board should have 0 L/R reversals, got ${JSON.stringify(c.path)}`);
      for (let i = 1; i < c.path.length; i++) {
        const a = c.path[i - 1];
        const b = c.path[i];
        const twoRots =
          (a === "rotateCW" || a === "rotateCCW" || a === "rotate180") &&
          (b === "rotateCW" || b === "rotateCCW" || b === "rotate180");
        assert(!twoRots, `Open-sky board should not chain 2 rotations with 180 enabled: ${JSON.stringify(c.path)}`);
      }
    }
  });

  test("hardDrop waits for pending horizontal keyup instead of bleeding move into next piece", () => {
    const e = new TetrioSimEngine({ seed: 1003, gravity: 0.25, maxPieces: 15, recordTelemetry: true });
    const pushedEvents = [];
    const origPushInput = e.pushInput.bind(e);
    e.pushInput = (kind, payload) => {
      pushedEvents.push({
        frame: e.simFrame,
        down: kind === "keydown",
        key: payload && payload.key,
        serial: e.stats.piecesplaced
      });
      return origPushInput(kind, payload);
    };
    const sb = createSandbox(e, {
      mode: "human",
      style: "pro",
      strategy: "quickplay",
      speedMs: 80,
      lookahead: true,
      tucks: true
    });
    let virtualNow = 0;
    const frameMs = 1000 / 60;
    while (e.playing && virtualNow < 20000) {
      virtualNow += frameMs;
      sb.step(virtualNow);
    }
    assert(pushedEvents.some((ev) => ev.key === "hardDrop" && ev.down), "Expected hardDrop events");
    const downMoves = new Set();
    for (const ev of pushedEvents) {
      if (ev.key === "moveLeft" || ev.key === "moveRight") {
        if (ev.down) downMoves.add(ev.key);
        else downMoves.delete(ev.key);
      }
      if (ev.key === "hardDrop" && ev.down) {
        assert.strictEqual(
          downMoves.size,
          0,
          `hardDrop on piece ${ev.serial} fired while horizontal key(s) still held: ${[...downMoves].join(",")}`
        );
      }
    }
  });

  test("Simulator persists unreleased move keys across lock and sleepFrames (cross-piece DAS parity)", () => {
    const e = new TetrioSimEngine({ seed: 77, dasMs: 85, arrMs: 0, areFrames: 2 });
    e.pushInput("keydown", { key: "moveRight", subframe: 0.1 });
    e.stepFrame(1000 / 60);
    e.pushInput("keydown", { key: "hardDrop", subframe: 0.2 });
    e.stepFrame((2 * 1000) / 60);
    // Piece 1 locked, moveRight is STILL held through 2 ARE frames + Piece 2 spawn -> DAS must warp Piece 2 to right wall
    assert.strictEqual(e.stats.piecesplaced, 1);
    assert.strictEqual(e.moveHeldDir, 1);
    e.stepFrame((3 * 1000) / 60);
    e.stepFrame((4 * 1000) / 60);
    e.stepFrame((5 * 1000) / 60);
    e.stepFrame((6 * 1000) / 60);
    e.stepFrame((7 * 1000) / 60);
    assert(e.falling && e.falling.x >= 7, `Expected cross-piece DAS warp on unreleased moveRight, got x=${e.falling && e.falling.x}`);
    e.pushInput("keyup", { key: "moveRight", subframe: 0.5 });
    e.stepFrame((8 * 1000) / 60);
    assert.strictEqual(e.moveHeldDir, 0);
  });

  let failed = 0;
  for (const r of results) {
    if (r.pass) console.log(`  PASS  ${r.name}`);
    else {
      failed++;
      console.error(`  FAIL  ${r.name}: ${r.error}`);
    }
  }
  console.log(`\nRule test summary: ${results.length - failed}/${results.length} passed.`);
  if (failed > 0) process.exit(1);
}

module.exports = { runRuleTests };
