#!/usr/bin/env node
/*
 * TETR.IO Auto - 60 FPS faithful TETR.IO + bot.js simulator
 *
 * Loads strategies.js and bot.js unmodified inside an isolated VM with a
 * deterministic virtual clock (60 Hz game frames + scheduled timers), real
 * esm.Push input queue, SRS JLSTZ / SRS+ I-piece / 180-degree kicks,
 * sub-cell fractional gravity + SDF/locking physics, 7-bag + Hold,
 * Season 2 T-Spin / All-Mini+ / Perfect Clear / B2B Surge / Combo scoring,
 * garbage queue with 1:1 canceling & 8-line cap, 2-board VS Duel mode,
 * finesse/KPP telemetry, JSON/CSV data export, and baseline comparison.
 *
 * Usage examples:
 *   node sim.js
 *   node sim.js --test-rules
 *   node sim.js --strategy hybrid --mode human --style balanced --speed 135 --seeds 10
 *   node sim.js --strategy all --scenario cheese --sdf 6 --seeds 6 --baseline-check
 *   node sim.js --duel hybrid:tetris --seeds 10 --sdf 6 --verbose
 *   node sim.js --duel matrix --seeds 6 --save sim_duel.json
 */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const ROOT = __dirname;
const STRATEGIES_SRC = fs.readFileSync(path.join(ROOT, "strategies.js"), "utf8");
const BOT_SRC = fs.readFileSync(path.join(ROOT, "bot.js"), "utf8");

function readManifestVersion() {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
    return m.version || "unknown";
  } catch (e) {
    return "unknown";
  }
}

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

// SRS JLSTZ/T kicks in screen coordinates (y increases downward)
const JLSTZ_CW_KICKS = [
  [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]]
];

