#!/usr/bin/env node
/*
 * TETR.IO Auto - 60 FPS faithful TETR.IO + bot.js simulator
 *
 * Loads strategies.js and bot.js unmodified inside an isolated VM with a
 * deterministic virtual clock (60 Hz game frames + scheduled timers), real
 * esm.Push input queue, SRS JLSTZ/I/180 kicks, sub-cell fractional gravity
 * + SDF/locking physics, 7-bag + Hold, T-Spin/B2B/Combo scoring, and
 * incoming cheese/garbage support.
 *
 * Usage examples:
 *   node sim.js
 *   node sim.js --strategy hybrid --mode human --style balanced --speed 135 --seeds 10
 *   node sim.js --strategy all --scenario cheese --sdf 6 --seeds 5
 *   node sim.js --strategy tst --net socket --speed 130 --seeds 10 --verbose
 */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = __dirname;
const STRATEGIES_SRC = fs.readFileSync(path.join(ROOT, "strategies.js"), "utf8");
const BOT_SRC = fs.readFileSync(path.join(ROOT, "bot.js"), "utf8");

// Piece definitions matching TETR.IO's game.fm.GetPieceDefinition(type, r, true)
const PIECE_DEFS = {
  t: {
    dx: 1,
    dy: 1,
    rots: [
      [[1, 0], [0, 1], [1, 1], [2, 1]],
      [[2, 1], [1, 0], [1, 1], [1, 2]],
      [[1, 2], [2, 1], [1, 1], [0, 1]],
      [[0, 1], [1, 2], [1, 1], [1, 0]]
    ]
  },
  i: {
    dx: 1,
    dy: 1,
    rots: [
      [[0, 1], [1, 1], [2, 1], [3, 1]],
      [[2, 0], [2, 1], [2, 2], [2, 3]],
      [[0, 2], [1, 2], [2, 2], [3, 2]],
      [[1, 0], [1, 1], [1, 2], [1, 3]]
    ]
  },
  o: {
    dx: 0,
    dy: 0,
    rots: [[[0, 0], [1, 0], [0, 1], [1, 1]]]
  },
  l: {
    dx: 1,
    dy: 1,
    rots: [
      [[2, 0], [0, 1], [1, 1], [2, 1]],
      [[1, 0], [1, 1], [1, 2], [2, 2]],
      [[0, 1], [1, 1], [2, 1], [0, 2]],
      [[0, 0], [1, 0], [1, 1], [1, 2]]
    ]
  },
  j: {
    dx: 1,
    dy: 1,
    rots: [
      [[0, 0], [0, 1], [1, 1], [2, 1]],
      [[1, 0], [2, 0], [1, 1], [1, 2]],
      [[0, 1], [1, 1], [2, 1], [2, 2]],
      [[1, 0], [1, 1], [1, 2], [0, 2]]
    ]
  },
  s: {
    dx: 1,
    dy: 1,
    rots: [
      [[1, 0], [2, 0], [0, 1], [1, 1]],
      [[1, 0], [1, 1], [2, 1], [2, 2]],
      [[1, 1], [2, 1], [0, 2], [1, 2]],
      [[0, 0], [0, 1], [1, 1], [1, 2]]
    ]
  },
  z: {
    dx: 1,
    dy: 1,
    rots: [
      [[0, 0], [1, 0], [1, 1], [2, 1]],
      [[2, 0], [1, 1], [2, 1], [1, 2]],
      [[0, 1], [1, 1], [1, 2], [2, 2]],
      [[1, 0], [0, 1], [1, 1], [0, 2]]
    ]
  }
};

// SRS kicks in screen coordinates (y increases downward)
const JLSTZ_CW_KICKS = [
  [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]]
];

const I_CW_KICKS = [
  [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]]
];

