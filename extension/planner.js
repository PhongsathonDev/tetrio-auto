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

  core.planner = {
    fits,
    evalBoard,
    boardMetrics,
    rotSteps,
    getSrsKicks,
    findTCenter,
    checkTSpin,
    placements,
    best1PlyScore,
    choosePlacement
  };
})();