// TETR.IO SRS+ I-piece kicks in screen coordinates (y increases downward)
// Symmetric left-right across 0<->1/3 and 2<->1/3 per TETRIO_RULES.md.
const I_SRS_PLUS_KICKS = {
  "0->1": [[0, 0], [1, 0], [-2, 0], [-2, 1], [1, -2]],
  "1->0": [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  "1->2": [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  "2->1": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "2->3": [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  "3->2": [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  "3->0": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "0->3": [[0, 0], [-1, 0], [2, 0], [2, 1], [-1, -2]]
};

// TETR.IO SRS+ 180-degree kick table in screen coordinates (y increases downward).
// Note: Wiki (+y up) (0,+1),(+1,+2) maps to (0,-1),(+1,-2) in screen coordinates.
const KICKS_180 = [
  [[0, 0], [0, -1], [1, -1], [-1, -1], [1, 0], [-1, 0]], // 0 -> 2 (NS)
  [[0, 0], [1, 0], [1, -2], [1, -1], [0, -2], [0, -1]], // 1 -> 3 (EW)
  [[0, 0], [0, 1], [-1, -1], [1, -1], [-1, 0], [1, 0]], // 2 -> 0 (SN)
  [[0, 0], [-1, 0], [-1, -2], [-1, -1], [0, -2], [0, -1]] // 3 -> 1 (WE)
];

function getKickTable(type, fromR, toR) {
  const t = String(type).toLowerCase();
  if (t === "o") return [[0, 0]];
  const d = (toR - fromR + 4) % 4;
  if (d === 2) return KICKS_180[fromR];
  if (t === "i") return I_SRS_PLUS_KICKS[`${fromR}->${toR}`] || [[0, 0]];
  if (d === 1) return JLSTZ_CW_KICKS[fromR];
  if (d === 3) return JLSTZ_CW_KICKS[toR].map(([dx, dy]) => [-dx, -dy]);
  return [[0, 0]];
}

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function splitSurgeWaves(totalLines, waves = 3) {
  if (totalLines <= 0) return [];
  const count = Math.min(waves, totalLines);
  const base = Math.floor(totalLines / count);
  let rem = totalLines % count;
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(base + (rem-- > 0 ? 1 : 0));
  }
  return out;
}

class TetrioSimEngine {
  constructor(opts = {}) {
    const baseSeed = opts.seed || 1;
    this.bagRng = makeRng(opts.bagSeed || baseSeed);
    this.garbageRng = makeRng((opts.garbageSeed || baseSeed) ^ 0x9e3779b9);

    this.width = opts.boardWidth || 10;
    this.height = opts.boardHeight || 20;
    this.buffer = opts.boardBuffer || 20;
    this.totalRows = this.height + this.buffer;
    this.sdf = opts.sdf != null ? opts.sdf : 6;
    this.allow180 = opts.allow180 !== false;
    this.allMiniPlus = opts.allMiniPlus !== false;
    this.gravity = opts.gravity != null ? opts.gravity : 0.02;
    this.netType = opts.net === "socket" ? "socket" : "keyboard";
    this.socketLatencyMs = opts.socketLatencyMs != null ? opts.socketLatencyMs : 35;
    this.targetLines = opts.scenario === "40l" ? 40 : 0;
    this.cheeseEvery = opts.scenario === "cheese" ? opts.cheeseEvery || 9 : 0;
    this.cheeseLines = opts.scenario === "cheese" ? opts.cheeseLines || 2 : 0;
    this.messiness = opts.messiness != null ? opts.messiness : 0.7;
    this.garbageCap = opts.garbageCap != null ? opts.garbageCap : 8;
    this.maxPieces = opts.maxPieces != null ? opts.maxPieces : 160;
    this.areFrames = opts.areFrames || 0;
    this.recordTelemetry = !!opts.recordTelemetry;

    this.board = Array.from({ length: this.totalRows }, () => Array(this.width).fill(0));
    this.bag = [];
    this.hold = null;
    this.holdlocked = false;
    this.falling = null;
    this.sleepFrames = 0;
    this.softDropHeld = false;
    this.lastActionWasRotate = false;
    this.lastRotateWas90 = false;
    this.lastKickIndex = 0;

    this.b2b = 0; // Consecutive difficult clears (1 = active chain, 2+ = B2B bonus active)
    this.surgeCharge = 0; // Stored Surge lines once B2B tier >= 4
    this.combo = 0; // Consecutive clearing placements (1 = 0-combo, 2 = 1-combo, ...)
    this.maxB2b = 0;
    this.maxCombo = 0;
    this.attack = 0;
    this.attackSent = 0;
    this.nextCheeseAt = this.cheeseEvery || Infinity;

    this.pendingGarbage = []; // Array of { lines, messiness, gap }
    this.incomingPackets = []; // Delayed garbage packets { at, lines, messiness }
    this.outgoingPackets = []; // Outgoing packets emitted by this board
    this.lastGarbageCol = Math.floor(this.garbageRng() * this.width);

    this.stats = {
      piecesplaced: 0,
      lines: 0,
      singles: 0,
      doubles: 0,
      triples: 0,
      quads: 0,
      tspins: 0,
      tspinMinis: 0,
      tspinSingles: 0,
      tspinDoubles: 0,
      tspinTriples: 0,
      allSpinMinis: 0,
      perfectClears: 0,
      surgesFired: 0,
      surgeLines: 0,
      linesCancelled: 0,
      garbageReceived: 0,
      garbageCleared: 0,
      clutchClears: 0,
      holds: 0,
      totalKeys: 0,
      moveKeys: 0,
      rotKeys: 0,
      softDropPresses: 0,
      hardDropPresses: 0,
      finesseFaults: 0,
      finesseFaultPieces: 0,
      execFaults: 0,
      execFaultPieces: 0
    };

    this.telemetry = [];
    this._pieceKeys = [];
    this._pieceHeightSum = 0;
    this._pieceHoleSum = 0;
    this._maxStackHeight = 0;
    this._usedHoldOnPiece = false;
    this._usedSoftDropOnPiece = false;

    this.setoptions = {
      boardwidth: this.width,
      boardheight: this.height,
      boardbuffer: this.buffer,
      allow180: this.allow180,
      mission: opts.scenario === "40l" ? "40l" : opts.scenario === "duel" ? "duel" : "zen"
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
        const j = Math.floor(this.bagRng() * (i + 1));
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
    const baseY = this.buffer - 3 + 0.98; // Mirrors TETR.IO's ~17.98 spawn height (ceil = 18)
    const iy = Math.ceil(baseY);
    let spawnY = baseY;
    if (!this.fits(type, 0, x, iy)) {
      if (this.fits(type, 0, x, iy - 1)) {
        spawnY = baseY - 1;
      } else {
        this.playing = false;
        this.gameoverreason = "topout";
        this.falling = null;
        return;
      }
    }
    this.falling = {
      type,
      x,
      y: spawnY,
      r: 0,
      locking: 0,
      lockResets: 0,
      lowestRow: Math.ceil(spawnY)
    };
    this.holdlocked = false;
    this.lastActionWasRotate = false;
    this.lastRotateWas90 = false;
    this.lastKickIndex = 0;
  }

  spawnNext() {
    this.refillBag();
    const next = this.bag.shift();
    this.spawnPiece(next);
  }

  queueIncomingGarbage(lines, delayMs = 0, messiness = this.messiness) {
    if (lines <= 0) return;
    if (delayMs > 0) {
      this.incomingPackets.push({ at: this.nowMs + delayMs, lines, messiness });
    } else {
      this.pendingGarbage.push({ lines, messiness });
    }
  }

  cancelPendingGarbage(attackLines) {
    let rem = attackLines;
    let cancelled = 0;
    while (rem > 0 && this.pendingGarbage.length > 0) {
      const pkt = this.pendingGarbage[0];
      if (pkt.lines <= rem) {
        rem -= pkt.lines;
        cancelled += pkt.lines;
        this.pendingGarbage.shift();
      } else {
        pkt.lines -= rem;
        cancelled += rem;
        rem = 0;
      }
    }
    if (cancelled > 0) this.stats.linesCancelled += cancelled;
    return rem;
  }

  getPendingGarbageCount() {
    let total = 0;
    for (let i = 0; i < this.pendingGarbage.length; i++) {
      total += this.pendingGarbage[i].lines;
    }
    return total;
  }

  flushPendingGarbage(cap = this.garbageCap) {
    if (!this.pendingGarbage.length || cap <= 0) return 0;
    let remainingCap = cap;
    let added = 0;
    let overflowed = false;

    while (remainingCap > 0 && this.pendingGarbage.length > 0) {
      const pkt = this.pendingGarbage[0];
      const take = Math.min(remainingCap, pkt.lines);
      const mess = pkt.messiness != null ? pkt.messiness : this.messiness;
      let gap = this.lastGarbageCol;
      if (mess > 0 && this.garbageRng() < mess) {
        gap = Math.floor(this.garbageRng() * this.width);
      }
      for (let i = 0; i < take; i++) {
        if (i > 0 && mess > 0 && this.garbageRng() < mess) {
          gap = Math.floor(this.garbageRng() * this.width);
        }
        const shifted = this.board.shift();
        if (shifted && shifted.some((v) => !!v)) {
          overflowed = true;
        }
        const row = Array(this.width).fill("g");
        row[gap] = 0;
        this.board.push(row);
        added++;
      }
      this.lastGarbageCol = gap;
      pkt.lines -= take;
      remainingCap -= take;
      if (pkt.lines <= 0) this.pendingGarbage.shift();
    }

    this.stats.garbageReceived += added;
    if (overflowed) {
      this.playing = false;
      this.gameoverreason = "topout";
      this.falling = null;
    }
    return added;
  }

  addGarbage(lines, messiness = 0) {
    if (lines <= 0) return 0;
    this.pendingGarbage.push({ lines, messiness });
    return this.flushPendingGarbage(lines);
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
      this.lastRotateWas90 = false;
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
    const is90 = Math.abs(deltaR) === 1 || Math.abs(deltaR) === 3;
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
        this.lastRotateWas90 = is90;
        this.lastKickIndex = k;
        if (ny > p.lowestRow) {
          p.lowestRow = ny;
          p.locking = 0;
          p.lockResets = 0;
        } else {
          this.resetLockOnAction();
        }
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
    if ((fronts[0] && fronts[1]) || (this.lastRotateWas90 && this.lastKickIndex === 4)) return 2;
    return 1;
  }

  isImmobile(type, r, x, y) {
    return (
      !this.fits(type, r, x - 1, y) &&
      !this.fits(type, r, x + 1, y) &&
      !this.fits(type, r, x, y - 1)
    );
  }

  measureBoard() {
    let holes = 0;
    let maxHeight = 0;
    for (let c = 0; c < this.width; c++) {
      let seen = false;
      for (let r = 0; r < this.totalRows; r++) {
        if (this.board[r][c]) {
          if (!seen) {
            seen = true;
            maxHeight = Math.max(maxHeight, this.totalRows - r);
          }
        } else if (seen) {
          holes++;
        }
      }
    }
    return { holes, maxHeight };
  }

  scorePieceFinesse(type, targetX, targetR) {
    const keys = this._pieceKeys;
    const actual = keys.length;
    const moves = keys.filter((k) => k === "moveLeft" || k === "moveRight");
    const rots = keys.filter((k) => k === "rotateCW" || k === "rotateCCW" || k === "rotate180");

    let reversals = 0;
    for (let i = 1; i < moves.length; i++) {
      if (moves[i] !== moves[i - 1]) reversals++;
    }

    const t = String(type).toLowerCase();
    const rotSteps = t === "o" ? 0 : targetR === 0 ? 0 : targetR === 2 ? (this.allow180 ? 1 : 2) : 1;
    const absDx = Math.abs(targetX - 4);
    const execOptimal = absDx + rotSteps + 1 + (this._usedHoldOnPiece ? 1 : 0);
    const execFaults = this._usedSoftDropOnPiece
      ? reversals + Math.max(0, rots.length - 3)
      : Math.max(0, actual - execOptimal) + reversals;

    // Standard Guideline/TETR.IO finesse optimal horizontal taps (using DAS to wall <= 2)
    const cells = this.cellsOf(type, targetR);
    let minOx = Infinity;
    let maxOx = -Infinity;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i][0] < minOx) minOx = cells[i][0];
      if (cells[i][0] > maxOx) maxOx = cells[i][0];
    }
    const minX = -minOx;
    const maxX = this.width - 1 - maxOx;
    const dasLeft = 1 + Math.abs(targetX - minX);
    const dasRight = 1 + Math.abs(maxX - targetX);
    const optHorizontal = Math.min(absDx, dasLeft, dasRight);
    const finesseOptimal = optHorizontal + rotSteps + 1 + (this._usedHoldOnPiece ? 1 : 0);
    const finesseFaults = this._usedSoftDropOnPiece
      ? reversals
      : Math.max(0, actual - finesseOptimal);

    return { actual, execFaults, finesseFaults };
  }

  lockPiece(hardDrop = false) {
    const p = this.falling;
    if (!p) return;
    const curRow = Math.ceil(p.y);
    let ly = curRow;
    while (this.fits(p.type, p.r, p.x, ly + 1)) ly++;
    if (hardDrop && ly > curRow) {
      this.lastActionWasRotate = false;
      this.lastRotateWas90 = false;
    }

    const tspinLv = this.detectTSpin(p, ly);
    const allSpinMini =
      this.allMiniPlus &&
      String(p.type).toLowerCase() !== "t" &&
      this.lastActionWasRotate &&
      this.isImmobile(p.type, p.r, p.x, ly);

    const cells = this.cellsOf(p.type, p.r);
    let allAboveVisible = true;
    for (let i = 0; i < cells.length; i++) {
      const bx = p.x + cells[i][0];
      const by = ly + cells[i][1];
      if (by >= this.buffer) allAboveVisible = false;
      if (by >= 0 && by < this.totalRows && bx >= 0 && bx < this.width) {
        this.board[by][bx] = p.type;
      }
    }

    let cleared = 0;
    let garbageCleared = 0;
    for (let r = this.totalRows - 1; r >= 0; r--) {
      if (this.board[r].every((v) => v)) {
        if (this.board[r].some((v) => v === "g")) garbageCleared++;
        this.board.splice(r, 1);
        this.board.unshift(Array(this.width).fill(0));
        cleared++;
        r++;
      }
    }

    // Lock Out check (completely above visible 20 rows without clearing a line)
    if (allAboveVisible && cleared === 0) {
      this.stats.piecesplaced++;
      this.playing = false;
      this.gameoverreason = "lockout";
      this.falling = null;
      return;
    }
    if (allAboveVisible && cleared > 0) {
      this.stats.clutchClears++;
    }

    const perfectClear =
      cleared > 0 && this.board.every((row) => row.every((v) => !v));

    this.stats.piecesplaced++;
    this.stats.lines += cleared;
    this.stats.garbageCleared += garbageCleared;

    if (perfectClear) this.stats.perfectClears++;
    if (tspinLv > 0) {
      this.stats.tspins++;
      if (tspinLv === 1) this.stats.tspinMinis++;
      else if (cleared === 1) this.stats.tspinSingles++;
      else if (cleared === 2) this.stats.tspinDoubles++;
      else if (cleared === 3) this.stats.tspinTriples++;
    } else if (allSpinMini && cleared > 0) {
      this.stats.allSpinMinis++;
    } else if (cleared === 1) {
      this.stats.singles++;
    } else if (cleared === 2) {
      this.stats.doubles++;
    } else if (cleared === 3) {
      this.stats.triples++;
    } else if (cleared === 4) {
      this.stats.quads++;
    }

    let attackThisClear = 0;
    let releasedSurge = 0;

    if (cleared > 0) {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;

      const isB2bClear =
        cleared === 4 || tspinLv > 0 || (allSpinMini && cleared > 0) || perfectClear;

      let baseAtk = 0;
      if (tspinLv === 2) baseAtk = cleared * 2;
      else if (tspinLv === 1) baseAtk = Math.max(0, cleared - 1);
      else if (allSpinMini) baseAtk = Math.max(0, cleared - 1);
      else baseAtk = cleared === 4 ? 4 : cleared === 3 ? 2 : cleared === 2 ? 1 : 0;

      let b2bBonus = 0;
      if (isB2bClear) {
        this.b2b++;
        if (this.b2b > this.maxB2b) this.maxB2b = this.b2b;
        b2bBonus = this.b2b > 1 ? 1 : 0;
        const b2bTier = this.b2b - 1; // 1st clear=0, 2nd=1 (B2B x1), 5th=4 (B2B x4)
        if (b2bTier >= 4) {
          // TETR.IO Season 2: surgesCharged = b2bTier - 3, surgeLines = 3 + surgesCharged = b2bTier
          this.surgeCharge = Math.max(this.surgeCharge, b2bTier);
        }
      } else {
        if (this.surgeCharge > 0) {
          releasedSurge = this.surgeCharge;
          this.stats.surgesFired++;
          this.stats.surgeLines += releasedSurge;
          this.surgeCharge = 0;
        }
        this.b2b = 0;
      }

      const comboLevel = Math.max(0, this.combo - 1);
      if (baseAtk === 0) {
        // Non-spin Single uses TETR.IO logarithmic combo scaling
        attackThisClear =
          comboLevel > 0 ? Math.floor(Math.log1p(comboLevel * 1.25)) : 0;
      } else {
        attackThisClear = Math.floor((baseAtk + b2bBonus) * (1 + 0.25 * comboLevel));
      }
      if (perfectClear) attackThisClear += 5;

      const grossAttack = attackThisClear + releasedSurge;
      this.attack += grossAttack;

      const remMain = this.cancelPendingGarbage(attackThisClear);
      if (remMain > 0) {
        this.outgoingPackets.push(remMain);
        this.attackSent += remMain;
      }
      if (releasedSurge > 0) {
        const remSurge = this.cancelPendingGarbage(releasedSurge);
        if (remSurge > 0) {
          const waves = splitSurgeWaves(remSurge, 3);
          for (let i = 0; i < waves.length; i++) {
            this.outgoingPackets.push(waves[i]);
          }
          this.attackSent += remSurge;
        }
      }
    } else {
      this.combo = 0;
      this.flushPendingGarbage(this.garbageCap);
      if (!this.playing) return;
    }

    const fin = this.scorePieceFinesse(p.type, p.x, p.r);
    this.stats.execFaults += fin.execFaults;
    if (fin.execFaults > 0) this.stats.execFaultPieces++;
    this.stats.finesseFaults += fin.finesseFaults;
    if (fin.finesseFaults > 0) this.stats.finesseFaultPieces++;

    const bm = this.measureBoard();
    this._pieceHeightSum += bm.maxHeight;
    this._pieceHoleSum += bm.holes;
    if (bm.maxHeight > this._maxStackHeight) this._maxStackHeight = bm.maxHeight;

    if (this.recordTelemetry) {
      this.telemetry.push({
        pieceIndex: this.stats.piecesplaced,
        type: p.type,
        x: p.x,
        r: p.r,
        y: ly,
        held: this._usedHoldOnPiece,
        keys: fin.actual,
        execFaults: fin.execFaults,
        finesseFaults: fin.finesseFaults,
        cleared,
        tspinLv,
        allSpinMini: allSpinMini && cleared > 0,
        perfectClear,
        b2b: this.b2b,
        combo: this.combo,
        attack: attackThisClear + releasedSurge,
        surgeReleased: releasedSurge,
        holes: bm.holes,
        height: bm.maxHeight,
        atMs: Math.round(this.nowMs)
      });
    }

    this._pieceKeys.length = 0;
    this._usedHoldOnPiece = false;
    this._usedSoftDropOnPiece = false;

    this.falling = null;
    this.softDropHeld = false;

    if (this.targetLines > 0 && this.stats.lines >= this.targetLines) {
      this.playing = false;
      this.gameoverreason = "clear";
      return;
    }
    if (this.maxPieces > 0 && this.stats.piecesplaced >= this.maxPieces) {
      this.playing = false;
      this.gameoverreason = "limit";
      return;
    }

    if (this.cheeseEvery > 0 && this.stats.piecesplaced >= this.nextCheeseAt) {
      this.nextCheeseAt += this.cheeseEvery;
      this.addGarbage(this.cheeseLines, this.messiness);
      if (!this.playing) return;
    }

    this.sleepFrames = this.areFrames;
    if (this.sleepFrames === 0) this.spawnNext();
  }

  doHold() {
    const p = this.falling;
    if (!p || this.holdlocked) return;
    const prevType = p.type;
    this.stats.holds++;
    this._usedHoldOnPiece = true;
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

  recordKeyPress(key) {
    this.stats.totalKeys++;
    this._pieceKeys.push(key);
    if (key === "moveLeft" || key === "moveRight") this.stats.moveKeys++;
    else if (key === "rotateCW" || key === "rotateCCW" || key === "rotate180") this.stats.rotKeys++;
    else if (key === "softDrop") {
      this.stats.softDropPresses++;
      this._usedSoftDropOnPiece = true;
    } else if (key === "hardDrop") this.stats.hardDropPresses++;
  }

  stepFrame(nowMs) {
    this.nowMs = nowMs;
    if (!this.playing || this.pause) return;

    while (this.incomingPackets.length && this.incomingPackets[0].at <= nowMs) {
      const pkt = this.incomingPackets.shift();
      this.pendingGarbage.push({ lines: pkt.lines, messiness: pkt.messiness });
    }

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
          if (ev.kind === "keydown" && !this.softDropHeld) this.recordKeyPress("softDrop");
          this.softDropHeld = ev.kind === "keydown";
          continue;
        }
        if (ev.kind !== "keydown") continue;
        this.recordKeyPress(ev.key);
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

    const prevRow = Math.ceil(p.y);
    const targetY = p.y + fall;
    let iy = prevRow;
    const destRow = Math.ceil(targetY);
    while (iy + 1 <= destRow && this.fits(p.type, p.r, p.x, iy + 1)) {
      iy++;
    }
    if (iy > prevRow) {
      this.lastActionWasRotate = false;
      this.lastRotateWas90 = false;
    }
    const floorHit = !this.fits(p.type, p.r, p.x, iy + 1);
    if (floorHit && targetY >= iy - 0.02) {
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
      p.y = targetY;
      const newRow = Math.ceil(p.y);
      if (newRow > p.lowestRow) {
        p.lowestRow = newRow;
        p.locking = 0;
        p.lockResets = 0;
      }
    }
  }

  drainOutgoingAttacks() {
    if (!this.outgoingPackets.length) return [];
    return this.outgoingPackets.splice(0);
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

function createSandbox(engine, cfg) {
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

  let stuckDrops = 0;
  let lastStuckSerial = -1;

  return {
    step(nowMs) {
      virtualNow = nowMs;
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
    },
    summarize(nowMs, maxMs, overrideReason = null) {
      const bm = engine.measureBoard();
      const secs = Math.max(0.05, nowMs / 1000);
      const pieces = Math.max(1, engine.stats.piecesplaced);
      const p = engine.stats.piecesplaced;
      const kpp = +(engine.stats.totalKeys / pieces).toFixed(2);
      const apm = +((engine.attack / secs) * 60).toFixed(2);
      const app = +(engine.attack / pieces).toFixed(3);
      const finessePct = +(
        Math.max(0, ((p - engine.stats.finesseFaultPieces) / Math.max(1, p)) * 100)
      ).toFixed(1);
      const execCleanPct = +(
        Math.max(0, ((p - engine.stats.execFaultPieces) / Math.max(1, p)) * 100)
      ).toFixed(1);

      const summary = {
        reason: overrideReason || engine.gameoverreason || (nowMs >= maxMs ? "timeout" : "unknown"),
        timeSec: +(nowMs / 1000).toFixed(2),
        pps: +(p / secs).toFixed(2),
        apm,
        app,
        pieces: p,
        lines: engine.stats.lines,
        attack: engine.attack,
        attackSent: engine.attackSent,
        linesCancelled: engine.stats.linesCancelled,
        garbageReceived: engine.stats.garbageReceived,
        garbageCleared: engine.stats.garbageCleared,
        maxB2b: engine.maxB2b,
        maxCombo: engine.maxCombo,
        tspins: engine.stats.tspins,
        minis: engine.stats.tspinMinis,
        tss: engine.stats.tspinSingles,
        tsd: engine.stats.tspinDoubles,
        tst: engine.stats.tspinTriples,
        allSpins: engine.stats.allSpinMinis,
        quads: engine.stats.quads,
        perfectClears: engine.stats.perfectClears,
        surgesFired: engine.stats.surgesFired,
        surgeLines: engine.stats.surgeLines,
        clutchClears: engine.stats.clutchClears,
        holds: engine.stats.holds,
        kpp,
        totalKeys: engine.stats.totalKeys,
        finesseFaults: engine.stats.finesseFaults,
        finessePct,
        execFaults: engine.stats.execFaults,
        execCleanPct,
        avgHeight: +(engine._pieceHeightSum / pieces).toFixed(2),
        peakHeight: Math.max(bm.maxHeight, engine._maxStackHeight),
        avgHoles: +(engine._pieceHoleSum / pieces).toFixed(2),
        endHoles: bm.holes,
        stuckDrops,
        botStatus: win.__TA_BOT.bot.status,
        botError: win.__TA_BOT.bot.lastError
      };
      if (engine.recordTelemetry) {
        summary.telemetry = engine.telemetry;
      }
      return summary;
    }
  };
}

function makeBotSandbox(engine, cfg) {
  const sb = createSandbox(engine, cfg);
  let virtualNow = 0;
  const frameMs = 1000 / 60;
  const maxMs = (cfg.maxSimSec || 420) * 1000;
  while (engine.playing && virtualNow < maxMs) {
    virtualNow += frameMs;
    sb.step(virtualNow);
  }
  return sb.summarize(virtualNow, maxMs);
}

function runDuelGame(seed, cfgA, cfgB, opts) {
  const duelMaxPieces = opts.maxPiecesSet ? opts.maxPieces : 0;
  const engA = new TetrioSimEngine({
    seed,
    bagSeed: seed,
    garbageSeed: seed + 101,
    sdf: opts.sdf,
    net: opts.net,
    allow180: opts.allow180,
    allMiniPlus: opts.allMiniPlus,
    messiness: opts.messiness,
    garbageCap: opts.garbageCap,
    scenario: "duel",
    maxPieces: duelMaxPieces,
    recordTelemetry: opts.telemetry
  });
  const engB = new TetrioSimEngine({
    seed,
    bagSeed: seed,
    garbageSeed: seed + 202,
    sdf: opts.sdf,
    net: opts.net,
    allow180: opts.allow180,
    allMiniPlus: opts.allMiniPlus,
    messiness: opts.messiness,
    garbageCap: opts.garbageCap,
    scenario: "duel",
    maxPieces: duelMaxPieces,
    recordTelemetry: opts.telemetry
  });

  const sbA = createSandbox(engA, cfgA);
  const sbB = createSandbox(engB, cfgB);

  let virtualNow = 0;
  const frameMs = 1000 / 60;
  const maxMs = (opts.maxSimSec || 300) * 1000;
  const delayMs = opts.duelDelayMs != null ? opts.duelDelayMs : 450;

  while (engA.playing && engB.playing && virtualNow < maxMs) {
    virtualNow += frameMs;
    sbA.step(virtualNow);
    sbB.step(virtualNow);

    const outA = engA.drainOutgoingAttacks();
    for (let i = 0; i < outA.length; i++) {
      engB.queueIncomingGarbage(outA[i], delayMs, opts.messiness);
    }
    const outB = engB.drainOutgoingAttacks();
    for (let i = 0; i < outB.length; i++) {
      engA.queueIncomingGarbage(outB[i], delayMs, opts.messiness);
    }
  }

  const aKO = engA.gameoverreason === "topout" || engA.gameoverreason === "lockout";
  const bKO = engB.gameoverreason === "topout" || engB.gameoverreason === "lockout";
  let winner = "draw";
  if (!aKO && bKO) winner = "A";
  else if (aKO && !bKO) winner = "B";
  else if (engA.attackSent > engB.attackSent) winner = "A";
  else if (engB.attackSent > engA.attackSent) winner = "B";

  return {
    seed,
    winner,
    timeSec: +(virtualNow / 1000).toFixed(2),
    A: sbA.summarize(virtualNow, maxMs, !aKO && winner === "A" ? "win" : null),
    B: sbB.summarize(virtualNow, maxMs, !bKO && winner === "B" ? "win" : null)
  };
}

function parseDuelPlayerSpec(spec, defaultCfg) {
  // Format: "strategy" or "strategy/mode/style@speed"
  const [left, speedPart] = spec.split("@");
  const parts = left.split("/");
  return {
    ...defaultCfg,
    strategy: parts[0] || defaultCfg.strategy,
    mode: parts[1] || defaultCfg.mode,
    style: parts[2] || defaultCfg.style,
    speedMs: speedPart ? Number(speedPart) : defaultCfg.speedMs
  };
}

function aggregateRuns(runs) {
  const n = runs.length || 1;
  const avg = (k) => +(runs.reduce((s, r) => s + (r[k] || 0), 0) / n).toFixed(2);
  const sum = (k) => runs.reduce((s, r) => s + (r[k] || 0), 0);
  return {
    games: runs.length,
    avgTimeSec: avg("timeSec"),
    avgPps: avg("pps"),
    avgApm: avg("apm"),
    avgApp: +(runs.reduce((s, r) => s + (r.app || 0), 0) / n).toFixed(3),
    avgLines: avg("lines"),
    avgAttack: avg("attack"),
    avgAttackSent: avg("attackSent"),
    avgCancelled: avg("linesCancelled"),
    avgKpp: avg("kpp"),
    avgFinessePct: avg("finessePct"),
    totalFinesseFaults: sum("finesseFaults"),
    totalExecFaults: sum("execFaults"),
    totalTST: sum("tst"),
    totalTSD: sum("tsd"),
    totalTSS: sum("tss"),
    totalMinis: sum("minis"),
    totalAllSpins: sum("allSpins"),
    totalQuads: sum("quads"),
    totalPC: sum("perfectClears"),
    totalSurges: sum("surgesFired"),
    totalSurgeLines: sum("surgeLines"),
    totalClutchClears: sum("clutchClears"),
    avgMaxB2B: avg("maxB2b"),
    avgMaxCombo: avg("maxCombo"),
    avgHeight: avg("avgHeight"),
    avgEndHoles: avg("endHoles"),
    stuckDrops: sum("stuckDrops"),
    topouts: runs.filter((r) => r.reason === "topout" || r.reason === "lockout").length,
    errors: runs.filter((r) => r.botError || r.reason === "timeout").length
  };
}

function loadStrategyScoresBaseline() {
  const filePath = path.join(ROOT, "STRATEGY_SCORES.md");
  if (!fs.existsSync(filePath)) return null;
  const text = fs.readFileSync(filePath, "utf8");
  const baseline = {};
  let currentStrategy = null;

  for (const line of text.split(/\r?\n/)) {
    const headerMatch = line.match(/^###\s+\d+\.\s+.*?\(`([a-z0-9_-]+)`\)/i);
    if (headerMatch) {
      currentStrategy = headerMatch[1];
      baseline[currentStrategy] = {};
      continue;
    }
    if (!currentStrategy) continue;
    const resMatch = line.match(/^-\s+\*\*ผล\s+`([^`]+)`\*\*:\s*(.+)$/);
    if (!resMatch) continue;
    const scenario = resMatch[1];
    const body = resMatch[2];

    const grabNum = (re) => {
      const m = body.match(re);
      return m ? Number(m[1]) : null;
    };
    const topoutM = body.match(/`Topouts\s*=\s*(\d+)\/(\d+)`/);
    baseline[currentStrategy][scenario] = {
      avgTimeSec: grabNum(/เวลาเฉลี่ย\s*`([\d.]+)s`/),
      avgPps: grabNum(/`([\d.]+)\s*pps`/),
      avgApm: grabNum(/`APM\s*=\s*([\d.]+)`/),
      avgKpp: grabNum(/`KPP\s*=\s*([\d.]+)`/),
      avgFinessePct: grabNum(/`Finesse\s*=\s*([\d.]+)%`/),
      avgLines: grabNum(/เส้นเฉลี่ย\s*`([\d.]+)`/),
      avgAttack: grabNum(/`Avg Attack\s*=\s*([\d.]+)`/),
      totalTST: grabNum(/`TST\s*=\s*(\d+)`/),
      totalTSD: grabNum(/`TSD\s*=\s*(\d+)`/),
      totalTSS: grabNum(/`TSS\s*=\s*(\d+)`/),
      totalQuads: grabNum(/`Quads\s*=\s*(\d+)`/),
      avgMaxB2B: grabNum(/`Max B2B\s*=\s*([\d.]+)`/),
      topouts: topoutM ? Number(topoutM[1]) : null,
      games: topoutM ? Number(topoutM[2]) : 6,
      stuckDrops: grabNum(/`StuckDrops\s*=\s*(\d+)`/)
    };
  }
  return baseline;
}

function printBaselineComparison(summary, ref, label) {
  if (!ref) return;
  const diffs = [];
  const check = (key, refKey = key) => {
    if (ref[refKey] == null || summary[key] == null) return;
    const d = +(summary[key] - ref[refKey]).toFixed(2);
    const sign = d > 0 ? "+" : "";
    diffs.push(`${key}=${summary[key]} (${sign}${d} vs ${ref[refKey]})`);
  };
  check("avgPps");
  check("avgApm");
  check("avgAttack");
  check("avgKpp");
  check("avgFinessePct");
  check("avgTimeSec");
  check("avgLines");
  check("topouts");
  check("stuckDrops");
  console.log(`  [compare ${label}] ${diffs.join(", ")}`);
}

function saveExportData(filePath, payload) {
  const abs = path.isAbsolute(filePath) ? filePath : path.join(ROOT, filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (abs.toLowerCase().endsWith(".csv")) {
    const rows = [];
    if (payload.type === "duel") {
      rows.push("pair,seed,winner,timeSec,A_pps,A_apm,A_attack,A_kpp,A_b2b,B_pps,B_apm,B_attack,B_kpp,B_b2b");
      for (const d of payload.duels) {
        for (const g of d.games) {
          rows.push(
            [
              d.pair,
              g.seed,
              g.winner,
              g.timeSec,
              g.A.pps,
              g.A.apm,
              g.A.attack,
              g.A.kpp,
              g.A.maxB2b,
              g.B.pps,
              g.B.apm,
              g.B.attack,
              g.B.kpp,
              g.B.maxB2b
            ].join(",")
          );
        }
      }
    } else {
      rows.push(
        "strategy,scenario,seed,reason,timeSec,pps,apm,app,pieces,lines,attack,attackSent,linesCancelled,kpp,finesseFaults,finessePct,tst,tsd,tss,allSpins,quads,pc,surgesFired,maxB2b,maxCombo,endHoles,stuckDrops"
      );
      for (const s of payload.suites) {
        for (const r of s.runs) {
          rows.push(
            [
              s.strategy,
              s.scenario,
              r.seed,
              r.reason,
              r.timeSec,
              r.pps,
              r.apm,
              r.app,
              r.pieces,
              r.lines,
              r.attack,
              r.attackSent,
              r.linesCancelled,
              r.kpp,
              r.finesseFaults,
              r.finessePct,
              r.tst,
              r.tsd,
              r.tss,
              r.allSpins,
              r.quads,
              r.perfectClears,
              r.surgesFired,
              r.maxB2b,
              r.maxCombo,
              r.endHoles,
              r.stuckDrops
            ].join(",")
          );
        }
      }
    }
    fs.writeFileSync(abs, rows.join("\n") + "\n", "utf8");
  } else {
    fs.writeFileSync(abs, JSON.stringify(payload, null, 2) + "\n", "utf8");
  }
  console.log(`Saved simulation data -> ${abs}`);
}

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
    // Force I piece at r=0 against left wall (x=1) and block +1 right? Test kick table directly & on board
    assert.deepStrictEqual(getKickTable("i", 0, 1), [
      [0, 0], [1, 0], [-2, 0], [-2, 1], [1, -2]
    ]);
    assert.deepStrictEqual(getKickTable("i", 1, 0), [
      [0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]
    ]);
    // Put vertical wall at col 3 rows 37..39; spawn I(r=0) at x=1, y=38.98 -> rotate CW should kick +1 right
    e.board[37][3] = "g";
    e.board[38][3] = "g";
    e.board[39][3] = "g";
    e.board[38][4] = "g";
    e.falling = { type: "i", x: 1, y: 37.98, r: 0, locking: 0, lockResets: 0, lowestRow: 38 };
    // Block [0,0] (x=1->col2 is open, so block col2 at row37 to force kick [+1,0] to col3? Let's block col2 & col3? No, r=1 puts cells at x+1)
    e.board[37][2] = "g"; // blocks x=1, r=1 (cell at 1+1=2)
    e.board[37][3] = 0; // open x=2, r=1 (cell at 2+1=3) for [+1,0] kick!
    e.board[38][3] = 0;
    e.board[39][3] = 0;
    assert.strictEqual(e.rotatePiece(1), true);
    assert.strictEqual(e.falling.x, 2); // kicked +1 right first (SRS+ priority)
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
    // Build classic TSD pit at col 4, row 38..39
    for (let c = 0; c < 10; c++) {
      if (c !== 4) e.board[39][c] = "g";
      if (c < 3 || c > 5) e.board[38][c] = "g";
    }
    e.board[37][3] = "g"; // left overhang
    e.falling = { type: "t", x: 4, y: 37.98, r: 0, locking: 0, lockResets: 0, lowestRow: 38 };
    assert.strictEqual(e.rotatePiece(1), true);
    assert.strictEqual(e.rotatePiece(1), true); // r=2
    e.lockPiece(false);
    assert.strictEqual(e.stats.tspinDoubles, 1);

    // Now test falling after mid-air rotate invalidates T-spin
    const e2 = new TetrioSimEngine({ seed: 1, gravity: 1.0 });
    for (let c = 0; c < 10; c++) {
      if (c !== 4) e2.board[39][c] = "g";
      if (c < 3 || c > 5) e2.board[38][c] = "g";
    }
    e2.falling = { type: "t", x: 4, y: 36.5, r: 1, locking: 0, lockResets: 0, lowestRow: 37 };
    assert.strictEqual(e2.rotatePiece(1), true); // r=2 at x=4, row 37
    assert.strictEqual(e2.lastActionWasRotate, true);
    e2.stepFrame(16); // gravity drops it to row 38!
    assert.strictEqual(e2.lastActionWasRotate, false);
  });

  test("All-Mini+ detects immobile non-T spin and maintains B2B", () => {
    const e = new TetrioSimEngine({ seed: 1 });
    // S(r=0) at x=5, ly=38 occupies (5,37),(6,37),(4,38),(5,38).
    // Fill row 39 completely, row 38 except cols 4,5, and surround (5,37),(6,37) so it's immobile.
    for (let c = 0; c < 10; c++) {
      e.board[39][c] = "g";
      if (c !== 4 && c !== 5) e.board[38][c] = "g";
    }
    e.board[37][4] = "g";
    e.board[37][7] = "g";
    e.board[36][5] = "g";
    e.board[36][6] = "g";
    // Start S(r=3) at x=5, y=37.98 -> cells (4,37),(4,38),(5,38),(5,39)? Wait: (5,39) is filled!
    // Use S(r=3) at x=6, y=37.98 -> cells (5,37),(5,38),(6,38),(6,39)? No, r=3 at (5,37.98) with (5,39) open, then lock at 38!
    // Even cleaner: S(r=2) at x=5, y=36.98 -> cells (5,37),(6,37),(4,38),(5,38)? S(r=2) is [0,0],[1,0],[-1,1],[0,1] -> at (5,37) is (5,37),(6,37),(4,38),(5,38).
    // Rotate S(r=1) at x=5, y=37.98 (cells (5,37),(5,38),(6,38),(6,39)) -> keep (6,39) open? Or use J(r=1) -> J(r=0)!
    // S(r=3) at x=5, y=37.98: cells (4,37),(4,38),(5,38),(5,39). Keep (5,39) open!
    e.board[39][5] = 0;
    e.board[37][4] = 0;
    e.falling = { type: "s", x: 5, y: 37.98, r: 3, locking: 0, lockResets: 0, lowestRow: 38 };
    // Rotate CW (3->0): needs x=5,y=38: (5,37),(6,37),(4,38),(5,38) -> (4,38),(5,38) open, (5,37),(6,37) open!
    assert.strictEqual(e.rotatePiece(1), true);
    // Re-add left-side roof at (4,37) after rotation? No, check immobile: left (4,37) open?
    // Wait: S(r=0) shifted left to x=4 needs (4,37),(5,37),(3,38),(4,38); (3,38) is "g"!
    // Shifted right to x=6 needs (6,37),(7,37),(5,38),(6,38); (6,38) is "g"!
    // Shifted up to y=37 needs (5,36),(6,36),(4,37),(5,37); (5,36) is "g"!
    // So it IS immobile even with (4,37) empty!
    e.lockPiece(false);
    assert.strictEqual(e.stats.allSpinMinis, 1);
    assert.strictEqual(e.b2b, 1);
  });

  test("Perfect Clear adds +5 bonus and keeps B2B", () => {
    const e = new TetrioSimEngine({ seed: 1 });
    // Single row 39 with cols 3..6 empty, I(r=0) drops to clear it cleanly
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
    // Helper to trigger 5 Quads (b2b=5 -> b2bTier=4 -> surgeCharge=4) then a Double.
    // Note: I(r=1) has cells [1,-1],[1,0],[1,1],[1,2], so x=8, y=36.98 (ly=37) fills col 9 rows 36..39.
    for (let q = 0; q < 5; q++) {
      for (let r = 36; r < 40; r++) {
        for (let c = 0; c < 9; c++) e.board[r][c] = "g";
      }
      e.falling = { type: "i", x: 8, y: 36.98, r: 1, locking: 0, lockResets: 0, lowestRow: 37 };
      e.lockPiece(false);
    }
    assert.strictEqual(e.b2b, 5);
    assert.strictEqual(e.surgeCharge, 4);

    // Break B2B with a normal Double (non-spin, non-PC: leave 1 block on row 37)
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
    // 5 prior quads -> comboLevel=5 -> Double = floor(1 * (1 + 0.25*5)) = 2, plus 3 surge waves [2, 1, 1]
    assert.deepStrictEqual(packets, [2, 2, 1, 1]);
  });

  test("Combo scaling: Single logarithmic vs Quad multiplier", () => {
    const e = new TetrioSimEngine({ seed: 1 });
    // 3 consecutive Singles: comboLevel 0 (+0), 1 (+0), 2 (floor(log1p(2.5))=1)
    for (let i = 0; i < 3; i++) {
      e.board[38][0] = "g"; // prevent PC
      for (let c = 0; c < 10; c++) {
        if (c < 3 || c > 6) e.board[39][c] = "g";
      }
      e.falling = { type: "i", x: 4, y: 38.98, r: 0, locking: 0, lockResets: 0, lowestRow: 39 };
      e.lockPiece(false);
    }
    assert.strictEqual(e.combo, 3);
    assert.strictEqual(e.attack, 1); // 0 + 0 + 1

    // Now follow with Quad at comboLevel=3 -> floor(4 * (1 + 0.25*3)) = floor(7.0) = 7
    e.board[35][0] = "g"; // prevent PC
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
    // Clear a Quad (4 atk) -> cancels 4, leaving 6 pending
    e.board[35][0] = "g";
    for (let r = 36; r < 40; r++) {
      for (let c = 0; c < 9; c++) e.board[r][c] = "g";
    }
    e.falling = { type: "i", x: 8, y: 36.98, r: 1, locking: 0, lockResets: 0, lowestRow: 37 };
    e.lockPiece(false);
    assert.strictEqual(e.stats.linesCancelled, 4);
    assert.strictEqual(e.getPendingGarbageCount(), 6);

    // Queue 5 more (total 11 pending), place non-clearing piece -> cap at 8 lines!
    e.queueIncomingGarbage(5, 0, 0);
    e.falling = { type: "o", x: 4, y: 37.98, r: 0, locking: 0, lockResets: 0, lowestRow: 38 };
    e.lockPiece(false);
    assert.strictEqual(e.stats.garbageReceived, 8);
    assert.strictEqual(e.getPendingGarbageCount(), 3);

    // Clutch clear above visible board (row 18) saves from lockout
    const e2 = new TetrioSimEngine({ seed: 1 });
    e2.board[19][4] = "g";
    for (let c = 0; c < 10; c++) {
      if (c < 3 || c > 6) e2.board[18][c] = "g";
    }
    e2.falling = { type: "i", x: 4, y: 17.98, r: 0, locking: 0, lockResets: 0, lowestRow: 18 };
    e2.lockPiece(false);
    assert.strictEqual(e2.playing, true);
    assert.strictEqual(e2.stats.clutchClears, 1);

    // Lock Out when all cells in buffer (<20) and 0 lines cleared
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
    // Slide right off ledge to x=6 where floor is row 39
    e.movePiece(2);
    e.stepFrame(16); // drops into row 38 via else branch
    assert.strictEqual(e.falling.lowestRow, 38);
    assert.strictEqual(e.falling.lockResets, 0);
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
    maxPiecesSet: false,
    lookahead: true,
    tucks: true,
    allow180: true,
    allMiniPlus: true,
    cheeseEvery: 9,
    cheeseLines: 2,
    messiness: 0.7,
    garbageCap: 8,
    duel: null,
    duelDelayMs: 450,
    save: null,
    compare: null,
    baselineCheck: false,
    telemetry: false,
    testRules: false,
    json: false,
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
    else if (a === "--max-pieces") { opts.maxPieces = Number(next()); opts.maxPiecesSet = true; }
    else if (a === "--cheese-every") opts.cheeseEvery = Number(next());
    else if (a === "--cheese-lines") opts.cheeseLines = Number(next());
    else if (a === "--messiness") opts.messiness = Number(next());
    else if (a === "--garbage-cap") opts.garbageCap = Number(next());
    else if (a === "--lookahead") opts.lookahead = next() !== "0";
    else if (a === "--tucks") opts.tucks = next() !== "0";
    else if (a === "--allow180") opts.allow180 = next() !== "0";
    else if (a === "--all-mini") opts.allMiniPlus = next() !== "0";
    else if (a === "--duel") opts.duel = next();
    else if (a === "--duel-delay") opts.duelDelayMs = Number(next());
    else if (a === "--save") opts.save = next();
    else if (a === "--compare") opts.compare = next();
    else if (a === "--baseline-check") opts.baselineCheck = true;
    else if (a === "--telemetry") opts.telemetry = true;
    else if (a === "--test-rules") opts.testRules = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--verbose") opts.verbose = true;
  }
  return opts;
}

function runDuelSuite(opts) {
  const defaultCfg = {
    strategy: opts.strategy,
    mode: opts.mode,
    style: opts.style,
    speedMs: opts.speedMs,
    lookahead: opts.lookahead,
    tucks: opts.tucks,
    maxSimSec: 300
  };
  const allStrats = ["clean", "tetris", "tspin", "tst", "hybrid"];
  const pairs = [];
  if (opts.duel === "matrix") {
    for (let i = 0; i < allStrats.length; i++) {
      for (let j = i + 1; j < allStrats.length; j++) {
        pairs.push([allStrats[i], allStrats[j]]);
      }
    }
  } else {
    const [a, b] = opts.duel.split(":");
    pairs.push([a || "hybrid", b || "tetris"]);
  }

  const duelResults = [];
  for (const [specA, specB] of pairs) {
    const cfgA = parseDuelPlayerSpec(specA, defaultCfg);
    const cfgB = parseDuelPlayerSpec(specB, defaultCfg);
    const games = [];
    const t0 = Date.now();

    for (let i = 0; i < opts.seeds; i++) {
      const seed = opts.seed + i * 2719;
      const g = runDuelGame(seed, cfgA, cfgB, opts);
      games.push(g);
      if (opts.verbose) {
        console.log(
          `  [duel ${specA} vs ${specB} seed=${seed}] win=${g.winner} t=${g.timeSec}s | A(atk=${g.A.attackSent},pps=${g.A.pps},apm=${g.A.apm},b2b=${g.A.maxB2b},${g.A.reason}) vs B(atk=${g.B.attackSent},pps=${g.B.pps},apm=${g.B.apm},b2b=${g.B.maxB2b},${g.B.reason})`
        );
      }
    }

    const winsA = games.filter((g) => g.winner === "A").length;
    const winsB = games.filter((g) => g.winner === "B").length;
    const draws = games.filter((g) => g.winner === "draw").length;
    const aggA = aggregateRuns(games.map((g) => g.A));
    const aggB = aggregateRuns(games.map((g) => g.B));

    const summary = {
      pair: `${specA} vs ${specB}`,
      games: games.length,
      wallMs: Date.now() - t0,
      winRateA: +((winsA / games.length) * 100).toFixed(1),
      winRateB: +((winsB / games.length) * 100).toFixed(1),
      winsA,
      winsB,
      draws,
      avgGameTimeSec: +(games.reduce((s, g) => s + g.timeSec, 0) / games.length).toFixed(2),
      A: {
        strategy: cfgA.strategy,
        mode: `${cfgA.mode}/${cfgA.style}@${cfgA.speedMs}ms`,
        avgPps: aggA.avgPps,
        avgApm: aggA.avgApm,
        avgAttackSent: aggA.avgAttackSent,
        avgCancelled: aggA.avgCancelled,
        avgKpp: aggA.avgKpp,
        avgMaxB2B: aggA.avgMaxB2B,
        totalSurges: aggA.totalSurges,
        errors: games.filter((g) => g.A.botError).length
      },
      B: {
        strategy: cfgB.strategy,
        mode: `${cfgB.mode}/${cfgB.style}@${cfgB.speedMs}ms`,
        avgPps: aggB.avgPps,
        avgApm: aggB.avgApm,
        avgAttackSent: aggB.avgAttackSent,
        avgCancelled: aggB.avgCancelled,
        avgKpp: aggB.avgKpp,
        avgMaxB2B: aggB.avgMaxB2B,
        totalSurges: aggB.totalSurges,
        errors: games.filter((g) => g.B.botError).length
      }
    };
    if (!opts.json) console.log(summary);
    duelResults.push({ ...summary, games });
  }

  const payload = {
    type: "duel",
    generatedAt: new Date().toISOString(),
    version: readManifestVersion(),
    opts: {
      sdf: opts.sdf,
      net: opts.net,
      messiness: opts.messiness,
      garbageCap: opts.garbageCap,
      duelDelayMs: opts.duelDelayMs,
      seeds: opts.seeds
    },
    duels: duelResults
  };
  if (opts.json) console.log(JSON.stringify(payload, null, 2));
  if (opts.save) saveExportData(opts.save, payload);
}

function runSuite(opts) {
  if (opts.testRules) {
    runRuleTests();
    return;
  }
  if (opts.duel) {
    runDuelSuite(opts);
    return;
  }

  const strats =
    opts.strategy === "all"
      ? ["clean", "tetris", "tspin", "tst", "hybrid"]
      : [opts.strategy];

  const mdBaseline = opts.baselineCheck ? loadStrategyScoresBaseline() : null;
  let compareJson = null;
  if (opts.compare) {
    const abs = path.isAbsolute(opts.compare) ? opts.compare : path.join(ROOT, opts.compare);
    compareJson = JSON.parse(fs.readFileSync(abs, "utf8"));
  }

  const suites = [];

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
        allMiniPlus: opts.allMiniPlus,
        scenario: opts.scenario,
        cheeseEvery: opts.cheeseEvery,
        cheeseLines: opts.cheeseLines,
        messiness: opts.messiness,
        garbageCap: opts.garbageCap,
        maxPieces: opts.maxPieces,
        recordTelemetry: opts.telemetry
      });
      const r = makeBotSandbox(eng, { ...opts, strategy });
      runs.push({ seed, ...r });
      if (opts.verbose && !opts.json) {
        console.log(
          `  [${strategy} seed=${seed}] ${r.reason} t=${r.timeSec}s pps=${r.pps} apm=${r.apm} kpp=${r.kpp} fin=${r.finessePct}% L=${r.lines} P=${r.pieces} TST=${r.tst} TSD=${r.tsd} TSS=${r.tss} AllSpin=${r.allSpins} Q=${r.quads} PC=${r.perfectClears} atk=${r.attack} b2b=${r.maxB2b} surge=${r.surgesFired} holes=${r.endHoles}` +
            (r.botError ? ` ERR=${r.botError}` : "")
        );
      }
    }
    const wallMs = Date.now() - t0;
    const agg = aggregateRuns(runs);
    const summary = {
      strategy,
      scenario: opts.scenario,
      mode: `${opts.mode}/${opts.style}@${opts.speedMs}ms`,
      sdf: opts.sdf,
      net: opts.net,
      messiness: opts.messiness,
      wallMs,
      ...agg
    };
    if (!opts.json) {
      console.log(summary);
      if (mdBaseline && mdBaseline[strategy] && mdBaseline[strategy][opts.scenario]) {
        printBaselineComparison(
          summary,
          mdBaseline[strategy][opts.scenario],
          "STRATEGY_SCORES.md"
        );
      }
      if (compareJson && Array.isArray(compareJson.suites)) {
        const match = compareJson.suites.find(
          (s) => s.strategy === strategy && s.scenario === opts.scenario
        );
        if (match) printBaselineComparison(summary, match, opts.compare);
      }
    }
    suites.push({ ...summary, runs });
  }

  const payload = {
    type: "suite",
    generatedAt: new Date().toISOString(),
    version: readManifestVersion(),
    opts: {
      mode: opts.mode,
      style: opts.style,
      speedMs: opts.speedMs,
      sdf: opts.sdf,
      net: opts.net,
      scenario: opts.scenario,
      messiness: opts.messiness,
      garbageCap: opts.garbageCap,
      allMiniPlus: opts.allMiniPlus,
      seeds: opts.seeds
    },
    suites
  };
  if (opts.json) console.log(JSON.stringify(payload, null, 2));
  if (opts.save) saveExportData(opts.save, payload);
}

runSuite(parseArgs(process.argv));