// TETR.IO 180-degree kick table in screen coordinates
const KICKS_180 = [
  [[0, 0], [0, -1], [1, -1], [-1, -1], [1, 0], [-1, 0]],
  [[0, 0], [1, 0], [1, 2], [1, 1], [0, 2], [0, 1]],
  [[0, 0], [0, 1], [-1, 1], [1, 1], [-1, 0], [1, 0]],
  [[0, 0], [-1, 0], [-1, 2], [-1, 1], [0, 2], [0, 1]]
];

function getKickTable(type, fromR, toR) {
  const t = String(type).toLowerCase();
  if (t === "o") return [[0, 0]];
  const d = (toR - fromR + 4) % 4;
  if (d === 2) return KICKS_180[fromR];
  const cw = t === "i" ? I_CW_KICKS : JLSTZ_CW_KICKS;
  if (d === 1) return cw[fromR];
  if (d === 3) return cw[toR].map(([dx, dy]) => [-dx, -dy]);
  return [[0, 0]];
}

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

class TetrioSimEngine {
  constructor(opts = {}) {
    this.rng = makeRng(opts.seed || 1);
    this.width = opts.boardWidth || 10;
    this.height = opts.boardHeight || 20;
    this.buffer = opts.boardBuffer || 20;
    this.totalRows = this.height + this.buffer;
    this.sdf = opts.sdf != null ? opts.sdf : 6;
    this.allow180 = opts.allow180 !== false;
    this.gravity = opts.gravity != null ? opts.gravity : 0.02;
    this.netType = opts.net === "socket" ? "socket" : "keyboard";
    this.socketLatencyMs = opts.socketLatencyMs != null ? opts.socketLatencyMs : 35;
    this.targetLines = opts.scenario === "40l" ? 40 : 0;
    this.cheeseEvery = opts.scenario === "cheese" ? opts.cheeseEvery || 9 : 0;
    this.cheeseLines = opts.scenario === "cheese" ? opts.cheeseLines || 2 : 0;
    this.maxPieces = opts.maxPieces || 160;
    this.areFrames = opts.areFrames || 0;

    this.board = Array.from({ length: this.totalRows }, () => Array(this.width).fill(0));
    this.bag = [];
    this.hold = null;
    this.holdlocked = false;
    this.falling = null;
    this.sleepFrames = 0;
    this.softDropHeld = false;
    this.lastActionWasRotate = false;
    this.lastKickIndex = 0;
    this.b2b = 0;
    this.combo = 0;
    this.maxB2b = 0;
    this.maxCombo = 0;
    this.attack = 0;
    this.nextCheeseAt = this.cheeseEvery || Infinity;

    this.stats = {
      piecesplaced: 0,
      lines: 0,
      tspins: 0,
      tspinMinis: 0,
      tspinSingles: 0,
      tspinDoubles: 0,
      tspinTriples: 0,
      quads: 0
    };

    this.setoptions = {
      boardwidth: this.width,
      boardheight: this.height,
      boardbuffer: this.buffer,
      allow180: this.allow180,
      mission: opts.scenario === "40l" ? "40l" : "zen"
    };

    this.playing = true;
    this.started = true;
    this.pause = false;
    this.destroyed = false;
    this.gameoverreason = null;

    this._events = [];
    this._delayedEvents = [];
    this.nowMs = 0;

    this.refillBag();
    this.spawnNext();
  }

  refillBag() {
    while (this.bag.length < 14) {
      const a = ["i", "o", "t", "l", "j", "s", "z"];
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      this.bag.push(...a);
    }
  }

  GetPieceDefinition(type, r) {
    const d = PIECE_DEFS[String(type).toLowerCase()];
    const idx = d.rots.length === 1 ? 0 : ((r % 4) + 4) % 4;
    return { dx: d.dx, dy: d.dy, data: d.rots[idx] };
  }

  cellsOf(type, r) {
    const def = this.GetPieceDefinition(type, r);
    return def.data.map(([cx, cy]) => [cx - def.dx, cy - def.dy]);
  }

