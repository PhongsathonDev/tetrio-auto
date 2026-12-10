/*
 * TETR.IO Auto - input sender, execution state machine & bot loop
 *
 * Loaded after planner.js in the page's MAIN world.
 * Exposes window.__TA_BOT and sets window.__TA_CORE.executor.
 */
(() => {
  "use strict";
  if (window.__TA_BOT) return;

  const TA = window.__TA;
  const core = window.__TA_CORE;
  if (!TA || !core || !core.planner) return;

  const {
    MIN_ACT_MS,
    HUMAN_STYLES,
    settings,
    getStrategy,
    clampActMs,
    bellRandom,
    jitterDelay
  } = core;
  const { fits, evalBoard, boardMetrics, placements, choosePlacement, getPieceKicks, solvePC } =
    core.planner;

  const pendingKeyups = new Map();
  const lastKeyupMap = new Map();
  let lastPushGame = null;
  let lastPushFrame = -1;
  let lastPushTenth = 0;

  function resetInputClock() {
    lastKeyupMap.clear();
    lastPushGame = null;
    lastPushFrame = -1;
    lastPushTenth = 0;
  }

  function readPendingGarbage(S) {
    if (!S) return 0;
    const raw =
      S.impendingdamage != null
        ? S.impendingdamage
        : S.pendingGarbage != null
        ? S.pendingGarbage
        : S.incominggarbage != null
        ? S.incominggarbage
        : S.garbageQueue;
    if (typeof raw === "number") return Math.max(0, raw);
    if (Array.isArray(raw)) {
      let sum = 0;
      for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        if (typeof item === "number") sum += item;
        else if (item && typeof item.amt === "number") sum += item.amt;
        else if (item && typeof item.lines === "number") sum += item.lines;
      }
      return Math.max(0, sum);
    }
    return 0;
  }

  function peekSubframeTenth(game, now) {
    const esm = game && game.esm;
    const curFrame = esm && typeof esm._frame === "number" ? esm._frame : null;
    let tenth;
    if (
      esm &&
      typeof esm._lastFrameTime === "number" &&
      esm._lastFrameTime > 0 &&
      esm._frameLength > 0
    ) {
      const speed = game.lm && game.lm.H && game.lm.H.playbackSpeed ? game.lm.H.playbackSpeed : 1;
      const fl = esm._frameLength / speed;
      const elapsed = Math.max(0, now - esm._lastFrameTime);
      tenth = Math.floor((elapsed / fl) * 10);
    } else {
      const frameMs = 1000 / 60;
      tenth = Math.floor(((now % frameMs) / frameMs) * 10);
    }
    tenth = Math.max(0, Math.min(9, tenth));
    if (curFrame !== null && lastPushGame === game && lastPushFrame === curFrame && tenth < lastPushTenth) {
      tenth = lastPushTenth;
    }
    return tenth;
  }

  function pushHumanKey(game, type, key, now) {
    const esm = game && game.esm;
    const curFrame = esm && typeof esm._frame === "number" ? esm._frame : null;
    const tenth = peekSubframeTenth(game, now);
    const subframe = tenth / 10;
    if (curFrame !== null) {
      lastPushGame = game;
      lastPushFrame = curFrame;
      lastPushTenth = tenth;
    }
    esm.Push(type, { key, subframe });
    const exactFrame = curFrame !== null ? curFrame + subframe : null;
    if (type === "keyup") {
      const act = clampActMs(settings.speedMs);
      const fastMaster =
        settings.humanStyle === "master" && act <= 12 && (!esm || esm._type !== "socket");
      const isMove = key === "moveLeft" || key === "moveRight";
      if (fastMaster) {
        const hi = isMove ? 18 : 22;
        const lo = 10;
        lastKeyupMap.set(key, {
          game,
          at: now,
          exactFrame,
          cooldownMs: bellRandom(lo, hi),
          minGapFrames: isMove ? 0.9 : 1.0
        });
      } else {
        const hi = isMove
          ? Math.min(48, Math.max(28, act * 0.42))
          : Math.min(58, Math.max(32, act * 0.48));
        const lo = Math.min(30, hi * 0.68);
        lastKeyupMap.set(key, {
          game,
          at: now,
          exactFrame,
          cooldownMs: bellRandom(lo, hi),
          minGapFrames: isMove ? 1.8 : 2.0
        });
      }
    }
    return { exactFrame, subframe };
  }

  function computeHumanDwell(key, game) {
    const act = clampActMs(settings.speedMs);
    const fastMaster =
      settings.humanStyle === "master" && act <= 12 && (!game || !game.esm || game.esm._type !== "socket");
    if (fastMaster) {
      return { ms: bellRandom(16, 26), minFrames: 1.2 };
    }
    if (key === "moveLeft" || key === "moveRight") {
      const hi = Math.min(48, Math.max(38, act * 0.5));
      const lo = Math.min(36, hi * 0.8);
      return { ms: bellRandom(lo, hi), minFrames: 2.0, maxFrames: 3.0 };
    }
    const hi = Math.min(112, Math.max(60, act * 0.95));
    const lo = Math.min(54, hi * 0.60);
    return { ms: bellRandom(lo, hi), minFrames: 2.5, maxFrames: 0 };
  }

  function flushKeyups(now, forceAll = false) {
    for (const [key, entry] of pendingKeyups.entries()) {
      if (!entry.game || !entry.game.esm || (entry.game.gsm && entry.game.gsm.destroyed)) {
        pendingKeyups.delete(key);
        continue;
      }
      const staleGame =
        !entry.game.gsm ||
        !entry.game.gsm.playing ||
        entry.game.gsm.pause ||
        (bot.game && entry.game !== bot.game);
      if (!forceAll && !staleGame) {
        const hasExact =
          entry.downExactFrame != null &&
          entry.game.esm &&
          typeof entry.game.esm._frame === "number";
        const curExact = hasExact
          ? entry.game.esm._frame + peekSubframeTenth(entry.game, now) / 10
          : null;
        const hitMaxFrames =
          hasExact &&
          entry.maxFrames > 0 &&
          curExact >= entry.downExactFrame &&
          curExact - entry.downExactFrame >= entry.maxFrames;
        if (!hitMaxFrames) {
          if (now < entry.releaseAt) continue;
          if (hasExact) {
            if (curExact >= entry.downExactFrame && curExact - entry.downExactFrame < entry.minFrames) {
              continue;
            }
          } else if (now - entry.downAt < entry.minFrames * (1000 / 60)) {
            continue;
          }
        }
      }
      try {
        pushHumanKey(entry.game, "keyup", key, now);
      } catch (e) {
        /* ignore */
      }
      pendingKeyups.delete(key);
    }
  }

  function hasHeldMoveKey() {
    return pendingKeyups.has("moveLeft") || pendingKeyups.has("moveRight") || !!bot.moveHeldKey;
  }

  function canPressHumanKey(game, key, now) {
    if (pendingKeyups.has(key)) return false;
    if ((key === "moveLeft" || key === "moveRight") && hasHeldMoveKey()) return false;
    const prevUp = lastKeyupMap.get(key);
    if (!prevUp || (prevUp.game && prevUp.game !== game)) return true;
    if (now - prevUp.at < prevUp.cooldownMs) return false;
    if (prevUp.exactFrame != null && game && game.esm && typeof game.esm._frame === "number") {
      const curExact = game.esm._frame + peekSubframeTenth(game, now) / 10;
      if (curExact >= prevUp.exactFrame && curExact - prevUp.exactFrame < prevUp.minGapFrames) {
        return false;
      }
    } else if (now - prevUp.at < prevUp.minGapFrames * (1000 / 60)) {
      return false;
    }
    return true;
  }

  function send(game, keys, human = false) {
    if (human && keys.length === 1) {
      const key = keys[0];
      const now = performance.now();
      if (!canPressHumanKey(game, key, now)) return false;
      const downInfo = pushHumanKey(game, "keydown", key, now);
      const dwell = computeHumanDwell(key, game);
      pendingKeyups.set(key, {
        game,
        releaseAt: now + dwell.ms,
        downAt: now,
        downExactFrame: downInfo.exactFrame,
        minFrames: dwell.minFrames,
        maxFrames: dwell.maxFrames || 0
      });
      bot.lastKeyAt = now;
      return true;
    }
    if (human && keys.length > 1) {
      const now = performance.now();
      for (let i = 0; i < keys.length; i++) {
        if (!canPressHumanKey(game, keys[i], now)) return false;
      }
      const esm = game && game.esm;
      const curFrame = esm && typeof esm._frame === "number" ? esm._frame : null;
      let tenth = peekSubframeTenth(game, now);
      let slotsNeeded = 0;
      for (let i = 0; i < keys.length; i++) {
        if (i > 0) slotsNeeded += 2;
        if (keys.indexOf(keys[i], i + 1) !== -1) slotsNeeded += 1;
      }
      if (tenth + slotsNeeded > 9) return false;
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        const hasRepeatLater = keys.indexOf(key, i + 1) !== -1;
        if (i > 0) tenth += 2;
        if (curFrame !== null) {
          lastPushGame = game;
          lastPushFrame = curFrame;
          lastPushTenth = tenth;
        }
        esm.Push("keydown", { key, subframe: tenth / 10 });
        if (hasRepeatLater) {
          tenth += 1;
          lastPushTenth = tenth;
          esm.Push("keyup", { key, subframe: tenth / 10 });
        } else {
          const dwell = computeHumanDwell(key, game);
          pendingKeyups.set(key, {
            game,
            releaseAt: now + dwell.ms,
            downAt: now,
            downExactFrame: curFrame !== null ? curFrame + tenth / 10 : null,
            minFrames: dwell.minFrames,
            maxFrames: dwell.maxFrames || 0
          });
        }
      }
      bot.lastKeyAt = now;
      return true;
    }
    // Different tenth-frame subframes keep batch events ordered inside Bot mode.
    let tenth = 0;
    for (let i = 0; i < keys.length; i++) {
      tenth = Math.min(9, tenth + 1);
      const subframe = tenth / 10;
      game.esm.Push("keydown", { key: keys[i], subframe });
      game.esm.Push("keyup", { key: keys[i], subframe });
    }
    bot.lastKeyAt = performance.now();
    return true;
  }

  const bot = {
    on: false,
    game: null,
    serial: -1,
    plan: null,
    dropped: false,
    droppedAt: 0,
    holdUsed: -1,
    thoughtSerial: -1,
    pending: null,
    stuck: 0,
    nextAt: 0,
    lastKeyAt: -1000,
    moveStreak: 0,
    moveDir: 0,
    moveHeldKey: null,
    moveHeldGame: null,
    moveHeldWallX: 0,
    moveHeldLastX: 0,
    moveHeldMovedAt: 0,
    moveHeldDownAt: 0,
    moveHeldDownExactFrame: null,
    moveHeldMoved: false,
    moveHeldReleaseAt: 0,
    softDropHeld: false,
    softDropGame: null,
    softDropDownAt: 0,
    softDropDownExactFrame: null,
    combo: 0,
    b2b: 0,
    prevLines: 0,
    pieces: 0,
    basePieces: 0,
    baseLines: 0,
    firstAt: 0,
    estGravity: 0.02,
    lastY: null,
    lastYAt: 0,
    lastYSerial: -1,
    isReplan: false,
    replanCount: 0,
    stallResets: 0,
    lastUI: 0,
    lastRetry: 0,
    lastReselect: 0,
    status: "idle",
    lastError: null,
    sessionLog: null
  };

  const LOG_LS_KEY = "__tetrio_auto_logs_v1";
  const MAX_SESSION_LOGS = 15;
  const sessionLogs = (() => {
    try {
      const raw = localStorage.getItem(LOG_LS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(-MAX_SESSION_LOGS) : [];
    } catch {
      return [];
    }
  })();

  function saveSessionLogs() {
    try {
      localStorage.setItem(LOG_LS_KEY, JSON.stringify(sessionLogs.slice(-MAX_SESSION_LOGS)));
    } catch {}
  }

  function newSessionLog() {
    return {
      startedAt: new Date().toISOString(),
      strategy: settings.strategy,
      mode: settings.mode,
      style: settings.mode === "human" ? settings.humanStyle : null,
      speedMs: settings.speedMs,
      pieces: 0,
      lines: 0,
      holds: 0,
      dasCount: 0,
      quads: 0,
      tsd: 0,
      tss: 0,
      tst: 0,
      minis: 0,
      singles: 0,
      doubles: 0,
      triples: 0,
      maxB2B: 0,
      maxCombo: 0,
      replanCount: 0,
      stallResets: 0,
      b2bBreaks: [],
      events: [],
      web: null
    };
  }

  function readWebStats(S) {
    const st = S && S.stats ? S.stats : null;
    if (!st) return null;
    const c = st.clears || {};
    const f = st.finesse || {};
    const g = st.garbage || {};
    return {
      pieces: st.piecesplaced || 0,
      lines: st.lines || 0,
      holds: st.holds || 0,
      inputs: st.inputs || 0,
      btb: typeof st.btb === "number" ? st.btb : typeof S.btb === "number" ? S.btb : null,
      topBtb: typeof st.topbtb === "number" ? st.topbtb : null,
      combo: typeof st.combo === "number" ? st.combo : typeof S.combo === "number" ? S.combo : null,
      topCombo: typeof st.topcombo === "number" ? st.topcombo : null,
      finesseFaults: typeof f.faults === "number" ? f.faults : null,
      finessePerfect: typeof f.perfectpieces === "number" ? f.perfectpieces : null,
      sent: typeof g.sent === "number" ? g.sent : null,
      attack: typeof g.attack === "number" ? g.attack : null,
      received: typeof g.received === "number" ? g.received : null,
      clears: {
        singles: c.singles || 0,
        doubles: c.doubles || 0,
        triples: c.triples || 0,
        quads: c.quads || 0,
        tsm: c.minitspins || 0,
        tsms: c.minitspinsingles || 0,
        tss: c.tspinsingles || 0,
        tsmd: c.minitspindoubles || 0,
        tsd: c.tspindoubles || 0,
        tst: c.tspintriples || 0,
        pc: c.allclear || 0
      }
    };
  }

  function finalizeSessionLog(now) {
    const log = bot.sessionLog;
    if (!log || log.pieces < 5) {
      bot.sessionLog = null;
      return null;
    }
    const sec = bot.firstAt > 0 ? Math.max(0.1, (now - bot.firstAt) / 1000) : 0;
    log.durationSec = Math.round(sec * 10) / 10;
    log.pps = sec > 0 ? Math.round((log.pieces / sec) * 100) / 100 : 0;
    log.lpm = sec > 0 ? Math.round(((log.lines / sec) * 60) * 10) / 10 : 0;
    sessionLogs.push(log);
    if (sessionLogs.length > MAX_SESSION_LOGS) {
      sessionLogs.splice(0, sessionLogs.length - MAX_SESSION_LOGS);
    }
    saveSessionLogs();
    bot.sessionLog = null;
    try {
      console.info("[TETR.IO Auto] Session summary:", log);
    } catch {}
    return log;
  }

  function releaseSoftDrop() {
    const wasHeld = bot.softDropHeld;
    if (wasHeld && bot.softDropGame && bot.softDropGame.esm) {
      try {
        if (settings.mode === "human" || bot.softDropGame.esm._type === "socket") {
          pushHumanKey(bot.softDropGame, "keyup", "softDrop", performance.now());
        } else {
          bot.softDropGame.esm.Push("keyup", { key: "softDrop", subframe: 0.9 });
        }
      } catch (e) {
        /* ignore */
      }
    }
    bot.softDropHeld = false;
    bot.softDropGame = null;
    bot.softDropDownAt = 0;
    bot.softDropDownExactFrame = null;
    return wasHeld;
  }

  function releaseMoveKey(forceAll = false) {
    if (!bot.moveHeldKey) return false;
    const now = performance.now();
    const staleGame =
      bot.moveHeldGame &&
      (!bot.moveHeldGame.gsm ||
        bot.moveHeldGame.gsm.destroyed ||
        !bot.moveHeldGame.gsm.playing ||
        bot.moveHeldGame.gsm.pause ||
        (bot.game && bot.moveHeldGame !== bot.game));
    if (!forceAll && !staleGame && bot.moveHeldGame && bot.moveHeldGame.esm) {
      const fastMaster =
        bot.moveHeldGame.esm._type !== "socket" &&
        settings.humanStyle === "master" &&
        clampActMs(settings.speedMs) <= 12;
      const minFrames = fastMaster ? 1.3 : 2.0;
      const minMs = fastMaster ? 22 : 34;
      if (bot.moveHeldDownExactFrame != null && typeof bot.moveHeldGame.esm._frame === "number") {
        const curExact = bot.moveHeldGame.esm._frame + peekSubframeTenth(bot.moveHeldGame, now) / 10;
        if (curExact >= bot.moveHeldDownExactFrame && curExact - bot.moveHeldDownExactFrame < minFrames) {
          return false;
        }
      } else if (now - bot.moveHeldDownAt < minMs) {
        return false;
      }
    }
    if (bot.moveHeldGame && bot.moveHeldGame.esm) {
      try {
        if (settings.mode === "human" || bot.moveHeldGame.esm._type === "socket") {
          pushHumanKey(bot.moveHeldGame, "keyup", bot.moveHeldKey, now);
        } else {
          bot.moveHeldGame.esm.Push("keyup", { key: bot.moveHeldKey, subframe: 0.9 });
        }
      } catch (e) {
        /* ignore */
      }
    }
    bot.moveHeldKey = null;
    bot.moveHeldGame = null;
    bot.moveHeldWallX = 0;
    bot.moveHeldLastX = 0;
    bot.moveHeldMovedAt = 0;
    bot.moveHeldDownAt = 0;
    bot.moveHeldDownExactFrame = null;
    bot.moveHeldMoved = false;
    bot.moveHeldReleaseAt = 0;
    bot.lastKeyAt = now;
    if (bot.sessionLog) bot.sessionLog.dasCount++;
    return true;
  }

  function tryHardDrop(game, now, isHuman, nextWait, statusText = "playing", curLk = 0) {
    releaseSoftDrop();
    releaseMoveKey(false);
    flushKeyups(now, false);
    // Do not hardDrop while a horizontal key is still held down, or DAS can bleed across spawn.
    if (isHuman && hasHeldMoveKey() && curLk < 28) {
      return false;
    }
    if (!send(game, ["hardDrop"], isHuman)) return false;
    bot.lastKeyAt = now;
    bot.dropped = true;
    bot.droppedAt = now;
    bot.pieces++;
    bot.status = statusText;
    bot.nextAt = now + nextWait;
    return true;
  }

  function resetPieceState(forceAll = true) {
    releaseSoftDrop();
    releaseMoveKey(forceAll);
    bot.plan = null;
    bot.dropped = false;
    bot.holdUsed = -1;
    bot.pending = null;
    bot.stuck = 0;
    bot.nextAt = 0;
    bot.moveStreak = 0;
    bot.moveDir = 0;
    bot.isReplan = false;
    bot.replanCount = 0;
    bot.stallResets = 0;
  }

  function computeClearance(board, game, type, r, x, curY) {
    const cells = getPieceCells(game, type, r);
    if (!cells) return 0;
    let fy = curY;
    while (fits(board, cells, x, fy + 1)) fy++;
    return Math.max(0, fy - curY);
  }

  function canApplyStep(game, board, type, r, x, curY, stepKey) {
    const cells = getPieceCells(game, type, r);
    if (!cells) return false;
    if (stepKey === "moveLeft") return fits(board, cells, x - 1, curY);
    if (stepKey === "moveRight") return fits(board, cells, x + 1, curY);
    const dr = stepKey === "rotateCW" ? 1 : stepKey === "rotateCCW" ? 3 : 2;
    const nr = (r + dr) & 3;
    const nCells = getPieceCells(game, type, nr);
    if (!nCells) return false;
    const kicks = getPieceKicks(type, r, nr);
    for (let k = 0; k < kicks.length; k++) {
      if (fits(board, nCells, x + kicks[k][0], curY + kicks[k][1])) return true;
    }
    return false;
  }

  function getPieceCells(game, type, r) {
    const def = game.fm && game.fm.GetPieceDefinition(type, r, true);
    if (!def || !def.data) return null;
    return def.data.map(([cx, cy]) => [cx - def.dx, cy - def.dy]);
  }

  function findDasTarget(game, board, type, r, fromX, targetX, pyCeil, estGravity = 0.02) {
    const dx = targetX - fromX;
    if (Math.abs(dx) < 2) return null;
    const cells = getPieceCells(game, type, r);
    if (!cells) return null;
    const w = board && board[0] ? board[0].length : 10;
    let minOx = Infinity;
    let maxOx = -Infinity;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i][0] < minOx) minOx = cells[i][0];
      if (cells[i][0] > maxOx) maxOx = cells[i][0];
    }
    const minX = -minOx;
    const maxX = w - 1 - maxOx;
    const dir = dx > 0 ? 1 : -1;
    const wallX = dir < 0 ? minX : maxX;
    if (targetX !== wallX && targetX !== wallX - dir) return null;
    if (estGravity >= 4.0) {
      let simY = pyCeil;
      for (let tx = fromX; ; tx += dir) {
        if (!fits(board, cells, tx, simY)) return null;
        while (fits(board, cells, tx, simY + 1)) simY++;
        if (tx === wallX) break;
      }
      return { key: dir > 0 ? "moveRight" : "moveLeft", wallX };
    }
    const extraFall = Math.min(3, Math.max(1, Math.ceil(estGravity * 8)));
    let simY = pyCeil;
    for (let tx = fromX; ; tx += dir) {
      if (!fits(board, cells, tx, simY)) return null;
      if (estGravity < 0.15) {
        if (!fits(board, cells, tx, pyCeil + 1)) {
          return null;
        }
      } else {
        let dropped = 0;
        while (dropped < extraFall && fits(board, cells, tx, simY + 1)) {
          simY++;
          dropped++;
        }
      }
      if (tx === wallX) break;
    }
    return { key: dir > 0 ? "moveRight" : "moveLeft", wallX };
  }

  function startDasHold(game, key, wallX, curX, now, useHumanTiming) {
    if (hasHeldMoveKey()) return false;
    if (useHumanTiming && !canPressHumanKey(game, key, now)) return false;
    let exactFrame = null;
    if (useHumanTiming) {
      exactFrame = pushHumanKey(game, "keydown", key, now).exactFrame;
    } else {
      game.esm.Push("keydown", { key, subframe: 0.1 });
    }
    bot.moveHeldKey = key;
    bot.moveHeldGame = game;
    bot.moveHeldWallX = wallX;
    bot.moveHeldLastX = curX;
    bot.moveHeldMovedAt = now;
    bot.moveHeldDownAt = now;
    bot.moveHeldDownExactFrame = exactFrame;
    bot.moveHeldMoved = false;
    bot.moveHeldReleaseAt = 0;
    bot.lastKeyAt = now;
    if (bot.sessionLog) bot.sessionLog.dasCount++;
    return true;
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
      flushKeyups(now, true);
      resetInputClock();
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
      flushKeyups(now, true);
      resetInputClock();
      return;
    }

    if (!S.playing) {
      bot.status = S.gameoverreason ? "game over - " + S.gameoverreason : "not playing";
      resetPieceState();
      flushKeyups(now, true);
      resetInputClock();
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
      pendingKeyups.clear();
      resetInputClock();
      return;
    }
    if (!bot.on) {
      bot.status = "ready";
      return;
    }
    if (S.pause) {
      releaseSoftDrop();
      releaseMoveKey(true);
      flushKeyups(now, true);
      bot.status = "paused";
      return;
    }
    if (!S.started) {
      bot.status = "starting";
      return;
    }
    if (game.fm && typeof game.fm.IsSleep === "function" && game.fm.IsSleep()) {
      releaseSoftDrop();
      releaseMoveKey(false);
      bot.status = "spawning";
      return;
    }

    const serial = S.stats ? S.stats.piecesplaced : 0;
    const totalLines = S.stats ? S.stats.lines : 0;
    if (serial !== bot.serial) {
      if (bot.serial === -1 || serial < bot.serial) {
        const isNewGame = bot.serial !== -1 && serial < bot.serial;
        finalizeSessionLog(now);
        bot.sessionLog = newSessionLog();
        bot.firstAt = now;
        bot.pieces = 0;
        bot.basePieces = isNewGame ? 0 : serial;
        bot.baseLines = isNewGame ? 0 : totalLines;
        bot.combo = 0;
        bot.b2b = 0;
        bot.prevLines = totalLines;
        bot.thoughtSerial = -1;
        bot.estGravity = 0.02;
        bot.lastY = null;
        bot.lastYSerial = -1;
      } else {
        if (!bot.sessionLog) bot.sessionLog = newSessionLog();
        const log = bot.sessionLog;
        const cleared = Math.max(0, totalLines - bot.prevLines);
        const prevB2B = bot.b2b;
        const prevCombo = bot.combo;
        const lastPlan = bot.plan
          ? {
              type: bot.plan.type || null,
              tspinLv: bot.plan.tspinLv || 0,
              useDas: !!bot.plan.useDas
            }
          : null;
        const web = readWebStats(S);
        if (web) log.web = web;
        bot.prevLines = totalLines;
        log.pieces++;
        log.lines += cleared;
        if (cleared > 0) {
          bot.combo++;
          if (bot.combo > log.maxCombo) log.maxCombo = bot.combo;
          const tsLv = lastPlan ? lastPlan.tspinLv : 0;
          let isB2bBreak = false;
          if (tsLv === 2) {
            if (cleared >= 3) log.tst++;
            else if (cleared === 2) log.tsd++;
            else log.tss++;
            bot.b2b++;
          } else if (tsLv === 1) {
            log.minis++;
            bot.b2b++;
          } else if (cleared === 4) {
            log.quads++;
            bot.b2b++;
          } else {
            if (cleared === 1) log.singles++;
            else if (cleared === 2) log.doubles++;
            else if (cleared === 3) log.triples++;
            if (prevB2B > 0) {
              isB2bBreak = true;
              if (log.b2bBreaks.length < 25) {
                const m = S.board ? boardMetrics(S.board) : { stackHeight: 0, holes: 0 };
                log.b2bBreaks.push({
                  piece: serial,
                  type: lastPlan ? lastPlan.type : null,
                  b2bBefore: prevB2B,
                  cleared,
                  maxH: m.stackHeight,
                  holes: m.holes,
                  webBtb: web ? web.btb : null
                });
              }
            }
            bot.b2b = 0;
          }
          if (web && typeof web.btb === "number") {
            if (web.btb > 0 && bot.b2b === 0) bot.b2b = web.btb;
            else if (web.btb === 0 && bot.b2b > 1) bot.b2b = 0;
          }
          if (bot.b2b > log.maxB2B) log.maxB2B = bot.b2b;
          if (log.events.length < 60) {
            const m = S.board ? boardMetrics(S.board) : { stackHeight: 0, holes: 0 };
            log.events.push({
              piece: serial,
              type: lastPlan ? lastPlan.type : null,
              cleared,
              kind: isB2bBreak ? "b2b_break" : "clear",
              ext: {
                b2b: bot.b2b,
                prevB2B,
                combo: bot.combo,
                tspinLv: tsLv,
                useDas: lastPlan ? lastPlan.useDas : false
              },
              web: web
                ? { btb: web.btb, combo: web.combo, sent: web.sent, faults: web.finesseFaults }
                : null,
              maxH: m.stackHeight,
              holes: m.holes
            });
          }
        } else {
          if (prevCombo >= 2 && log.events.length < 60) {
            const m = S.board ? boardMetrics(S.board) : { stackHeight: 0, holes: 0 };
            log.events.push({
              piece: serial,
              type: lastPlan ? lastPlan.type : null,
              cleared: 0,
              kind: "combo_break",
              ext: { b2b: bot.b2b, prevCombo, combo: 0 },
              web: web
                ? { btb: web.btb, combo: web.combo, sent: web.sent, faults: web.finesseFaults }
                : null,
              maxH: m.stackHeight,
              holes: m.holes
            });
          }
          bot.combo = 0;
        }
      }
      bot.serial = serial;
      resetPieceState();
      if (bot.firstAt === 0) bot.firstAt = now;
    }

    if (bot.dropped) {
      if (now - bot.droppedAt > (S.falling ? 400 : 2500)) {
        bot.dropped = false;
        bot.plan = null;
      } else {
        return;
      }
    }

    const piece = S.falling;
    if (!piece || !Number.isFinite(piece.x) || !Number.isFinite(piece.r)) {
      bot.status = "spawning";
      return;
    }

    // Measure falling speed from live piece.y deltas (works across solo/Zenith/Master/online).
    const curLk = piece.locking || 0;
    if (typeof piece.y === "number") {
      if (bot.lastYSerial !== serial) {
        bot.lastYSerial = serial;
        bot.lastY = piece.y;
        bot.lastYAt = now;
        if (!bot.softDropHeld && piece.y >= 20 && curLk > 0) {
          bot.estGravity = Math.max(bot.estGravity, 20);
        }
      } else if (!bot.softDropHeld && curLk === 0) {
        if (bot.lastY != null && piece.y > bot.lastY + 0.001 && now > bot.lastYAt) {
          const dtFrames = (now - bot.lastYAt) / (1000 / 60);
          const sampleG = (piece.y - bot.lastY) / Math.max(0.1, dtFrames);
          if (sampleG > bot.estGravity) {
            bot.estGravity = 0.25 * bot.estGravity + 0.75 * sampleG;
          } else {
            bot.estGravity = 0.7 * bot.estGravity + 0.3 * sampleG;
          }
          bot.lastY = piece.y;
          bot.lastYAt = now;
        } else if (bot.lastY == null || piece.y < bot.lastY - 0.001) {
          bot.lastY = piece.y;
          bot.lastYAt = now;
        }
      } else {
        bot.lastY = piece.y;
        bot.lastYAt = now;
      }
    }

    const isHuman = settings.mode === "human";
    const styleCfg = HUMAN_STYLES[settings.humanStyle] || HUMAN_STYLES.balanced;
    const skill = isHuman ? Math.max(0, Math.min(1, ((styleCfg.beam || 5) - 2) / 6)) : 1;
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
      const minF = strictNet
        ? 36
        : settings.humanStyle === "master" && act < 18
        ? Math.max(4, Math.min(floorMs, act * 1.15))
        : floorMs;
      return Math.max(minF, jitterDelay(act * mult, 0.24));
    };

    const wakeupLk = isHuman ? Math.round(21 - 7 * skill) : 14;
    const earlyLockWakeup =
      curLk >= wakeupLk &&
      !bot.pending &&
      !hasHeldMoveKey() &&
      bot.plan &&
      (!isHuman || now - bot.lastKeyAt >= (piece.x === bot.plan.x && piece.r === bot.plan.r ? 28 : 36));

    if (now < bot.nextAt && !earlyLockWakeup) return;

    // Wait for the game to acknowledge the previous action before
    // sending the next one (prevents double moves at low frame rates).
    if (bot.pending) {
      const done =
        bot.pending.kind === "move"
          ? piece.x !== bot.pending.fromX
          : piece.r !== bot.pending.fromR;
      if (!done) {
        const fastBlockedMs = strictNet ? 160 : isHuman ? Math.max(48, Math.min(85, act * 0.6)) : 35;
        const fastBlocked =
          (curLk > 0 || (!strictNet && bot.estGravity >= 0.25)) &&
          now - bot.pending.at >= fastBlockedMs;
        if (!fastBlocked && now - bot.pending.at < ackTimeout) return;
        bot.pending = null;
        if ((bot.estGravity >= 0.25 || curLk > 0) && bot.replanCount < 4 && curLk < 24) {
          releaseSoftDrop();
          releaseMoveKey(false);
          flushKeyups(now, false);
          bot.plan = null;
          bot.isReplan = true;
          bot.replanCount++;
          if (bot.sessionLog) bot.sessionLog.replanCount++;
          bot.stuck = 0;
          return;
        }
        bot.stuck++;
        if (bot.plan && bot.plan.preMoves > 0) {
          bot.plan.preMoves = 0;
        }
        if (bot.stuck > 3 || bot.replanCount >= 4 || curLk >= 24) {
          if (!tryHardDrop(game, now, isHuman, stepDelay(), "dropped (stuck)", curLk)) return;
          if (typeof window !== "undefined" && window.__TA_TELEMETRY && bot._lastPlanTrace) {
            bot._lastPlanTrace.stuckDrop = true;
          }
          return;
        }
      } else {
        bot.pending = null;
        bot.stuck = 0;
      }
    }

    if (bot.moveHeldKey) {
      if (piece.x !== bot.moveHeldLastX) {
        bot.moveHeldLastX = piece.x;
        bot.moveHeldMovedAt = now;
        bot.moveHeldMoved = true;
      }
      if (piece.x === bot.moveHeldWallX) {
        const fastDasRelease =
          !strictNet && isHuman && settings.humanStyle === "master" && act <= 12 && bot.moveHeldMoved;
        if (isHuman && (piece.locking || 0) === 0 && !fastDasRelease) {
          if (bot.moveHeldReleaseAt === 0) {
            bot.moveHeldReleaseAt = now + bellRandom(12, 34);
            return;
          }
          if (now < bot.moveHeldReleaseAt) return;
        }
        if (!releaseMoveKey(false)) return;
        bot.pending = null;
        bot.stuck = 0;
        bot.moveStreak = 0;
        bot.moveDir = 0;
        const planX = bot.plan ? bot.plan.x : piece.x;
        if (piece.x === planX) {
          const wait = fastDasRelease
            ? stepDelay(0.25, 4)
            : strictNet
            ? stepDelay(0.32, 36)
            : isHuman
            ? stepDelay(0.28, 24)
            : 20;
          bot.nextAt = now + wait;
        } else {
          const wait = strictNet
            ? stepDelay(0.48, 42)
            : isHuman
            ? stepDelay(0.36, 22)
            : Math.max(24, act);
          bot.nextAt = now + wait;
        }
        return;
      }
      bot.moveHeldReleaseAt = 0;
      const waitLimit = bot.moveHeldMoved
        ? strictNet
          ? 200
          : 120
        : curLk > 0
        ? strictNet
          ? 160
          : 110
        : strictNet
        ? 360
        : 260;
      if (now - bot.moveHeldMovedAt >= waitLimit || (!bot.moveHeldMoved && curLk >= 16)) {
        if (!releaseMoveKey(curLk >= 16 || now - bot.moveHeldMovedAt >= waitLimit + 500)) return;
        if (bot.plan) bot.plan.useDas = false;
        bot.nextAt = now + (strictNet ? 36 : 24);
        return;
      }
      return;
    }

    if (!bot.plan) {
      const visibleH = S.setoptions && S.setoptions.boardheight ? S.setoptions.boardheight : 20;
      const boardH = S.board ? S.board.length : 40;
      const { stackHeight, holes } = boardMetrics(S.board);

      const strat = getStrategy(settings.strategy);
      const allowSoftDrop = typeof piece.y === "number";
      const allowTucks = settings.tucks && allowSoftDrop;
      const allowTSpin = allowSoftDrop && (settings.tucks || !!strat.allowTSpin);
      const holdUpper = S.hold ? String(S.hold).toUpperCase() : "";
      const nextType = S.bag && S.bag.length ? S.bag[0] : null;
      const nextNextType = S.bag && S.bag.length > 1 ? S.bag[1] : null;
      const next3Type = S.bag && S.bag.length > 2 ? S.bag[2] : null;

      const curY = Math.max(0, Math.min(boardH - 1, Math.ceil(piece.y || 0)));
      const clearance = computeClearance(S.board, game, piece.type, piece.r, piece.x, curY);
      const g = bot.estGravity;
      const pendingGarbage = readPendingGarbage(S);
      const availFrames =
        curLk > 0 ? Math.max(0, 30 - curLk) : g > 0.05 ? clearance / g + 18 : 999;
      const urgent = availFrames < 55 || curLk > 0 || g >= 0.25;
      const pressureUrgent = urgent || g >= 0.12 || availFrames < 85 || pendingGarbage >= 4 || stackHeight >= 13;
      const useBfs = bot.isReplan || curLk > 0 || clearance <= 6 || g >= 0.25;

      const stepMs = isHuman ? act * 0.85 : act;
      const stepFrames = Math.max(1, stepMs / (1000 / 60));
      const fallPerStep =
        g >= 4 ? boardH : g >= 0.15 ? Math.max(1, Math.round(g * stepFrames)) : 0;

      let preThinkMs = 0;
      if (isHuman && !bot.isReplan && bot.thoughtSerial !== serial) {
        const heightFactor = 1 + Math.min(0.35, (stackHeight / visibleH) * 0.35);
        const holdDiscount = bot.holdUsed === serial ? 0.65 : 1;
        let think =
          act * bellRandom(styleCfg.thinkMin, styleCfg.thinkMax) * heightFactor * holdDiscount;
        const pauseProb = pressureUrgent ? 0 : styleCfg.pauseChance;
        if (Math.random() < pauseProb) {
          const pauseScale = Math.min(1.4, Math.max(0.35, act / 55));
          think += bellRandom(styleCfg.pauseMin, styleCfg.pauseMax) * pauseScale;
        }
        if (urgent) {
          const factor = Math.max(0, Math.min(1, (availFrames - 22) / 33));
          think *= factor;
        } else if (pressureUrgent) {
          const availScale = availFrames < 85 ? Math.max(0.25, (availFrames - 20) / 65) : 1;
          think *= Math.min(availScale, pendingGarbage >= 6 || stackHeight >= 14 ? 0.62 : 0.78);
        }
        const baseFloor = strictNet
          ? 34
          : settings.humanStyle === "master" && act < 18
          ? Math.max(6, Math.min(18, act * 1.35))
          : 18;
        const urgentFloor = urgent ? act * (1.35 - 1.13 * skill) : 0;
        preThinkMs = Math.max(baseFloor, urgentFloor, think);
      }

      const initDrop =
        useBfs && g >= 0.15 && curLk === 0
          ? g >= 4
            ? boardH
            : Math.floor(g * (preThinkMs / (1000 / 60)))
          : 0;
      let searchY = curY;
      const curCells = getPieceCells(game, piece.type, piece.r);
      if (initDrop > 0 && curCells) {
        let d = 0;
        while (d < initDrop && fits(S.board, curCells, piece.x, searchY + 1)) {
          searchY++;
          d++;
        }
      }
      if (useBfs && curCells && !fits(S.board, curCells, piece.x, searchY)) {
        const floorY = Math.max(0, Math.min(boardH - 1, Math.floor(piece.y || 0)));
        if (fits(S.board, curCells, piece.x, floorY)) {
          searchY = floorY;
        } else if (searchY > 0 && fits(S.board, curCells, piece.x, searchY - 1)) {
          searchY = searchY - 1;
        }
      }

      const lockResetsUsed =
        typeof piece.lockResets === "number"
          ? piece.lockResets
          : typeof piece.lockresets === "number"
          ? piece.lockresets
          : 0;
      const allow180 = !!(S.setoptions && S.setoptions.allow180);
      const maxFlBase = Math.max(2, Math.min(14 - lockResetsUsed, Math.round(3 + 9 * skill)));
      const maxPlBase = Math.round(5 + 13 * skill);
      const tightLock = curLk >= 22 || bot.replanCount >= 3 || lockResetsUsed >= 10;
      const midLock = curLk >= 14 || bot.replanCount >= 2;
      const maxFl = tightLock ? Math.min(maxFlBase, 2) : midLock ? Math.min(maxFlBase, 3) : maxFlBase;
      const maxPl = tightLock ? Math.min(maxPlBase, 3) : midLock ? Math.min(maxPlBase, 5) : maxPlBase;
      const maxRots = tightLock ? 1 : midLock || (g >= 0.4 && skill < 0.85) ? 2 : 3;
      const allowFloorTSpin = skill >= 0.45 && !midLock;
      const gravityCtx = useBfs
        ? {
            curX: piece.x,
            curY: searchY,
            curR: piece.r,
            fallPerStep,
            allow180,
            maxFloorSteps: maxFl,
            maxPathLen: maxPl,
            maxRots,
            allowFloorTSpin
          }
        : null;

      const stateCtx = {
        combo: bot.combo,
        b2b: bot.b2b,
        allowTSpin,
        piecesPlaced: serial,
        holdUpper,
        holdType: S.hold || null,
        nextNextType,
        next3Type,
        prevHoles: holes,
        prevStackHeight: stackHeight,
        pendingGarbage,
        gravity: g,
        gravityCtx
      };
      const pcHint =
        settings.strategy === "allclear" && !useBfs && !bot.isReplan && typeof solvePC === "function"
          ? solvePC(
              game,
              S.board,
              piece.type,
              S.hold || null,
              S.bag || [],
              !S.holdlocked && bot.holdUsed !== serial
            )
          : null;

      if (pcHint && pcHint.useHold) {
        if (!send(game, ["hold"], isHuman)) return;
        bot.lastKeyAt = now;
        bot.holdUsed = serial;
        if (bot.sessionLog) bot.sessionLog.holds++;
        bot.moveStreak = 0;
        bot.moveDir = 0;
        bot.status = "hold";
        bot.nextAt = now + stepDelay(urgent ? 0.55 : 1.15);
        return;
      }

      let topCands = [];
      let best = null;
      let pcLocked = false;
      if (pcHint && !pcHint.useHold && pcHint.cand) {
        best = pcHint.cand;
        pcLocked = true;
      } else {
        best = choosePlacement(
          game,
          S.board,
          piece.type,
          piece.r,
          nextType,
          settings.strategy,
          settings.lookahead,
          allowTucks && !useBfs,
          isHuman && !bot.isReplan && curLk < 12,
          styleCfg,
          stackHeight,
          visibleH,
          stateCtx
        );
        if (typeof window !== "undefined" && window.__TA_TELEMETRY && Array.isArray(window.__TA_TELEMETRY_LAST)) {
          topCands = window.__TA_TELEMETRY_LAST.slice();
        }
      }
      if (!best && gravityCtx) {
        best = choosePlacement(
          game,
          S.board,
          piece.type,
          piece.r,
          nextType,
          settings.strategy,
          settings.lookahead,
          false,
          isHuman && !bot.isReplan && curLk < 12,
          styleCfg,
          stackHeight,
          visibleH,
          { ...stateCtx, gravityCtx: null }
        );
      }
      if (!best) {
        if (!tryHardDrop(game, now, isHuman, stepDelay(0.95), "no placement", curLk)) {
          bot.status = "no placement";
        }
        return;
      }

      if (!pcLocked && !bot.isReplan && !S.holdlocked && bot.holdUsed !== serial) {
        const alt = S.hold || (S.bag && S.bag[0]);
        let shouldHold = false;

        // Human opening habit: often holds awkward opening S/Z pieces (skip during strict openers).
        const pUpper = String(piece.type).toUpperCase();
        const altUpper = alt ? String(alt).toUpperCase() : "";
        const holdUpperCtx = S.hold ? String(S.hold).toUpperCase() : "";
        if (
          isHuman &&
          !urgent &&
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
          const altNext3Type = S.hold
            ? (S.bag && S.bag[2]) || null
            : (S.bag && S.bag[3]) || null;
          let altGravityCtx = null;
          if (g >= 0.25) {
            const altCells = getPieceCells(game, alt, 0);
            const baseSpawnY = Math.max(0, boardH - 22);
            const altSpawnY =
              altCells && fits(S.board, altCells, 4, baseSpawnY)
                ? baseSpawnY
                : Math.max(0, baseSpawnY - 1);
            altGravityCtx = {
              curX: 4,
              curY: altSpawnY,
              curR: 0,
              fallPerStep,
              allow180,
              maxFloorSteps: Math.round(3 + 9 * skill),
              maxPathLen: maxPl,
              allowFloorTSpin
            };
          }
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
              next3Type: altNext3Type,
              isHoldEval: true,
              gravityCtx: altGravityCtx
            }
          );
          if (altBest) {
            if (typeof window !== "undefined" && window.__TA_TELEMETRY && Array.isArray(window.__TA_TELEMETRY_LAST)) {
              topCands.push(...window.__TA_TELEMETRY_LAST.slice(0, 2));
            }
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
            if (
              pendingGarbage >= 4 &&
              (best.linesCleared || 0) === 0 &&
              ((altBest.linesCleared || 0) > 0 || (altBest.tspinLv || 0) >= 2)
            ) {
              margin -= Math.min(28, pendingGarbage * 3);
            }
            if (altBest.score > best.score + margin) {
              shouldHold = true;
            }
          }
        }

        if (shouldHold) {
          if (!send(game, ["hold"], isHuman)) return;
          bot.lastKeyAt = now;
          bot.holdUsed = serial;
          if (bot.sessionLog) bot.sessionLog.holds++;
          bot.moveStreak = 0;
          bot.moveDir = 0;
          bot.status = "hold";
          bot.nextAt = now + stepDelay(urgent ? 0.55 : 1.15);
          return;
        }
      }

      const w = S.board && S.board[0] ? S.board[0].length : 10;
      const dxAbs = Math.abs(best.x - piece.x);
      const dasChance = styleCfg.dasFinesseChance != null ? styleCfg.dasFinesseChance : 0.85;
      const useDas = (!isHuman && strictNet) || (isHuman && Math.random() < dasChance);
      const pyCeil = Math.max(0, Math.ceil(piece.y || 0));
      const wantsDas =
        useDas &&
        !best.path &&
        !best.tuck &&
        !best.tspin &&
        !!findDasTarget(game, S.board, piece.type, best.r, piece.x, best.x, pyCeil, g);

      const canPreMove =
        isHuman &&
        !pressureUrgent &&
        !best.path &&
        !wantsDas &&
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
        !pressureUrgent &&
        !best.path &&
        !wantsDas &&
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
        const cells = getPieceCells(game, piece.type, best.r);
        if (cells) {
          const pyFloor = Math.max(0, Math.floor(piece.y || 0));
          if (fits(S.board, cells, candidateX, pyFloor) && fits(S.board, cells, candidateX, pyCeil)) {
            overshootX = candidateX;
          }
        }
      }

      bot.isReplan = false;
      const use180Plan = !isHuman || Math.random() < styleCfg.use180Chance;
      bot.plan = {
        r: best.r,
        x: best.x,
        type: piece.type,
        tspinLv: best.tspinLv || 0,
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
        preDropPaused:
          pressureUrgent ||
          curLk > 0 ||
          (!strictNet && settings.humanStyle === "master" && act <= 12),
        use180: use180Plan,
        useDas,
        path: best.path || null,
        pathIdx: 0
      };
      if (typeof window !== "undefined" && window.__TA_TELEMETRY) {
        const pathMap = {
          moveLeft: "L",
          moveRight: "R",
          rotateCW: "CW",
          rotateCCW: "CCW",
          rotate180: "180"
        };
        bot._lastPlanTrace = {
          piece: String(piece.type).toUpperCase(),
          x: best.x,
          r: best.r,
          y: best.y != null ? best.y : 0,
          score: Math.round((best.score || 0) * 100) / 100,
          tspinLv: best.tspinLv || 0,
          isTuck: !!best.tuck,
          useHold: bot.holdUsed === serial,
          use180: use180Plan,
          useDas,
          pcLocked,
          replanCount: bot.replanCount || 0,
          path: Array.isArray(best.path) ? best.path.map((s) => pathMap[s] || s) : [],
          topCandidates: topCands,
          stuckDrop: false
        };
      }
      bot.status = "playing";

      if (isHuman && preThinkMs > 0) {
        bot.thoughtSerial = serial;
        bot.nextAt = now + preThinkMs;
        return;
      }
      if (!isHuman || !bot.plan.path) {
        return;
      }
    }

    if (piece.type !== bot.plan.type) {
      bot.plan = null;
      return;
    }

    if (bot.plan.path) {
      const path = bot.plan.path;
      if (bot.plan.pathIdx < path.length) {
        const stepKey = path[bot.plan.pathIdx];
        const boardH = S.board ? S.board.length : 40;
        const curY = Math.max(0, Math.min(boardH - 1, Math.ceil(piece.y || 0)));
        const lockResetsUsed =
          typeof piece.lockResets === "number"
            ? piece.lockResets
            : typeof piece.lockresets === "number"
            ? piece.lockresets
            : 0;
        if (!canApplyStep(game, S.board, piece.type, piece.r, piece.x, curY, stepKey)) {
          if (bot.replanCount >= 4 || curLk >= 24 || lockResetsUsed >= 10) {
            tryHardDrop(game, now, isHuman, stepDelay(0.95), "playing", curLk);
            return;
          }
          releaseSoftDrop();
          releaseMoveKey(false);
          flushKeyups(now, false);
          bot.plan = null;
          bot.isReplan = true;
          bot.replanCount++;
          if (bot.sessionLog) bot.sessionLog.replanCount++;
          return;
        }
        // Use DAS slide if all remaining path steps are identical horizontal moves to wallX (or wallX - dir tapback).
        const remSteps = path.length - bot.plan.pathIdx;
        if (
          bot.plan.useDas &&
          (isHuman || strictNet) &&
          (stepKey === "moveLeft" || stepKey === "moveRight") &&
          remSteps >= 2 &&
          piece.r === bot.plan.r
        ) {
          let allSame = true;
          for (let k = bot.plan.pathIdx; k < path.length; k++) {
            if (path[k] !== stepKey) {
              allSame = false;
              break;
            }
          }
          if (allSame) {
            const dasInfo = findDasTarget(
              game,
              S.board,
              piece.type,
              piece.r,
              piece.x,
              bot.plan.x,
              curY,
              bot.estGravity
            );
            const exactWall = !!(dasInfo && dasInfo.wallX === bot.plan.x);
            const tapbackWall =
              !!dasInfo &&
              !exactWall &&
              remSteps >= 3 &&
              Math.abs(dasInfo.wallX - bot.plan.x) === 1 &&
              bot.estGravity < 0.35 &&
              computeClearance(S.board, game, piece.type, piece.r, piece.x, curY) >= 4;
            if (
              (exactWall || tapbackWall) &&
              startDasHold(game, dasInfo.key, dasInfo.wallX, piece.x, now, isHuman || strictNet)
            ) {
              if (tapbackWall) {
                bot.plan.path = null;
                bot.plan.pathIdx = 0;
              } else {
                bot.plan.pathIdx = path.length;
              }
              return;
            }
          }
        }
        if (isHuman && !canPressHumanKey(game, stepKey, now)) {
          const isMoveStep = stepKey === "moveLeft" || stepKey === "moveRight";
          if (
            !strictNet &&
            isMoveStep &&
            path.length - bot.plan.pathIdx >= 2 &&
            curLk >= 24 &&
            bot.stallResets < 1 &&
            bot.replanCount < 2 &&
            lockResetsUsed < 6 &&
            readPendingGarbage(S) < 4
          ) {
            for (const stallKey of ["rotateCW", "rotateCCW"]) {
              if (
                canPressHumanKey(game, stallKey, now) &&
                canApplyStep(game, S.board, piece.type, piece.r, piece.x, curY, stallKey) &&
                send(game, [stallKey], isHuman)
              ) {
                bot.lastKeyAt = now;
                bot.stallResets++;
                if (bot.sessionLog) bot.sessionLog.stallResets++;
                bot.plan = null;
                bot.isReplan = true;
                bot.replanCount++;
                if (bot.sessionLog) bot.sessionLog.replanCount++;
                bot.nextAt = now + stepDelay(0.65, 16);
                return;
              }
            }
          }
          return;
        }
        const isMove = stepKey === "moveLeft" || stepKey === "moveRight";
        const fromVal = isMove ? piece.x : piece.r;
        if (!send(game, [stepKey], isHuman)) return;
        bot.lastKeyAt = now;
        bot.plan.pathIdx++;
        bot.pending = { kind: isMove ? "move" : "rotate", at: now, fromX: fromVal, fromR: fromVal };
        if (isHuman) {
          const pathPace = 1.32 - 0.4 * skill;
          if (isMove) {
            const dir = stepKey === "moveRight" ? 1 : -1;
            bot.moveStreak = bot.moveDir === dir ? bot.moveStreak + 1 : 1;
            bot.moveDir = dir;
            const baseMult =
              bot.moveStreak === 1 ? 0.88 : bot.moveStreak === 2 ? 0.78 : styleCfg.arrFactor;
            bot.nextAt = now + stepDelay(baseMult * pathPace, 11);
          } else {
            bot.moveStreak = 0;
            bot.nextAt = now + stepDelay(0.82 * pathPace, 16);
          }
        } else {
          bot.nextAt = now + act;
        }
        return;
      }
      if (piece.x !== bot.plan.x || piece.r !== bot.plan.r) {
        if (bot.replanCount >= 4 || curLk >= 24) {
          tryHardDrop(game, now, isHuman, stepDelay(0.95), "playing", curLk);
          return;
        }
        releaseSoftDrop();
        releaseMoveKey(false);
        flushKeyups(now, false);
        bot.plan = null;
        bot.isReplan = true;
        bot.replanCount++;
        if (bot.sessionLog) bot.sessionLog.replanCount++;
        return;
      }
    }

    if (bot.plan.preMoves > 0 && piece.x !== bot.plan.x && piece.r !== bot.plan.r) {
      if (isHuman && hasHeldMoveKey()) return;
      const dx = bot.plan.x - piece.x;
      const dir = dx > 0 ? 1 : -1;
      const key = dir > 0 ? "moveRight" : "moveLeft";
      const fromX = piece.x;
      if (!send(game, [key], true)) return;
      bot.plan.preMoves--;
      bot.moveStreak = bot.moveDir === dir ? bot.moveStreak + 1 : 1;
      bot.moveDir = dir;
      bot.pending = { kind: "move", at: now, fromX };
      bot.nextAt = now + stepDelay(1.0);
      return;
    }

    const rotateToward = (targetR, hasMoreMove = piece.x !== bot.plan.x) => {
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
      if (isHuman && keys.length === 1 && !canPressHumanKey(game, keys[0], now)) return;
      const fromR = piece.r;
      if (!send(game, keys, isHuman)) return;
      bot.moveStreak = 0;
      bot.pending = { kind: "rotate", at: now, fromR };
      const mult = isHuman ? (hasMoreMove ? 0.78 : 0.88) : 0.95;
      bot.nextAt = now + stepDelay(mult, 16);
    };

    const buildMoveKeys = (targetX) => {
      const dx = targetX - piece.x;
      if (!Number.isFinite(dx)) return null;
      const steps = Math.round(Math.abs(dx));
      if (steps <= 0) return null;
      const dir = dx > 0 ? 1 : -1;
      const count = Math.min(steps, Math.max(1, Math.floor(maxBatch) || 1));
      const key = dir > 0 ? "moveRight" : "moveLeft";
      return { dir, key, keys: new Array(count).fill(key) };
    };

    const moveTowardX = (targetX, allowDas = false, mult = 0.88) => {
      if (isHuman && hasHeldMoveKey()) return;
      if (!Number.isFinite(targetX)) return;
      const pyCeil = Math.max(0, Math.ceil(piece.y || 0));
      if (allowDas && (isHuman || strictNet)) {
        const dasInfo = findDasTarget(
          game,
          S.board,
          piece.type,
          piece.r,
          piece.x,
          targetX,
          pyCeil,
          bot.estGravity
        );
        if (dasInfo) {
          startDasHold(game, dasInfo.key, dasInfo.wallX, piece.x, now, isHuman || strictNet);
          return;
        }
      }
      const move = buildMoveKeys(targetX);
      if (!move) return;
      if (isHuman && !canPressHumanKey(game, move.key, now)) return;
      const fromX = piece.x;
      if (!send(game, move.keys, isHuman)) return;
      bot.pending = { kind: "move", at: now, fromX };
      bot.nextAt = now + stepDelay(mult, 12);
    };

    const softDropTowardY = (targetY, stateObj) => {
      const lk = piece.locking || 0;
      const landed = lk > 0 && typeof piece.y === "number" && piece.y >= targetY - 1.25;
      if (lk >= 3 && typeof piece.y === "number" && piece.y < targetY - 1.25) {
        releaseSoftDrop();
        bot.plan = null;
        bot.nextAt = now + stepDelay(0.45, 24);
        return "abort";
      }
      if (typeof piece.y === "number" && piece.y < targetY - 0.08 && !landed) {
        if (stateObj.lastDropY == null || piece.y > stateObj.lastDropY + 0.05) {
          stateObj.lastDropY = piece.y;
          stateObj.dropAt = now;
        } else if (now - stateObj.dropAt >= (strictNet ? 1600 : 1200)) {
          releaseSoftDrop();
          bot.plan = null;
          bot.nextAt = now + stepDelay(0.45, 24);
          return "abort";
        }
        if (!bot.softDropHeld) {
          if (isHuman || strictNet) {
            if (!canPressHumanKey(game, "softDrop", now)) return "wait";
            bot.softDropDownExactFrame = pushHumanKey(game, "keydown", "softDrop", now).exactFrame;
          } else {
            game.esm.Push("keydown", { key: "softDrop", subframe: 0.1 });
            bot.softDropDownExactFrame = null;
          }
          bot.softDropHeld = true;
          bot.softDropGame = game;
          bot.softDropDownAt = now;
        }
        return "wait";
      }
      if (bot.softDropHeld) {
        const minHold = strictNet ? 38 : 34;
        if (lk < 18) {
          if (now - bot.softDropDownAt < minHold) return "wait";
          if (
            bot.softDropDownExactFrame != null &&
            game.esm &&
            typeof game.esm._frame === "number"
          ) {
            const curExact = game.esm._frame + peekSubframeTenth(game, now) / 10;
            if (curExact - bot.softDropDownExactFrame < 2.0) return "wait";
          }
        }
        releaseSoftDrop();
        if (strictNet || (isHuman && lk < 20)) {
          const minWait = strictNet ? 36 : 22;
          const waitMs =
            lk >= 22
              ? 0
              : lk >= 16
              ? minWait
              : Math.max(minWait, Math.min(54, Math.round(act * 0.38)));
          if (waitMs > 0) {
            bot.nextAt = now + waitMs;
            return "released";
          }
        }
      }
      return "ready";
    };

    if (bot.plan.tspin) {
      const ts = bot.plan.tspin;
      if (!Number.isFinite(ts.entryX) || !Number.isFinite(ts.entryY)) {
        bot.plan = null;
        bot.isReplan = true;
        return;
      }
      if (ts.phase === "entry") {
        if (piece.r !== ts.fromR) {
          rotateToward(ts.fromR, piece.x !== ts.entryX);
          return;
        }
        if (piece.x !== ts.entryX) {
          moveTowardX(ts.entryX, bot.plan.useDas);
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
          moveTowardX(ts.slideX, false);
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
          if (!send(game, [ts.rotKey], isHuman)) return;
          bot.moveStreak = 0;
          bot.pending = { kind: "rotate", at: now, fromR };
          bot.nextAt = now + stepDelay(isHuman ? 0.78 : 0.95, 16);
          return;
        }
        ts.phase = "done";
        bot.plan.preDropPaused = true;
      }
    }

    const canFastFinish =
      !strictNet &&
      isHuman &&
      settings.humanStyle === "master" &&
      act <= 12 &&
      !bot.plan.tuck &&
      !bot.plan.tspin &&
      !bot.plan.path;

    if (piece.r !== bot.plan.r) {
      const dx = bot.plan.x - piece.x;
      if (canFastFinish && Math.abs(dx) <= 2) {
        const curY = Math.max(0, Math.min(S.board.length - 1, Math.ceil(piece.y || 0)));
        const cellsR = getPieceCells(game, piece.type, bot.plan.r);
        const dir = dx > 0 ? 1 : -1;
        const pathOk =
          cellsR &&
          fits(S.board, cellsR, piece.x, curY) &&
          (Math.abs(dx) < 1 || fits(S.board, cellsR, piece.x + dir, curY)) &&
          (Math.abs(dx) < 2 || fits(S.board, cellsR, bot.plan.x, curY));
        if (pathOk) {
          const d = (bot.plan.r - piece.r + 4) % 4;
          const keys =
            d === 2
              ? bot.plan.use180
                ? ["rotate180"]
                : ["rotateCW", "rotateCW"]
              : d === 3
              ? ["rotateCCW"]
              : ["rotateCW"];
          if (dx !== 0) {
            const mkey = dx > 0 ? "moveRight" : "moveLeft";
            for (let i = 0; i < Math.abs(dx); i++) keys.push(mkey);
          }
          keys.push("hardDrop");
          if (send(game, keys, isHuman)) {
            bot.dropped = true;
            bot.droppedAt = now;
            bot.pieces++;
            bot.status = "playing";
            bot.nextAt = now + stepDelay(0.95, 6);
            return;
          }
        }
      }
      rotateToward(bot.plan.r, piece.x !== bot.plan.x);
      return;
    }

    if (bot.plan.tuck) {
      const tuck = bot.plan.tuck;
      if (!Number.isFinite(tuck.entryX) || !Number.isFinite(tuck.slideY)) {
        bot.plan = null;
        bot.isReplan = true;
        return;
      }
      if (tuck.phase === "entry") {
        if (piece.x !== tuck.entryX) {
          moveTowardX(tuck.entryX, bot.plan.useDas);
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
        if (isHuman && hasHeldMoveKey()) return;
        const dx = bot.plan.overshootX - piece.x;
        const dir = dx > 0 ? 1 : -1;
        const key = dir > 0 ? "moveRight" : "moveLeft";
        const fromX = piece.x;
        if (!send(game, [key], true)) return;
        bot.moveStreak = bot.moveDir === dir ? bot.moveStreak + 1 : 1;
        bot.moveDir = dir;
        bot.pending = { kind: "move", at: now, fromX };
        bot.nextAt = now + stepDelay(bot.moveStreak >= 3 ? styleCfg.arrFactor : 1.0, 11);
        return;
      }
      bot.plan.overshootX = null;
    }

    if (piece.x !== bot.plan.x) {
      if (isHuman && hasHeldMoveKey()) return;
      const pyCeil = Math.max(0, Math.ceil(piece.y || 0));
      if (bot.plan.useDas && (isHuman || strictNet) && !bot.plan.tuck && !bot.plan.tspin) {
        const dasInfo = findDasTarget(
          game,
          S.board,
          piece.type,
          piece.r,
          piece.x,
          bot.plan.x,
          pyCeil,
          bot.estGravity
        );
        if (dasInfo) {
          if (startDasHold(game, dasInfo.key, dasInfo.wallX, piece.x, now, isHuman || strictNet)) {
            return;
          }
          if (isHuman) return;
        }
      }
      const fastDx = bot.plan.x - piece.x;
      if (canFastFinish && (Math.abs(fastDx) === 1 || Math.abs(fastDx) === 2)) {
        const mkey = fastDx > 0 ? "moveRight" : "moveLeft";
        const keys = Math.abs(fastDx) === 1 ? [mkey, "hardDrop"] : [mkey, mkey, "hardDrop"];
        if (send(game, keys, isHuman)) {
          bot.dropped = true;
          bot.droppedAt = now;
          bot.pieces++;
          bot.status = "playing";
          bot.nextAt = now + stepDelay(0.95, 6);
          return;
        }
      }
      const move = buildMoveKeys(bot.plan.x);
      if (!move) return;
      const { dir, keys } = move;
      const fromX = piece.x;
      if (!send(game, keys, isHuman)) return;
      bot.pending = { kind: "move", at: now, fromX };
      if (isHuman) {
        bot.moveStreak = bot.moveDir === dir ? bot.moveStreak + 1 : 1;
        bot.moveDir = dir;
        // 1st move: tap/start; 2nd: crisp double-tap; 3rd+: faster ARR slide.
        const mult =
          bot.moveStreak === 1 ? 0.95 : bot.moveStreak === 2 ? 0.85 : styleCfg.arrFactor;
        bot.nextAt = now + stepDelay(mult, 11);
      } else {
        bot.nextAt = now + act;
      }
      return;
    }

    if (
      isHuman &&
      !bot.plan.preDropPaused &&
      curLk === 0 &&
      bot.estGravity < 0.12 &&
      readPendingGarbage(S) < 4
    ) {
      bot.plan.preDropPaused = true;
      const mult = bellRandom(styleCfg.preDropMin, styleCfg.preDropMax);
      if (mult > 0.05) {
        bot.nextAt = now + stepDelay(mult, 12);
        return;
      }
    }

    tryHardDrop(game, now, isHuman, stepDelay(0.95), "playing", curLk);
  }

  function loop() {
    try {
      flushKeyups(performance.now());
      tick();
      bot.lastError = null;
      bot._logged = false;
    } catch (err) {
      bot.lastError = String(err && err.message ? err.message : err);
      bot.status = "error - see console";
      if (!bot._logged) {
        bot._logged = true;
        console.error("[TETR.IO Auto]", err);
      }
    }
    try {
      if (typeof core.onUiTick === "function") core.onUiTick();
    } catch (err) {
      /* keep loop alive */
    }
    setTimeout(loop, 8);
  }

  function startBot() {
    const state = TA.getState();
    if (state && state.controllable === false) {
      bot.on = false;
      bot.status = state.replay ? "replay - not controllable" : "input not controllable";
      if (typeof core.onUiUpdate === "function") core.onUiUpdate();
      return;
    }
    bot.on = true;
    bot.firstAt = 0;
    bot.pieces = 0;
    bot.basePieces = 0;
    bot.baseLines = 0;
    bot.serial = -1;
    bot.thoughtSerial = -1;
    bot.lastError = null;
    bot._logged = false;
    resetPieceState();
    flushKeyups(performance.now(), true);
    resetInputClock();
    bot.status = state ? "ready" : "waiting for a game";
    if (typeof core.onUiUpdate === "function") core.onUiUpdate();
  }

  function stopBot() {
    bot.on = false;
    bot.status = "stopped";
    finalizeSessionLog(performance.now());
    resetPieceState();
    flushKeyups(performance.now(), true);
    resetInputClock();
    if (typeof core.onUiUpdate === "function") core.onUiUpdate();
  }

  function getLogs() {
    const out = sessionLogs.slice();
    if (bot.sessionLog && bot.sessionLog.pieces > 0) {
      out.push({ ...bot.sessionLog, active: true });
    }
    return out;
  }

  function exportLogs() {
    return JSON.stringify(getLogs(), null, 2);
  }

  function clearLogs() {
    sessionLogs.length = 0;
    bot.sessionLog = null;
    saveSessionLogs();
  }

  core.executor = { startBot, stopBot, getLogs, exportLogs, clearLogs };

  window.__TA_BOT = {
    bot,
    start: startBot,
    stop: stopBot,
    getLogs,
    exportLogs,
    clearLogs,
    get settings() {
      return core.settings;
    },
    _internal: {
      evalBoard,
      placements,
      choosePlacement,
      boardMetrics
    }
  };

  loop();
})();
