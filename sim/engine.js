"use strict";

const {
  getPieceDef,
  getPieceCells,
  getKickTable,
  nextRngState,
  splitSurgeWaves,
  calcClearAttack
} = require("../sim_units/rules");

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = nextRngState(s);
    return s / 4294967296;
  };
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
    this.dasMs = opts.dasMs != null ? opts.dasMs : 133;
    this.arrMs = opts.arrMs != null ? opts.arrMs : 33;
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
    this.simFrame = 0;
    this.lastFrameTime = 0;

    this.board = Array.from({ length: this.totalRows }, () => Array(this.width).fill(0));
    this.bag = [];
    this.hold = null;
    this.holdlocked = false;
    this.falling = null;
    this.sleepFrames = 0;
    this.softDropHeld = false;
    this.moveHeldDir = 0;
    this.moveHoldMs = 0;
    this.arrAccumMs = 0;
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
    return getPieceDef(type, r);
  }

  cellsOf(type, r) {
    return getPieceCells(type, r);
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
      const atkRes = calcClearAttack(
        cleared,
        tspinLv,
        allSpinMini,
        perfectClear,
        this.b2b,
        this.surgeCharge,
        this.combo
      );
      this.combo = atkRes.newCombo;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      this.b2b = atkRes.newB2b;
      if (this.b2b > this.maxB2b) this.maxB2b = this.b2b;
      this.surgeCharge = atkRes.newSurgeCharge;
      attackThisClear = atkRes.attackThisClear;
      releasedSurge = atkRes.releasedSurge;
      if (releasedSurge > 0) {
        this.stats.surgesFired++;
        this.stats.surgeLines += releasedSurge;
      }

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
    this.moveHeldDir = 0;
    this.moveHoldMs = 0;
    this.arrAccumMs = 0;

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
    this.simFrame++;
    this.lastFrameTime = nowMs;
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
        if (ev.key === "moveLeft" || ev.key === "moveRight") {
          const dir = ev.key === "moveLeft" ? -1 : 1;
          if (ev.kind === "keydown") {
            if (this.moveHeldDir !== dir) {
              this.recordKeyPress(ev.key);
              this.movePiece(dir);
              this.moveHeldDir = dir;
              this.moveHoldMs = 0;
              this.arrAccumMs = 0;
            }
          } else if (this.moveHeldDir === dir) {
            this.moveHeldDir = 0;
            this.moveHoldMs = 0;
            this.arrAccumMs = 0;
          }
          continue;
        }
        if (ev.kind !== "keydown") continue;
        this.recordKeyPress(ev.key);
        if (ev.key === "rotateCW") this.rotatePiece(1);
        else if (ev.key === "rotateCCW") this.rotatePiece(-1);
        else if (ev.key === "rotate180" && this.allow180) this.rotatePiece(2);
        else if (ev.key === "hold") this.doHold();
        else if (ev.key === "hardDrop") this.lockPiece(true);
      }
    }

    if (this.falling && this.moveHeldDir !== 0) {
      const frameDt = 1000 / 60;
      this.moveHoldMs += frameDt;
      if (this.moveHoldMs >= this.dasMs) {
        if (this.arrMs <= 0) {
          while (this.movePiece(this.moveHeldDir)) {}
        } else {
          this.arrAccumMs += frameDt;
          while (this.arrAccumMs >= this.arrMs) {
            this.arrAccumMs -= this.arrMs;
            if (!this.movePiece(this.moveHeldDir)) break;
          }
        }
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
        get impendingdamage() { return self.getPendingGarbageCount(); },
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
        get _frame() { return self.simFrame; },
        get _lastFrameTime() { return self.lastFrameTime; },
        _frameLength: 1000 / 60,
        Push: (kind, payload) => self.pushInput(kind, payload)
      },
      iom: {
        socket: self.netType === "socket" ? {} : null,
        IsLocal: () => true
      }
    };
  }
}

module.exports = { makeRng, TetrioSimEngine };