  fits(type, r, x, y) {
    const cells = this.cellsOf(type, r);
    const iy = Math.ceil(y);
    for (let i = 0; i < cells.length; i++) {
      const c = x + cells[i][0];
      const row = iy + cells[i][1];
      if (c < 0 || c >= this.width || row < 0 || row >= this.totalRows) return false;
      if (this.board[row][c]) return false;
    }
    return true;
  }

  spawnPiece(type) {
    const x = 4;
    const y = this.buffer - 2 + 0.98; // Mirrors TETR.IO's ~17.98 spawn height (ceil = 18)
    const iy = Math.ceil(y);
    if (!this.fits(type, 0, x, iy) && !this.fits(type, 0, x, iy - 1)) {
      this.playing = false;
      this.gameoverreason = "topout";
      this.falling = null;
      return;
    }
    this.falling = {
      type,
      x,
      y,
      r: 0,
      locking: 0,
      lockResets: 0,
      lowestRow: iy
    };
    this.holdlocked = false;
    this.lastActionWasRotate = false;
    this.lastKickIndex = 0;
  }

  spawnNext() {
    this.refillBag();
    const next = this.bag.shift();
    this.spawnPiece(next);
  }

  addGarbage(lines) {
    const gap = Math.floor(this.rng() * this.width);
    for (let i = 0; i < lines; i++) {
      this.board.shift();
      const row = Array(this.width).fill("g");
      row[gap] = 0;
      this.board.push(row);
    }
  }

  pushInput(kind, payload) {
    const ev = { kind, key: payload.key, subframe: payload.subframe || 0 };
    if (this.netType === "socket" && this.socketLatencyMs > 0) {
      this._delayedEvents.push({ at: this.nowMs + this.socketLatencyMs, ev });
    } else {
      this._events.push(ev);
    }
  }

  resetLockOnAction() {
    const p = this.falling;
    if (!p) return;
    if (p.locking > 0 && p.lockResets < 15) {
      p.locking = 0;
      p.lockResets++;
    }
  }

  movePiece(dx) {
    const p = this.falling;
    if (!p) return false;
    const iy = Math.ceil(p.y);
    if (this.fits(p.type, p.r, p.x + dx, iy)) {
      p.x += dx;
      this.lastActionWasRotate = false;
      this.resetLockOnAction();
      return true;
    }
    return false;
  }

  rotatePiece(deltaR) {
    const p = this.falling;
    if (!p) return false;
    const targetR = (p.r + deltaR + 4) % 4;
    const kicks = getKickTable(p.type, p.r, targetR);
    const iy = Math.ceil(p.y);
    for (let k = 0; k < kicks.length; k++) {
      const nx = p.x + kicks[k][0];
      const ny = iy + kicks[k][1];
      if (this.fits(p.type, targetR, nx, ny)) {
        p.x = nx;
        if (kicks[k][1] !== 0) {
          const frac = Math.ceil(p.y) - p.y;
          p.y = ny - frac;
        }
        p.r = targetR;
        this.lastActionWasRotate = true;
        this.lastKickIndex = k;
        this.resetLockOnAction();
        return true;
      }
    }
    return false;
  }

  detectTSpin(p, lockY) {
    if (String(p.type).toLowerCase() !== "t" || !this.lastActionWasRotate) return 0;
    const cx = p.x;
    const cy = lockY;
    const solid = (bx, by) => {
      if (bx < 0 || bx >= this.width || by >= this.totalRows) return true;
      if (by < 0) return false;
      return !!this.board[by][bx];
    };
    const corners =
      (solid(cx - 1, cy - 1) ? 1 : 0) +
      (solid(cx + 1, cy - 1) ? 1 : 0) +
      (solid(cx - 1, cy + 1) ? 1 : 0) +
      (solid(cx + 1, cy + 1) ? 1 : 0);
    if (corners < 3) return 0;

    // Facing fronts by r: 0=up, 1=right, 2=down, 3=left
    const fronts =
      p.r === 0
        ? [solid(cx - 1, cy - 1), solid(cx + 1, cy - 1)]
        : p.r === 1
        ? [solid(cx + 1, cy - 1), solid(cx + 1, cy + 1)]
        : p.r === 2
        ? [solid(cx - 1, cy + 1), solid(cx + 1, cy + 1)]
        : [solid(cx - 1, cy - 1), solid(cx - 1, cy + 1)];
    if ((fronts[0] && fronts[1]) || this.lastKickIndex === 4) return 2;
    return 1;
  }

