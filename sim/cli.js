"use strict";

const fs = require("fs");
const path = require("path");
const { TetrioSimEngine } = require("./engine");
const { makeBotSandbox } = require("./sandbox");
const { runDuelGame, parseDuelPlayerSpec } = require("./duel");
const {
  readManifestVersion,
  aggregateRuns,
  loadStrategyScoresBaseline,
  printBaselineComparison,
  saveExportData
} = require("./stats");
const { runRuleTests } = require("./test-rules");

const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const opts = {
    strategy: "hybrid",
    mode: "human",
    style: "master",
    speedMs: 30,
    sdf: 41,
    dasMs: 86.7,
    arrMs: 0,
    gravity: 0.02,
    net: "keyboard",
    scenario: "timed",
    timeSec: null,
    seeds: 5,
    seed: 1000,
    maxPieces: 160,
    maxPiecesSet: false,
    lookahead: true,
    tucks: true,
    allow180: true,
    allMiniPlus: true,
    cheeseEvery: 9,
    cheeseLines: 2,
    incomingApm: null,
    incomingDelayMs: 450,
    messiness: 0.7,
    garbageCap: 8,
    qpExpert: false,
    duel: null,
    duelDelayMs: 450,
    save: null,
    compare: null,
    baselineCheck: false,
    telemetry: false,
    testRules: false,
    json: false,
    verbose: false
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--strategy") opts.strategy = next();
    else if (a === "--mode") opts.mode = next();
    else if (a === "--style") opts.style = next();
    else if (a === "--speed") opts.speedMs = Number(next());
    else if (a === "--sdf") opts.sdf = Number(next());
    else if (a === "--das-ms") opts.dasMs = Number(next());
    else if (a === "--arr-ms") opts.arrMs = Number(next());
    else if (a === "--gravity") opts.gravity = Number(next());
    else if (a === "--net") opts.net = next();
    else if (a === "--scenario") opts.scenario = next();
    else if (a === "--time") opts.timeSec = Number(next());
    else if (a === "--seeds") opts.seeds = Number(next());
    else if (a === "--seed") opts.seed = Number(next());
    else if (a === "--max-pieces") { opts.maxPieces = Number(next()); opts.maxPiecesSet = true; }
    else if (a === "--cheese-every") opts.cheeseEvery = Number(next());
    else if (a === "--cheese-lines") opts.cheeseLines = Number(next());
    else if (a === "--incoming-apm") opts.incomingApm = Number(next());
    else if (a === "--incoming-delay") opts.incomingDelayMs = Number(next());
    else if (a === "--messiness") opts.messiness = Number(next());
    else if (a === "--garbage-cap") opts.garbageCap = Number(next());
    else if (a === "--qp-expert") opts.qpExpert = true;
    else if (a === "--lookahead") opts.lookahead = next() !== "0";
    else if (a === "--tucks") opts.tucks = next() !== "0";
    else if (a === "--allow180") opts.allow180 = next() !== "0";
    else if (a === "--all-mini") opts.allMiniPlus = next() !== "0";
    else if (a === "--duel") opts.duel = next();
    else if (a === "--duel-delay") opts.duelDelayMs = Number(next());
    else if (a === "--save") opts.save = next();
    else if (a === "--compare") opts.compare = next();
    else if (a === "--baseline-check") opts.baselineCheck = true;
    else if (a === "--telemetry") opts.telemetry = true;
    else if (a === "--trace") {
      const p = next();
      opts.telemetry = true;
      if (!opts.save) opts.save = p;
    }
    else if (a === "--test-rules") opts.testRules = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--verbose") opts.verbose = true;
  }
  return opts;
}

