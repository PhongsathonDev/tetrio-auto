/*
 * TETR.IO Auto - bot + panel
 *
 * Heuristic (Dellacherie-style) placement search over every rotation and
 * column, executed through TETR.IO's own input queue so the game (and its
 * replay / validation) sees normal key presses.
 *
 * Solo AND online. True online games use esm `_type === "socket"`; the
 * server validates that stream, so we send one cell per action, wait
 * longer for the game to acknowledge, and skip auto-retry. Modes like
 * Quick Play have a socket but still use local `keyboard` input, so
 * they get the faster solo batching path.
 */
(() => {
  "use strict";
  if (window.__TA_BOT) return;
  const TA = window.__TA;
  if (!TA) {
    console.warn("[TETR.IO Auto] hook missing");
    return;
  }

  const LS_KEY = "__tetrio_auto_settings_v2";
  const MIN_ACT_MS = 6;
  const MAX_ACT_MS = 240;
  const SLIDER_MAX = 200;

  const STRATEGIES = window.__TA_STRATEGIES;
  if (!STRATEGIES || !Object.keys(STRATEGIES).length) {
    console.warn("[TETR.IO Auto] strategies missing");
    return;
  }
  const DEFAULT_STRATEGY = STRATEGIES.clean ? "clean" : Object.keys(STRATEGIES)[0];
  const getStrategy = (key) => STRATEGIES[key] || STRATEGIES[DEFAULT_STRATEGY];

  const HUMAN_STYLES = {
    beginner: {
      label: "Beginner",
      beam: 2,
      thinkMin: 2.6,
      thinkMax: 4.5,
      pauseChance: 0.16,
      pauseMin: 150,
      pauseMax: 420,
      preDropMin: 0.85,
      preDropMax: 1.85,
      arrFactor: 0.82,
      temp: 8.5,
      maxGap: 12.5,
      slipChance: 0.09,
      slipGap: 20,
      moveFirstChance: 0.38,
      overshootChance: 0.08,
      use180Chance: 0.35,
      holdMarginMin: 34,
      holdMarginMax: 62
    },
    casual: {
      label: "Casual",
      beam: 3,
      thinkMin: 2.0,
      thinkMax: 3.6,
      pauseChance: 0.11,
      pauseMin: 110,
      pauseMax: 320,
      preDropMin: 0.65,
      preDropMax: 1.5,
      arrFactor: 0.68,
      temp: 6.0,
      maxGap: 9.0,
      slipChance: 0.05,
      slipGap: 15,
      moveFirstChance: 0.35,
      overshootChance: 0.05,
      use180Chance: 0.55,
      holdMarginMin: 28,
      holdMarginMax: 52
    },
    balanced: {
      label: "Balanced",
      beam: 5,
      thinkMin: 1.45,
      thinkMax: 2.7,
      pauseChance: 0.06,
      pauseMin: 75,
      pauseMax: 210,
      preDropMin: 0.45,
      preDropMax: 1.1,
      arrFactor: 0.54,
      temp: 3.6,
      maxGap: 5.5,
      slipChance: 0.02,
      slipGap: 11,
      moveFirstChance: 0.32,
      overshootChance: 0.03,
      use180Chance: 0.7,
      holdMarginMin: 24,
      holdMarginMax: 42
    },
    pro: {
      label: "Pro",
      beam: 7,
      thinkMin: 1.0,
      thinkMax: 1.85,
      pauseChance: 0.025,
      pauseMin: 45,
      pauseMax: 125,
      preDropMin: 0.3,
      preDropMax: 0.78,
      arrFactor: 0.42,
      temp: 2.2,
      maxGap: 3.2,
      slipChance: 0.008,
      slipGap: 6.5,
      moveFirstChance: 0.28,
      overshootChance: 0.01,
      use180Chance: 0.85,
      holdMarginMin: 22,
      holdMarginMax: 34
    },
    master: {
      label: "Master",
      beam: 8,
      thinkMin: 0.75,
      thinkMax: 1.35,
      pauseChance: 0.01,
      pauseMin: 25,
      pauseMax: 75,
      preDropMin: 0.18,
      preDropMax: 0.48,
      arrFactor: 0.32,
      temp: 1.4,
      maxGap: 1.8,
      slipChance: 0.002,
      slipGap: 3.5,
      moveFirstChance: 0.22,
      overshootChance: 0.003,
      use180Chance: 0.95,
      holdMarginMin: 18,
      holdMarginMax: 28
    }
  };

  const DEFAULTS = {
    speedMs: 28,
    mode: "bot",
    humanStyle: "balanced",
    strategy: "clean",
    lookahead: true,
    tucks: true,
    autoRetry: false,
    x: null,
    y: null,
    collapsed: false
  };

  // Dellacherie / El-Tetris weights (higher score is better).
  const WT = {
    landing: -4.500158825082766,
    eroded: 3.4181268101392694,
    rowTrans: -3.2178882868487753,
    colTrans: -9.348695305445199,
    holes: -7.899265427351652,
    wells: -3.3855972247263626
  };

  function clampActMs(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return DEFAULTS.speedMs;
    return Math.max(MIN_ACT_MS, Math.min(MAX_ACT_MS, n));
  }

  function sliderToMs(t) {
    const clamped = Math.max(0, Math.min(SLIDER_MAX, Number(t) || 0));
    return clampActMs(
      MAX_ACT_MS * Math.pow(MIN_ACT_MS / MAX_ACT_MS, clamped / SLIDER_MAX)
    );
  }

  function msToSlider(ms) {
    const clamped = clampActMs(ms);
    return Math.round(
      SLIDER_MAX * (Math.log(clamped / MAX_ACT_MS) / Math.log(MIN_ACT_MS / MAX_ACT_MS))
    );
  }

  let settings = { ...DEFAULTS };
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || "{}");
    settings = { ...DEFAULTS, ...raw };
  } catch (e) {
    /* ignore */
  }
  settings.speedMs = clampActMs(settings.speedMs);
  if (settings.mode !== "bot" && settings.mode !== "human") settings.mode = "bot";
  if (!HUMAN_STYLES[settings.humanStyle]) settings.humanStyle = "balanced";
  if (!STRATEGIES[settings.strategy]) settings.strategy = DEFAULT_STRATEGY;
  settings.lookahead = !!settings.lookahead;
  settings.tucks = !!settings.tucks;

  function saveSettings() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(settings));
    } catch (e) {
      /* ignore */
    }
  }

  /* ------------------------------------------------------------------ */
  /* board evaluation                                                    */
  /* ------------------------------------------------------------------ */

  function fits(board, cells, x, y) {
    const h = board.length;
    const w = board[0].length;
    const iy = Math.floor(y);
    for (let i = 0; i < cells.length; i++) {
      const c = x + cells[i][0];
      const r = iy + cells[i][1];
      if (c < 0 || c >= w || r < 0 || r >= h) return false;
      if (!board[r] || (board[r][c] != null && board[r][c] !== 0)) return false;
    }
    return true;
  }

  function evalBoard(board, cells, x, y, strategy = DEFAULT_STRATEGY, extra = null) {
    const strat = getStrategy(strategy);
    const tspin = extra && extra.tspin ? extra.tspin : 0;
    const combo = extra && typeof extra.combo === "number" ? extra.combo : 0;
    const b2b = extra && typeof extra.b2b === "number" ? extra.b2b : 0;
    const pieceType = extra && extra.pieceType ? extra.pieceType : "";
    const piecesPlaced =
      extra && typeof extra.piecesPlaced === "number" ? extra.piecesPlaced : -1;
    const holdUpper = extra && extra.holdUpper ? extra.holdUpper : "";
    const prevHoles = extra && typeof extra.prevHoles === "number" ? extra.prevHoles : -1;
    const prevStackHeight =
      extra && typeof extra.prevStackHeight === "number" ? extra.prevStackHeight : -1;
    const h = board.length;
    const w = board[0].length;
    const b = board.map((row) => row.map((v) => (v == null || v === 0 ? 0 : 1)));

    let maxRow = -1;
    let placedMask = 0;
    for (let i = 0; i < cells.length; i++) {
      const cx = x + cells[i][0];
      const r = y + cells[i][1];
      b[r][cx] = 1;
      if (r > maxRow) maxRow = r;
      if (cx >= 0 && cx < 31) placedMask |= 1 << cx;
    }

    const full = [];
    for (let r = 0; r < h; r++) {
      let isFull = 1;
      for (let c = 0; c < w; c++) {
        if (!b[r][c]) {
          isFull = 0;
          break;
        }
      }
      if (isFull) full.push(r);
    }

    let eroded = 0;
    if (full.length) {
      for (let i = 0; i < cells.length; i++) {
        if (full.indexOf(y + cells[i][1]) >= 0) eroded++;
      }
    }

    const a = [];
    for (let r = 0; r < h; r++) {
      if (full.indexOf(r) < 0) a.push(b[r]);
    }
    while (a.length < h) a.unshift(new Array(w).fill(0));

    let rowTrans = 0;
    let colTrans = 0;
    let holes = 0;
    let coveredBlocks = 0;
    let wells = 0;
    const colHeights = new Array(w);
    let maxHeight = 0;
    let bumpiness = 0;

    for (let r = 0; r < h; r++) {
      let prev = 1;
      for (let c = 0; c < w; c++) {
        const cur = a[r][c];
        if (cur !== prev) rowTrans++;
        prev = cur;
      }
      if (!prev) rowTrans++;
    }

    for (let c = 0; c < w; c++) {
      let prev = 0;
      for (let r = 0; r < h; r++) {
        const cur = a[r][c];
        if (cur !== prev) colTrans++;
        prev = cur;
      }
      if (!prev) colTrans++;

      let blocksAbove = 0;
      let colHoles = 0;
      let colH = 0;
      for (let r = 0; r < h; r++) {
        if (a[r][c]) {
          if (blocksAbove === 0) colH = h - r;
          blocksAbove++;
        } else if (blocksAbove > 0) {
          colHoles++;
        }
      }
      colHeights[c] = colH;
      if (colH > maxHeight) maxHeight = colH;
      if (c > 0) bumpiness += Math.abs(colH - colHeights[c - 1]);
      holes += colHoles;
      if (colHoles > 0) coveredBlocks += blocksAbove;
    }

    const isWellCol = typeof strat.isWellCol === "function" ? strat.isWellCol : null;
    for (let c = 0; c < w; c++) {
      if (isWellCol && isWellCol(c, w)) continue;
      let depth = 0;
      for (let r = 0; r < h; r++) {
        const empty = !a[r][c];
        const left = c === 0 ? 1 : a[r][c - 1];
        const right = c === w - 1 ? 1 : a[r][c + 1];
        if (empty && left && right) {
          depth++;
          wells += depth;
        } else {
          depth = 0;
        }
      }
    }

    const landingHeight = h - maxRow;
    const ws = strat.weightScale || {};
    let score =
      WT.landing * (ws.landing || 1) * landingHeight +
      WT.eroded * (ws.eroded || 1) * eroded +
      WT.rowTrans * (ws.rowTrans || 1) * rowTrans +
      WT.colTrans * (ws.colTrans || 1) * colTrans +
      WT.holes * (ws.holes || 1) * holes +
      WT.wells * (ws.wells || 1) * wells;

    const linesCleared = full.length;
    if (typeof strat.scoreAdjust === "function") {
      const placedInCol = (col) =>
        col >= 0 && col < 31
          ? !!(placedMask & (1 << col))
          : cells.some(([cx]) => x + cx === col);
      score += strat.scoreAdjust({
        board: a,
        w,
        h,
        linesCleared,
        eroded,
        landingHeight,
        rowTrans,
        colTrans,
        holes,
        coveredBlocks,
        wells,
        colHeights,
        maxHeight,
        bumpiness,
        cells,
        x,
        y,
        placedInCol,
        tspin,
        combo,
        b2b,
        pieceType,
        piecesPlaced,
        holdUpper,
        prevHoles,
        prevStackHeight
      });
    }

    return { score, holes, linesCleared, tspin, nextBoard: a };
  }

  function bellRandom(min, max) {
    const u = (Math.random() + Math.random()) * 0.5;
    return min + u * (max - min);
  }

  function jitterDelay(base, spread = 0.24) {
    return base * bellRandom(1 - spread, 1 + spread);
  }

  function boardMetrics(board) {
    const h = board.length;
    const w = board[0].length;
    let stackHeight = 0;
    let holes = 0;
    for (let c = 0; c < w; c++) {
      let seen = false;
      for (let r = 0; r < h; r++) {
        if (board[r][c] != null && board[r][c] !== 0) {
          if (!seen) {
            seen = true;
            const colH = h - r;
            if (colH > stackHeight) stackHeight = colH;
          }
        } else if (seen) {
          holes++;
        }
      }
    }
    return { stackHeight, holes };
  }

  function rotSteps(fromR, toR) {
    const d = (toR - fromR + 4) % 4;
    return d === 3 ? 1 : d;
  }

  // SRS JLSTZ/T wall-kick offsets in screen coordinates (y increases downward):
  // indexed by fromR for CW rotation (fromR -> (fromR + 1) % 4).
  const SRS_CW_KICKS = [
    [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
    [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
    [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]]
  ];

  function getSrsKicks(fromR, toR) {
    const d = (toR - fromR + 4) % 4;
    if (d === 1) return SRS_CW_KICKS[fromR];
    if (d === 3) {
      const cw = SRS_CW_KICKS[toR];
      return cw.map(([dx, dy]) => [-dx, -dy]);
    }
    return [[0, 0]];
  }

  function findTCenter(cells) {
    for (let i = 0; i < cells.length; i++) {
      let dist = 0;
      let sx = 0;
      let sy = 0;
      for (let j = 0; j < cells.length; j++) {
        if (i === j) continue;
        const dx = cells[j][0] - cells[i][0];
        const dy = cells[j][1] - cells[i][1];
        dist += Math.abs(dx) + Math.abs(dy);
        sx += dx;
        sy += dy;
      }
      if (dist === 3) {
        return { x: cells[i][0], y: cells[i][1], fx: sx, fy: sy };
      }
    }
    return null;
  }

  function checkTSpin(board, centerInfo, x, y, isTest5) {
    if (!centerInfo) return 0;
    const h = board.length;
    const w = board[0].length;
    const cx = x + centerInfo.x;
    const cy = y + centerInfo.y;
    const solid = (bx, by) => {
      if (bx < 0 || bx >= w || by >= h) return true;
      if (by < 0) return false;
      return board[by][bx] != null && board[by][bx] !== 0;
    };

    const corners =
      (solid(cx - 1, cy - 1) ? 1 : 0) +
      (solid(cx + 1, cy - 1) ? 1 : 0) +
      (solid(cx - 1, cy + 1) ? 1 : 0) +
      (solid(cx + 1, cy + 1) ? 1 : 0);
    if (corners < 3) return 0;

    const front1 =
      centerInfo.fx !== 0
        ? solid(cx + centerInfo.fx, cy - 1)
        : solid(cx - 1, cy + centerInfo.fy);
    const front2 =
      centerInfo.fx !== 0
        ? solid(cx + centerInfo.fx, cy + 1)
        : solid(cx + 1, cy + centerInfo.fy);
    return (front1 && front2) || isTest5 ? 2 : 1;
  }

  function placements(
    game,
    board,
    type,
    preferredR = 0,
    strategy = DEFAULT_STRATEGY,
    allowTucks = false,
    stateCtx = null
  ) {
    if (
      !board ||
      !board.length ||
      !board[0] ||
      !game.fm ||
      typeof game.fm.GetPieceDefinition !== "function"
    ) {
      return [];
    }
    const byCells = new Map();
    const w = board[0].length;
    const baseCombo = stateCtx && typeof stateCtx.combo === "number" ? stateCtx.combo : 0;
    const baseB2b = stateCtx && typeof stateCtx.b2b === "number" ? stateCtx.b2b : 0;
    const pieceType = String(type).toUpperCase();
    const piecesPlaced =
      stateCtx && typeof stateCtx.piecesPlaced === "number" ? stateCtx.piecesPlaced : -1;
    const holdUpper = stateCtx && stateCtx.holdUpper ? stateCtx.holdUpper : "";
    const prevM =
      stateCtx && typeof stateCtx.prevHoles === "number"
        ? { holes: stateCtx.prevHoles, stackHeight: stateCtx.prevStackHeight }
        : boardMetrics(board);

    const record = (r, x, y, cells, tuck, tspin = null) => {
      const tspinLv = tspin ? tspin.tspin : 0;
      const cellKey = cells
        .map(([cx, cy]) => `${x + cx},${y + cy}`)
        .sort()
        .join(";");
      const key = tspinLv ? `${cellKey}|ts${tspinLv}` : cellKey;
      const prev = byCells.get(key);
      const slideSteps = tspin && tspin.slideX != null ? 2 : 0;
      const steps = rotSteps(preferredR, r) + (tuck || tspin ? 2 + slideSteps : 0);
      if (!prev || steps < prev.steps) {
        const res =
          prev ||
          evalBoard(board, cells, x, y, strategy, {
            tspin: tspinLv,
            combo: baseCombo,
            b2b: baseB2b,
            pieceType,
            piecesPlaced,
            holdUpper,
            prevHoles: prevM.holes,
            prevStackHeight: prevM.stackHeight
          });
        byCells.set(key, {
          r,
          x,
          y,
          steps,
          tuck,
          tspin,
          tspinLv,
          holes: res.holes,
          linesCleared: res.linesCleared,
          score1: res.score,
          score: res.score,
          nextBoard: res.nextBoard
        });
      }
    };

    const isT = String(type).toUpperCase() === "T";
    const rotCache = new Array(4);

    for (let r = 0; r < 4; r++) {
      const def = game.fm.GetPieceDefinition(type, r, true);
      if (!def || !def.data) continue;

      const cells = def.data.map(([cx, cy]) => [cx - def.dx, cy - def.dy]);
      let minOx = Infinity;
      let maxOx = -Infinity;
      let minOy = Infinity;
      for (let i = 0; i < cells.length; i++) {
        if (cells[i][0] < minOx) minOx = cells[i][0];
        if (cells[i][0] > maxOx) maxOx = cells[i][0];
        if (cells[i][1] < minOy) minOy = cells[i][1];
      }

      const dropYs = new Map();
      for (let x = -minOx; x <= w - 1 - maxOx; x++) {
        let y = -minOy;
        if (!fits(board, cells, x, y)) continue;
        while (fits(board, cells, x, y + 1)) y++;
        dropYs.set(x, y);
        record(r, x, y, cells, null, null);
      }

      rotCache[r] = {
        cells,
        minOy,
        dropYs,
        tCenter: isT ? findTCenter(cells) : null
      };

      if (allowTucks) {
        for (const [ex, dropY] of dropYs.entries()) {
          if (dropY <= -minOy) continue;
          for (const dir of [-1, 1]) {
            const tx = ex + dir;
            if (tx < -minOx || tx > w - 1 - maxOx) continue;
            const straightTy = dropYs.has(tx) ? dropYs.get(tx) : -1;
            // Slide horizontally along the landing floor into an overhang (works even with SDF = INF).
            if (!fits(board, cells, ex, dropY) || !fits(board, cells, tx, dropY)) continue;
            let ty = dropY;
            while (fits(board, cells, tx, ty + 1)) ty++;
            if (ty > straightTy) {
              record(r, tx, ty, cells, { entryX: ex, slideY: dropY }, null);
            }
          }
        }
      }
    }

    const enableTSpin =
      stateCtx && stateCtx.allowTSpin !== undefined ? stateCtx.allowTSpin : allowTucks;
    if (enableTSpin && isT) {
      const testSpinEntry = (targetR, target, prevR, prev, rotKey, kicks, sx, slideY, ex, ey, slideX) => {
        if (ey <= -prev.minOy) return;
        for (let k = 0; k < kicks.length; k++) {
          const tx = ex + prev.tCenter.x + kicks[k][0] - target.tCenter.x;
          const ty = ey + prev.tCenter.y + kicks[k][1] - target.tCenter.y;
          if (!fits(board, target.cells, tx, ty)) continue;
          if (!fits(board, target.cells, tx, ty + 1)) {
            const tspinLv = checkTSpin(board, target.tCenter, tx, ty, k === 4);
            if (tspinLv > 0) {
              record(targetR, tx, ty, target.cells, null, {
                entryX: sx,
                entryY: slideY,
                slideX,
                spinY: ey,
                fromR: prevR,
                rotKey,
                tspin: tspinLv
              });
            }
          }
          break;
        }
      };

      for (let targetR = 0; targetR < 4; targetR++) {
        const target = rotCache[targetR];
        if (!target || !target.tCenter) continue;
        for (const dir of [1, -1]) {
          const prevR = (targetR - dir + 4) % 4;
          const prev = rotCache[prevR];
          if (!prev || !prev.tCenter) continue;
          const kicks = getSrsKicks(prevR, targetR);
          const rotKey = dir === 1 ? "rotateCW" : "rotateCCW";

          for (const [sx, dropY] of prev.dropYs.entries()) {
            testSpinEntry(targetR, target, prevR, prev, rotKey, kicks, sx, dropY, sx, dropY, null);

            // Allow 1-2 cell horizontal slides under an overhang so Test-5 TST kicks ([±1, +2]) work.
            if (dropY <= -prev.minOy) continue;
            for (const sDir of [-1, 1]) {
              for (let step = 1; step <= 2; step++) {
                const cx = sx + sDir * step;
                if (!fits(board, prev.cells, cx, dropY)) break;
                let cy = dropY;
                while (fits(board, prev.cells, cx, cy + 1) && cy - dropY < 5) cy++;
                if (cy - dropY >= 5) continue;
                testSpinEntry(targetR, target, prevR, prev, rotKey, kicks, sx, dropY, cx, cy, cx);
              }
            }
          }
        }
      }
    }

    return Array.from(byCells.values());
  }

  function best1PlyScore(game, board, type, strategy, stateCtx = null) {
    const strat = getStrategy(strategy);
    const canLookTSpin =
      !!strat.allowTSpin &&
      String(type).toUpperCase() === "T" &&
      (!stateCtx || stateCtx.allowTSpin !== false);
    const nextPiecesPlaced =
      stateCtx && typeof stateCtx.piecesPlaced === "number" && stateCtx.piecesPlaced >= 0
        ? stateCtx.piecesPlaced + 1
        : -1;
    const all = placements(game, board, type, 0, strategy, false, {
      combo: stateCtx && typeof stateCtx.combo === "number" ? stateCtx.combo : 0,
      b2b: stateCtx && typeof stateCtx.b2b === "number" ? stateCtx.b2b : 0,
      allowTSpin: canLookTSpin,
      piecesPlaced: nextPiecesPlaced,
      holdUpper: stateCtx && stateCtx.holdUpper ? stateCtx.holdUpper : ""
    });
    if (!all.length) return -999;
    let best = -Infinity;
    for (let i = 0; i < all.length; i++) {
      if (all[i].score1 > best) best = all[i].score1;
    }
    return best;
  }

  function choosePlacement(
    game,
    board,
    type,
    preferredR,
    nextType,
    strategy,
    useLookahead,
    allowTucks,
    isHuman,
    styleCfg,
    stackHeight,
    visibleH,
    stateCtx = null
  ) {
    const all = placements(game, board, type, preferredR, strategy, allowTucks, stateCtx);
    if (!all.length) return null;
    all.sort((a, b) => b.score1 - a.score1);

    if (useLookahead && nextType) {
      const baseCombo = stateCtx && typeof stateCtx.combo === "number" ? stateCtx.combo : 0;
      const baseB2b = stateCtx && typeof stateCtx.b2b === "number" ? stateCtx.b2b : 0;
      const basePieces =
        stateCtx && typeof stateCtx.piecesPlaced === "number" ? stateCtx.piecesPlaced : -1;
      const baseHold = stateCtx && stateCtx.holdUpper ? stateCtx.holdUpper : "";
      const holdType = stateCtx && stateCtx.holdType ? stateCtx.holdType : null;
      const nextNextType = stateCtx && stateCtx.nextNextType ? stateCtx.nextNextType : null;
      const isHoldEval = !!(stateCtx && stateCtx.isHoldEval);
      const nextUpper = String(nextType).toUpperCase();
      const strat = getStrategy(strategy);

      // Next turn Hold is unlocked after c1 locks, so also evaluate swapping to Hold (or stashing nextType).
      let altNextType = null;
      let altHoldUpper = baseHold;
      let altPenalty = 0;
      let altBeamCap = Infinity;
      if (holdType && String(holdType).toUpperCase() !== nextUpper) {
        altNextType = holdType;
        altHoldUpper = nextUpper;
        altPenalty =
          strat.allowTSpin && String(holdType).toUpperCase() === "T" ? 2.5 : 5.5;
      } else if (
        !isHoldEval &&
        !holdType &&
        nextNextType &&
        String(nextNextType).toUpperCase() !== nextUpper
      ) {
        altNextType = nextNextType;
        altHoldUpper = nextUpper;
        altPenalty = 8.5;
        altBeamCap = 3;
      }

      const baseBeam = isHuman && styleCfg ? styleCfg.beam : 8;
      const hasImminentT = strat.allowTSpin && (baseHold === "T" || nextUpper === "T");
      const beam = hasImminentT || holdType ? baseBeam + 2 : baseBeam;
      const limit = Math.min(beam, all.length);
      for (let i = 0; i < limit; i++) {
        const c1 = all[i];
        const cleared = c1.linesCleared || 0;
        const nextCombo = cleared > 0 ? baseCombo + 1 : 0;
        const nextB2b =
          cleared > 0 ? (cleared === 4 || c1.tspinLv > 0 ? baseB2b + 1 : 0) : baseB2b;
        const nextBest = best1PlyScore(game, c1.nextBoard, nextType, strategy, {
          combo: nextCombo,
          b2b: nextB2b,
          allowTSpin: stateCtx ? stateCtx.allowTSpin : undefined,
          piecesPlaced: basePieces,
          holdUpper: baseHold
        });
        let best2Ply = nextBest;
        if (altNextType && i < altBeamCap) {
          const alt2Best =
            best1PlyScore(game, c1.nextBoard, altNextType, strategy, {
              combo: nextCombo,
              b2b: nextB2b,
              allowTSpin: stateCtx ? stateCtx.allowTSpin : undefined,
              piecesPlaced: basePieces,
              holdUpper: altHoldUpper
            }) - altPenalty;
          if (alt2Best > best2Ply) {
            best2Ply = alt2Best;
            c1.holdLookahead = true;
          }
        }
        c1.score = c1.score1 + 0.52 * best2Ply;
      }
      all.length = limit;
      all.sort((a, b) => b.score - a.score);
    }

    const best = all[0];
    // Avoid risky tucks unless they meaningfully beat straight drops.
    if (best.tuck) {
      const straightBest = all.find((c) => !c.tuck && !c.tspin);
      if (straightBest && best.score - straightBest.score < 6) {
        return straightBest;
      }
    }
    const strat = getStrategy(strategy);
    const inStrictOpener =
      !!strat.strictOpener &&
      stateCtx &&
      typeof stateCtx.piecesPlaced === "number" &&
      stateCtx.piecesPlaced >= 0 &&
      stateCtx.piecesPlaced < 15;
    if (!isHuman || best.tspinLv > 0 || inStrictOpener) return best;

    const danger = stackHeight >= Math.max(10, visibleH - 6);
    const allowSlip = !danger && Math.random() < styleCfg.slipChance;
    const gap = danger
      ? styleCfg.maxGap * 0.45
      : allowSlip
      ? styleCfg.slipGap
      : styleCfg.maxGap;

    const pool = [];
    for (let i = 0; i < all.length && pool.length < 5; i++) {
      const c = all[i];
      if (best.score - c.score > gap) break;
      if (!allowSlip && c.holes > best.holes) continue;
      if (c.tuck && c !== best) continue;
      pool.push(c);
    }
    if (pool.length <= 1) return best;

    const temp = danger ? Math.max(1.2, styleCfg.temp * 0.55) : styleCfg.temp;
    let total = 0;
    const weights = new Array(pool.length);
    for (let i = 0; i < pool.length; i++) {
      const stepPenalty = pool[i].steps * 0.35;
      const w = Math.exp((pool[i].score - best.score - stepPenalty) / temp);
      weights[i] = w;
      total += w;
    }
    let roll = Math.random() * total;
    for (let i = 0; i < pool.length; i++) {
      roll -= weights[i];
      if (roll <= 0) return pool[i];
    }
    return best;
  }

  /* ------------------------------------------------------------------ */
  /* input                                                               */
  /* ------------------------------------------------------------------ */

  function send(game, keys, human = false) {
    if (human && keys.length === 1) {
      const down = Math.round((0.08 + Math.random() * 0.28) * 100) / 100;
      const up = Math.min(0.95, Math.round((down + 0.12 + Math.random() * 0.24) * 100) / 100);
      game.esm.Push("keydown", { key: keys[0], subframe: down });
      game.esm.Push("keyup", { key: keys[0], subframe: up });
      return;
    }
    // Different subframes keep the events ordered inside one game frame,
    // exactly like a replay's input stream.
    let subframe = 0;
    for (let i = 0; i < keys.length; i++) {
      subframe = Math.min(0.95, Math.round((subframe + 0.1) * 100) / 100);
      game.esm.Push("keydown", { key: keys[i], subframe });
      game.esm.Push("keyup", { key: keys[i], subframe });
    }
  }

  /* ------------------------------------------------------------------ */
  /* bot state machine                                                   */
  /* ------------------------------------------------------------------ */

  const bot = {
    on: false,
    game: null,
    serial: -1,
    plan: null,
    dropped: false,
    droppedAt: 0,
    holdUsed: -1,
    pending: null,
    stuck: 0,
    nextAt: 0,
    moveStreak: 0,
    moveDir: 0,
    softDropHeld: false,
    softDropGame: null,
    combo: 0,
    b2b: 0,
    prevLines: 0,
    pieces: 0,
    firstAt: 0,
    lastUI: 0,
    lastRetry: 0,
    lastReselect: 0,
    status: "idle",
    lastError: null
  };

  function releaseSoftDrop() {
    if (bot.softDropHeld && bot.softDropGame && bot.softDropGame.esm) {
      try {
        bot.softDropGame.esm.Push("keyup", { key: "softDrop", subframe: 0.9 });
      } catch (e) {
        /* ignore */
      }
    }
    bot.softDropHeld = false;
    bot.softDropGame = null;
  }

  function resetPieceState() {
    releaseSoftDrop();
    bot.plan = null;
    bot.dropped = false;
    bot.holdUsed = -1;
    bot.pending = null;
    bot.stuck = 0;
    bot.nextAt = 0;
    bot.moveStreak = 0;
    bot.moveDir = 0;
  }

  function tick() {
    let game = TA.findGame();
    const now = performance.now();
    if (!game) {
      bot.game = null;
      bot.status = "waiting for a game";
      return;
    }

    // The hook can latch onto a non-local board (tower previews, lobby
    // ghosts). Rescan for the local one, but not on every 8ms tick.
    if (
      game.iom &&
      typeof game.iom.IsLocal === "function" &&
      !game.iom.IsLocal() &&
      now - bot.lastReselect > 400
    ) {
      bot.lastReselect = now;
      const local = TA.findGame(true);
      if (local && local !== game) game = local;
    }
    bot.game = game;

    const S = game.gsm;
    const online = !!(game.iom && game.iom.socket);

    // "keyboard" = solo/local, "socket" = online. Both drain _events
    // identically, so esm.Push works for either. "replay" does not.
    const inputType = game.esm._type;
    if (inputType !== "keyboard" && inputType !== "socket") {
      bot.status =
        inputType === "replay" ? "replay - not controllable" : "input not controllable";
      resetPieceState();
      return;
    }

    // Some online modes (Quick Play / Zenith Tower) own a socket but still
    // drive the board through local keyboard input. Only socket-driven
    // games are server-validated, so only those need 1-cell actions.
    const strictNet = inputType === "socket";

    // Spectating another board has no falling piece of ours; skip so we
    // do not fight their prediction.
    if (
      online &&
      game.iom &&
      typeof game.iom.IsLocal === "function" &&
      !game.iom.IsLocal()
    ) {
      bot.status = "spectating";
      resetPieceState();
      return;
    }

    if (!S.playing) {
      bot.status = S.gameoverreason ? "game over - " + S.gameoverreason : "not playing";
      resetPieceState();
      // Online ends in a result screen / lobby, so retrying is manual.
      if (!online && settings.autoRetry && S.gameoverreason && now - bot.lastRetry > 1600) {
        const el = document.querySelector("#start_results, [data-id='retry']");
        if (el && el.offsetParent) {
          bot.lastRetry = now;
          el.click();
        }
      }
      return;
    }
    if (S.destroyed) {
      bot.status = "game closed";
      resetPieceState();
      return;
    }
    if (!bot.on) {
      bot.status = "ready";
      return;
    }
    if (S.pause) {
      releaseSoftDrop();
      bot.status = "paused";
      return;
    }
    if (!S.started) {
      bot.status = "starting";
      return;
    }
    if (game.fm && typeof game.fm.IsSleep === "function" && game.fm.IsSleep()) {
      bot.status = "spawning";
      return;
    }

    const serial = S.stats ? S.stats.piecesplaced : 0;
    const totalLines = S.stats ? S.stats.lines : 0;
    if (serial !== bot.serial) {
      if (bot.serial === -1 || serial < bot.serial) {
        bot.firstAt = now;
        bot.pieces = 0;
        bot.combo = 0;
        bot.b2b = 0;
        bot.prevLines = totalLines;
      } else {
        const cleared = Math.max(0, totalLines - bot.prevLines);
        bot.prevLines = totalLines;
        if (cleared > 0) {
          bot.combo++;
          if (cleared === 4 || (bot.plan && bot.plan.tspin)) {
            bot.b2b++;
          } else {
            bot.b2b = 0;
          }
        } else {
          bot.combo = 0;
        }
      }
      bot.serial = serial;
      resetPieceState();
      if (bot.firstAt === 0) bot.firstAt = now;
    }

    if (bot.dropped) {
      if (now - bot.droppedAt > 2500) {
        bot.dropped = false;
        bot.plan = null;
      } else {
        return;
      }
    }

    const piece = S.falling;
    if (!piece) {
      bot.status = "spawning";
      return;
    }

    const isHuman = settings.mode === "human";
    const styleCfg = HUMAN_STYLES[settings.humanStyle] || HUMAN_STYLES.balanced;
    const minAct = strictNet ? 34 : MIN_ACT_MS;

    // Socket games are provisioned a few frames ahead and validated by the
    // server, so keep them slow and wait long for acknowledgement.
    const act = Math.max(clampActMs(settings.speedMs), minAct);

    const ackTimeout = strictNet ? 500 : 180;
    // Socket games and human mode send one cell per action. Local-input
    // bot mode batches horizontally.
    const maxBatch = strictNet || isHuman ? 1 : 10;

    const stepDelay = (mult = 1, floorMs = 10) => {
      if (!isHuman) return act;
      return Math.max(strictNet ? 34 : floorMs, jitterDelay(act * mult, 0.24));
    };

    if (now < bot.nextAt) return;

    // Wait for the game to acknowledge the previous action before
    // sending the next one (prevents double moves at low frame rates).
    if (bot.pending) {
      const done =
        bot.pending.kind === "move"
          ? piece.x !== bot.pending.fromX
          : piece.r !== bot.pending.fromR;
      if (!done) {
        if (now - bot.pending.at < ackTimeout) return;
        bot.pending = null;
        bot.stuck++;
        if (bot.plan && bot.plan.preMoves > 0) {
          bot.plan.preMoves = 0;
        }
        if (bot.stuck > 3) {
          releaseSoftDrop();
          send(game, ["hardDrop"], isHuman);
          bot.dropped = true;
          bot.droppedAt = now;
          bot.status = "dropped (stuck)";
          bot.nextAt = now + stepDelay();
          return;
        }
      } else {
        bot.pending = null;
        bot.stuck = 0;
      }
    }

    if (!bot.plan) {
      const visibleH = S.setoptions && S.setoptions.boardheight ? S.setoptions.boardheight : 20;
      const { stackHeight, holes } = boardMetrics(S.board);

      const strat = getStrategy(settings.strategy);
      const allowSoftDrop = !strictNet && typeof piece.y === "number";
      const allowTucks = settings.tucks && allowSoftDrop;
      const allowTSpin = allowSoftDrop && (settings.tucks || !!strat.allowTSpin);
      const holdUpper = S.hold ? String(S.hold).toUpperCase() : "";
      const nextType = S.bag && S.bag.length ? S.bag[0] : null;
      const nextNextType = S.bag && S.bag.length > 1 ? S.bag[1] : null;
      const stateCtx = {
        combo: bot.combo,
        b2b: bot.b2b,
        allowTSpin,
        piecesPlaced: serial,
        holdUpper,
        holdType: S.hold || null,
        nextNextType,
        prevHoles: holes,
        prevStackHeight: stackHeight
      };
      const best = choosePlacement(
        game,
        S.board,
        piece.type,
        piece.r,
        nextType,
        settings.strategy,
        settings.lookahead,
        allowTucks,
        isHuman,
        styleCfg,
        stackHeight,
        visibleH,
        stateCtx
      );
      if (!best) {
        bot.status = "no placement";
        return;
      }

      if (!S.holdlocked && bot.holdUsed !== serial) {
        const alt = S.hold || (S.bag && S.bag[0]);
        let shouldHold = false;

        // Human opening habit: often holds awkward opening S/Z pieces (skip during strict openers).
        const pUpper = String(piece.type).toUpperCase();
        const altUpper = alt ? String(alt).toUpperCase() : "";
        const holdUpperCtx = S.hold ? String(S.hold).toUpperCase() : "";
        const strat = getStrategy(settings.strategy);
        if (
          isHuman &&
          !strat.strictOpener &&
          serial < 2 &&
          !S.hold &&
          (pUpper === "S" || pUpper === "Z") &&
          altUpper &&
          altUpper !== "S" &&
          altUpper !== "Z" &&
          Math.random() < 0.75
        ) {
          shouldHold = true;
        } else if (alt && alt !== piece.type) {
          const altNextType = S.hold ? (S.bag && S.bag[0]) || null : (S.bag && S.bag[1]) || null;
          const altNextNextType = S.hold
            ? (S.bag && S.bag[1]) || null
            : (S.bag && S.bag[2]) || null;
          const altBest = choosePlacement(
            game,
            S.board,
            alt,
            0,
            altNextType,
            settings.strategy,
            settings.lookahead,
            false,
            false,
            styleCfg,
            stackHeight,
            visibleH,
            {
              ...stateCtx,
              holdUpper: pUpper,
              holdType: piece.type,
              nextNextType: altNextNextType,
              isHoldEval: true
            }
          );
          if (altBest) {
            let margin = isHuman
              ? Math.max(
                  strictNet ? 45 : 0,
                  bellRandom(styleCfg.holdMarginMin, styleCfg.holdMarginMax)
                )
              : strictNet
              ? 45
              : 25;
            if (typeof strat.holdMarginAdjust === "function") {
              margin += strat.holdMarginAdjust({
                pieceUpper: pUpper,
                holdUpper: holdUpperCtx,
                altUpper,
                strategy: settings.strategy,
                strictNet,
                isHuman,
                stackHeight,
                visibleH,
                combo: bot.combo,
                b2b: bot.b2b,
                piecesPlaced: serial,
                holes,
                bestTspinLv: best.tspinLv || 0,
                altTspinLv: altBest.tspinLv || 0,
                altLinesCleared: altBest.linesCleared || 0
              });
            }
            if (altBest.score > best.score + margin) {
              shouldHold = true;
            }
          }
        }

        if (shouldHold) {
          send(game, ["hold"], isHuman);
          bot.holdUsed = serial;
          bot.moveStreak = 0;
          bot.moveDir = 0;
          bot.status = "hold";
          bot.nextAt = now + stepDelay(1.15);
          return;
        }
      }

      const w = S.board && S.board[0] ? S.board[0].length : 10;
      const dxAbs = Math.abs(best.x - piece.x);
      const canPreMove =
        isHuman &&
        !best.tuck &&
        !best.tspin &&
        dxAbs >= 2 &&
        best.r !== piece.r &&
        best.x >= 1 &&
        best.x <= w - 2 &&
        stackHeight < visibleH - 5 &&
        Math.random() < styleCfg.moveFirstChance;

      let overshootX = null;
      if (
        isHuman &&
        !best.tuck &&
        !best.tspin &&
        !canPreMove &&
        dxAbs >= 2 &&
        best.x >= 1 &&
        best.x <= w - 2 &&
        Math.random() < styleCfg.overshootChance
      ) {
        const dir = best.x > piece.x ? 1 : -1;
        const candidateX = best.x + dir;
        const def = game.fm.GetPieceDefinition(piece.type, best.r, true);
        if (def && def.data) {
          const cells = def.data.map(([cx, cy]) => [cx - def.dx, cy - def.dy]);
          const pyFloor = Math.max(0, Math.floor(piece.y || 0));
          const pyCeil = Math.max(0, Math.ceil(piece.y || 0));
          if (fits(S.board, cells, candidateX, pyFloor) && fits(S.board, cells, candidateX, pyCeil)) {
            overshootX = candidateX;
          }
        }
      }

      bot.plan = {
        r: best.r,
        x: best.x,
        type: piece.type,
        serial,
        preMoves: canPreMove ? 1 : 0,
        overshootX,
        tuck: best.tuck
          ? { entryX: best.tuck.entryX, slideY: best.tuck.slideY, phase: "entry", dropAt: 0 }
          : null,
        tspin: best.tspin
          ? {
              entryX: best.tspin.entryX,
              entryY: best.tspin.entryY,
              slideX: best.tspin.slideX,
              spinY: best.tspin.spinY,
              fromR: best.tspin.fromR,
              rotKey: best.tspin.rotKey,
              tspin: best.tspin.tspin,
              phase: "entry",
              dropAt: 0
            }
          : null,
        preDropPaused: false,
        use180: !isHuman || Math.random() < styleCfg.use180Chance
      };
      bot.status = "playing";

      if (isHuman) {
        // Human reaction/recognition pause before acting on a newly spawned piece.
        const heightFactor = 1 + Math.min(0.35, (stackHeight / visibleH) * 0.35);
        const holdDiscount = bot.holdUsed === serial ? 0.65 : 1;
        let think =
          act * bellRandom(styleCfg.thinkMin, styleCfg.thinkMax) * heightFactor * holdDiscount;
        if (Math.random() < styleCfg.pauseChance) {
          const pauseScale = Math.min(1.4, Math.max(0.35, act / 55));
          think += bellRandom(styleCfg.pauseMin, styleCfg.pauseMax) * pauseScale;
        }
        bot.nextAt = now + Math.max(strictNet ? 34 : 18, think);
      }
      return;
    }

    if (piece.type !== bot.plan.type) {
      bot.plan = null;
      return;
    }

    if (bot.plan.preMoves > 0 && piece.x !== bot.plan.x && piece.r !== bot.plan.r) {
      const dx = bot.plan.x - piece.x;
      const dir = dx > 0 ? 1 : -1;
      const key = dir > 0 ? "moveRight" : "moveLeft";
      const fromX = piece.x;
      send(game, [key], true);
      bot.plan.preMoves--;
      bot.moveStreak = bot.moveDir === dir ? bot.moveStreak + 1 : 1;
      bot.moveDir = dir;
      bot.pending = { kind: "move", at: now, fromX };
      bot.nextAt = now + stepDelay(1.0);
      return;
    }

    const rotateToward = (targetR) => {
      const d = (targetR - piece.r + 4) % 4;
      let keys;
      if (d === 2) {
        const allow180 = S.setoptions && S.setoptions.allow180;
        if (isHuman) {
          keys = [allow180 && bot.plan.use180 ? "rotate180" : "rotateCW"];
        } else {
          keys = allow180 ? ["rotate180"] : ["rotateCW", "rotateCW"];
        }
      } else {
        keys = [d === 1 ? "rotateCW" : "rotateCCW"];
      }
      const fromR = piece.r;
      send(game, keys, isHuman);
      bot.moveStreak = 0;
      bot.pending = { kind: "rotate", at: now, fromR };
      bot.nextAt = now + stepDelay(0.95);
    };

    const moveTowardX = (targetX, mult = 0.9) => {
      const dx = targetX - piece.x;
      const dir = dx > 0 ? 1 : -1;
      const count = Math.min(Math.abs(dx), maxBatch);
      const key = dir > 0 ? "moveRight" : "moveLeft";
      const fromX = piece.x;
      send(game, new Array(count).fill(key), isHuman);
      bot.pending = { kind: "move", at: now, fromX };
      bot.nextAt = now + stepDelay(mult);
    };

    const softDropTowardY = (targetY, stateObj) => {
      const landed = piece.locking > 0 && typeof piece.y === "number" && piece.y >= targetY - 1.25;
      if (typeof piece.y === "number" && piece.y < targetY - 0.08 && !landed) {
        if (stateObj.lastDropY == null || piece.y > stateObj.lastDropY + 0.05) {
          stateObj.lastDropY = piece.y;
          stateObj.dropAt = now;
        } else if (now - stateObj.dropAt >= 1200) {
          releaseSoftDrop();
          bot.plan = null;
          return "abort";
        }
        if (!bot.softDropHeld) {
          game.esm.Push("keydown", { key: "softDrop", subframe: 0.15 });
          bot.softDropHeld = true;
          bot.softDropGame = game;
        }
        return "wait";
      }
      releaseSoftDrop();
      return "ready";
    };

    if (bot.plan.tspin) {
      const ts = bot.plan.tspin;
      if (ts.phase === "entry") {
        if (piece.r !== ts.fromR) {
          rotateToward(ts.fromR);
          return;
        }
        if (piece.x !== ts.entryX) {
          moveTowardX(ts.entryX);
          return;
        }
        ts.phase = "drop";
        ts.dropAt = now;
        ts.lastDropY = null;
      }
      if (ts.phase === "drop") {
        const res = softDropTowardY(ts.entryY, ts);
        if (res !== "ready") return;
        ts.phase = ts.slideX != null && ts.slideX !== ts.entryX ? "slide" : "spin";
      }
      if (ts.phase === "slide") {
        if (piece.x !== ts.slideX) {
          moveTowardX(ts.slideX);
          return;
        }
        if (ts.spinY != null && ts.spinY > ts.entryY) {
          ts.phase = "drop2";
          ts.dropAt = now;
          ts.lastDropY = null;
        } else {
          ts.phase = "spin";
        }
      }
      if (ts.phase === "drop2") {
        const res = softDropTowardY(ts.spinY, ts);
        if (res !== "ready") return;
        ts.phase = "spin";
      }
      if (ts.phase === "spin") {
        if (piece.r !== bot.plan.r) {
          const fromR = piece.r;
          send(game, [ts.rotKey], isHuman);
          bot.moveStreak = 0;
          bot.pending = { kind: "rotate", at: now, fromR };
          bot.nextAt = now + stepDelay(0.95);
          return;
        }
        ts.phase = "done";
      }
    }

    if (piece.r !== bot.plan.r) {
      rotateToward(bot.plan.r);
      return;
    }

    if (bot.plan.tuck) {
      const tuck = bot.plan.tuck;
      if (tuck.phase === "entry") {
        if (piece.x !== tuck.entryX) {
          moveTowardX(tuck.entryX);
          return;
        }
        tuck.phase = "drop";
        tuck.dropAt = now;
        tuck.lastDropY = null;
      }
      if (tuck.phase === "drop") {
        const res = softDropTowardY(tuck.slideY, tuck);
        if (res !== "ready") return;
        tuck.phase = "slide";
      }
    }

    if (bot.plan.overshootX != null) {
      if (piece.x !== bot.plan.overshootX) {
        const dx = bot.plan.overshootX - piece.x;
        const dir = dx > 0 ? 1 : -1;
        const key = dir > 0 ? "moveRight" : "moveLeft";
        const fromX = piece.x;
        send(game, [key], true);
        bot.moveStreak = bot.moveDir === dir ? bot.moveStreak + 1 : 1;
        bot.moveDir = dir;
        bot.pending = { kind: "move", at: now, fromX };
        bot.nextAt = now + stepDelay(bot.moveStreak >= 3 ? styleCfg.arrFactor : 1.0, 11);
        return;
      }
      bot.plan.overshootX = null;
    }

    if (piece.x !== bot.plan.x) {
      const dx = bot.plan.x - piece.x;
      const dir = dx > 0 ? 1 : -1;
      const count = Math.min(Math.abs(dx), maxBatch);
      const key = dir > 0 ? "moveRight" : "moveLeft";
      const keys = new Array(count).fill(key);
      const fromX = piece.x;
      send(game, keys, isHuman);
      bot.pending = { kind: "move", at: now, fromX };
      if (isHuman) {
        bot.moveStreak = bot.moveDir === dir ? bot.moveStreak + 1 : 1;
        bot.moveDir = dir;
        // 1st move: tap/start; 2nd: DAS startup; 3rd+: faster ARR slide.
        const mult =
          bot.moveStreak === 1 ? 1.0 : bot.moveStreak === 2 ? 1.08 : styleCfg.arrFactor;
        bot.nextAt = now + stepDelay(mult, 11);
      } else {
        bot.nextAt = now + act;
      }
      return;
    }

    if (isHuman && !bot.plan.preDropPaused) {
      bot.plan.preDropPaused = true;
      bot.nextAt = now + stepDelay(bellRandom(styleCfg.preDropMin, styleCfg.preDropMax), 12);
      return;
    }

    send(game, ["hardDrop"], isHuman);
    bot.dropped = true;
    bot.droppedAt = now;
    bot.pieces++;
    bot.status = "playing";
    bot.nextAt = now + stepDelay(0.95);
  }

  function loop() {
    try {
      tick();
    } catch (err) {
      bot.lastError = String(err && err.message ? err.message : err);
      bot.status = "error - see console";
      if (!bot._logged) {
        bot._logged = true;
        console.error("[TETR.IO Auto]", err);
      }
    }
    try {
      updatePanelThrottled();
    } catch (err) {
      /* keep loop alive */
    }
    setTimeout(loop, 8);
  }

  /* ------------------------------------------------------------------ */
  /* panel                                                               */
  /* ------------------------------------------------------------------ */

  let host = null;
  let shadow = null;
  let els = null;
  let dragging = null;

  function fmtPps() {
    if (!bot.game || !bot.firstAt) return "0.0";
    const S = bot.game.gsm;
    if (!S || !S.stats) return "0.0";
    const secs = Math.max(0.5, (performance.now() - bot.firstAt) / 1000);
    return (S.stats.piecesplaced / secs).toFixed(1);
  }

  function fmtLpm() {
    if (!bot.game || !bot.firstAt) return "0.0";
    const S = bot.game.gsm;
    if (!S || !S.stats) return "0.0";
    const mins = Math.max(1 / 120, (performance.now() - bot.firstAt) / 60000);
    return (S.stats.lines / mins).toFixed(1);
  }

  function fmtElapsed() {
    if (!bot.firstAt) return "0:00";
    const secs = Math.max(0, Math.floor((performance.now() - bot.firstAt) / 1000));
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  }

  function updatePanelThrottled() {
    const now = performance.now();
    if (now - bot.lastUI < 200) return;
    bot.lastUI = now;
    updatePanel();
  }

  function blockedBy(state) {
    return !!(state && state.controllable === false);
  }

  function updatePanel() {
    if (!els) return;
    const state = TA.getState();
    const dot = els.dot;
    const status = els.status;
    const toggle = els.toggle;

    let text = bot.status;
    if (!state) {
      text = "waiting for TETR.IO";
    } else if (state.controllable === false) {
      text = state.replay ? "replay - not controllable" : "input not controllable";
    } else if (!bot.on) {
      text = state.solo ? "ready - press START" : "online - press START";
    } else if (bot.status === "playing" && state.playing) {
      const modeTag = settings.mode === "human" ? "human " : "";
      text =
        (state.solo ? "running " + modeTag + "- " : "online " + modeTag + "- ") +
        fmtPps() +
        " pps";
    }
    if (bot.lastError) text = "error: " + bot.lastError;

    const isOk = bot.on && bot.status === "playing";
    status.textContent = text;
    status.className = "status" + (isOk ? " ok" : "");
    dot.className =
      "dot" +
      (bot.on && state && state.playing && !blockedBy(state)
        ? " on"
        : bot.on
        ? " armed"
        : "");

    if (blockedBy(state)) {
      els.toggleLabel.textContent = "NO INPUT";
      toggle.disabled = true;
      toggle.classList.remove("on");
      toggle.classList.add("blocked");
    } else {
      toggle.disabled = false;
      toggle.classList.remove("blocked");
      els.toggleLabel.textContent = bot.on ? "STOP" : "START";
      toggle.classList.toggle("on", bot.on);
    }

    if (els.speedVal) {
      const clampedNet = state && state.socket && settings.speedMs < 34;
      els.speedVal.textContent = clampedNet
        ? `${settings.speedMs} ms (34 net)`
        : `${settings.speedMs} ms`;
    }

    if (state) {
      els.pps.textContent = fmtPps();
      els.lpm.textContent = fmtLpm();
      els.pieces.textContent = String(state.pieces);
      els.lines.textContent = String(state.lines);
      els.time.textContent = fmtElapsed();
    } else {
      els.pps.textContent = "0.0";
      els.lpm.textContent = "0.0";
      els.pieces.textContent = "0";
      els.lines.textContent = "0";
      els.time.textContent = "0:00";
    }
  }

  function clampPosition(left, top) {
    const w = host ? host.offsetWidth || 268 : 268;
    const h = host ? host.offsetHeight || 38 : 38;
    const maxX = Math.max(4, window.innerWidth - w - 4);
    const maxY = Math.max(4, window.innerHeight - h - 4);
    return {
      x: Math.round(Math.max(4, Math.min(maxX, left))),
      y: Math.round(Math.max(4, Math.min(maxY, top)))
    };
  }

  function setHostPosition(left, top) {
    if (!host) return;
    const pos = clampPosition(left, top);
    host.style.left = pos.x + "px";
    host.style.top = pos.y + "px";
    host.style.right = "auto";
    host.style.bottom = "auto";
    settings.x = pos.x;
    settings.y = pos.y;
  }

  function setCollapsed(value) {
    settings.collapsed = !!value;
    els.panel.classList.toggle("collapsed", settings.collapsed);
    els.collapse.textContent = settings.collapsed ? "+" : "−";
    applyPosition();
    saveSettings();
  }

  function applyPosition() {
    if (!host) return;
    if (typeof settings.x === "number" && typeof settings.y === "number") {
      setHostPosition(settings.x, settings.y);
    } else {
      host.style.left = "auto";
      host.style.top = "auto";
      host.style.right = "16px";
      host.style.bottom = "16px";
    }
  }

  const SELECT_ARROW =
    "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath fill='none' stroke='%23a1a1aa' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round' d='M1 1l4 4 4-4'/%3E%3C/svg%3E\")";

  const PANEL_CSS = [
    ":host { all: initial; color-scheme: dark; }",
    "* { box-sizing: border-box; }",
    ".panel { width: 268px; background: rgba(18, 18, 20, .96); color: #f4f4f5;",
    "  border: 1px solid #27272b; border-radius: 10px;",
    "  box-shadow: 0 10px 28px rgba(0, 0, 0, .48);",
    "  font: 12px/1.4 'Inter', 'Segoe UI', system-ui, sans-serif;",
    "  overflow: hidden; }",
    ".head { display: flex; align-items: center; gap: 8px; padding: 9px 12px;",
    "  background: #161619; border-bottom: 1px solid #232328;",
    "  cursor: grab; touch-action: none; -webkit-user-select: none; user-select: none; }",
    ".head.dragging { cursor: grabbing; }",
    ".dot { width: 7px; height: 7px; border-radius: 50%; background: #52525b; flex: none; transition: background .15s; }",
    ".dot.armed { background: #eab308; }",
    ".dot.on { background: #22c55e; }",
    ".title { font-weight: 600; letter-spacing: .08em; font-size: 11px; color: #e4e4e7; flex: 1; }",
    ".collapse { all: unset; cursor: pointer; width: 20px; height: 20px; text-align: center;",
    "  line-height: 19px; border-radius: 5px; color: #a1a1aa; font-size: 14px; font-weight: 500;",
    "  transition: background .12s, color .12s; }",
    ".collapse:hover { background: #27272b; color: #f4f4f5; }",
    ".collapse:focus-visible, .toggle:focus-visible, .seg button:focus-visible,",
    "  select:focus-visible, .step:focus-visible, .speedSlider:focus-visible,",
    "  .check input:focus-visible { outline: 2px solid #e4e4e7; outline-offset: 2px; }",
    ".body { padding: 12px; display: grid; gap: 10px;",
    "  -webkit-user-select: none; user-select: none; }",
    ".panel.collapsed { width: auto; min-width: 164px; }",
    ".panel.collapsed .head { border-bottom-color: transparent; }",
    ".panel.collapsed .body { display: none; }",
    ".hero { display: grid; gap: 7px; }",
    ".status { font-size: 11px; color: #a1a1aa; min-height: 15px; white-space: nowrap;",
    "  overflow: hidden; text-overflow: ellipsis; }",
    ".status.ok { color: #4ade80; font-weight: 500; }",
    ".toggle { all: unset; display: flex; align-items: center; justify-content: space-between;",
    "  cursor: pointer; padding: 8px 12px; border-radius: 7px; font-weight: 600; font-size: 12px;",
    "  letter-spacing: .05em; color: #09090b; background: #f4f4f5;",
    "  border: 1px solid #f4f4f5; transition: background .12s, border-color .12s; }",
    ".toggle:hover { background: #ffffff; border-color: #ffffff; }",
    ".toggle:active { background: #e4e4e7; }",
    ".toggle.on { background: #b91c1c; border-color: #b91c1c; color: #ffffff; }",
    ".toggle.on:hover { background: #dc2626; border-color: #dc2626; }",
    ".toggle.blocked, .toggle:disabled { background: #1c1c20; color: #71717a;",
    "  cursor: not-allowed; border-color: #27272b; }",
    ".toggle kbd { font: 500 9.5px/1 'Inter', 'Segoe UI', system-ui, sans-serif; padding: 3px 5px;",
    "  border-radius: 4px; background: rgba(9, 9, 11, .1); color: #3f3f46; letter-spacing: .02em; }",
    ".toggle.on kbd { background: rgba(255, 255, 255, .16); color: #fef2f2; }",
    ".toggle.blocked kbd, .toggle:disabled kbd { background: rgba(255, 255, 255, .06); color: #71717a; }",
    ".divider { height: 1px; background: #232328; }",
    ".grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }",
    ".field { display: grid; gap: 4px; min-width: 0; }",
    ".field.full { grid-column: 1 / -1; }",
    ".lbl { color: #94949e; font-size: 10px; font-weight: 500; letter-spacing: .04em; text-transform: uppercase; }",
    ".seg { display: flex; gap: 2px; padding: 2px; border-radius: 6px;",
    "  background: #18181b; border: 1px solid #27272b; }",
    ".seg button { all: unset; flex: 1; text-align: center; cursor: pointer; padding: 4px 6px;",
    "  border-radius: 4px; color: #a1a1aa; font-size: 11px; font-weight: 500;",
    "  transition: background .12s, color .12s; }",
    ".seg button:hover { color: #f4f4f5; }",
    ".seg button.active { background: #2c2c32; color: #f4f4f5; font-weight: 600; }",
    ".hidden { display: none !important; }",
    "select { appearance: none; -webkit-appearance: none; width: 100%; cursor: pointer;",
    "  padding: 5px 24px 5px 8px; border-radius: 6px;",
    "  background: #1a1a1e " + SELECT_ARROW + " no-repeat right 8px center / 10px 6px;",
    "  border: 1px solid #27272b; color: #f4f4f5;",
    "  font: 11px/1.35 'Inter', 'Segoe UI', system-ui, sans-serif; min-width: 0;",
    "  transition: border-color .12s, background-color .12s; }",
    "select:hover { border-color: #3f3f46; background-color: #202025; }",
    "select option { background: #18181b; color: #f4f4f5; }",
    ".speedZone { display: grid; gap: 7px; }",
    ".speedTop { display: flex; align-items: center; gap: 8px; }",
    ".speedVal { color: #f4f4f5; font-size: 11.5px; font-weight: 600;",
    "  font-variant-numeric: tabular-nums; flex: 1; text-align: right; }",
    ".speedSliderRow { display: flex; align-items: center; gap: 7px; }",
    ".step { all: unset; width: 22px; height: 22px; text-align: center; line-height: 20px;",
    "  border-radius: 5px; cursor: pointer; background: #1a1a1e;",
    "  border: 1px solid #27272b; color: #e4e4e7; font-weight: 600; flex: none;",
    "  transition: background .12s, border-color .12s; }",
    ".step:hover { background: #27272b; border-color: #3f3f46; }",
    ".speedSlider { -webkit-appearance: none; appearance: none; flex: 1; height: 16px;",
    "  background: transparent; cursor: pointer; margin: 0; }",
    ".speedSlider::-webkit-slider-runnable-track { height: 3px; border-radius: 999px; background: #2c2c32; }",
    ".speedSlider::-webkit-slider-thumb { -webkit-appearance: none; appearance: none;",
    "  width: 12px; height: 12px; border-radius: 50%; margin-top: -4.5px;",
    "  background: #e4e4e7; border: 2px solid #121214; transition: transform .1s, background .1s; }",
    ".speedSlider:hover::-webkit-slider-thumb { transform: scale(1.12); background: #ffffff; }",
    ".checkGrid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }",
    ".check { display: flex; align-items: center; justify-content: center; gap: 5px;",
    "  padding: 5px 6px; border-radius: 6px; color: #a1a1aa; font-size: 11px; cursor: pointer;",
    "  background: #18181b; border: 1px solid #27272b;",
    "  transition: background .12s, border-color .12s, color .12s; }",
    ".check:hover { border-color: #3f3f46; color: #f4f4f5; }",
    ".check:has(:checked) { background: #27272c; border-color: #52525b; color: #f4f4f5; font-weight: 500; }",
    ".check input { accent-color: #f4f4f5; margin: 0; cursor: pointer; }",
    ".stats { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; padding-top: 9px;",
    "  border-top: 1px solid #232328; text-align: center; }",
    ".stat { display: grid; gap: 1px; font-variant-numeric: tabular-nums; }",
    ".stat b { color: #f4f4f5; font-weight: 600; font-size: 11.5px; line-height: 1.2; }",
    ".stat span { color: #94949e; font-size: 9px; text-transform: uppercase; letter-spacing: .05em; }",
    ".note { color: #94949e; font-size: 9.5px; line-height: 1.35; text-align: center; }",
    "@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition: none !important; } }"
  ].join("\n");

  const PANEL_HTML = [
    '<div class="head">',
    '  <span class="dot"></span>',
    '  <span class="title">TETR.IO AUTO</span>',
    '  <button type="button" class="collapse" title="Collapse / Expand" aria-label="Collapse panel">−</button>',
    "</div>",
    '<div class="body">',
    '  <div class="hero">',
    '    <div class="status">waiting for TETR.IO</div>',
    '    <button type="button" class="toggle"><span class="toggleLabel">START</span><kbd>Alt+B</kbd></button>',
    "  </div>",
    '  <div class="divider"></div>',
    '  <div class="grid2">',
    '    <div class="field">',
    '      <span class="lbl">Mode</span>',
    '      <div class="seg">',
    '        <button type="button" class="modeBtn" data-mode="bot">Bot</button>',
    '        <button type="button" class="modeBtn" data-mode="human">Human</button>',
    "      </div>",
    "    </div>",
    '    <div class="field">',
    '      <span class="lbl">Strategy</span>',
    '      <select class="strategy"></select>',
    "    </div>",
    '    <div class="field full humanRow">',
    '      <span class="lbl">Human Style</span>',
    '      <select class="humanStyle"></select>',
    "    </div>",
    "  </div>",
    '  <div class="divider"></div>',
    '  <div class="speedZone">',
    '    <div class="speedTop">',
    '      <span class="lbl">Speed</span>',
    '      <span class="speedVal">28 ms</span>',
    "    </div>",
    '    <div class="speedSliderRow">',
    '      <button type="button" class="step" data-delta="-1" title="Slower">−</button>',
    `      <input type="range" class="speedSlider" min="0" max="${SLIDER_MAX}" step="1" />`,
    '      <button type="button" class="step" data-delta="1" title="Faster">+</button>',
    "    </div>",
    "  </div>",
    '  <div class="checkGrid">',
    '    <label class="check"><input type="checkbox" class="lookahead" /> 2-ply</label>',
    '    <label class="check"><input type="checkbox" class="tucks" /> Tucks</label>',
    '    <label class="check"><input type="checkbox" class="retry" /> Retry</label>',
    "  </div>",
    '  <div class="stats">',
    '    <div class="stat"><b class="pps">0.0</b><span>pps</span></div>',
    '    <div class="stat"><b class="lpm">0.0</b><span>lpm</span></div>',
    '    <div class="stat"><b class="pieces">0</b><span>pcs</span></div>',
    '    <div class="stat"><b class="lines">0</b><span>lns</span></div>',
    '    <div class="stat"><b class="time">0:00</b><span>time</span></div>',
    "  </div>",
    '  <div class="note">Alt+M mode · Alt+[/] speed · net &ge;34 ms</div>',
    "</div>"
  ].join("\n");

  function syncSpeedControls() {
    if (!els) return;
    settings.speedMs = clampActMs(settings.speedMs);
    els.speedSlider.value = String(msToSlider(settings.speedMs));
    updatePanel();
  }

  function syncAllControls() {
    if (!els) return;
    for (const btn of els.modeBtns) {
      btn.classList.toggle("active", btn.dataset.mode === settings.mode);
    }
    els.humanRow.classList.toggle("hidden", settings.mode !== "human");
    els.humanStyle.value = settings.humanStyle;
    els.strategy.value = settings.strategy;
    els.lookahead.checked = !!settings.lookahead;
    els.tucks.checked = !!settings.tucks;
    els.retry.checked = !!settings.autoRetry;
    syncSpeedControls();
  }

  function adjustSpeedStep(direction) {
    // direction: -1 = slower, +1 = faster
    settings.speedMs = clampActMs(settings.speedMs - direction);
    saveSettings();
    syncSpeedControls();
  }

  function buildPanel() {
    if (host) return;
    host = document.createElement("div");
    host.id = "tetrio-auto-host";
    host.style.cssText =
      "position:fixed;z-index:2147483000;right:16px;bottom:16px;left:auto;top:auto;";
    document.body.appendChild(host);
    shadow = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = PANEL_CSS;
    shadow.appendChild(style);

    const panel = document.createElement("div");
    panel.className = "panel";
    if (settings.collapsed) panel.classList.add("collapsed");
    panel.innerHTML = PANEL_HTML;
    shadow.appendChild(panel);

    els = {
      panel,
      dot: shadow.querySelector(".dot"),
      status: shadow.querySelector(".status"),
      toggle: shadow.querySelector(".toggle"),
      toggleLabel: shadow.querySelector(".toggleLabel"),
      modeBtns: Array.from(shadow.querySelectorAll(".modeBtn")),
      humanRow: shadow.querySelector(".humanRow"),
      humanStyle: shadow.querySelector(".humanStyle"),
      strategy: shadow.querySelector(".strategy"),
      speedVal: shadow.querySelector(".speedVal"),
      speedSlider: shadow.querySelector(".speedSlider"),
      stepBtns: Array.from(shadow.querySelectorAll(".step")),
      lookahead: shadow.querySelector(".lookahead"),
      tucks: shadow.querySelector(".tucks"),
      retry: shadow.querySelector(".retry"),
      collapse: shadow.querySelector(".collapse"),
      pps: shadow.querySelector(".pps"),
      lpm: shadow.querySelector(".lpm"),
      time: shadow.querySelector(".time"),
      pieces: shadow.querySelector(".pieces"),
      lines: shadow.querySelector(".lines")
    };

    for (const key of Object.keys(HUMAN_STYLES)) {
      const option = document.createElement("option");
      option.value = key;
      option.textContent = HUMAN_STYLES[key].label;
      els.humanStyle.appendChild(option);
    }

    for (const key of Object.keys(STRATEGIES)) {
      const option = document.createElement("option");
      option.value = key;
      option.textContent = STRATEGIES[key].label;
      els.strategy.appendChild(option);
    }

    syncAllControls();
    els.collapse.textContent = settings.collapsed ? "+" : "−";

    els.toggle.addEventListener("click", () => {
      if (bot.on) stopBot();
      else startBot();
      els.toggle.blur();
    });

    for (const btn of els.modeBtns) {
      btn.addEventListener("click", () => {
        settings.mode = btn.dataset.mode === "human" ? "human" : "bot";
        saveSettings();
        syncAllControls();
        btn.blur();
      });
    }

    els.humanStyle.addEventListener("change", () => {
      if (HUMAN_STYLES[els.humanStyle.value]) {
        settings.humanStyle = els.humanStyle.value;
        saveSettings();
      }
      els.humanStyle.blur();
    });

    els.strategy.addEventListener("change", () => {
      if (STRATEGIES[els.strategy.value]) {
        settings.strategy = els.strategy.value;
        saveSettings();
      }
      els.strategy.blur();
    });

    els.speedSlider.addEventListener("input", () => {
      settings.speedMs = sliderToMs(Number(els.speedSlider.value));
      updatePanel();
    });

    els.speedSlider.addEventListener("change", () => {
      saveSettings();
      els.speedSlider.blur();
    });

    for (const btn of els.stepBtns) {
      btn.addEventListener("click", () => {
        adjustSpeedStep(Number(btn.dataset.delta) || 0);
        btn.blur();
      });
    }

    els.lookahead.addEventListener("change", () => {
      settings.lookahead = els.lookahead.checked;
      saveSettings();
      els.lookahead.blur();
    });

    els.tucks.addEventListener("change", () => {
      settings.tucks = els.tucks.checked;
      saveSettings();
      els.tucks.blur();
    });

    els.retry.addEventListener("change", () => {
      settings.autoRetry = els.retry.checked;
      saveSettings();
      els.retry.blur();
    });

    els.collapse.addEventListener("click", (e) => {
      e.stopPropagation();
      setCollapsed(!settings.collapsed);
      els.collapse.blur();
    });

    // Stop the game's document-level key listener from seeing keys used
    // while interacting with the panel.
    ["keydown", "keyup", "keypress"].forEach((type) => {
      host.addEventListener(type, (e) => e.stopPropagation(), true);
    });

    const head = shadow.querySelector(".head");
    const DRAG_THRESHOLD = 3;

    function stopDrag(pointerId) {
      if (!dragging) return;
      const moved = dragging.moved;
      const id = pointerId !== undefined ? pointerId : dragging.pointerId;
      dragging = null;
      head.classList.remove("dragging");
      if (id !== undefined) {
        try {
          if (head.hasPointerCapture && head.hasPointerCapture(id)) {
            head.releasePointerCapture(id);
          }
        } catch (err) {
          /* ignore */
        }
      }
      if (moved) saveSettings();
    }

    head.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest("button, input, select, a")) return;
      const rect = host.getBoundingClientRect();
      dragging = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        dx: e.clientX - rect.left,
        dy: e.clientY - rect.top,
        moved: false
      };
      try {
        head.setPointerCapture(e.pointerId);
      } catch (err) {
        /* ignore */
      }
      e.preventDefault();
    });
    head.addEventListener("pointermove", (e) => {
      if (!dragging || e.pointerId !== dragging.pointerId) return;
      if (e.pointerType === "mouse" && (e.buttons & 1) === 0) {
        stopDrag(e.pointerId);
        return;
      }
      if (!dragging.moved) {
        const dist = Math.hypot(e.clientX - dragging.startX, e.clientY - dragging.startY);
        if (dist < DRAG_THRESHOLD) return;
        dragging.moved = true;
        head.classList.add("dragging");
      }
      setHostPosition(e.clientX - dragging.dx, e.clientY - dragging.dy);
    });
    head.addEventListener("pointerup", (e) => {
      if (dragging && e.pointerId === dragging.pointerId) stopDrag(e.pointerId);
    });
    head.addEventListener("pointercancel", (e) => {
      if (dragging && e.pointerId === dragging.pointerId) stopDrag(e.pointerId);
    });
    head.addEventListener("lostpointercapture", (e) => {
      if (dragging && e.pointerId === dragging.pointerId) stopDrag(e.pointerId);
    });
    window.addEventListener("blur", () => stopDrag());
    window.addEventListener(
      "pointerup",
      (e) => {
        if (dragging && e.pointerId === dragging.pointerId) stopDrag(e.pointerId);
      },
      true
    );

    // Hotkeys (Alt+B toggle, Alt+M mode, Alt+[/] speed) without leaking into the game.
    window.addEventListener(
      "keydown",
      (e) => {
        if (!e.altKey || e.repeat) return;
        if (e.code === "KeyB") {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (bot.on) stopBot();
          else startBot();
        } else if (e.code === "KeyM") {
          e.preventDefault();
          e.stopImmediatePropagation();
          settings.mode = settings.mode === "human" ? "bot" : "human";
          saveSettings();
          syncAllControls();
        } else if (e.code === "BracketLeft" || e.code === "BracketRight") {
          e.preventDefault();
          e.stopImmediatePropagation();
          const dir = e.code === "BracketRight" ? 1 : -1;
          adjustSpeedStep(dir * 2);
        }
      },
      true
    );

    window.addEventListener("resize", applyPosition);
    applyPosition();
    updatePanel();
  }

  function startBot() {
    const state = TA.getState();
    if (state && state.controllable === false) {
      bot.on = false;
      bot.status = state.replay ? "replay - not controllable" : "input not controllable";
      updatePanel();
      return;
    }
    bot.on = true;
    bot.firstAt = 0;
    bot.pieces = 0;
    bot.serial = -1;
    bot.lastError = null;
    bot._logged = false;
    resetPieceState();
    bot.status = state ? "ready" : "waiting for a game";
    updatePanel();
  }

  function stopBot() {
    bot.on = false;
    bot.status = "stopped";
    resetPieceState();
    updatePanel();
  }

  window.__TA_BOT = {
    bot,
    start: startBot,
    stop: stopBot,
    get settings() {
      return settings;
    },
    _internal: {
      evalBoard,
      placements,
      choosePlacement,
      boardMetrics
    }
  };

  if (document.body) buildPanel();
  else document.addEventListener("DOMContentLoaded", buildPanel, { once: true });

  loop();
})();