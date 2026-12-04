"use strict";

// Pure TETR.IO piece definitions, SRS / SRS+ / 180 kick tables,
// deterministic RNG step, T-Spin detection, and Season 2 attack math.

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

const JLSTZ_CW_KICKS = [
  [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]]
];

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

const KICKS_180 = [
  [[0, 0], [0, -1], [1, -1], [-1, -1], [1, 0], [-1, 0]],
  [[0, 0], [1, 0], [1, -2], [1, -1], [0, -2], [0, -1]],
  [[0, 0], [0, 1], [-1, -1], [1, -1], [-1, 0], [1, 0]],
  [[0, 0], [-1, 0], [-1, -2], [-1, -1], [0, -2], [0, -1]]
];

/**
 * @param {string} pieceType
 * @param {number} r
 * @returns {{ dx: number, dy: number, data: number[][] }}
 */
function getPieceDef(pieceType, r) {
  const key = String(pieceType).toLowerCase();
  const d = PIECE_DEFS[key];
  if (!d) {
    throw new Error(`Unknown piece type: ${pieceType}`);
  }
  const idx = d.rots.length === 1 ? 0 : ((r % 4) + 4) % 4;
  return { dx: d.dx, dy: d.dy, data: d.rots[idx] };
}

/**
 * @param {string} pieceType
 * @param {number} r
 * @returns {number[][]}
 */
function getPieceCells(pieceType, r) {
  const def = getPieceDef(pieceType, r);
  return def.data.map(([cx, cy]) => [cx - def.dx, cy - def.dy]);
}

/**
 * @param {string} pieceType
 * @param {number} fromR
 * @param {number} toR
 * @returns {number[][]}
 */
function getKickTable(pieceType, fromR, toR) {
  const t = String(pieceType).toLowerCase();
  if (t === "o") return [[0, 0]];
  const fr = ((fromR % 4) + 4) % 4;
  const tr = ((toR % 4) + 4) % 4;
  const d = (tr - fr + 4) % 4;
  if (d === 2) return KICKS_180[fr];
  if (t === "i") return I_SRS_PLUS_KICKS[`${fr}->${tr}`] || [[0, 0]];
  if (d === 1) return JLSTZ_CW_KICKS[fr];
  if (d === 3) return JLSTZ_CW_KICKS[tr].map(([dx, dy]) => [-dx, -dy]);
  return [[0, 0]];
}

/**
 * @param {number} state
 * @returns {number}
 */
function nextRngState(state) {
  return ((state >>> 0) * 1664525 + 1013904223) >>> 0;
}

/**
 * @param {number} totalLines
 * @param {number} waves
 * @returns {number[]}
 */
function splitSurgeWaves(totalLines, waves = 3) {
  if (totalLines <= 0 || waves <= 0) return [];
  const count = Math.min(waves, totalLines);
  const base = Math.floor(totalLines / count);
  let rem = totalLines % count;
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(base + (rem-- > 0 ? 1 : 0));
  }
  return out;
}

/**
 * @param {number} cleared
 * @param {number} tspinLv
 * @param {boolean} allSpinMini
 * @param {boolean} perfectClear
 * @param {number} b2b
 * @param {number} surgeCharge
 * @param {number} combo
 * @returns {{ attackThisClear: number, releasedSurge: number, newB2b: number, newSurgeCharge: number, newCombo: number, isB2bClear: boolean }}
 */
function calcClearAttack(cleared, tspinLv, allSpinMini, perfectClear, b2b, surgeCharge, combo) {
  if (cleared <= 0) {
    return {
      attackThisClear: 0,
      releasedSurge: 0,
      newB2b: b2b,
      newSurgeCharge: surgeCharge,
      newCombo: 0,
      isB2bClear: false
    };
  }

  const newCombo = combo + 1;
  const isB2bClear =
    cleared === 4 || tspinLv > 0 || (allSpinMini && cleared > 0) || perfectClear;

  let baseAtk = 0;
  if (tspinLv === 2) baseAtk = cleared * 2;
  else if (tspinLv === 1) baseAtk = Math.max(0, cleared - 1);
  else if (allSpinMini) baseAtk = Math.max(0, cleared - 1);
  else baseAtk = cleared === 4 ? 4 : cleared === 3 ? 2 : cleared === 2 ? 1 : 0;

  let newB2b = b2b;
  let newSurgeCharge = surgeCharge;
  let releasedSurge = 0;
  let b2bBonus = 0;

  if (isB2bClear) {
    newB2b = b2b + 1;
    b2bBonus = newB2b > 1 ? 1 : 0;
    const b2bTier = newB2b - 1;
    if (b2bTier >= 4) {
      newSurgeCharge = Math.max(surgeCharge, b2bTier);
    }
  } else {
    if (surgeCharge > 0) {
      releasedSurge = surgeCharge;
      newSurgeCharge = 0;
    }
    newB2b = 0;
  }

  const comboLevel = Math.max(0, newCombo - 1);
  let attackThisClear = 0;
  if (baseAtk === 0) {
    attackThisClear = comboLevel > 0 ? Math.floor(Math.log1p(comboLevel * 1.25)) : 0;
  } else {
    attackThisClear = Math.floor((baseAtk + b2bBonus) * (1 + 0.25 * comboLevel));
  }
  if (perfectClear) attackThisClear += 5;

  return {
    attackThisClear,
    releasedSurge,
    newB2b,
    newSurgeCharge,
    newCombo,
    isB2bClear
  };
}

module.exports = {
  getPieceDef,
  getPieceCells,
  getKickTable,
  nextRngState,
  splitSurgeWaves,
  calcClearAttack
};
