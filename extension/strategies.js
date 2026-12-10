/*
 * TETR.IO Auto - placement strategies
 *
 * Loaded before bot.js in the page's MAIN world.
 * Add new strategies to window.__TA_STRATEGIES and the UI dropdown
 * will pick them up automatically.
 *
 * Strategy fields:
 *   label             - Display name shown in the panel Strategy select
 *   allowTSpin        - Optional boolean to enable T-Spin searches even if Tucks is off
 *   isWellCol(c, w)   - Optional predicate to exclude column(s) from base well penalty
 *   weightScale       - Optional multipliers for base Dellacherie weights:
 *                       { landing, eroded, rowTrans, colTrans, holes, wells }
 *   scoreAdjust(ctx)  - Optional function returning an additive score delta.
 *                       ctx provides: { board, w, h, linesCleared, eroded,
 *                       landingHeight, rowTrans, colTrans, holes, coveredBlocks,
 *                       wells, colHeights, maxHeight, bumpiness, cells, x, y,
 *                       placedInCol, tspin, combo, b2b }
 *   holdMarginAdjust(ctx) - Optional additive adjustment to hold score margin.
 *                       ctx provides: { pieceUpper, holdUpper, altUpper,
 *                       strategy, strictNet, isHuman, stackHeight, visibleH,
 *                       combo, b2b }
 */