  lockPiece(hardDrop = false) {
    const p = this.falling;
    if (!p) return;
    const curRow = Math.ceil(p.y);
    let ly = curRow;
    while (this.fits(p.type, p.r, p.x, ly + 1)) ly++;
    if (hardDrop && ly > curRow) {
      this.lastActionWasRotate = false;
    }

    const tspinLv = this.detectTSpin(p, ly);
    const cells = this.cellsOf(p.type, p.r);
    for (let i = 0; i < cells.length; i++) {
      const bx = p.x + cells[i][0];
      const by = ly + cells[i][1];
      if (by >= 0 && by < this.totalRows && bx >= 0 && bx < this.width) {
        this.board[by][bx] = p.type;
      }
    }

    let cleared = 0;
    for (let r = this.totalRows - 1; r >= 0; r--) {
      if (this.board[r].every((v) => v)) {
        this.board.splice(r, 1);
        this.board.unshift(Array(this.width).fill(0));
        cleared++;
        r++;
      }
    }

    this.stats.piecesplaced++;
    this.stats.lines += cleared;

    if (tspinLv > 0) {
      this.stats.tspins++;
      if (tspinLv === 1) this.stats.tspinMinis++;
      else if (cleared === 1) this.stats.tspinSingles++;
      else if (cleared === 2) this.stats.tspinDoubles++;
      else if (cleared === 3) this.stats.tspinTriples++;
    } else if (cleared === 4) {
      this.stats.quads++;
    }

    if (cleared > 0) {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      if (cleared === 4 || tspinLv > 0) {
        this.b2b++;
        if (this.b2b > this.maxB2b) this.maxB2b = this.b2b;
      } else {
        this.b2b = 0;
      }
      let baseAtk = 0;
      if (tspinLv === 2) baseAtk = cleared * 2;
      else if (tspinLv === 1) baseAtk = Math.max(0, cleared - 1);
      else baseAtk = cleared === 4 ? 4 : cleared === 3 ? 2 : cleared === 2 ? 1 : 0;
      const b2bBonus = this.b2b > 1 ? 1 : 0;
      const comboBonus = this.combo > 1 ? Math.floor((this.combo - 1) * 0.5) : 0;
      this.attack += baseAtk + b2bBonus + comboBonus;
    } else {
      this.combo = 0;
    }

    this.falling = null;
    this.softDropHeld = false;

    if (this.targetLines > 0 && this.stats.lines >= this.targetLines) {
      this.playing = false;
      this.gameoverreason = "clear";
      return;
    }
    if (this.stats.piecesplaced >= this.maxPieces) {
      this.playing = false;
      this.gameoverreason = "limit";
      return;
    }

    if (this.cheeseEvery > 0 && this.stats.piecesplaced >= this.nextCheeseAt) {
      this.nextCheeseAt += this.cheeseEvery;
      this.addGarbage(this.cheeseLines);
    }

    this.sleepFrames = this.areFrames;
    if (this.sleepFrames === 0) this.spawnNext();
  }

  doHold() {
    const p = this.falling;
    if (!p || this.holdlocked) return;
    const prevType = p.type;
    if (!this.hold) {
      this.hold = prevType;
      this.spawnNext();
    } else {
      const next = this.hold;
      this.hold = prevType;
      this.spawnPiece(next);
    }
    this.holdlocked = true;
  }