function runDuelSuite(opts) {
  const defaultCfg = {
    strategy: opts.strategy,
    mode: opts.mode,
    style: opts.style,
    speedMs: opts.speedMs,
    lookahead: opts.lookahead,
    tucks: opts.tucks,
    maxSimSec: 300
  };
  const allStrats = ["clean", "tetris", "tspin", "tst", "hybrid", "surge", "stall", "allclear", "zenith", "b2bcombo"];
  const pairs = [];
  if (opts.duel === "matrix") {
    for (let i = 0; i < allStrats.length; i++) {
      for (let j = i + 1; j < allStrats.length; j++) {
        pairs.push([allStrats[i], allStrats[j]]);
      }
    }
  } else {
    const [a, b] = opts.duel.split(":");
    pairs.push([a || "hybrid", b || "tetris"]);
  }

  const duelResults = [];
  for (const [specA, specB] of pairs) {
    const cfgA = parseDuelPlayerSpec(specA, defaultCfg);
    const cfgB = parseDuelPlayerSpec(specB, defaultCfg);
    const games = [];
    const t0 = Date.now();

    for (let i = 0; i < opts.seeds; i++) {
      const seed = opts.seed + i * 2719;
      const g = runDuelGame(seed, cfgA, cfgB, opts);
      games.push(g);
      if (opts.verbose) {
        console.log(
          `  [duel ${specA} vs ${specB} seed=${seed}] win=${g.winner} t=${g.timeSec}s | A(atk=${g.A.attackSent},pps=${g.A.pps},apm=${g.A.apm},b2b=${g.A.maxB2b},${g.A.reason}) vs B(atk=${g.B.attackSent},pps=${g.B.pps},apm=${g.B.apm},b2b=${g.B.maxB2b},${g.B.reason})`
        );
      }
    }

    const winsA = games.filter((g) => g.winner === "A").length;
    const winsB = games.filter((g) => g.winner === "B").length;
    const draws = games.filter((g) => g.winner === "draw").length;
    const aggA = aggregateRuns(games.map((g) => g.A));
    const aggB = aggregateRuns(games.map((g) => g.B));

    const summary = {
      pair: `${specA} vs ${specB}`,
      games: games.length,
      wallMs: Date.now() - t0,
      winRateA: +((winsA / games.length) * 100).toFixed(1),
      winRateB: +((winsB / games.length) * 100).toFixed(1),
      winsA,
      winsB,
      draws,
      avgGameTimeSec: +(games.reduce((s, g) => s + g.timeSec, 0) / games.length).toFixed(2),
      A: {
        strategy: cfgA.strategy,
        mode: `${cfgA.mode}/${cfgA.style}@${cfgA.speedMs}ms`,
        avgPps: aggA.avgPps,
        avgApm: aggA.avgApm,
        avgAttackSent: aggA.avgAttackSent,
        avgCancelled: aggA.avgCancelled,
        avgKpp: aggA.avgKpp,
        avgMaxB2B: aggA.avgMaxB2B,
        totalSurges: aggA.totalSurges,
        errors: games.filter((g) => g.A.botError).length
      },
      B: {
        strategy: cfgB.strategy,
        mode: `${cfgB.mode}/${cfgB.style}@${cfgB.speedMs}ms`,
        avgPps: aggB.avgPps,
        avgApm: aggB.avgApm,
        avgAttackSent: aggB.avgAttackSent,
        avgCancelled: aggB.avgCancelled,
        avgKpp: aggB.avgKpp,
        avgMaxB2B: aggB.avgMaxB2B,
        totalSurges: aggB.totalSurges,
        errors: games.filter((g) => g.B.botError).length
      }
    };
    if (!opts.json) console.log(summary);
    duelResults.push({ ...summary, games });
  }

  const payload = {
    type: "duel",
    generatedAt: new Date().toISOString(),
    version: readManifestVersion(),
    opts: {
      sdf: opts.sdf,
      gravity: opts.gravity,
      net: opts.net,
      messiness: opts.messiness,
      garbageCap: opts.garbageCap,
      duelDelayMs: opts.duelDelayMs,
      seeds: opts.seeds
    },
    duels: duelResults
  };
  if (opts.json) console.log(JSON.stringify(payload, null, 2));
  if (opts.save) saveExportData(opts.save, payload);
}

