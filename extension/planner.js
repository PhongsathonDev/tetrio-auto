/*
 * TETR.IO Auto - board evaluation, SRS kicks, T-Spin & placement search
 *
 * Loaded after config.js in the page's MAIN world.
 * Attaches search and evaluation functions onto window.__TA_CORE.planner.
 */
(() => {
  "use strict";
  const core = window.__TA_CORE;
  if (!core || core.planner) return;

  const { DEFAULT_STRATEGY, getStrategy, WT } = core;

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
    const pendingGarbage =
      extra && typeof extra.pendingGarbage === "number" ? Math.max(0, extra.pendingGarbage) : 0;
    const h = board.length;
    const w = board[0].length;
    const b = board.map((row) =>
      row.map((v) => (v == null || v === 0 ? 0 : v === "#" || v === 2 || v === "solid" ? 2 : 1))
    );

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
        if (b[r][c] !== 1) {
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
    const holeScale =
      strategy === "b2bcombo" ? (prevHoles === 0 ? 5.5 : ws.holes || 1) : ws.holes || 1;
    const wellScale =
      (strategy === "b2bcombo" || strategy === "quickplay") && holes > 0
        ? (ws.wells || 1) * 0.35
        : ws.wells || 1;
    let score =
      WT.landing * (ws.landing || 1) * landingHeight +
      WT.eroded * (ws.eroded || 1) * eroded +
      WT.rowTrans * (ws.rowTrans || 1) * rowTrans +
      WT.colTrans * (ws.colTrans || 1) * colTrans +
      WT.holes * holeScale * holes +
      WT.wells * wellScale * wells;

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
        prevStackHeight,
        pendingGarbage
      });
    }

    if (pendingGarbage > 0) {
      const isB2bClear = linesCleared === 4 || (tspin > 0 && linesCleared > 0);
      const inRealDanger = prevStackHeight >= 14;
      if (linesCleared > 0) {
        // Clearing any line delays garbage flush in TETR.IO and cancels 1:1 with attack.
        // When B2B is active and stack is still safe (<14), don't bait B2B-breaking Singles.
        if (b2b === 0 || isB2bClear || inRealDanger) {
          const stackPressure = prevStackHeight >= 12 ? 3.5 : 2.2;
          score += Math.min(pendingGarbage, 8) * stackPressure;
        }
        const estAtk =
          (tspin === 2
            ? linesCleared === 3
              ? 6
              : linesCleared === 2
              ? 4
              : 2
            : linesCleared === 4
            ? 4
            : Math.max(0, linesCleared - 1)) +
          (b2b > 0 && (linesCleared === 4 || tspin > 0) ? 1 : 0) +
          (combo >= 2 ? Math.min(4, Math.floor(combo / 2)) : 0);
        const cancelled = Math.min(pendingGarbage, estAtk);
        score += cancelled * 4.5;
        // Cash out Surge immediately to cancel heavy incoming spikes when threatened.
        if (
          pendingGarbage >= 6 &&
          b2b >= 4 &&
          linesCleared < 4 &&
          tspin === 0 &&
          (prevStackHeight >= 12 || pendingGarbage >= 8)
        ) {
          score += 30 + Math.min(6, b2b) * 4;
        }
      } else if (pendingGarbage >= 3) {
        const effHeight = maxHeight + Math.min(8, pendingGarbage);
        if (effHeight >= 18) {
          score -= Math.min(60, (effHeight - 17) * 11 + Math.min(8, pendingGarbage) * 2.5);
        }
      }
    }

    return { score, holes, linesCleared, tspin, nextBoard: a };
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

  function getSrsKicks(fromR, toR) {
    const d = (toR - fromR + 4) % 4;
    if (d === 1) return SRS_CW_KICKS[fromR];
    if (d === 3) {
      const cw = SRS_CW_KICKS[toR];
      return cw.map(([dx, dy]) => [-dx, -dy]);
    }
    return [[0, 0]];
  }

  function getPieceKicks(type, fromR, toR) {
    const upper = String(type).toUpperCase();
    if (upper === "O") return [[0, 0]];
    const fr = ((fromR % 4) + 4) % 4;
    const tr = ((toR % 4) + 4) % 4;
    const d = (tr - fr + 4) % 4;
    if (d === 2) return KICKS_180[fr];
    if (upper === "I") return I_SRS_PLUS_KICKS[`${fr}->${tr}`] || [[0, 0]];
    return getSrsKicks(fr, tr);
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
    const pendingGarbage =
      stateCtx && typeof stateCtx.pendingGarbage === "number" ? stateCtx.pendingGarbage : 0;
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
            prevStackHeight: prevM.stackHeight,
            pendingGarbage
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
    } else if (
      enableTSpin &&
      (strategy === "b2bcombo" || strategy === "quickplay") &&
      prevM.holes > 0 &&
      pieceType !== "O" &&
      pieceType !== "I"
    ) {
      for (let targetR = 0; targetR < 4; targetR++) {
        const target = rotCache[targetR];
        if (!target) continue;
        for (const dir of [1, -1]) {
          const prevR = (targetR - dir + 4) % 4;
          const prev = rotCache[prevR];
          if (!prev) continue;
          const kicks = getSrsKicks(prevR, targetR);
          const rotKey = dir === 1 ? "rotateCW" : "rotateCCW";
          const testAllMini = (sx, slideY, ex, ey, slideX) => {
            if (ey <= -prev.minOy) return;
            for (let k = 0; k < kicks.length; k++) {
              const [kx, ky] = kicks[k];
              const tx = ex + kx;
              const ty = ey + ky;
              if (!fits(board, target.cells, tx, ty)) continue;
              if (
                !fits(board, target.cells, tx, ty + 1) &&
                !fits(board, target.cells, tx - 1, ty) &&
                !fits(board, target.cells, tx + 1, ty) &&
                !fits(board, target.cells, tx, ty - 1)
              ) {
                record(targetR, tx, ty, target.cells, null, {
                  entryX: sx,
                  entryY: slideY,
                  slideX,
                  spinY: ey,
                  fromR: prevR,
                  rotKey,
                  tspin: 1
                });
              }
              break;
            }
          };
          for (const [sx, dropY] of prev.dropYs.entries()) {
            testAllMini(sx, dropY, sx, dropY, null);
            if (dropY <= -prev.minOy) continue;
            for (const sDir of [-1, 1]) {
              const cx = sx + sDir;
              if (!fits(board, prev.cells, cx, dropY)) continue;
              let cy = dropY;
              while (fits(board, prev.cells, cx, cy + 1) && cy - dropY < 4) cy++;
              if (cy - dropY >= 4) continue;
              testAllMini(sx, dropY, cx, cy, cx);
            }
          }
        }
      }
    }

    return Array.from(byCells.values());
  }

  function dropBy(board, cells, x, startY, maxDrop) {
    let y = startY;
    let dropped = 0;
    while (dropped < maxDrop && fits(board, cells, x, y + 1)) {
      y++;
      dropped++;
    }
    return y;
  }

  function findReachablePlacements(
    game,
    board,
    type,
    strategy = DEFAULT_STRATEGY,
    stateCtx = null,
    gctx = null
  ) {
    if (
      !board ||
      !board.length ||
      !board[0] ||
      !game.fm ||
      typeof game.fm.GetPieceDefinition !== "function" ||
      !gctx
    ) {
      return [];
    }
    const h = board.length;
    const w = board[0].length;
    const byCells = new Map();
    const baseCombo = stateCtx && typeof stateCtx.combo === "number" ? stateCtx.combo : 0;
    const baseB2b = stateCtx && typeof stateCtx.b2b === "number" ? stateCtx.b2b : 0;
    const pieceType = String(type).toUpperCase();
    const piecesPlaced =
      stateCtx && typeof stateCtx.piecesPlaced === "number" ? stateCtx.piecesPlaced : -1;
    const holdUpper = stateCtx && stateCtx.holdUpper ? stateCtx.holdUpper : "";
    const pendingGarbage =
      stateCtx && typeof stateCtx.pendingGarbage === "number" ? stateCtx.pendingGarbage : 0;
    const prevM =
      stateCtx && typeof stateCtx.prevHoles === "number"
        ? { holes: stateCtx.prevHoles, stackHeight: stateCtx.prevStackHeight }
        : boardMetrics(board);
    const isT = pieceType === "T";

    const cellsRot = new Array(4);
    const tCenters = new Array(4);
    for (let r = 0; r < 4; r++) {
      const def = game.fm.GetPieceDefinition(type, r, true);
      if (!def || !def.data) return [];
      cellsRot[r] = def.data.map(([cx, cy]) => [cx - def.dx, cy - def.dy]);
      tCenters[r] = isT ? findTCenter(cellsRot[r]) : null;
    }

    const curR = ((gctx.curR % 4) + 4) % 4;
    if (!fits(board, cellsRot[curR], gctx.curX, gctx.curY)) return [];

    const fallStep = Math.max(0, gctx.fallPerStep || 0);
    const startY =
      fallStep >= h ? dropBy(board, cellsRot[curR], gctx.curX, gctx.curY, h) : gctx.curY;

    const X_OFF = 2;
    const X_SPAN = w + 4;
    const R_SPAN = 8;
    const visited = new Uint8Array(X_SPAN * h * R_SPAN);
    const stateIdx = (x, y, r, lastRot = false) => {
      const xi = x + X_OFF;
      if (xi < 0 || xi >= X_SPAN || y < 0 || y >= h) return -1;
      return ((y * X_SPAN + xi) * 4 + (r & 3)) * 2 + (lastRot ? 1 : 0);
    };

    const trailingMoveRun = (p) => {
      let run = 0;
      let dirKey = "";
      for (let i = p.length - 1; i >= 0; i--) {
        const k = p[i];
        if (k !== "moveLeft" && k !== "moveRight") break;
        if (!dirKey) dirKey = k;
        else if (k !== dirKey) break;
        run++;
      }
      return run;
    };

    const record = (r, x, y, tspinLv, path, rotCount, reversals) => {
      const cells = cellsRot[r];
      const cellKey = cells
        .map(([cx, cy]) => `${x + cx},${y + cy}`)
        .sort()
        .join(";");
      const key = tspinLv ? `${cellKey}|ts${tspinLv}` : cellKey;
      const prev = byCells.get(key);
      const steps = path.length;
      const trailRun = trailingMoveRun(path);
      const betterPath =
        !prev ||
        steps < prev.steps ||
        (steps === prev.steps &&
          (rotCount < prev.rotCount || (rotCount === prev.rotCount && trailRun > prev.trailRun)));
      if (betterPath) {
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
            prevStackHeight: prevM.stackHeight,
            pendingGarbage
          });
        const extraRotPen = tspinLv >= 2 ? Math.max(0, rotCount - 2) * 3.5 : Math.max(0, rotCount - 1) * 1.1;
        const bfsPenalty = extraRotPen + reversals * 2.5 + steps * 0.18;
        const rawScore = prev ? prev.rawScore : res.score;
        const adjScore = rawScore - bfsPenalty;
        byCells.set(key, {
          r,
          x,
          y,
          steps,
          rotCount,
          trailRun,
          tuck: null,
          tspin: null,
          tspinLv,
          holes: res.holes,
          linesCleared: res.linesCleared,
          rawScore,
          score1: adjScore,
          score: adjScore,
          nextBoard: res.nextBoard,
          path: path.slice()
        });
      }
    };

    const queue = [];
    const sIdx = stateIdx(gctx.curX, startY, curR);
    if (sIdx >= 0) {
      visited[sIdx] = 1;
      queue.push({
        x: gctx.curX,
        y: startY,
        r: curR,
        floorSteps: 0,
        lowestY: startY,
        lastRot: false,
        prevWasRot: false,
        lastRotDir: 0,
        lastKicked: false,
        lastMoveDir: 0,
        rotSinceMove: false,
        reversals: 0,
        rotCount: 0,
        lastTest5_90: false,
        path: []
      });
    }

    const maxFloorSteps = gctx.maxFloorSteps != null ? gctx.maxFloorSteps : 12;
    const maxPathLen = gctx.maxPathLen != null ? gctx.maxPathLen : 18;
    const maxRots = gctx.maxRots != null ? gctx.maxRots : 3;
    const allowFloorTSpin = gctx.allowFloorTSpin !== false;
    const rots =
      pieceType === "O"
        ? []
        : gctx.allow180
        ? [
            [1, "rotateCW", true],
            [3, "rotateCCW", true],
            [2, "rotate180", false]
          ]
        : [
            [1, "rotateCW", true],
            [3, "rotateCCW", true]
          ];

    let qHead = 0;
    while (qHead < queue.length) {
      const cur = queue[qHead++];
      const curCells = cellsRot[cur.r];
      const ly = dropBy(board, curCells, cur.x, cur.y, h);
      let tspinLv = 0;
      if (allowFloorTSpin && cur.lastRot && ly === cur.y) {
        if (isT && tCenters[cur.r]) {
          tspinLv = checkTSpin(board, tCenters[cur.r], cur.x, ly, cur.lastTest5_90);
          if (tspinLv === 1 && (cur.rotCount > 2 || cur.path.length > 4)) tspinLv = 0;
        } else if (!isT && pieceType !== "O" && cur.rotCount <= 2 && cur.path.length <= 4) {
          if (
            !fits(board, curCells, cur.x - 1, ly) &&
            !fits(board, curCells, cur.x + 1, ly) &&
            !fits(board, curCells, cur.x, ly - 1)
          ) {
            tspinLv = 1;
          }
        }
      }
      record(cur.r, cur.x, ly, tspinLv, cur.path, cur.rotCount, cur.reversals);

      if (cur.path.length >= maxPathLen) continue;
      const onFloorNow = !fits(board, curCells, cur.x, cur.y + 1);
      if (onFloorNow && cur.floorSteps >= maxFloorSteps) continue;

      if (cur.rotCount < maxRots) {
        for (let i = 0; i < rots.length; i++) {
          const dr = rots[i][0];
          const stepKey = rots[i][1];
          const is90 = rots[i][2];
          const nr = (cur.r + dr) & 3;
          const nCells = cellsRot[nr];
          const kicks = getPieceKicks(type, cur.r, nr);
          let rx = 0;
          let ry = 0;
          let kickIdx = -1;
          for (let k = 0; k < kicks.length; k++) {
            const tx = cur.x + kicks[k][0];
            const ty = cur.y + kicks[k][1];
            if (fits(board, nCells, tx, ty)) {
              rx = tx;
              ry = ty;
              kickIdx = k;
              break;
            }
          }
          if (kickIdx < 0) continue;
          const didKick = kicks[kickIdx][0] !== 0 || kicks[kickIdx][1] !== 0;
          if (cur.prevWasRot && !cur.lastKicked && !didKick) {
            if ((cur.lastRotDir + dr) % 4 === 0) continue;
            if (dr === 2 || cur.lastRotDir === 2) continue;
            if (gctx.allow180 && cur.lastRotDir === dr) continue;
          }
          const ny = dropBy(board, nCells, rx, ry, fallStep);
          const didLastRot = ny === ry;
          const idx = stateIdx(rx, ny, nr, didLastRot);
          if (idx < 0 || visited[idx]) continue;
          const nextLowest = Math.max(cur.lowestY, ny);
          const onFloorNext = !fits(board, nCells, rx, ny + 1);
          const nextFloorSteps =
            ny > cur.lowestY
              ? 0
              : onFloorNow || onFloorNext
              ? cur.floorSteps + 1
              : cur.floorSteps;
          if (onFloorNext && nextFloorSteps > maxFloorSteps) continue;
          visited[idx] = 1;
          const nextPath = cur.path.slice();
          nextPath.push(stepKey);
          queue.push({
            x: rx,
            y: ny,
            r: nr,
            floorSteps: nextFloorSteps,
            lowestY: nextLowest,
            lastRot: ny === ry,
            prevWasRot: true,
            lastRotDir: dr,
            lastKicked: didKick,
            lastMoveDir: cur.lastMoveDir,
            rotSinceMove: true,
            reversals: cur.reversals,
            rotCount: cur.rotCount + 1,
            lastTest5_90: is90 && kickIdx === 4,
            path: nextPath
          });
        }
      }

      const moves = [
        [-1, "moveLeft"],
        [1, "moveRight"]
      ];
      for (let i = 0; i < moves.length; i++) {
        const dx = moves[i][0];
        const stepKey = moves[i][1];
        const isReversal = cur.lastMoveDir !== 0 && dx === -cur.lastMoveDir;
        if (isReversal && cur.reversals >= 1) continue;
        const nx = cur.x + dx;
        // Skip open-sky direction reversals even after a rotation; reversals only help on-floor or under overhangs.
        if (
          isReversal &&
          !onFloorNow &&
          fits(board, curCells, nx, Math.max(0, cur.y - fallStep))
        ) {
          continue;
        }
        if (!fits(board, curCells, nx, cur.y)) continue;
        const ny = dropBy(board, curCells, nx, cur.y, fallStep);
        const idx = stateIdx(nx, ny, cur.r, false);
        if (idx < 0 || visited[idx]) continue;
        const nextLowest = Math.max(cur.lowestY, ny);
        const onFloorNext = !fits(board, curCells, nx, ny + 1);
        const nextFloorSteps =
          ny > cur.lowestY
            ? 0
            : onFloorNow || onFloorNext
            ? cur.floorSteps + 1
            : cur.floorSteps;
        if (onFloorNext && nextFloorSteps > maxFloorSteps) continue;
        visited[idx] = 1;
        const nextPath = cur.path.slice();
        nextPath.push(stepKey);
        queue.push({
          x: nx,
          y: ny,
          r: cur.r,
          floorSteps: nextFloorSteps,
          lowestY: nextLowest,
          lastRot: false,
          prevWasRot: false,
          lastRotDir: 0,
          lastKicked: false,
          lastMoveDir: dx,
          rotSinceMove: false,
          reversals: cur.reversals + (isReversal ? 1 : 0),
          rotCount: cur.rotCount,
          lastTest5_90: false,
          path: nextPath
        });
      }
    }

    return Array.from(byCells.values());
  }

  function best1PlyScore(game, board, type, strategy, stateCtx = null, highGFall = null) {
    const strat = getStrategy(strategy);
    const typeU = String(type).toUpperCase();
    const canLookTSpin =
      !!strat.allowTSpin &&
      (!stateCtx || stateCtx.allowTSpin !== false) &&
      (typeU === "T" ||
        ((strategy === "b2bcombo" || strategy === "quickplay") &&
          typeU !== "O" &&
          typeU !== "I" &&
          boardMetrics(board).holes > 0));
    const nextPiecesPlaced =
      stateCtx && typeof stateCtx.piecesPlaced === "number" && stateCtx.piecesPlaced >= 0
        ? stateCtx.piecesPlaced + 1
        : -1;
    const ctx = {
      combo: stateCtx && typeof stateCtx.combo === "number" ? stateCtx.combo : 0,
      b2b: stateCtx && typeof stateCtx.b2b === "number" ? stateCtx.b2b : 0,
      allowTSpin: canLookTSpin,
      piecesPlaced: nextPiecesPlaced,
      holdUpper: stateCtx && stateCtx.holdUpper ? stateCtx.holdUpper : ""
    };
    let all;
    if (highGFall) {
      const def =
        game.fm && typeof game.fm.GetPieceDefinition === "function"
          ? game.fm.GetPieceDefinition(type, 0, true)
          : null;
      const cells0 = def && def.data ? def.data.map(([cx, cy]) => [cx - def.dx, cy - def.dy]) : null;
      const baseSpawnY = Math.max(0, board.length - 22);
      const spawnY =
        cells0 && fits(board, cells0, 4, baseSpawnY)
          ? baseSpawnY
          : Math.max(0, baseSpawnY - 1);
      all = findReachablePlacements(game, board, type, strategy, ctx, {
        curX: 4,
        curY: spawnY,
        curR: 0,
        fallPerStep: highGFall.fallPerStep,
        allow180: highGFall.allow180,
        maxFloorSteps: 10,
        maxPathLen: 16,
        allowFloorTSpin: canLookTSpin
      });
    } else {
      all = placements(game, board, type, 0, strategy, false, ctx);
    }
    if (!all.length) return -999;
    let best = -Infinity;
    for (let i = 0; i < all.length; i++) {
      if (all[i].score1 > best) best = all[i].score1;
    }
    return best;
  }

  function eval2PlyOr3Ply(
    game,
    board,
    p2,
    p3,
    strategy,
    stateCtx,
    highGFall,
    beam2,
    p4 = null,
    beam3 = 0
  ) {
    if (beam2 <= 0 || highGFall || !p3) {
      return best1PlyScore(game, board, p2, strategy, stateCtx, highGFall);
    }
    const strat = getStrategy(strategy);
    const p2U = String(p2).toUpperCase();
    const canLookTSpin =
      !!strat.allowTSpin &&
      (!stateCtx || stateCtx.allowTSpin !== false) &&
      (p2U === "T" ||
        ((strategy === "b2bcombo" || strategy === "quickplay") &&
          p2U !== "O" &&
          p2U !== "I" &&
          boardMetrics(board).holes > 0));
    const nextPiecesPlaced =
      stateCtx && typeof stateCtx.piecesPlaced === "number" && stateCtx.piecesPlaced >= 0
        ? stateCtx.piecesPlaced + 1
        : -1;
    const baseCombo = stateCtx && typeof stateCtx.combo === "number" ? stateCtx.combo : 0;
    const baseB2b = stateCtx && typeof stateCtx.b2b === "number" ? stateCtx.b2b : 0;
    const holdUpper = stateCtx && stateCtx.holdUpper ? stateCtx.holdUpper : "";
    const cands = placements(game, board, p2, 0, strategy, false, {
      combo: baseCombo,
      b2b: baseB2b,
      allowTSpin: canLookTSpin,
      piecesPlaced: nextPiecesPlaced,
      holdUpper
    });
    if (!cands.length) return -999;
    cands.sort((a, b) => b.score1 - a.score1);
    const lim = Math.min(beam2, cands.length);
    let best = -Infinity;
    for (let i = 0; i < lim; i++) {
      const c2 = cands[i];
      const lc2 = c2.linesCleared || 0;
      const nc2 = lc2 > 0 ? baseCombo + 1 : 0;
      const nb2 =
        lc2 > 0 ? (lc2 === 4 || c2.tspinLv > 0 ? baseB2b + 1 : 0) : baseB2b;
      const s3Ctx = {
        combo: nc2,
        b2b: nb2,
        allowTSpin: stateCtx ? stateCtx.allowTSpin : undefined,
        piecesPlaced: nextPiecesPlaced,
        holdUpper
      };
      const s3 =
        beam3 > 0 && p4
          ? eval2PlyOr3Ply(game, c2.nextBoard, p3, p4, strategy, s3Ctx, null, beam3, null, 0)
          : best1PlyScore(game, c2.nextBoard, p3, strategy, s3Ctx, null);
      const combined = 0.7 * c2.score1 + 0.3 * s3;
      if (combined > best) best = combined;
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
    const gravityCtx = stateCtx && stateCtx.gravityCtx ? stateCtx.gravityCtx : null;
    const gravity = stateCtx && typeof stateCtx.gravity === "number" ? stateCtx.gravity : 0;
    const all = gravityCtx
      ? findReachablePlacements(game, board, type, strategy, stateCtx, gravityCtx)
      : placements(game, board, type, preferredR, strategy, allowTucks, stateCtx);
    if (!all.length) return null;
    if (gravity >= 0.25) {
      const highG = gravity >= 1.0;
      for (let i = 0; i < all.length; i++) {
        const c = all[i];
        let execRisk = 0;
        if (c.path && c.path.length > 3) {
          execRisk += (c.path.length - 3) * (highG ? 6.5 : 3.2);
        }
        if (c.tuck) {
          execRisk += highG ? 16 : 7;
        } else if (c.tspinLv > 0 && c.path && c.path.length > 4) {
          execRisk += highG ? 12 : 5;
        }
        if (execRisk > 0) {
          c.score1 -= execRisk;
          c.score -= execRisk;
        }
      }
    }
    all.sort((a, b) => b.score1 - a.score1);

    const highGFall =
      gravityCtx &&
      (gravityCtx.fallPerStep >= 4 || (gravityCtx.fallPerStep >= 2 && stackHeight >= 8))
        ? { fallPerStep: gravityCtx.fallPerStep, allow180: gravityCtx.allow180 }
        : null;

    if (useLookahead && nextType) {
      const baseCombo = stateCtx && typeof stateCtx.combo === "number" ? stateCtx.combo : 0;
      const baseB2b = stateCtx && typeof stateCtx.b2b === "number" ? stateCtx.b2b : 0;
      const basePieces =
        stateCtx && typeof stateCtx.piecesPlaced === "number" ? stateCtx.piecesPlaced : -1;
      const baseHold = stateCtx && stateCtx.holdUpper ? stateCtx.holdUpper : "";
      const holdType = stateCtx && stateCtx.holdType ? stateCtx.holdType : null;
      const nextNextType = stateCtx && stateCtx.nextNextType ? stateCtx.nextNextType : null;
      const next3Type = stateCtx && stateCtx.next3Type ? stateCtx.next3Type : null;
      const isHoldEval = !!(stateCtx && stateCtx.isHoldEval);
      const nextUpper = String(nextType).toUpperCase();
      const strat = getStrategy(strategy);

      // Next turn Hold is unlocked after c1 locks, so also evaluate swapping to Hold (or stashing nextType).
      let altNextType = null;
      let altN3Type = null;
      let altHoldUpper = baseHold;
      let altPenalty = 0;
      let altBeamCap = Infinity;
      if (holdType && String(holdType).toUpperCase() !== nextUpper) {
        altNextType = holdType;
        altN3Type = nextNextType;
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
        altN3Type = next3Type;
        altHoldUpper = nextUpper;
        altPenalty = 8.5;
        altBeamCap = strategy === "allclear" ? 4 : 3;
      }

      const baseBeam = isHuman && styleCfg ? styleCfg.beam : 8;
      const isB2bEngine = strategy === "b2bcombo" || strategy === "quickplay";
      const pcBoost =
        ((strategy === "allclear" && stackHeight <= 6) || isB2bEngine) && !highGFall
          ? 2
          : 0;
      const hasImminentT = strat.allowTSpin && (baseHold === "T" || nextUpper === "T");
      const beam = (hasImminentT || holdType ? baseBeam + 2 : baseBeam) + pcBoost;
      const limit = Math.min(beam, all.length);

      let beam3Cap = 0;
      let beam2 = 0;
      let beam4Cap = 0;
      let beam3 = 0;
      if (
        !highGFall &&
        baseBeam >= 5 &&
        (!isHoldEval || strategy === "allclear" || isB2bEngine)
      ) {
        if (strategy === "allclear" && stackHeight <= 6) {
          beam3Cap = Math.min(limit, isHoldEval ? 4 : 7);
          beam2 = isHoldEval ? 2 : 4;
        } else if (strategy === "b2bcombo") {
          if (isHoldEval) {
            beam3Cap = Math.min(limit, 4);
            beam2 = 2;
          } else {
            beam3Cap = Math.min(limit, 8);
            beam2 = 4;
            beam4Cap = Math.min(limit, 4);
            beam3 = 2;
          }
        } else {
          beam3Cap = Math.min(limit, Math.min(baseBeam, 6));
          beam2 = 3;
        }
      }

      for (let i = 0; i < limit; i++) {
        const c1 = all[i];
        const cleared = c1.linesCleared || 0;
        const nextCombo = cleared > 0 ? baseCombo + 1 : 0;
        const nextB2b =
          cleared > 0 ? (cleared === 4 || c1.tspinLv > 0 ? baseB2b + 1 : 0) : baseB2b;
        const b2 = i < beam3Cap ? beam2 : 0;
        const b3 = i < beam4Cap ? beam3 : 0;
        const nextBest = eval2PlyOr3Ply(
          game,
          c1.nextBoard,
          nextType,
          nextNextType,
          strategy,
          {
            combo: nextCombo,
            b2b: nextB2b,
            allowTSpin: stateCtx ? stateCtx.allowTSpin : undefined,
            piecesPlaced: basePieces,
            holdUpper: baseHold
          },
          highGFall,
          b2,
          next3Type,
          b3
        );
        let best2Ply = nextBest;
        if (altNextType && i < altBeamCap) {
          const alt2Best =
            eval2PlyOr3Ply(
              game,
              c1.nextBoard,
              altNextType,
              altN3Type,
              strategy,
              {
                combo: nextCombo,
                b2b: nextB2b,
                allowTSpin: stateCtx ? stateCtx.allowTSpin : undefined,
                piecesPlaced: basePieces,
                holdUpper: altHoldUpper
              },
              highGFall,
              b2
            ) - altPenalty;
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

    if (typeof window !== "undefined" && window.__TA_TELEMETRY) {
      const pUpper = String(type).toUpperCase();
      const isHoldEval = !!(stateCtx && stateCtx.isHoldEval);
      const topCands = [];
      for (let i = 0; i < all.length && i < 4; i++) {
        const c = all[i];
        topCands.push({
          piece: pUpper,
          x: c.x,
          r: c.r,
          y: c.y,
          score: Math.round(c.score * 100) / 100,
          score1: Math.round(c.score1 * 100) / 100,
          cleared: c.linesCleared || 0,
          tspinLv: c.tspinLv || 0,
          holes: c.holes || 0,
          isTuck: !!c.tuck,
          usedHold: isHoldEval
        });
      }
      window.__TA_TELEMETRY_LAST = topCands;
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

  function eval2PlyOr3Ply(
    game,
    board,
    p2,
    p3,
    strategy,
    stateCtx,
    highGFall,
    beam2,
    p4 = null,
    beam3 = 0
  ) {
    if (beam2 <= 0 || highGFall || !p3) {
      return best1PlyScore(game, board, p2, strategy, stateCtx, highGFall);
    }
    const strat = getStrategy(strategy);
    const p2U = String(p2).toUpperCase();
    const canLookTSpin =
      !!strat.allowTSpin &&
      (!stateCtx || stateCtx.allowTSpin !== false) &&
      (p2U === "T" ||
        ((strategy === "b2bcombo" || strategy === "quickplay") &&
          p2U !== "O" &&
          p2U !== "I" &&
          boardMetrics(board).holes > 0));
    const nextPiecesPlaced =
      stateCtx && typeof stateCtx.piecesPlaced === "number" && stateCtx.piecesPlaced >= 0
        ? stateCtx.piecesPlaced + 1
        : -1;
    const baseCombo = stateCtx && typeof stateCtx.combo === "number" ? stateCtx.combo : 0;
    const baseB2b = stateCtx && typeof stateCtx.b2b === "number" ? stateCtx.b2b : 0;
    const holdUpper = stateCtx && stateCtx.holdUpper ? stateCtx.holdUpper : "";
    const cands = placements(game, board, p2, 0, strategy, false, {
      combo: baseCombo,
      b2b: baseB2b,
      allowTSpin: canLookTSpin,
      piecesPlaced: nextPiecesPlaced,
      holdUpper
    });
    if (!cands.length) return -999;
    cands.sort((a, b) => b.score1 - a.score1);
    const lim = Math.min(beam2, cands.length);
    let best = -Infinity;
    for (let i = 0; i < lim; i++) {
      const c2 = cands[i];
      const lc2 = c2.linesCleared || 0;
      const nc2 = lc2 > 0 ? baseCombo + 1 : 0;
      const nb2 =
        lc2 > 0 ? (lc2 === 4 || c2.tspinLv > 0 ? baseB2b + 1 : 0) : baseB2b;
      const s3Ctx = {
        combo: nc2,
        b2b: nb2,
        allowTSpin: stateCtx ? stateCtx.allowTSpin : undefined,
        piecesPlaced: nextPiecesPlaced,
        holdUpper
      };
      const s3 =
        beam3 > 0 && p4
          ? eval2PlyOr3Ply(game, c2.nextBoard, p3, p4, strategy, s3Ctx, null, beam3, null, 0)
          : best1PlyScore(game, c2.nextBoard, p3, strategy, s3Ctx, null);
      const combined = 0.7 * c2.score1 + 0.3 * s3;
      if (combined > best) best = combined;
    }
    return best;
  }

  function pcBoxParityOk(board, boxH) {
    const h = board.length;
    const w = Math.min(10, board[0].length);
    const topR = h - boxH;
    const visited = new Uint8Array(40);
    const stackR = new Int32Array(40);
    const stackC = new Int32Array(40);
    for (let r = 0; r < boxH; r++) {
      for (let c = 0; c < w; c++) {
        const idx = r * 10 + c;
        if (visited[idx] || board[topR + r][c]) continue;
        visited[idx] = 1;
        let sp = 1;
        stackR[0] = r;
        stackC[0] = c;
        let sz = 0;
        while (sp > 0) {
          sp--;
          const cr = stackR[sp];
          const cc = stackC[sp];
          sz++;
          if (cr > 0) {
            const nidx = (cr - 1) * 10 + cc;
            if (!visited[nidx] && !board[topR + cr - 1][cc]) {
              visited[nidx] = 1;
              stackR[sp] = cr - 1;
              stackC[sp] = cc;
              sp++;
            }
          }
          if (cr + 1 < boxH) {
            const nidx = (cr + 1) * 10 + cc;
            if (!visited[nidx] && !board[topR + cr + 1][cc]) {
              visited[nidx] = 1;
              stackR[sp] = cr + 1;
              stackC[sp] = cc;
              sp++;
            }
          }
          if (cc > 0) {
            const nidx = cr * 10 + (cc - 1);
            if (!visited[nidx] && !board[topR + cr][cc - 1]) {
              visited[nidx] = 1;
              stackR[sp] = cr;
              stackC[sp] = cc - 1;
              sp++;
            }
          }
          if (cc + 1 < w) {
            const nidx = cr * 10 + (cc + 1);
            if (!visited[nidx] && !board[topR + cr][cc + 1]) {
              visited[nidx] = 1;
              stackR[sp] = cr;
              stackC[sp] = cc + 1;
              sp++;
            }
          }
        }
        if (sz % 4 !== 0) return false;
      }
    }
    return true;
  }

  function pcDfs(game, board, boxH, idx, hold, queue, canHold, state) {
    if (state.nodesLeft <= 0) return null;
    state.nodesLeft--;
    if (!pcBoxParityOk(board, boxH)) return null;
    if (idx >= queue.length) return null;

    const pCur = queue[idx];
    const choices = [{ useHold: false, piece: pCur, nextIdx: idx + 1, nextHold: hold }];
    if (canHold) {
      if (hold && String(hold).toUpperCase() !== String(pCur).toUpperCase()) {
        choices.push({ useHold: true, piece: hold, nextIdx: idx + 1, nextHold: pCur });
      } else if (
        !hold &&
        idx + 1 < queue.length &&
        String(queue[idx + 1]).toUpperCase() !== String(pCur).toUpperCase()
      ) {
        choices.push({ useHold: true, piece: queue[idx + 1], nextIdx: idx + 2, nextHold: pCur });
      }
    }

    for (let ci = 0; ci < choices.length; ci++) {
      const ch = choices[ci];
      const cands = placements(game, board, ch.piece, 0, "allclear", idx < 2, {
        combo: 0,
        b2b: 0,
        allowTSpin: idx < 2,
        piecesPlaced: -1,
        holdUpper: ""
      });
      cands.sort((a, b) => a.holes - b.holes || b.score1 - a.score1);
      for (let i = 0; i < cands.length; i++) {
        const c = cands[i];
        const { stackHeight: nmh } = boardMetrics(c.nextBoard);
        const lc = c.linesCleared || 0;
        if (lc > 0 && nmh === 0) {
          return { useHold: ch.useHold, cand: ch.useHold ? null : c };
        }
        if (lc >= boxH) continue;
        const nextBoxH = boxH - lc;
        if (nmh > nextBoxH) continue;
        if (pcDfs(game, c.nextBoard, nextBoxH, ch.nextIdx, ch.nextHold, queue, true, state)) {
          return { useHold: ch.useHold, cand: ch.useHold ? null : c };
        }
      }
    }
    return null;
  }

  function solvePC(game, board, curPiece, holdPiece, bag, canHoldNow) {
    const { stackHeight, holes } = boardMetrics(board);
    if (holes > 0 || stackHeight === 0 || stackHeight > 4) return null;
    const boxH = stackHeight <= 2 ? 2 : 4;
    const h = board.length;
    const w = Math.min(10, board[0].length);
    const topR = h - boxH;
    let empty = 0;
    for (let r = 0; r < boxH; r++) {
      for (let c = 0; c < w; c++) {
        if (!board[topR + r][c]) empty++;
      }
    }
    if (empty === 0 || empty > 24 || empty % 4 !== 0) return null;
    const queue = [curPiece];
    if (bag && bag.length) {
      for (let i = 0; i < Math.min(6, bag.length); i++) queue.push(bag[i]);
    }
    return pcDfs(game, board, boxH, 0, holdPiece || null, queue, canHoldNow, {
      nodesLeft: empty > 20 ? 3000 : 1800
    });
  }

  core.planner = {
    fits,
    evalBoard,
    boardMetrics,
    rotSteps,
    getSrsKicks,
    getPieceKicks,
    findTCenter,
    checkTSpin,
    placements,
    findReachablePlacements,
    best1PlyScore,
    choosePlacement,
    solvePC
  };
})();
