"use strict";

const { TetrioSimEngine } = require("./engine");
const { createSandbox } = require("./sandbox");

function runDuelGame(seed, cfgA, cfgB, opts) {
  const duelMaxPieces = opts.maxPiecesSet ? opts.maxPieces : 0;
  const engA = new TetrioSimEngine({
    seed,
    bagSeed: seed,
    garbageSeed: seed + 101,
    sdf: opts.sdf,
    gravity: opts.gravity,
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
    gravity: opts.gravity,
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

module.exports = { runDuelGame, parseDuelPlayerSpec };