(() => {
  "use strict";
  if (window.__TA_STRATEGIES) return;

  function scoreTSDTargets(board, w, h, holes, includeBase = true, maxBaseHoles = 0) {
    let adj = 0;
    let tSlots = 0;
    let tBases = 0;
    let wellEdgeSlot = false;
    for (let r = 2; r < h - 1; r++) {
      for (let c = 1; c < w - 1; c++) {
        if (board[r][c] || board[r][c - 1] || board[r][c + 1]) continue;
        if (board[r + 1][c]) continue;
        if (!board[r + 1][c - 1] || !board[r + 1][c + 1]) continue;
        if (r + 2 < h && !board[r + 2][c]) continue;
        if (board[r - 1][c]) continue;

        const leftRoof = !!board[r - 1][c - 1];
        const rightRoof = !!board[r - 1][c + 1];

        if (leftRoof !== rightRoof) {
          const openC = leftRoof ? c + 1 : c - 1;
          let skyClear = true;
          for (let ur = r - 1; ur >= 0; ur--) {
            if (board[ur][c] || board[ur][openC]) {
              skyClear = false;
              break;
            }
          }
          if (skyClear) {
            let rowFill = 0;
            for (let fc = 0; fc < w; fc++) {
              if (board[r + 1][fc]) rowFill++;
            }
            tSlots++;
            if (c >= w - 3) wellEdgeSlot = true;
            adj += 52 + rowFill;
            if (tSlots >= 2) break;
          }
        } else if (includeBase && !leftRoof && !rightRoof && holes <= maxBaseHoles && tBases === 0) {
          let skyClear = true;
          for (let ur = r - 1; ur >= 0; ur--) {
            if (board[ur][c - 1] || board[ur][c] || board[ur][c + 1]) {
              skyClear = false;
              break;
            }
          }
          if (skyClear) {
            tBases++;
            adj += 18;
          }
        }
      }
      if (tSlots >= 2) break;
    }
    return { adj, tSlots, tBases, wellEdgeSlot };
  }

  function scoreTSTTargets(board, w, h) {
    let best = 0;
    const isSolid = (c, r) => (c < 0 || c >= w || r >= h ? true : r >= 0 && !!board[r][c]);
    const isEmpty = (c, r) => c >= 0 && c < w && r >= 0 && r < h && !board[r][c];
    const skyClear = (c, maxR) => {
      if (c < 0 || c >= w) return false;
      for (let ur = maxR; ur >= 0; ur--) {
        if (board[ur][c]) return false;
      }
      return true;
    };

    let minR = h - 1;
    for (let r = 0; r < h; r++) {
      let any = false;
      for (let c = 0; c < w; c++) {
        if (board[r][c]) {
          any = true;
          break;
        }
      }
      if (any) {
        minR = r;
        break;
      }
    }
    const startTy = Math.max(4, minR - 1);

    for (let ty = startTy; ty < h - 1; ty++) {
      for (let tx = 1; tx < w - 1; tx++) {
        // Vertical 3-cell spine must be empty and floor under (tx, ty+1) solid.
        if (!isEmpty(tx, ty - 1) || !isEmpty(tx, ty) || !isEmpty(tx, ty + 1)) continue;
        if (!isSolid(tx, ty + 2)) continue;
        if (!isEmpty(tx, ty - 2)) continue;

        for (const dir of [1, -1]) {
          // dir=1: facing right (r=1, ex=tx+1, drop at sx=tx+2 or tx+3); dir=-1: mirror.
          const outer = tx - dir;
          const snout = tx + dir;
          const slide1 = tx + 2 * dir;
          const slide2 = tx + 3 * dir;
          if (snout < 0 || snout >= w || outer < 0 || outer >= w) continue;

          if (!isEmpty(snout, ty)) continue;
          if (!isSolid(snout, ty + 1)) continue;
          if (!isSolid(outer, ty - 1) || !isSolid(outer, ty) || !isSolid(outer, ty + 1)) continue;
          if (!isEmpty(snout, ty - 2)) continue;

          const hasCorner = isSolid(snout, ty - 1);
          const hasTooth = isSolid(tx, ty - 3);
          // 1-cell slide: T(r=0) lands at sx=slide1 -> spans [snout, slide1, slide2] at ty-2, top at (slide1, ty-3)
          const slide1Reachable =
            slide1 >= 0 &&
            slide1 < w &&
            slide2 >= 0 &&
            slide2 < w &&
            isEmpty(slide1, ty - 2) &&
            isEmpty(slide2, ty - 2) &&
            isEmpty(snout, ty - 3) &&
            isEmpty(slide1, ty - 3) &&
            skyClear(snout, ty - 3) &&
            skyClear(slide1, ty - 3) &&
            skyClear(slide2, ty - 2) &&
            (isSolid(slide1, ty - 1) || isSolid(slide2, ty - 1) || hasCorner);
          // 2-cell slide: T(r=0) lands at sx=slide2 and slides 2 cells left to snout (tx+dir)
          const slide3 = tx + 4 * dir;
          const slide2Reachable =
            !slide1Reachable &&
            slide2 >= 0 &&
            slide2 < w &&
            slide3 >= 0 &&
            slide3 < w &&
            isEmpty(slide1, ty - 2) &&
            isEmpty(slide2, ty - 2) &&
            isEmpty(slide3, ty - 2) &&
            isEmpty(slide1, ty - 3) &&
            isEmpty(slide2, ty - 3) &&
            skyClear(slide1, ty - 3) &&
            skyClear(slide2, ty - 3) &&
            skyClear(slide3, ty - 2) &&
            (isSolid(slide1, ty - 1) || isSolid(slide2, ty - 1) || isSolid(slide3, ty - 1));
          const canSlideEntry = slide1Reachable || slide2Reachable;

          let rowFill = 0;
          for (let fc = 0; fc < w; fc++) {
            if (board[ty - 1][fc]) rowFill++;
            if (board[ty][fc]) rowFill++;
            if (board[ty + 1][fc]) rowFill++;
          }

          let score = 0;
          if (hasCorner && hasTooth && canSlideEntry) {
            // Ready-to-fire TST slot (compensates the 5 intentional overhang holes).
            score = 148 + rowFill * 2.2;
          } else if (hasCorner && canSlideEntry && skyClear(tx, ty - 3)) {
            // TST shell waiting only for overhang tooth at (tx, ty-3).
            score = 84 + rowFill * 1.1;
          } else if (hasTooth && isEmpty(snout, ty - 1) && canSlideEntry) {
            // Shell waiting for overhang corner at (snout, ty-1).
            score = 62 + rowFill * 0.8;
          } else if (hasCorner && isEmpty(tx, ty - 3) && isEmpty(slide1, ty - 2)) {
            score = 36 + rowFill * 0.5;
          }
          if (score > best) best = score;
        }
      }
    }
    return best;
  }

  function makeOpenerBlueprints(w, h) {
    // Rows specified as rowFromBottom (0 = h-1).
    const mirror = (cells) => cells.map(([c, rb, wt]) => [w - 1 - c, rb, wt]);

    // DT Cannon (left TST col 2 + overhang tooth at (2, 4), keep cols 3..5 row 3 open for T entry):
    const dtFill = [
      [0, 0, 4.5], [1, 0, 4.5], [3, 0, 4.5], [4, 0, 4], [5, 0, 4], [6, 0, 3.5], [7, 0, 3.5], [8, 0, 3], [9, 0, 3],
      [0, 1, 4.5], [1, 1, 4.5], [4, 1, 3.5], [5, 1, 3.5], [6, 1, 3], [7, 1, 3], [8, 1, 3], [9, 1, 3],
      [1, 2, 6.5], [3, 2, 8], [4, 2, 3.5], [5, 2, 3], [7, 2, 2.5], [8, 2, 2.5],
      [1, 3, 6.5],
      [1, 4, 6.5], [2, 4, 12]
    ];
    const dtEmpty = [
      [2, 0, 16], [2, 1, 16], [3, 1, 14], [2, 2, 16], [2, 3, 15], [3, 3, 14], [4, 3, 12], [5, 3, 10], [3, 4, 10], [4, 4, 9]
    ];

    // C-Spin (left TST col 2 rows 1..3 + bottom TSD row 0 + tooth (2, 5)):
    const csFill = [
      [0, 0, 4], [1, 0, 6], [3, 0, 6], [4, 0, 3.5], [5, 0, 3.5], [6, 0, 3], [7, 0, 3], [8, 0, 3], [9, 0, 3],
      [0, 1, 4], [1, 1, 6.5], [3, 1, 6], [4, 1, 3.5], [5, 1, 3], [6, 1, 3], [7, 1, 3],
      [1, 2, 6.5], [4, 2, 3.5], [5, 2, 3],
      [1, 3, 6.5], [3, 3, 8.5],
      [2, 5, 12]
    ];
    const csEmpty = [
      [2, 0, 15], [2, 1, 16], [2, 2, 16], [3, 2, 14], [2, 3, 15],
      [1, 4, 8], [2, 4, 15], [3, 4, 13], [4, 4, 11], [5, 4, 9],
      [3, 5, 10], [4, 5, 8]
    ];

    return [
      { fill: dtFill, empty: dtEmpty, h },
      { fill: mirror(dtFill), empty: mirror(dtEmpty), h },
      { fill: csFill, empty: csEmpty, h },
      { fill: mirror(csFill), empty: mirror(csEmpty), h }
    ];
  }

  function scoreOpenerBlueprints(board, w, h) {
    const bps = makeOpenerBlueprints(w, h);
    let best = -Infinity;
    for (let i = 0; i < bps.length; i++) {
      const bp = bps[i];
      let s = 0;
      for (let j = 0; j < bp.fill.length; j++) {
        const [c, rb, wt] = bp.fill[j];
        const r = h - 1 - rb;
        if (r >= 0 && board[r][c]) s += wt;
      }
      for (let j = 0; j < bp.empty.length; j++) {
        const [c, rb, pen] = bp.empty[j];
        const r = h - 1 - rb;
        if (r >= 0 && board[r][c]) s -= pen;
      }
      if (s > best) best = s;
    }
    return best;
  }

  window.__TA_STRATEGIES = {
    clean: {
      label: "Clean / Downstack",
      weightScale: { holes: 1.15 },
      scoreAdjust({ linesCleared, coveredBlocks }) {
        if (coveredBlocks === 0) return 0;
        return linesCleared * 12 - coveredBlocks * 2.2;
      }
    },

    tetris: {
      label: "Tetris / B2B",
      isWellCol: (c, w) => c === w - 1,
      scoreAdjust({ board, w, h, linesCleared, holes, placedInCol }) {
        const wellCol = w - 1;
        if (linesCleared === 4) return 48;

        let adj = 0;
        if (linesCleared > 0 && holes === 0) adj -= 4;
        if (placedInCol(wellCol)) adj -= holes === 0 ? 22 : 8;

        // Reward keeping the right column clear as a clean Tetris well.
        let wellClean = true;
        for (let r = 0; r < h; r++) {
          if (board[r][wellCol]) {
            wellClean = false;
            break;
          }
        }
        if (wellClean) adj += 7;
        return adj;
      },
      holdMarginAdjust({ holdUpper, altLinesCleared }) {
        if (holdUpper === "I" && altLinesCleared === 4) return -14;
        return holdUpper === "I" ? 22 : 0;
      }
    },

    tspin: {
      label: "T-Spin / B2B",
      allowTSpin: true,
      weightScale: { holes: 0.9, wells: 0.8 },
      scoreAdjust({
        board,
        w,
        h,
        linesCleared,
        holes,
        coveredBlocks,
        maxHeight,
        tspin,
        combo,
        b2b,
        prevHoles,
        prevStackHeight
      }) {
        const curHoles = prevHoles >= 0 ? prevHoles : holes;
        const curHeight = prevStackHeight >= 0 ? prevStackHeight : maxHeight;
        const tsd = maxHeight >= 16 ? { adj: 0, tSlots: 0 } : scoreTSDTargets(board, w, h, holes, true);
        let adj = 0;

        if (!(tsd.tSlots > 0 && holes <= 2 && curHeight < 10) && (curHoles >= 2 || curHeight >= 11)) {
          if (tspin === 2 && linesCleared >= 2) {
            adj += (linesCleared === 3 ? 115 : 90) + (b2b > 0 ? 15 : 0);
          } else if (tspin === 2 && linesCleared === 1) {
            adj += 48 + (b2b > 0 ? 8 : 0);
          } else if (tspin === 1 && linesCleared >= 1) {
            adj += 22;
          } else if (linesCleared === 4) {
            adj += 56 + (b2b > 0 ? 12 : 0);
          }
          adj += linesCleared * (curHeight >= 13 ? 20 : 14);
          if (linesCleared > 0 && combo >= 1) adj += Math.min(5, combo) * 5;
          if (prevHoles >= 0) {
            if (holes < curHoles) adj += (curHoles - holes) * 22;
            else if (holes > curHoles && tsd.tSlots === 0) adj -= (holes - curHoles) * 18;
          }
          if (coveredBlocks > 0) adj -= coveredBlocks * 1.5;
          if (curHeight < 12 && tsd.tSlots > 0 && holes <= curHoles + 1) adj += tsd.adj * 0.55;
          return adj;
        }

        if (tspin === 2 && linesCleared >= 2) {
          adj += (linesCleared === 3 ? 105 : 85) + (b2b > 0 ? 15 : 0);
        } else if (tspin === 2 && linesCleared === 1) {
          adj += 45 + (b2b > 0 ? 8 : 0);
        } else if (tspin === 1 && linesCleared >= 1) {
          adj += 20;
        } else if (linesCleared === 4) {
          adj += 42 + (b2b > 0 ? 10 : 0);
        } else if (linesCleared > 0 && holes === 0 && maxHeight < 13) {
          adj -= 7;
        }

        // Reward ready TSD overhangs and open T-bases (_| |_) when board is clean.
        adj += tsd.adj;
        return adj;
      },
      holdMarginAdjust({
        pieceUpper,
        holdUpper,
        bestTspinLv,
        altTspinLv,
        altLinesCleared,
        stackHeight,
        holes
      }) {
        if (bestTspinLv > 0) return 40;
        if (holdUpper === "T" && altTspinLv === 2 && altLinesCleared >= 2) return -18;
        if (holdUpper === "I" && altLinesCleared === 4) return -12;
        if ((typeof holes === "number" && holes >= 3) || stackHeight >= 11) {
          return holdUpper === "T" ? 10 : 0;
        }
        if (holdUpper === "T") return 30;
        if (pieceUpper === "T") return !holdUpper ? -30 : -20;
        if (holdUpper === "I") return 10;
        return 0;
      }
    },

    tst: {
      label: "TST / Openers",
      allowTSpin: true,
      strictOpener: true,
      weightScale: { holes: 0.82, wells: 0.72 },
      scoreAdjust({
        board,
        w,
        h,
        linesCleared,
        holes,
        coveredBlocks,
        maxHeight,
        tspin,
        combo,
        b2b,
        pieceType,
        piecesPlaced,
        prevHoles,
        prevStackHeight
      }) {
        let adj = 0;
        const curHoles = prevHoles >= 0 ? prevHoles : holes;
        const curHeight = prevStackHeight >= 0 ? prevStackHeight : maxHeight;
        const tstScore = maxHeight >= 15 ? 0 : scoreTSTTargets(board, w, h);
        const pressured =
          curHeight >= 12 || (curHoles >= 2 && (piecesPlaced < 0 || piecesPlaced >= 8)) || curHoles >= 7;

        if (tspin === 2 && linesCleared === 3) {
          adj += (pressured ? 190 : 210) + (b2b > 0 ? 28 : 0);
        } else if (tspin === 2 && linesCleared === 2) {
          adj +=
            (tstScore >= 70 && piecesPlaced >= 0 && piecesPlaced < 16
              ? 78
              : pressured
              ? 98
              : 106) + (b2b > 0 ? 18 : 0);
        } else if (tspin === 2 && linesCleared === 1) {
          adj += (piecesPlaced >= 0 && piecesPlaced < 18 && !pressured ? 16 : 40) + (b2b > 0 ? 8 : 0);
        } else if (tspin === 1 && linesCleared >= 1) {
          adj += pressured ? 20 : 14;
        } else if (linesCleared === 4) {
          adj += (pressured ? 58 : 48) + (b2b > 0 ? 12 : 0);
        } else if (!pressured && linesCleared > 0 && holes === 0 && maxHeight < 13) {
          adj -= 10;
        }

        // Save T pieces for actual T-Spins during opener/midgame instead of burning them flat.
        if (pieceType === "T" && tspin === 0 && piecesPlaced >= 0 && piecesPlaced < 12 && !pressured) {
          adj -= 28;
        }

        const tsdRes = maxHeight >= 16 ? { adj: 0, tSlots: 0 } : scoreTSDTargets(board, w, h, holes, true);
        if (pressured && tstScore < 90) {
          adj += linesCleared * (curHeight >= 13 ? 22 : 15);
          if (linesCleared > 0 && combo >= 1) adj += Math.min(5, combo) * 5;
          if (prevHoles >= 0) {
            if (holes < curHoles) adj += (curHoles - holes) * 22;
            else if (holes > curHoles && tsdRes.tSlots === 0) adj -= (holes - curHoles) * 18;
          }
          if (coveredBlocks > 0) adj -= coveredBlocks * 1.55;
          if (curHeight < 12 && tsdRes.tSlots > 0 && holes <= curHoles + 1) adj += tsdRes.adj * 0.65;
        } else {
          adj += tstScore + tsdRes.adj * (tstScore >= 60 ? 0.45 : 0.72);
          if (piecesPlaced >= 0 && piecesPlaced < 14 && maxHeight <= 11 && holes <= 6) {
            const fade = Math.max(0.3, 1 - piecesPlaced / 15);
            adj += scoreOpenerBlueprints(board, w, h) * 0.85 * fade;
          }
        }

        return adj;
      },
      holdMarginAdjust({
        pieceUpper,
        holdUpper,
        bestTspinLv,
        altTspinLv,
        altLinesCleared,
        piecesPlaced,
        stackHeight,
        holes
      }) {
        if (bestTspinLv > 0) return 45;
        if (holdUpper === "T" && altTspinLv === 2 && altLinesCleared === 3) return -30;
        if (holdUpper === "T" && altTspinLv === 2 && altLinesCleared === 2 && piecesPlaced >= 14) return -14;
        if (piecesPlaced >= 8 && ((typeof holes === "number" && holes >= 3) || stackHeight >= 11)) {
          return holdUpper === "T" ? 10 : 0;
        }
        if (piecesPlaced >= 0 && piecesPlaced < 12 && pieceUpper === "T" && !holdUpper) {
          return -55;
        }
        if (holdUpper === "T") return 34;
        if (pieceUpper === "T") return !holdUpper ? -34 : -22;
        if (holdUpper === "I" && altLinesCleared === 4) return -10;
        if (holdUpper === "I") return 10;
        return 0;
      }
    },

    hybrid: {
      label: "TSD Hybrid / Downstack",
      allowTSpin: true,
      isWellCol: (c, w) => c === w - 1,
      weightScale: { holes: 0.94, wells: 0.85 },
      scoreAdjust({
        board,
        w,
        h,
        linesCleared,
        holes,
        coveredBlocks,
        maxHeight,
        colHeights,
        placedInCol,
        tspin,
        b2b,
        holdUpper,
        prevHoles,
        prevStackHeight
      }) {
        const curHoles = prevHoles >= 0 ? prevHoles : holes;
        const curHeight = prevStackHeight >= 0 ? prevStackHeight : maxHeight;
        const wellCol = w - 1;
        const tsd = maxHeight >= 16 ? { adj: 0, tSlots: 0, tBases: 0, wellEdgeSlot: false } : scoreTSDTargets(board, w, h, holes, true, 1);

        // Clean Donate TSD allows 1-2 temporary holes while bridging a ready slot;
        // otherwise high stack or messy holes switch automatically to downstack.
        const isCleanDonate = tsd.tSlots > 0 && holes <= 2 && curHeight < 11;
        const inDownstack = !isCleanDonate && (curHoles >= 2 || curHeight >= 11);

        let adj = 0;

        if (inDownstack) {
          if (tspin === 2 && linesCleared >= 2) {
            adj += (linesCleared === 3 ? 115 : 94) + (b2b > 0 ? 15 : 0);
          } else if (tspin === 2 && linesCleared === 1) {
            adj += 48 + (b2b > 0 ? 8 : 0);
          } else if (tspin === 1 && linesCleared >= 1) {
            adj += 22;
          } else if (linesCleared === 4) {
            adj += 58 + (b2b > 0 ? 14 : 0);
          }

          // Auto-downstack: strongly reward uncovering/eliminating garbage holes & dropping height.
          adj += linesCleared * (curHeight >= 13 ? 22 : 14);
          if (prevHoles >= 0) {
            if (holes < curHoles) adj += (curHoles - holes) * 20;
            else if (holes > curHoles && tsd.tSlots === 0) adj -= (holes - curHoles) * 18;
          }
          if (coveredBlocks > 0) adj -= coveredBlocks * 1.45;
          if (curHeight < 13 && tsd.tSlots > 0 && holes <= curHoles + 1) {
            adj += tsd.adj * 0.65;
          }
          return adj;
        }

        // Offense mode: TSD + Donate TSD + Quad B2B hybrid.
        if (tspin === 2 && linesCleared >= 2) {
          adj += (linesCleared === 3 ? 132 : 110) + (b2b > 0 ? 18 : 0);
        } else if (tspin === 2 && linesCleared === 1) {
          adj += 38 + (b2b > 0 ? 8 : 0);
        } else if (tspin === 1 && linesCleared >= 1) {
          adj += 18;
        } else if (linesCleared === 4) {
          adj += 72 + (b2b > 0 ? 16 : 0);
        } else if (linesCleared > 0 && holes === 0 && maxHeight < 11) {
          adj -= 12;
        }

        // Keep Quad well (w-1) clean unless donating into a ready TSD or firing Quad/T-Spin.
        const wellClean = colHeights[wellCol] === 0;
        if (wellClean) adj += 12;
        if (placedInCol(wellCol) && tsd.tSlots === 0 && linesCleared < 4 && tspin === 0) {
          adj -= holes === 0 ? 18 : 10;
        }

        // Donate + TSD setup bonus & Hold-T cash-out synergy.
        adj += tsd.adj;
        if (tsd.tSlots > 0 && holes <= 2) {
          if (tsd.wellEdgeSlot) adj += 12;
          if (holdUpper === "T") adj += 20;
        }

        return adj;
      },
      holdMarginAdjust({ pieceUpper, holdUpper, bestTspinLv, altTspinLv, altLinesCleared, stackHeight, holes }) {
        if (bestTspinLv > 0) return 42;
        if (holdUpper === "T" && altTspinLv === 2 && altLinesCleared >= 2) return -18;
        if (holdUpper === "I" && altLinesCleared === 4) return -12;
        if ((typeof holes === "number" && holes >= 3) || stackHeight >= 11) {
          return holdUpper === "T" ? 12 : 0;
        }
        if (holdUpper === "T") return 28;
        if (pieceUpper === "T") return !holdUpper ? -28 : -18;
        if (holdUpper === "I") return 18;
        return 0;
      }
    },

    surge: {
      label: "B2B Surge",
      allowTSpin: true,
      isWellCol: (c, w) => c === w - 1,
      weightScale: { holes: 0.92, wells: 0.84 },
      scoreAdjust({
        board,
        w,
        h,
        linesCleared,
        holes,
        coveredBlocks,
        maxHeight,
        colHeights,
        placedInCol,
        tspin,
        b2b,
        pieceType,
        holdUpper,
        prevHoles,
        prevStackHeight
      }) {
        const curHoles = prevHoles >= 0 ? prevHoles : holes;
        const curHeight = prevStackHeight >= 0 ? prevStackHeight : maxHeight;
        const wellCol = w - 1;
        const tsd =
          maxHeight >= 16
            ? { adj: 0, tSlots: 0, tBases: 0, wellEdgeSlot: false }
            : scoreTSDTargets(board, w, h, holes, true, 0);
        const hasSurge = b2b >= 5;
        const surgeLines = hasSurge ? Math.min(12, b2b - 1) : 0;
        const shouldRelease =
          hasSurge &&
          (curHeight >= 12 ||
            curHoles >= 4 ||
            holes >= 5 ||
            (b2b >= 6 && (curHeight >= 9 || curHoles >= 2 || holes >= 3)) ||
            b2b >= 8);
        const inEmergency =
          !hasSurge &&
          !(tsd.tSlots > 0 && holes <= 2 && curHeight < 12) &&
          (curHeight >= 14 || (curHoles >= 4 && curHeight >= 10 && b2b < 3) || curHoles >= 5);

        if (shouldRelease) {
          const isB2bClear = linesCleared === 4 || (tspin > 0 && linesCleared > 0);
          let adj = 0;
          if (tspin === 2 && linesCleared >= 2) {
            adj += (linesCleared === 3 ? 126 : 102) + 16;
          } else if (tspin === 2 && linesCleared === 1) {
            adj += 58;
          } else if (tspin === 1 && linesCleared >= 1) {
            adj += 28;
          } else if (linesCleared === 4) {
            adj += 82;
          } else if (linesCleared > 0 && !isB2bClear) {
            adj += surgeLines * 13 + linesCleared * 22;
          }
          if (prevHoles >= 0) {
            if (holes < curHoles) adj += (curHoles - holes) * 22;
            else if (holes > curHoles && tsd.tSlots === 0) adj -= (holes - curHoles) * 18;
          }
          if (coveredBlocks > 0) adj -= coveredBlocks * 1.4;
          return adj;
        }

        if (inEmergency) {
          let adj = 0;
          if (tspin === 2 && linesCleared >= 2) {
            adj += (linesCleared === 3 ? 118 : 96) + (b2b > 0 ? 18 : 0);
          } else if (tspin === 2 && linesCleared === 1) {
            adj += 62 + (b2b > 0 ? 12 : 0);
          } else if (tspin === 1 && linesCleared >= 1) {
            adj += 28;
          } else if (linesCleared === 4) {
            adj += 78 + (b2b > 0 ? 16 : 0);
          }
          adj += linesCleared * (curHeight >= 14 ? 24 : 15);
          if (b2b >= 3 && curHeight < 13 && linesCleared > 0 && linesCleared < 4 && tspin === 0) {
            adj -= 20;
          }
          if (prevHoles >= 0) {
            if (holes < curHoles) adj += (curHoles - holes) * 22;
            else if (holes > curHoles && tsd.tSlots === 0) adj -= (holes - curHoles) * 18;
          }
          if (coveredBlocks > 0) adj -= coveredBlocks * 1.5;
          if (curHeight < 13 && tsd.tSlots > 0 && holes <= curHoles + 1) {
            adj += tsd.adj * 0.55;
          }
          return adj;
        }

        const b2bBoost = Math.min(6, b2b) * 5;
        const rushSurge = b2b === 4 ? 22 : 0;
        let adj = 0;
        if (tspin === 2 && linesCleared >= 2) {
          adj += (linesCleared === 3 ? 145 : 118) + b2bBoost + rushSurge;
        } else if (tspin === 2 && linesCleared === 1) {
          adj += 68 + b2bBoost + rushSurge * 0.8;
        } else if (tspin === 1 && linesCleared >= 1) {
          adj += 42 + (b2b > 0 ? 14 : 0);
        } else if (linesCleared === 4) {
          adj += 108 + b2bBoost + rushSurge;
        } else if (linesCleared > 0) {
          if (b2b > 0) {
            adj -= 80 + Math.min(6, b2b) * 10 + linesCleared * 6;
          } else if (holes <= 2 && maxHeight < 12) {
            adj -= 28 + linesCleared * 4;
          } else {
            adj -= 10;
          }
        }

        if (colHeights[wellCol] === 0) adj += 18;
        if (placedInCol(wellCol) && tsd.tSlots === 0 && linesCleared < 4 && tspin === 0) {
          adj -= holes === 0 ? 26 : 14;
        }
        if (holes === 0) adj += 9;

        const tsdScale =
          holdUpper === "T" || pieceType === "T"
            ? holes <= 1
              ? 0.88
              : 0.55
            : holes === 0
            ? 0.52
            : 0.30;
        adj += tsd.adj * tsdScale;
        if (tsd.tSlots > 0 && holes <= 1) {
          if (tsd.wellEdgeSlot) adj += 10;
          if (holdUpper === "T") adj += 22;
        }

        return adj;
      },
      holdMarginAdjust({
        pieceUpper,
        holdUpper,
        b2b,
        bestTspinLv,
        altTspinLv,
        altLinesCleared,
        stackHeight,
        holes
      }) {
        if (bestTspinLv > 0) return 46;
        if (
          holdUpper === "T" &&
          altTspinLv === 2 &&
          (altLinesCleared >= 2 || (altLinesCleared === 1 && b2b >= 2))
        ) {
          return -22;
        }
        if (holdUpper === "I" && altLinesCleared === 4) return -20;
        if (((typeof holes === "number" && holes >= 3) || stackHeight >= 12) && b2b < 5) {
          return holdUpper === "T" ? 14 : 0;
        }
        if (holdUpper === "T") return 26;
        if (pieceUpper === "T") return !holdUpper ? -26 : -18;
        if (holdUpper === "I") return 26;
        return 0;
      }
    },

    stall: {
      label: "Stall / Attrition",
      allowTSpin: true,
      weightScale: { holes: 1.18, wells: 1.05 },
      scoreAdjust({
        board,
        w,
        h,
        linesCleared,
        holes,
        coveredBlocks,
        maxHeight,
        tspin,
        combo,
        b2b,
        prevHoles,
        prevStackHeight
      }) {
        const curHoles = prevHoles >= 0 ? prevHoles : holes;
        const curHeight = prevStackHeight >= 0 ? prevStackHeight : maxHeight;
        const emergency = curHeight >= 13 || curHoles >= 4;
        const inCounter =
          !emergency && (curHoles >= 1 || holes >= 1 || curHeight >= 8 || maxHeight >= 9);

        if (emergency) {
          let adj = 0;
          if (tspin === 2 && linesCleared >= 2) {
            adj += (linesCleared === 3 ? 118 : 96) + (b2b > 0 ? 14 : 0);
          } else if (tspin === 2 && linesCleared === 1) {
            adj += 50 + (b2b > 0 ? 8 : 0);
          } else if (tspin === 1 && linesCleared >= 1) {
            adj += 26;
          } else if (linesCleared === 4) {
            adj += 74 + (b2b > 0 ? 16 : 0);
          }

          adj += linesCleared * (curHeight >= 15 ? 30 : 25);
          if (prevHoles >= 0) {
            if (holes < curHoles) adj += (curHoles - holes) * 28;
            else if (holes > curHoles) adj -= (holes - curHoles) * 22;
          }
          if (coveredBlocks > 0) adj -= coveredBlocks * 1.75;
          if (linesCleared > 0 && combo >= 1) adj += Math.min(6, combo) * 8.5;
          return adj;
        }

        if (inCounter) {
          const tsd =
            maxHeight >= 14
              ? { adj: 0, tSlots: 0, tBases: 0, wellEdgeSlot: false }
              : scoreTSDTargets(board, w, h, holes, true, 1);

          let adj = 0;
          if (tspin === 2 && linesCleared >= 2) {
            adj += (linesCleared === 3 ? 124 : 108) + (b2b > 0 ? 16 : 0);
          } else if (tspin === 2 && linesCleared === 1) {
            adj += 50 + (b2b > 0 ? 8 : 0);
          } else if (tspin === 1 && linesCleared >= 1) {
            adj += 25;
          } else if (linesCleared === 4) {
            adj += 72 + (b2b > 0 ? 16 : 0);
          }

          adj += linesCleared * (curHeight >= 10 ? 20 : 17);
          if (prevHoles >= 0) {
            if (holes < curHoles) adj += (curHoles - holes) * 26;
            else if (holes > curHoles && !(tsd.tSlots > 0 && holes <= 2 && curHeight < 10)) {
              adj -= (holes - curHoles) * 21;
            }
          }
          if (coveredBlocks > 0) adj -= coveredBlocks * 1.6;
          if (linesCleared > 0 && combo >= 1) adj += Math.min(6, combo) * 8.5;
          if (curHeight < 11 && tsd.tSlots > 0 && holes <= curHoles + 1) {
            adj += tsd.adj * 0.6;
          }
          return adj;
        }

        // Calm / even-match stall mode: stay ultra-low (height 2-4), hole-free, and non-lethal.
        let adj = 0;
        if (maxHeight <= 3) adj += 8;
        else if (maxHeight >= 6) adj -= (maxHeight - 5) * 6;

        if (linesCleared === 4 || (tspin === 2 && linesCleared >= 2)) {
          adj += 14;
        } else if ((linesCleared === 1 || linesCleared === 2) && curHeight >= 3) {
          adj += 9;
        } else if (linesCleared === 3 && curHeight >= 4) {
          adj += 7;
        }
        if (coveredBlocks > 0) adj -= coveredBlocks * 2.2;
        return adj;
      },
      holdMarginAdjust({
        pieceUpper,
        holdUpper,
        bestTspinLv,
        altTspinLv,
        altLinesCleared,
        stackHeight,
        holes
      }) {
        const hasHoles = typeof holes === "number" && holes > 0;
        const pressured = hasHoles || stackHeight >= 8;
        if (bestTspinLv > 0 && pressured) return 38;
        if (holdUpper === "T" && altTspinLv === 2 && altLinesCleared >= 2 && pressured) return -18;
        if (holdUpper === "I" && altLinesCleared === 4 && pressured) return -16;
        if ((typeof holes === "number" && holes >= 2) || stackHeight >= 9) return 0;
        if (holdUpper === "T") return 22;
        if (pieceUpper === "T" && !holdUpper) return -20;
        if (holdUpper === "I") return 18;
        return 0;
      }
    },
    allclear: {
      label: "All Clear / PC",
      allowTSpin: true,
      weightScale: { landing: 0.18, eroded: 1.0, rowTrans: 1.0, colTrans: 1.0, holes: 1.55, wells: 1.15 },
      scoreAdjust({
        board,
        w,
        h,
        linesCleared,
        holes,
        coveredBlocks,
        colHeights,
        maxHeight,
        tspin,
        combo,
        prevHoles,
        prevStackHeight
      }) {
        // Perfect Clear jackpot (highest priority)
        if (linesCleared > 0 && maxHeight === 0) {
          return 650 + linesCleared * 18 + Math.min(4, combo) * 10;
        }

        const chH = prevStackHeight >= 0 ? prevStackHeight : maxHeight;
        const inPcBox = holes === 0 && maxHeight <= 4 && chH <= 5;
        let adj = 0;

        if (inPcBox) {
          const boxH = maxHeight <= 2 ? 2 : 4;
          const topR = h - boxH;
          const bw = Math.min(10, w);
          const visited = new Uint8Array(40);
          const stackR = new Int32Array(40);
          const stackC = new Int32Array(40);
          let totalEmpty = 0;
          let goodRegions = 0;
          let badRegions = 0;
          let badRem = 0;

          for (let r = 0; r < boxH; r++) {
            for (let c = 0; c < bw; c++) {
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
                if (cc + 1 < bw) {
                  const nidx = cr * 10 + (cc + 1);
                  if (!visited[nidx] && !board[topR + cr][cc + 1]) {
                    visited[nidx] = 1;
                    stackR[sp] = cr;
                    stackC[sp] = cc + 1;
                    sp++;
                  }
                }
              }
              totalEmpty += sz;
              if (sz % 4 === 0) {
                goodRegions++;
              } else {
                badRegions++;
                badRem += sz % 4;
              }
            }
          }

          if (badRegions === 0 && totalEmpty > 0) {
            adj += goodRegions === 1 ? 52 : 20;
          } else if (badRegions > 0) {
            adj -= badRegions * 32 + badRem * 6;
          }

          adj += maxHeight <= 2 ? 32 : 24;

          // Avoid breaking a clean PC box with premature non-PC line clears
          if (linesCleared > 0) {
            adj -= linesCleared === 1 ? 56 : linesCleared === 2 ? 38 : 28;
          }

          // Prefer clean 4-high / 0-high columns and edge-contiguous 4-high side blocks (PCO style)
          let leftWall = 0;
          for (let c = 0; c < bw; c++) {
            if (colHeights[c] === 4) leftWall++;
            else break;
          }
          let rightWall = 0;
          for (let c = bw - 1; c >= 0; c--) {
            if (colHeights[c] === 4) rightWall++;
            else break;
          }
          adj += Math.max(leftWall, rightWall) * 9;

          let left4 = 0;
          for (let c = 0; c < Math.min(4, bw); c++) left4 += colHeights[c];
          let right4 = 0;
          for (let c = Math.max(0, bw - 4); c < bw; c++) right4 += colHeights[c];
          let totalBlocks = 0;
          for (let c = 0; c < bw; c++) totalBlocks += colHeights[c];
          if (totalBlocks <= 22) {
            const dominant = Math.max(left4, right4);
            const opposite = Math.min(left4, right4);
            adj += dominant * 3.2;
            if (dominant < 12 && opposite > 0) adj -= opposite * 2.4;
          }

          for (let c = 0; c < bw; c++) {
            const ch = colHeights[c];
            if (ch === 4) adj += 4.5;
            else if (ch === 3 && maxHeight === 4) adj -= 5;
          }
        } else {
          // Recovery / Downstack mode: clean holes and drop height back into PC range (<= 4)
          if (holes > 0) adj -= holes * 18;
          if (coveredBlocks > 0) adj -= coveredBlocks * 2.5;
          if (maxHeight > 4) adj -= (maxHeight - 4) * 16;
          if (linesCleared > 0) adj += linesCleared * 20 + Math.min(5, combo) * 7;
          if (prevHoles >= 0 && holes < prevHoles) adj += (prevHoles - holes) * 34;
          if (tspin === 2 && linesCleared >= 2) adj += 55;
          else if (tspin === 1 && linesCleared >= 1) adj += 25;
        }
        return adj;
      },
      holdMarginAdjust({ holdUpper, bestTspinLv, stackHeight, holes }) {
        const h = typeof holes === "number" ? holes : 0;
        if (h === 0 && stackHeight <= 5) {
          return holdUpper === "I" || holdUpper === "O" ? 14 : 8;
        }
        if (bestTspinLv > 0 && (h > 0 || stackHeight >= 6)) return 30;
        return 0;
      }
    },
    zenith: {
      label: "Zenith 6-3 Surge",
      allowTSpin: true,
      isWellCol: (c, w) => c === Math.max(0, w - 4),
      weightScale: { holes: 0.94, wells: 0.85 },
      scoreAdjust({
        board,
        w,
        h,
        linesCleared,
        holes,
        coveredBlocks,
        maxHeight,
        colHeights,
        placedInCol,
        tspin,
        combo,
        b2b,
        pieceType,
        holdUpper,
        prevHoles,
        prevStackHeight
      }) {
        const curHoles = prevHoles >= 0 ? prevHoles : holes;
        const curHeight = prevStackHeight >= 0 ? prevStackHeight : maxHeight;
        const wellCol = Math.max(0, w - 4);
        const tsd =
          maxHeight >= 17
            ? { adj: 0, tSlots: 0, tBases: 0, wellEdgeSlot: false }
            : scoreTSDTargets(board, w, h, holes, true, 1);
        const hasSurge = b2b >= 5;
        const surgeLines = hasSurge ? Math.min(16, b2b - 1) : 0;
        const shouldRelease =
          hasSurge && (curHeight >= 19 || curHoles >= 8 || holes >= 9);
        const inEmergency =
          !hasSurge &&
          !(tsd.tSlots > 0 && holes <= 3 && curHeight < 18) &&
          (curHeight >= 19 || curHoles >= 8);

        if (shouldRelease) {
          const isB2bClear = linesCleared === 4 || (tspin > 0 && linesCleared > 0);
          let adj = 0;
          if (tspin === 2 && linesCleared >= 2) {
            adj += (linesCleared === 3 ? 132 : 108) + 16;
          } else if (tspin === 2 && linesCleared === 1) {
            adj += 62;
          } else if (tspin === 1 && linesCleared >= 1) {
            adj += linesCleared >= 2 ? 52 : 40;
          } else if (linesCleared === 4) {
            adj += 88;
          } else if (linesCleared > 0 && !isB2bClear) {
            adj += surgeLines * 14 + linesCleared * 24;
          }
          if (linesCleared > 0 && combo > 0) {
            adj += Math.min(8, combo) * 9;
          }
          if (prevHoles >= 0) {
            if (holes < curHoles) adj += (curHoles - holes) * 24;
            else if (holes > curHoles && tsd.tSlots === 0) adj -= (holes - curHoles) * 18;
          }
          if (coveredBlocks > 0) adj -= coveredBlocks * 1.4;
          return adj;
        }

        if (inEmergency) {
          let adj = 0;
          if (tspin === 2 && linesCleared >= 2) {
            adj += (linesCleared === 3 ? 120 : 96) + (b2b > 0 ? 18 : 0);
          } else if (tspin === 2 && linesCleared === 1) {
            adj += 64 + (b2b > 0 ? 12 : 0);
          } else if (tspin === 1 && linesCleared >= 1) {
            adj += 32;
          } else if (linesCleared === 4) {
            adj += 80 + (b2b > 0 ? 16 : 0);
          }
          adj += linesCleared * (curHeight >= 14 ? 24 : 15);
          if (linesCleared > 0 && combo > 0) {
            adj += Math.min(8, combo) * 9;
          }
          if (b2b >= 3 && curHeight < 13 && linesCleared > 0 && linesCleared < 4 && tspin === 0) {
            adj -= 24;
          }
          if (prevHoles >= 0) {
            if (holes < curHoles) adj += (curHoles - holes) * 24;
            else if (holes > curHoles && tsd.tSlots === 0) adj -= (holes - curHoles) * 20;
          }
          if (coveredBlocks > 0) adj -= coveredBlocks * 1.5;
          if (curHeight < 13 && tsd.tSlots > 0 && holes <= curHoles + 1) {
            adj += tsd.adj * 0.55;
          }
          return adj;
        }

        const b2bBoost = Math.min(10, b2b) * 5;
        const rushSurge = b2b === 4 ? 24 : 0;
        const isB2bClear = linesCleared === 4 || (tspin > 0 && linesCleared > 0);
        let adj = 0;
        if (tspin === 2 && linesCleared >= 2) {
          adj += (linesCleared === 3 ? 155 : 132) + b2bBoost + rushSurge;
        } else if (tspin === 2 && linesCleared === 1) {
          adj += 92 + b2bBoost + rushSurge * 0.8;
        } else if (tspin === 1 && linesCleared >= 1) {
          adj += (linesCleared >= 2 ? 82 : 70) + (b2b > 0 ? 28 : 14);
        } else if (linesCleared === 4) {
          adj += 118 + b2bBoost + rushSurge;
        } else if (linesCleared > 0) {
          if (b2b > 0) {
            adj -= 450;
          } else if (combo >= 2 && (holes > 0 || curHeight >= 13)) {
            adj += Math.min(8, combo) * 10 + linesCleared * 8;
          } else if (holes <= 2 && maxHeight < 16) {
            adj -= 110 + linesCleared * 10;
          } else {
            adj -= 25;
          }
        }
        if (pieceType === "T" && tspin === 0 && linesCleared > 0) {
          adj -= 65;
        }
        if (isB2bClear && combo > 0) {
          adj += 14 + Math.min(8, combo) * 10;
        }

        if (holes <= 1 && curHeight < 12) {
          if (colHeights[wellCol] === 0) adj += 18;
          if (placedInCol(wellCol) && tsd.tSlots === 0 && linesCleared < 4 && tspin === 0) {
            adj -= holes === 0 ? 26 : 14;
          }
        }
        if (holes === 0) adj += 10;

        const tsdScale =
          holdUpper === "T" || pieceType === "T"
            ? holes <= 1
              ? 1.22
              : 0.72
            : holes === 0
            ? 0.95
            : holes <= 2
            ? 0.55
            : 0.32;
        adj += tsd.adj * tsdScale;
        if (tsd.tSlots > 0 && holes <= 1 && holdUpper === "T") {
          adj += 26;
        }

        return adj;
      },
      holdMarginAdjust({
        pieceUpper,
        holdUpper,
        b2b,
        bestTspinLv,
        altTspinLv,
        altLinesCleared,
        stackHeight,
        holes
      }) {
        if (bestTspinLv > 0) return 46;
        if (
          holdUpper === "T" &&
          (altTspinLv === 2 || (altTspinLv === 1 && b2b >= 2 && altLinesCleared >= 1))
        ) {
          return -22;
        }
        if (holdUpper === "I" && altLinesCleared === 4) return -20;
        if (((typeof holes === "number" && holes >= 3) || stackHeight >= 12) && b2b < 5) {
          return holdUpper === "T" ? 14 : 0;
        }
        if (holdUpper === "T") return 26;
        if (pieceUpper === "T") return !holdUpper ? -26 : -18;
        if (holdUpper === "I") return 26;
        return 0;
      }
    },

    b2bcombo: {
      label: "B2B Combo",
      allowTSpin: true,
      isWellCol: (c, w) => c === w - 1,
      weightScale: { landing: 1.08, holes: 0.96, wells: 1.35 },
      scoreAdjust({
        board,
        w,
        h,
        linesCleared,
        holes,
        coveredBlocks,
        maxHeight,
        colHeights,
        placedInCol,
        tspin,
        combo,
        b2b,
        pieceType,
        holdUpper,
        prevHoles,
        prevStackHeight
      }) {
        const curHoles = prevHoles >= 0 ? prevHoles : holes;
        const curHeight = prevStackHeight >= 0 ? prevStackHeight : maxHeight;
        const wellCol = w - 1;
        let spawnH = 0;
        for (let sc = 3; sc <= 6 && sc < colHeights.length; sc++) {
          if (colHeights[sc] > spawnH) spawnH = colHeights[sc];
        }

        if (curHoles === 0) {
          const tsd =
            maxHeight >= 16 || holes > 8
              ? { adj: 0, tSlots: 0, tBases: 0, wellEdgeSlot: false }
              : scoreTSDTargets(board, w, h, holes, true, 0);
          const inEmergency =
            !(tsd.tSlots > 0 && holes <= 2 && spawnH < 16 && curHeight < 18) &&
            (spawnH >= 16 || curHeight >= 18);
          if (inEmergency) {
            let adj = 0;
            if (tspin === 2 && linesCleared >= 2) {
              adj += (linesCleared === 3 ? 120 : 96) + (b2b > 0 ? 18 : 0);
            } else if (tspin === 2 && linesCleared === 1) {
              adj += 64 + (b2b > 0 ? 14 : 0);
            } else if (tspin === 1 && linesCleared >= 1) {
              adj += 48 + (b2b > 0 ? 16 : 0);
            } else if (linesCleared === 4) {
              adj += 82 + (b2b > 0 ? 16 : 0);
            }
            adj += linesCleared * (curHeight >= 15 ? 24 : 15);
            if (linesCleared > 0 && combo > 0) {
              adj += Math.min(8, combo) * 12;
            }
            if (b2b >= 2 && holes === 0 && spawnH === 16 && curHeight < 19 && linesCleared > 0 && linesCleared < 4 && tspin === 0) {
              adj -= 260;
            }
            if (coveredBlocks > 0) adj -= coveredBlocks * 1.5;
            return adj;
          }

          const b2bBoost = Math.min(16, b2b) * 6;
          const isB2bClear = linesCleared === 4 || (tspin > 0 && linesCleared > 0);
          let adj = 0;
          if (tspin === 2 && linesCleared >= 2) {
            adj += (linesCleared === 3 ? 195 : 175) + b2bBoost;
          } else if (tspin === 2 && linesCleared === 1) {
            adj += 132 + b2bBoost;
          } else if (tspin === 1 && linesCleared >= 1) {
            adj += (linesCleared >= 2 ? 120 : 112) + (b2b > 0 ? 36 : 20) + (combo > 0 ? 24 : 0);
          } else if (linesCleared === 4) {
            adj += 155 + b2bBoost;
          } else if (linesCleared > 0) {
            if (b2b > 0) {
              adj -= 650;
            } else if (holes === 0 && curHeight < 10) {
              adj -= 160 + linesCleared * 14;
            } else if (curHeight >= 10) {
              adj += linesCleared * 14;
            } else {
              adj -= 20;
            }
          } else if (maxHeight >= 9) {
            adj -= (maxHeight - 8) * 11;
          }
          if (pieceType === "T" && tspin === 0 && linesCleared > 0) adj -= 70;
          if (isB2bClear && combo > 0) adj += 22 + Math.min(8, combo) * 14;
          if (curHeight < 18) {
            if (colHeights[wellCol] === 0) adj += 32;
            if (placedInCol(wellCol) && linesCleared < 4 && colHeights[wellCol] <= 2) {
              adj -= b2b > 0 ? 250 : 95;
            }
          }
          if (holes === 0) adj += 36;
          if (coveredBlocks > 0) adj -= coveredBlocks * 6;
          let stackBump = 0;
          let stackMin = 99;
          let stackMax = 0;
          for (let c = 0; c < wellCol; c++) {
            const chC = colHeights[c];
            if (chC < stackMin) stackMin = chC;
            if (chC > stackMax) stackMax = chC;
            if (c + 1 < wellCol) stackBump += Math.abs(chC - colHeights[c + 1]);
          }
          if (stackBump > 4) adj -= (stackBump - 4) * 3;
          const spread = Math.max(0, stackMax - stackMin);
          if (spread > 3) adj -= (spread - 3) * 3;
          if (holes === 0 && linesCleared === 0 && stackMin > 0) {
            adj += Math.min(8, stackMin) * 6;
          }
          const tsdScale =
            maxHeight >= 15 || holes > 1
              ? 0
              : holdUpper === "T" || pieceType === "T"
              ? 0.78
              : holes === 0
              ? 0.48
              : 0.25;
          adj += tsd.adj * tsdScale;
          if (tsd.tSlots > 0 && holes <= 1 && holdUpper === "T" && maxHeight < 12) {
            adj += 16;
          }
          return adj;
        }

        const tsd =
          maxHeight >= 16
            ? { adj: 0, tSlots: 0, tBases: 0, wellEdgeSlot: false }
            : scoreTSDTargets(board, w, h, holes, true, curHoles + 2);
        const inEmergency =
          !(tsd.tSlots > 0 && holes <= curHoles + 1 && spawnH < 14 && curHeight < 14) &&
          (spawnH >= 14 || curHeight >= 13 || (curHoles >= 4 && curHeight >= 12));

        if (inEmergency) {
          let adj = 0;
          if (tspin === 2 && linesCleared >= 2) {
            adj += (linesCleared === 3 ? 118 : 96) + (b2b > 0 ? 18 : 0) + 105;
          } else if (tspin === 2 && linesCleared === 1) {
            adj += 56 + (b2b > 0 ? 14 : 0) + 105;
          } else if (tspin === 1 && linesCleared >= 1) {
            adj += 42 + (b2b > 0 ? 16 : 0) + 85;
          } else if (linesCleared === 4) {
            adj += 74 + (b2b > 0 ? 16 : 0) + 105;
          }
          adj += linesCleared * (curHeight >= 14 ? 24 : 16);
          if (linesCleared > 0 && combo > 0) {
            adj += Math.min(8, combo) * 12;
          }
          if (b2b >= 1 && linesCleared > 0 && linesCleared < 4 && tspin === 0 && curHeight < 14 && spawnH < 14) {
            adj -= 65;
          }
          if (holes < curHoles) adj += (curHoles - holes) * 24;
          else if (holes > curHoles && tsd.tSlots === 0) adj -= (holes - curHoles) * 20;
          if (coveredBlocks > 0) adj -= coveredBlocks * 1.5;
          if (curHeight < 13 && tsd.tSlots > 0 && holes <= curHoles + 1) {
            adj += tsd.adj * 0.7;
          }
          return adj;
        }

        const b2bBoost = Math.min(20, b2b) * 5;
        const isB2bClear = linesCleared === 4 || (tspin > 0 && linesCleared > 0);
        let adj = 0;
        if (tspin === 2 && linesCleared >= 2) {
          adj += (linesCleared === 3 ? 195 : 175) + b2bBoost;
        } else if (tspin === 2 && linesCleared === 1) {
          adj += 135 + b2bBoost;
        } else if (tspin === 1 && linesCleared >= 1) {
          adj += (linesCleared >= 2 ? 134 : 122) + b2bBoost * 0.85 + (combo > 0 ? 18 : 0);
        } else if (linesCleared === 4) {
          adj += 160 + b2bBoost;
        } else if (linesCleared > 0) {
          if (b2b > 0) {
            adj -= 320;
          } else if (holes < curHoles) {
            adj += (curHoles - holes) * 22 + linesCleared * 8;
          } else {
            adj -= 28;
          }
        } else if (maxHeight >= 10) {
          adj -= (maxHeight - 9) * 9;
        }
        if (pieceType === "T" && tspin === 0 && linesCleared > 0) {
          adj -= 52;
        }
        if (isB2bClear && holes < curHoles) {
          adj += (curHoles - holes) * 58;
        } else if (isB2bClear) {
          adj += 22;
        }
        if (isB2bClear && combo > 0) {
          adj += 18 + Math.min(8, combo) * 12;
        }
        if (linesCleared === 0 && holes > curHoles && tsd.tSlots === 0) {
          adj -= (holes - curHoles) * 22;
        }
        if (coveredBlocks > 0) {
          adj -= coveredBlocks * 1.65;
        }
        if (maxHeight < 15) {
          adj += tsd.adj * 1.15;
        }
        if (tsd.tSlots > 0 && holes <= curHoles + 2) {
          if (tsd.wellEdgeSlot) adj += 12;
          if (holdUpper === "T") adj += 22;
        }
        return adj;
      },
      holdMarginAdjust({
        pieceUpper,
        holdUpper,
        combo,
        bestTspinLv,
        altTspinLv,
        altLinesCleared,
        stackHeight,
        holes
      }) {
        if (bestTspinLv > 0) return 55;
        if (
          combo > 0 &&
          ((holdUpper === "T" && altTspinLv > 0 && altLinesCleared >= 1) ||
            (holdUpper === "I" && altLinesCleared === 4))
        ) {
          return -36;
        }
        if (altTspinLv > 0 && altLinesCleared >= 1) {
          return -32;
        }
        if (holdUpper === "I" && altLinesCleared === 4) return -36;
        if (stackHeight >= 16) {
          return 0;
        }
        if ((holdUpper === "T" && stackHeight < 14) || (holdUpper === "I" && holes === 0)) {
          return 18;
        }
        if (pieceUpper === "I" && holdUpper !== "I" && holes === 0) return -22;
        if (pieceUpper === "T" && !holdUpper && stackHeight < 13) return -22;
        return 0;
      }
    },

    quickplay: {
      label: "Quick Play 5000+",
      allowTSpin: true,
      isWellCol: (c, w) => c === w - 1,
      weightScale: { holes: 0.95, wells: 1.32, landing: 1.06 },
      scoreAdjust({
        board,
        w,
        h,
        linesCleared,
        holes,
        coveredBlocks,
        maxHeight,
        colHeights,
        placedInCol,
        tspin,
        combo,
        b2b,
        pieceType,
        holdUpper,
        prevHoles,
        prevStackHeight,
        pendingGarbage
      }) {
        const wc = w - 1;
        const ch = prevHoles >= 0 ? prevHoles : holes;
        const chH = prevStackHeight >= 0 ? prevStackHeight : maxHeight;
        let spawnH = 0;
        for (let c = 3; c <= 6 && c < w; c++) {
          if (colHeights[c] > spawnH) spawnH = colHeights[c];
        }
        const pg = Math.max(0, pendingGarbage || 0);
        const isTPiece = pieceType === "T";
        const isAllMini = tspin > 0 && !isTPiece;
        const hasSurge = b2b >= 5;
        const surgeLines = hasSurge ? Math.min(16, b2b - 1) : 0;

        // 1. Controlled Surge Release: cash out charged Surge when pressured, under heavy garbage, or >= 8 B2B.
        const shouldRelease =
          hasSurge &&
          (spawnH >= 12 ||
            chH >= 11 ||
            ch >= 4 ||
            holes >= 5 ||
            (pg >= 4 && chH >= 9) ||
            b2b >= 8);

        if (shouldRelease) {
          const isB2bClear = linesCleared === 4 || (tspin > 0 && linesCleared > 0);
          let adj = 0;
          if (!isAllMini && tspin === 2 && linesCleared >= 2) {
            adj = (linesCleared === 3 ? 145 : 118) + 16;
          } else if (!isAllMini && tspin === 2 && linesCleared === 1) {
            adj = 68;
          } else if (tspin > 0 && linesCleared >= 1) {
            if (isAllMini) adj = linesCleared >= 2 ? 48 : 12;
            else adj = linesCleared >= 2 ? 58 : 42;
          } else if (linesCleared === 4) {
            adj = 98;
          } else if (linesCleared > 0 && !isB2bClear) {
            adj = surgeLines * 16 + linesCleared * 28;
          }
          if (linesCleared > 0 && combo > 0) {
            adj += Math.min(8, combo) * 12;
          }
          if (prevHoles >= 0) {
            if (holes < ch) adj += (ch - holes) * 24;
            else if (holes > ch) adj -= (holes - ch) * 18;
          }
          if (coveredBlocks > 0) adj -= coveredBlocks * 1.45;
          return adj;
        }

        const tsd =
          maxHeight >= 16
            ? { adj: 0, tSlots: 0, tBases: 0, wellEdgeSlot: false }
            : scoreTSDTargets(board, w, h, holes, true, 1);

        let solidCnt = 0;
        for (let r = h - 1; r >= 0; r--) {
          if (board[r] && board[r][0] === 2 && board[r].every((v) => v === 2)) solidCnt++;
          else break;
        }
        const safeH = Math.max(7, 11 - Math.min(4, solidCnt));

        // 2. Emergency Survival / Downstack mode
        const inEmergency =
          !(tsd.tSlots > 0 && holes <= 2 && chH < safeH && solidCnt < 2) &&
          (spawnH >= safeH + 1 ||
            chH >= safeH ||
            ch >= 4 ||
            holes >= 6 ||
            (ch >= 3 && chH >= safeH - 2) ||
            (pg >= 5 && chH >= safeH - 1));

        if (inEmergency) {
          const effTs = isAllMini && linesCleared === 1 && (b2b < 3 || holes > ch) ? 0 : tspin;
          let adj = 0;
          if (effTs === 2 && linesCleared >= 2) {
            adj = (linesCleared === 3 ? 118 : 96) + (b2b > 0 ? 14 : 0);
          } else if (effTs === 2 && linesCleared === 1) {
            adj = 52 + (b2b > 0 ? 10 : 0);
          } else if (effTs === 1 && linesCleared >= 1) {
            adj = 24;
          } else if (linesCleared === 4) {
            adj = 74 + (b2b > 0 ? 16 : 0);
          }
          adj += linesCleared * (chH >= safeH + 2 || solidCnt >= 2 ? 25 : 15);
          if (b2b === 4 && chH < safeH && (linesCleared === 4 || (tspin > 0 && linesCleared > 0))) {
            adj += 32;
          }
          if (isAllMini && linesCleared >= 2 && holes <= ch) {
            adj += 36;
          }
          if (linesCleared > 0 && combo > 0) {
            adj += Math.min(8, combo) * 11;
          }
          if (
            b2b >= 2 &&
            chH < safeH + (holes <= 1 ? 2 : 0) &&
            holes <= 1 &&
            solidCnt < 2 &&
            pg < 5 &&
            linesCleared > 0 &&
            linesCleared < 4 &&
            tspin === 0
          ) {
            adj -= b2b >= 4 ? 85 : 55;
          }
          if (prevHoles >= 0) {
            if (holes < ch) adj += (ch - holes) * 24;
            else if (holes > ch && tsd.tSlots === 0) adj -= (holes - ch) * 18;
          }
          if (coveredBlocks > 0) adj -= coveredBlocks * 1.45;
          if (chH < safeH + 1 && solidCnt < 2 && tsd.tSlots > 0 && holes <= ch + 1) {
            adj += tsd.adj * 0.72;
          }
          return adj;
        }

        // 3. Offense / B2B-Surge Engine
        const b2bBoost = Math.min(10, b2b) * 5.5;
        const rushSurge = b2b === 4 ? 32 : 0;
        const b2bBreakPen = b2b >= 2 ? -150 : b2b >= 1 ? -90 : -12;
        const effTs = isAllMini && linesCleared === 1 && (b2b < 2 || holes > ch) ? 0 : tspin;
        const isB2bClear = linesCleared === 4 || (effTs > 0 && linesCleared > 0);

        let adj = 0;
        if (effTs === 2 && linesCleared >= 2) {
          adj = (linesCleared === 3 ? 142 : 118) + b2bBoost + rushSurge + (b2b > 0 ? 16 : 0);
        } else if (effTs === 2 && linesCleared === 1) {
          adj = 44 + (b2b > 0 ? 18 : 0);
        } else if (effTs === 1 && linesCleared >= 1) {
          adj = 20 + (b2b > 0 ? 10 : 0);
        } else if (linesCleared === 4) {
          adj = 104 + b2bBoost + rushSurge + (b2b > 0 ? 14 : 0);
        } else if (linesCleared > 0) {
          adj = b2b > 0 ? b2bBreakPen : linesCleared * 10 - (holes === 0 && maxHeight < 11 ? 30 : 0);
        }

        if (isAllMini && linesCleared >= 1) {
          if (holes > ch) adj -= 38;
          else if (linesCleared >= 2) adj += 40 + b2bBoost * 0.5;
          else if (b2b >= 2 && holes < ch) adj += 28;
        }
        if (isTPiece && tspin === 0 && linesCleared > 0) {
          adj -= 45;
        }
        if (isB2bClear && holes < ch) {
          adj += (ch - holes) * 48;
        } else if (isB2bClear) {
          adj += 16;
        }
        if (isB2bClear && combo > 0) {
          adj += 16 + Math.min(8, combo) * 12;
        }
        if (ch === 0 && chH < 15) {
          if (colHeights[wc] === 0) adj += 26;
          if (placedInCol(wc) && linesCleared < 4 && colHeights[wc] <= 2) {
            adj -= b2b > 0 ? 190 : 75;
          }
        }
        if (holes === 0) adj += 22;
        if (linesCleared === 0 && holes > ch && tsd.tSlots === 0) {
          adj -= (holes - ch) * 20;
        }
        if (coveredBlocks > 0) adj -= coveredBlocks * 1.65;
        if (maxHeight < 15) {
          const tsdScale =
            holdUpper === "T" || isTPiece
              ? holes <= ch + 1
                ? 1.15
                : 0.72
              : holes <= ch
              ? 0.92
              : 0.48;
          adj += tsd.adj * tsdScale;
        }
        if (tsd.tSlots > 0 && holes <= ch + 2) {
          if (tsd.wellEdgeSlot) adj += 12;
          if (holdUpper === "T") adj += 22;
        }
        return adj;
      },
      holdMarginAdjust({
        pieceUpper,
        holdUpper,
        b2b,
        bestTspinLv,
        altTspinLv,
        altLinesCleared,
        stackHeight,
        holes
      }) {
        if (bestTspinLv > 0) return 44;
        if (
          holdUpper === "T" &&
          (altTspinLv === 2 || (altTspinLv === 1 && b2b >= 2 && altLinesCleared >= 1))
        ) {
          return -20;
        }
        if (holdUpper === "I" && altLinesCleared === 4) return -16;
        if ((holes >= 3 || stackHeight >= 12) && b2b < 5) {
          return holdUpper === "T" ? 12 : 0;
        }
        if (holdUpper === "T") return 28;
        if (pieceUpper === "T") return !holdUpper ? -28 : -18;
        if (holdUpper === "I") return 20;
        return 0;
      }
    }
  };
})();