  stepFrame(nowMs) {
    this.nowMs = nowMs;
    if (!this.playing || this.pause) return;

    while (this._delayedEvents.length && this._delayedEvents[0].at <= nowMs) {
      this._events.push(this._delayedEvents.shift().ev);
    }

    if (this.sleepFrames > 0) {
      this.sleepFrames--;
      if (this.sleepFrames === 0 && !this.falling) this.spawnNext();
      this._events.length = 0;
      return;
    }

    if (this._events.length) {
      const batch = this._events.splice(0).sort((a, b) => a.subframe - b.subframe);
      for (let i = 0; i < batch.length; i++) {
        if (!this.falling) break;
        const ev = batch[i];
        if (ev.key === "softDrop") {
          this.softDropHeld = ev.kind === "keydown";
          continue;
        }
        if (ev.kind !== "keydown") continue;
        if (ev.key === "moveLeft") this.movePiece(-1);
        else if (ev.key === "moveRight") this.movePiece(1);
        else if (ev.key === "rotateCW") this.rotatePiece(1);
        else if (ev.key === "rotateCCW") this.rotatePiece(-1);
        else if (ev.key === "rotate180" && this.allow180) this.rotatePiece(2);
        else if (ev.key === "hold") this.doHold();
        else if (ev.key === "hardDrop") this.lockPiece(true);
      }
    }

    const p = this.falling;
    if (!p) return;

    // Real TETR.IO gravity + floor halting (halts at floorY - 0.02 while locking increments 1..30)
    const fall = this.softDropHeld
      ? this.sdf >= 41
        ? this.totalRows
        : Math.max(this.gravity * this.sdf, 0.085 * this.sdf)
      : this.gravity;

    const targetY = p.y + fall;
    let iy = Math.ceil(p.y);
    const destRow = Math.ceil(targetY);
    while (iy + 1 <= destRow && this.fits(p.type, p.r, p.x, iy + 1)) {
      iy++;
    }
    const floorHit = !this.fits(p.type, p.r, p.x, iy + 1);
    if (floorHit && targetY >= iy - 0.02) {
      // TETR.IO halts falling slightly above integer floor row (ceil === iy) while locking 1..30
      p.y = Math.max(p.y, iy - 0.02);
      if (iy > p.lowestRow) {
        p.lowestRow = iy;
        p.lockResets = 0;
      }
      p.locking++;
      if (p.locking >= 30) {
        this.lockPiece(false);
      }
    } else {
      p.y = Math.min(targetY, iy + 0.0);
      if (!floorHit) p.y = targetY;
      const newRow = Math.ceil(p.y);
      if (newRow > p.lowestRow) {
        p.lowestRow = newRow;
        p.locking = 0;
      }
    }
  }

  asGameObject() {
    const self = this;
    return {
      gsm: {
        get board() { return self.board; },
        get bag() { return self.bag; },
        get hold() { return self.hold; },
        get holdlocked() { return self.holdlocked; },
        get falling() { return self.falling; },
        get stats() { return self.stats; },
        get setoptions() { return self.setoptions; },
        get playing() { return self.playing; },
        get started() { return self.started; },
        get pause() { return self.pause; },
        get destroyed() { return self.destroyed; },
        get gameoverreason() { return self.gameoverreason; }
      },
      bm: {},
      fm: {
        GetPieceDefinition: (type, r) => self.GetPieceDefinition(type, r),
        IsSleep: () => self.sleepFrames > 0
      },
      esm: {
        _type: self.netType,
        _events: self._events,
        Push: (kind, payload) => self.pushInput(kind, payload)
      },
      iom: {
        socket: self.netType === "socket" ? {} : null,
        IsLocal: () => true
      }
    };
  }
}