function runSuite(opts) {
  if (opts.testRules) {
    runRuleTests();
    return;
  }
  if (opts.duel) {
    runDuelSuite(opts);
    return;
  }

  const strats =
    opts.strategy === "all"
      ? ["clean", "tetris", "tspin", "tst", "hybrid", "surge", "stall", "allclear", "zenith", "b2bcombo"]
      : [opts.strategy];

  const mdBaseline = opts.baselineCheck ? loadStrategyScoresBaseline() : null;
  let compareJson = null;
  if (opts.compare) {
    const abs = path.isAbsolute(opts.compare) ? opts.compare : path.join(ROOT, opts.compare);
    compareJson = JSON.parse(fs.readFileSync(abs, "utf8"));
  }

  const suites = [];

  for (const strategy of strats) {
    const runs = [];
    const t0 = Date.now();
    for (let i = 0; i < opts.seeds; i++) {
      const seed = opts.seed + i * 2719;
      const scen =
        opts.scenario === "attacked"
          ? "vs"
          : opts.scenario === "zenith"
          ? "quickplay"
          : opts.scenario;
      const isQuickPlay = scen === "quickplay";
      const isTimed = scen === "timed" || scen === "blitz" || scen === "vs";
      const maxPieces = (isTimed || isQuickPlay) && !opts.maxPiecesSet ? 10000 : opts.maxPieces;
      const maxSimSec = opts.timeSec || (isQuickPlay ? 780 : isTimed ? 120 : 420);
      const incomingApm = opts.incomingApm != null ? opts.incomingApm : scen === "vs" ? 80 : null;
      const eng = new TetrioSimEngine({
        seed,
        sdf: opts.sdf,
        dasMs: opts.dasMs,
        arrMs: opts.arrMs,
        gravity: opts.gravity,
        net: opts.net,
        allow180: opts.allow180,
        allMiniPlus: opts.allMiniPlus,
        scenario: scen,
        cheeseEvery: opts.cheeseEvery,
        cheeseLines: opts.cheeseLines,
        messiness: opts.messiness,
        garbageCap: opts.garbageCap,
        maxPieces,
        recordTelemetry: opts.telemetry
      });
      const r = makeBotSandbox(eng, {
        ...opts,
        strategy,
        scenario: scen,
        maxSimSec,
        incomingApm,
        incomingDelayMs: opts.incomingDelayMs
      });
      runs.push({ seed, ...r });
      if (opts.verbose && !opts.json) {
        const gInfo =
          r.garbageReceived > 0 || r.linesCancelled > 0
            ? ` recv=${r.garbageReceived} canc=${r.linesCancelled}`
            : "";
        const qpInfo = r.quickplay
          ? ` alt=${r.quickplay.altitude}m F${r.quickplay.maxFloor}(${r.quickplay.floorName}) csp=${r.quickplay.peakClimbSpeed} kos=${r.quickplay.kos}`
          : "";
        console.log(
          `  [${strategy} seed=${seed}] ${r.reason} t=${r.timeSec}s pps=${r.pps} apm=${r.apm} kpp=${r.kpp} fin=${r.finessePct}% L=${r.lines} P=${r.pieces} TST=${r.tst} TSD=${r.tsd} TSS=${r.tss} AllSpin=${r.allSpins} Q=${r.quads} PC=${r.perfectClears} atk=${r.attack} b2b=${r.maxB2b} surge=${r.surgesFired} holes=${r.endHoles}${gInfo}${qpInfo}` +
            (r.botError ? ` ERR=${r.botError}` : "")
        );
      }
    }
    const wallMs = Date.now() - t0;
    const agg = aggregateRuns(runs);
    const summary = {
      strategy,
      scenario: opts.scenario,
      mode: `${opts.mode}/${opts.style}@${opts.speedMs}ms`,
      sdf: opts.sdf,
      gravity: opts.gravity,
      net: opts.net,
      messiness: opts.messiness,
      wallMs,
      ...agg
    };
    if (!opts.json) {
      console.log(summary);
      if (mdBaseline && mdBaseline[strategy] && mdBaseline[strategy][opts.scenario]) {
        printBaselineComparison(
          summary,
          mdBaseline[strategy][opts.scenario],
          "STRATEGY_SCORES.md"
        );
      }
      if (compareJson && Array.isArray(compareJson.suites)) {
        const match = compareJson.suites.find(
          (s) => s.strategy === strategy && s.scenario === opts.scenario
        );
        if (match) printBaselineComparison(summary, match, opts.compare);
      }
    }
    suites.push({ ...summary, runs });
  }

  const payload = {
    type: "suite",
    generatedAt: new Date().toISOString(),
    version: readManifestVersion(),
    opts: {
      mode: opts.mode,
      style: opts.style,
      speedMs: opts.speedMs,
      sdf: opts.sdf,
      gravity: opts.gravity,
      net: opts.net,
      scenario: opts.scenario,
      messiness: opts.messiness,
      garbageCap: opts.garbageCap,
      allMiniPlus: opts.allMiniPlus,
      seeds: opts.seeds
    },
    suites
  };
  if (opts.json) console.log(JSON.stringify(payload, null, 2));
  if (opts.save) saveExportData(opts.save, payload);
}

function main(argv = process.argv) {
  runSuite(parseArgs(argv));
}

if (require.main === module) {
  main();
}

module.exports = { parseArgs, runDuelSuite, runSuite, main };
