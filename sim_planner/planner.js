"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { getPieceDef, getPieceCells } = require("../sim_units/rules");

const ROOT = path.resolve(__dirname, "..");

function loadExtensionSources() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  const scripts = manifest.content_scripts[0].js.filter((rel) => !rel.endsWith("hook.js"));
  return scripts.map((rel) => fs.readFileSync(path.join(ROOT, rel), "utf8"));
}

const EXTENSION_SOURCES = loadExtensionSources();

function loadBotInternals() {
  const storage = {};
  const noopEl = () => ({
    style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {},
    appendChild() {},
    querySelectorAll() {
      return [];
    },
    querySelector() {
      return noopEl();
    }
  });

  const win = {
    __TA: { findGame: () => null, getState: () => null },
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null),
      setItem: (k, v) => {
        storage[k] = String(v);
      }
    },
    addEventListener() {},
    innerWidth: 1920,
    innerHeight: 1080,
    performance: { now: () => 0 }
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
    setTimeout: () => 0,
    clearTimeout: () => {}
  });

  for (let i = 0; i < EXTENSION_SOURCES.length; i++) {
    vm.runInContext(EXTENSION_SOURCES[i], ctx);
  }
  return win.__TA_BOT._internal;
}

const INTERNAL = loadBotInternals();
const FAKE_GAME = {
  fm: {
    GetPieceDefinition: (type, r) => getPieceDef(type, r)
  }
};

const VALID_PIECES = new Set(["i", "o", "t", "l", "j", "s", "z"]);

function isValidBoard(board) {
  if (!Array.isArray(board) || board.length < 4 || board.length > 44) return false;
  const first = board[0];
  if (!Array.isArray(first) || first.length < 4 || first.length > 16) return false;
  const w = first.length;
  for (let r = 0; r < board.length; r++) {
    const row = board[r];
    if (!Array.isArray(row) || row.length !== w) return false;
  }
  return true;
}

function normalizePiece(pieceType) {
  if (typeof pieceType !== "string") return null;
  const p = pieceType.toLowerCase();
  return VALID_PIECES.has(p) ? p : null;
}

function toIntOr(v, fallback) {
  return typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : fallback;
}

/**
 * Evaluate a single candidate placement using real bot.js + strategies.js.
 *
 * @param {number[][]} board
 * @param {string} pieceType
 * @param {{ rot?: number, x?: number, y?: number, strategy?: string, tspinLv?: number, combo?: number, b2b?: number, piecesPlaced?: number, holdUpper?: string, prevHoles?: number, prevStackHeight?: number }} [opts]
 * @returns {{ score: number, holes: number, linesCleared: number, tspin: number } | null}
 */
function evalPlacement(board, pieceType, opts) {
  if (!isValidBoard(board)) return null;
  const p = normalizePiece(pieceType);
  if (!p) return null;
  const o = opts && typeof opts === "object" ? opts : {};
  const rotNorm = ((toIntOr(o.rot, 0) % 4) + 4) % 4;
  const ix = toIntOr(o.x, 0);
  const iy = toIntOr(o.y, 0);
  const h = board.length;
  const w = board[0].length;
  const cells = getPieceCells(p, rotNorm);
  for (let i = 0; i < cells.length; i++) {
    const bx = ix + cells[i][0];
    const by = iy + cells[i][1];
    if (bx < 0 || bx >= w || by < 0 || by >= h) return null;
  }

  const res = INTERNAL.evalBoard(
    board,
    cells,
    ix,
    iy,
    typeof o.strategy === "string" && o.strategy ? o.strategy : "clean",
    {
      tspin: toIntOr(o.tspinLv, 0),
      combo: toIntOr(o.combo, 0),
      b2b: toIntOr(o.b2b, 0),
      pieceType: p.toUpperCase(),
      piecesPlaced: toIntOr(o.piecesPlaced, -1),
      holdUpper: typeof o.holdUpper === "string" ? o.holdUpper.toUpperCase() : "",
      prevHoles: toIntOr(o.prevHoles, -1),
      prevStackHeight: toIntOr(o.prevStackHeight, -1)
    }
  );

  return {
    score: res.score,
    holes: res.holes,
    linesCleared: res.linesCleared,
    tspin: res.tspin
  };
}

/**
 * Choose best placement deterministically (bot mode) using real bot.js + strategies.js.
 *
 * @param {number[][]} board
 * @param {string} pieceType
 * @param {{ preferredR?: number, nextType?: string, holdType?: string, nextNextType?: string, strategy?: string, useLookahead?: boolean, allowTucks?: boolean, allowTSpin?: boolean, combo?: number, b2b?: number, piecesPlaced?: number }} [opts]
 * @returns {{ r: number, x: number, y: number, steps: number, tuck: boolean, tspinLv: number, holes: number, linesCleared: number, score1: number, score: number, holdLookahead: boolean } | null}
 */
function chooseBestPlacement(board, pieceType, opts) {
  if (!isValidBoard(board)) return null;
  const p = normalizePiece(pieceType);
  if (!p) return null;
  const o = opts && typeof opts === "object" ? opts : {};

  const prefR = ((toIntOr(o.preferredR, 0) % 4) + 4) % 4;
  const nt = normalizePiece(o.nextType);
  const ht = normalizePiece(o.holdType);
  const nnt = normalizePiece(o.nextNextType);
  const prevM = INTERNAL.boardMetrics(board);
  const visibleH = Math.min(20, board.length);
  const strategy = typeof o.strategy === "string" && o.strategy ? o.strategy : "clean";

  const best = INTERNAL.choosePlacement(
    FAKE_GAME,
    board,
    p,
    prefR,
    nt,
    strategy,
    !!o.useLookahead,
    !!o.allowTucks,
    false,
    null,
    prevM.stackHeight,
    visibleH,
    {
      combo: toIntOr(o.combo, 0),
      b2b: toIntOr(o.b2b, 0),
      allowTSpin: !!o.allowTSpin,
      piecesPlaced: toIntOr(o.piecesPlaced, -1),
      holdUpper: ht ? ht.toUpperCase() : "",
      holdType: ht,
      nextNextType: nnt,
      prevHoles: prevM.holes,
      prevStackHeight: prevM.stackHeight
    }
  );

  if (!best) return null;
  return {
    r: best.r,
    x: best.x,
    y: best.y,
    steps: best.steps,
    tuck: !!best.tuck,
    tspinLv: best.tspinLv || 0,
    holes: best.holes,
    linesCleared: best.linesCleared,
    score1: best.score1,
    score: best.score,
    holdLookahead: !!best.holdLookahead
  };
}

module.exports = {
  evalPlacement,
  chooseBestPlacement
};
