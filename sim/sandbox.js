"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

function loadExtensionSources() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  const scripts = manifest.content_scripts[0].js.filter((rel) => !rel.endsWith("hook.js"));
  return scripts.map((rel) => fs.readFileSync(path.join(ROOT, rel), "utf8"));
}

const EXTENSION_SOURCES = loadExtensionSources();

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
    __TA_TELEMETRY: !!engine.recordTelemetry,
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

  for (let i = 0; i < EXTENSION_SOURCES.length; i++) {
    vm.runInContext(EXTENSION_SOURCES[i], ctx);
  }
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
      if (engine.recordTelemetry && win.__TA_BOT.bot._lastPlanTrace) {
        engine._pendingPlanTrace = win.__TA_BOT.bot._lastPlanTrace;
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
        summary.anomalies = engine.getAnomalyDigest();
        summary.telemetry = engine.telemetry;
      }
      return summary;
    }
  };
}

const { makeRng } = require("./engine");
const { QuickPlaySim } = require("./quickplay");

function nextAttackPacket(rng) {
  const u = rng();
  if (u < 0.12) return 2;
  if (u < 0.55) return 4;
  if (u < 0.82) return 5;
  if (u < 0.94) return 6;
  return 8;
}

function makeBotSandbox(engine, cfg) {
  const sb = createSandbox(engine, cfg);
  let virtualNow = 0;
  const frameMs = 1000 / 60;
  const maxMs = (cfg.maxSimSec || 420) * 1000;
  const isQuickPlay = cfg.scenario === "quickplay" || cfg.scenario === "zenith";
  const qpSim = isQuickPlay
    ? new QuickPlaySim(engine.seed, {
        expert: !!cfg.qpExpert,
        incomingApm: cfg.incomingApm,
        baseGravity: engine.gravity,
        incomingDelayMs: cfg.incomingDelayMs
      })
    : null;
  const incomingApm = Number(cfg.incomingApm) || 0;
  const incomingDelayMs = cfg.incomingDelayMs != null ? Number(cfg.incomingDelayMs) : 450;
  const attackRng = makeRng((engine.seed + 303) >>> 0);
  let nextAttackAt =
    !isQuickPlay && incomingApm > 0
      ? Math.min(6000, Math.max(1500, 4500 * (80 / Math.max(20, incomingApm))))
      : Infinity;

  while (engine.playing && virtualNow < maxMs) {
    virtualNow += frameMs;
    if (qpSim) {
      qpSim.step(engine, virtualNow, frameMs);
    } else if (incomingApm > 0 && virtualNow >= nextAttackAt) {
      const lines = nextAttackPacket(attackRng);
      engine.queueIncomingGarbage(lines, incomingDelayMs, engine.messiness);
      const baseMs = (lines / incomingApm) * 60000;
      const jitter = 0.65 + attackRng() * 0.7;
      nextAttackAt = virtualNow + baseMs * jitter;
    }
    sb.step(virtualNow);
  }
  const summary = sb.summarize(virtualNow, maxMs);
  if (qpSim) {
    summary.quickplay = qpSim.stats();
  }
  return summary;
}

module.exports = { loadExtensionSources, createSandbox, makeBotSandbox };