function makeBotSandbox(engine, cfg) {
  let virtualNow = 0;
  let nextTimerId = 1;
  const timers = new Map();
  const storage = {
    __tetrio_auto_settings_v2: JSON.stringify({
      mode: cfg.mode,
      humanStyle: cfg.style,
      strategy: cfg.strategy,
      speedMs: cfg.speedMs,
      lookahead: cfg.lookahead,
      tucks: cfg.tucks,
      autoRetry: false
    })
  };

  const gameObj = engine.asGameObject();
  const stateFn = () => {
    const S = gameObj.gsm;
    return {
      found: true,
      type: gameObj.esm._type,
      online: !!gameObj.iom.socket,
      solo: !gameObj.iom.socket,
      local: true,
      keyboard: gameObj.esm._type === "keyboard",
      socket: gameObj.esm._type === "socket",
      replay: false,
      controllable: true,
      playing: S.playing,
      destroyed: S.destroyed,
      over: S.gameoverreason,
      started: S.started,
      paused: S.pause,
      sleeping: gameObj.fm.IsSleep(),
      pieces: S.stats.piecesplaced,
      lines: S.stats.lines,
      mission: S.setoptions.mission,
      boardWidth: engine.width,
      boardHeight: engine.height,
      boardBuffer: engine.buffer,
      falling: S.falling ? { type: S.falling.type, x: S.falling.x, r: S.falling.r } : null
    };
  };

  const noopEl = () => ({
    style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {},
    appendChild() {},
    querySelectorAll() { return []; },
    querySelector() { return noopEl(); }
  });

  const win = {
    __TA: { findGame: () => gameObj, getState: stateFn },
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); }
    },
    addEventListener() {},
    innerWidth: 1920,
    innerHeight: 1080,
    performance: { now: () => virtualNow }
  };
  const doc = {
    body: null,
    head: { appendChild() {} },
    documentElement: {},
    createElement: noopEl,
    querySelector: () => null,
    addEventListener() {}
  };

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
      const id = nextTimerId++;
      timers.set(id, { at: virtualNow + Math.max(0, delay), fn });
      return id;
    },
    clearTimeout: (id) => { timers.delete(id); }
  });

  vm.runInContext(STRATEGIES_SRC, ctx);
  vm.runInContext(BOT_SRC, ctx);

  win.__TA_BOT.start();

  const frameMs = 1000 / 60;
  const maxMs = (cfg.maxSimSec || 420) * 1000;
  let stuckDrops = 0;
  let lastStuckSerial = -1;
  while (engine.playing && virtualNow < maxMs) {
    virtualNow += frameMs;
    // Drain virtual timers due on or before this frame
    for (;;) {
      let earliestId = null;
      let earliest = null;
      for (const [id, t] of timers.entries()) {
        if (t.at <= virtualNow && (!earliest || t.at < earliest.at)) {
          earliestId = id;
          earliest = t;
        }
      }
      if (!earliest) break;
      timers.delete(earliestId);
      const prevNow = virtualNow;
      virtualNow = earliest.at;
      earliest.fn();
      virtualNow = prevNow;
    }
    if (
      win.__TA_BOT.bot.status === "dropped (stuck)" &&
      win.__TA_BOT.bot.serial !== lastStuckSerial
    ) {
      stuckDrops++;
      lastStuckSerial = win.__TA_BOT.bot.serial;
    }
    engine.stepFrame(virtualNow);
  }

  let endHoles = 0;
  let peakHeight = 0;
  for (let c = 0; c < engine.width; c++) {
    let seen = false;
    for (let r = 0; r < engine.totalRows; r++) {
      if (engine.board[r][c]) {
        if (!seen) {
          seen = true;
          peakHeight = Math.max(peakHeight, engine.totalRows - r);
        }
      } else if (seen) {
        endHoles++;
      }
    }
  }

  const secs = virtualNow / 1000;
  return {
    reason: engine.gameoverreason || (virtualNow >= maxMs ? "timeout" : "unknown"),
    timeSec: +secs.toFixed(2),
    pps: +(engine.stats.piecesplaced / Math.max(0.1, secs)).toFixed(2),
    pieces: engine.stats.piecesplaced,
    lines: engine.stats.lines,
    attack: engine.attack,
    maxB2b: engine.maxB2b,
    maxCombo: engine.maxCombo,
    tspins: engine.stats.tspins,
    minis: engine.stats.tspinMinis,
    tss: engine.stats.tspinSingles,
    tsd: engine.stats.tspinDoubles,
    tst: engine.stats.tspinTriples,
    quads: engine.stats.quads,
    endHoles,
    peakHeight,
    stuckDrops,
    botStatus: win.__TA_BOT.bot.status,
    botError: win.__TA_BOT.bot.lastError
  };
}

function parseArgs(argv) {
  const opts = {
    strategy: "hybrid",
    mode: "human",
    style: "balanced",
    speedMs: 135,
    sdf: 6,
    net: "keyboard",
    scenario: "40l",
    seeds: 5,
    seed: 1000,
    maxPieces: 160,
    lookahead: true,
    tucks: true,
    allow180: true,
    cheeseEvery: 9,
    cheeseLines: 2,
    verbose: false
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--strategy") opts.strategy = next();
    else if (a === "--mode") opts.mode = next();
    else if (a === "--style") opts.style = next();
    else if (a === "--speed") opts.speedMs = Number(next());
    else if (a === "--sdf") opts.sdf = Number(next());
    else if (a === "--net") opts.net = next();
    else if (a === "--scenario") opts.scenario = next();
    else if (a === "--seeds") opts.seeds = Number(next());
    else if (a === "--seed") opts.seed = Number(next());
    else if (a === "--max-pieces") opts.maxPieces = Number(next());
    else if (a === "--cheese-every") opts.cheeseEvery = Number(next());
    else if (a === "--cheese-lines") opts.cheeseLines = Number(next());
    else if (a === "--lookahead") opts.lookahead = next() !== "0";
    else if (a === "--tucks") opts.tucks = next() !== "0";
    else if (a === "--allow180") opts.allow180 = next() !== "0";
    else if (a === "--verbose") opts.verbose = true;
  }
  return opts;
}

function runSuite(opts) {
  const strats =
    opts.strategy === "all"
      ? ["clean", "tetris", "tspin", "tst", "hybrid"]
      : [opts.strategy];

  for (const strategy of strats) {
    const runs = [];
    const t0 = Date.now();
    for (let i = 0; i < opts.seeds; i++) {
      const seed = opts.seed + i * 2719;
      const eng = new TetrioSimEngine({
        seed,
        sdf: opts.sdf,
        net: opts.net,
        allow180: opts.allow180,
        scenario: opts.scenario,
        cheeseEvery: opts.cheeseEvery,
        cheeseLines: opts.cheeseLines,
        maxPieces: opts.maxPieces
      });
      const r = makeBotSandbox(eng, { ...opts, strategy });
      runs.push({ seed, ...r });
      if (opts.verbose) {
        console.log(
          `  [${strategy} seed=${seed}] ${r.reason} t=${r.timeSec}s pps=${r.pps} L=${r.lines} P=${r.pieces} TST=${r.tst} TSD=${r.tsd} TSS=${r.tss} Q=${r.quads} atk=${r.attack} b2b=${r.maxB2b} holes=${r.endHoles}` +
            (r.botError ? ` ERR=${r.botError}` : "")
        );
      }
    }
    const wallMs = Date.now() - t0;
    const avg = (k) => +(runs.reduce((s, r) => s + r[k], 0) / runs.length).toFixed(2);
    const sum = (k) => runs.reduce((s, r) => s + r[k], 0);
    const errors = runs.filter((r) => r.botError || r.reason === "timeout").length;
    const topouts = runs.filter((r) => r.reason === "topout").length;
    console.log({
      strategy,
      scenario: opts.scenario,
      mode: `${opts.mode}/${opts.style}@${opts.speedMs}ms`,
      sdf: opts.sdf,
      net: opts.net,
      games: runs.length,
      wallMs,
      avgTimeSec: avg("timeSec"),
      avgPps: avg("pps"),
      avgLines: avg("lines"),
      avgAttack: avg("attack"),
      totalTST: sum("tst"),
      totalTSD: sum("tsd"),
      totalTSS: sum("tss"),
      totalQuads: sum("quads"),
      avgMaxB2B: avg("maxB2b"),
      stuckDrops: sum("stuckDrops"),
      topouts,
      errors
    });
  }
}

runSuite(parseArgs(process.argv));
