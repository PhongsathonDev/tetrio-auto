"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

function readManifestVersion() {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
    return m.version || "unknown";
  } catch (e) {
    return "unknown";
  }
}

function aggregateRuns(runs) {
  const n = runs.length || 1;
  const avg = (k) => +(runs.reduce((s, r) => s + (r[k] || 0), 0) / n).toFixed(2);
  const sum = (k) => runs.reduce((s, r) => s + (r[k] || 0), 0);
  const out = {
    games: runs.length,
    avgTimeSec: avg("timeSec"),
    avgPps: avg("pps"),
    avgApm: avg("apm"),
    avgApp: +(runs.reduce((s, r) => s + (r.app || 0), 0) / n).toFixed(3),
    avgLines: avg("lines"),
    avgAttack: avg("attack"),
    avgAttackSent: avg("attackSent"),
    avgCancelled: avg("linesCancelled"),
    avgGarbageReceived: avg("garbageReceived"),
    avgGarbageCleared: avg("garbageCleared"),
    avgKpp: avg("kpp"),
    avgFinessePct: avg("finessePct"),
    totalFinesseFaults: sum("finesseFaults"),
    totalExecFaults: sum("execFaults"),
    totalTST: sum("tst"),
    totalTSD: sum("tsd"),
    totalTSS: sum("tss"),
    totalMinis: sum("minis"),
    totalAllSpins: sum("allSpins"),
    totalQuads: sum("quads"),
    totalPC: sum("perfectClears"),
    totalSurges: sum("surgesFired"),
    totalSurgeLines: sum("surgeLines"),
    totalClutchClears: sum("clutchClears"),
    avgMaxB2B: avg("maxB2b"),
    avgMaxCombo: avg("maxCombo"),
    avgHeight: avg("avgHeight"),
    avgEndHoles: avg("endHoles"),
    stuckDrops: sum("stuckDrops"),
    topouts: runs.filter((r) => r.reason === "topout" || r.reason === "lockout").length,
    errors: runs.filter((r) => r.botError || r.reason === "timeout").length
  };
  const qpRuns = runs.map((r) => r.quickplay).filter(Boolean);
  if (qpRuns.length > 0) {
    const qn = qpRuns.length;
    out.avgAltitude = +(qpRuns.reduce((s, q) => s + q.altitude, 0) / qn).toFixed(2);
    out.maxAltitude = +(qpRuns.reduce((s, q) => Math.max(s, q.altitude), 0)).toFixed(2);
    out.avgFloor = +(qpRuns.reduce((s, q) => s + q.maxFloor, 0) / qn).toFixed(2);
    out.avgPeakClimbSpeed = +(qpRuns.reduce((s, q) => s + q.peakClimbSpeed, 0) / qn).toFixed(2);
    out.avgKos = +(qpRuns.reduce((s, q) => s + q.kos, 0) / qn).toFixed(2);
  }
  return out;
}

function loadStrategyScoresBaseline() {
  const filePath = path.join(ROOT, "STRATEGY_SCORES.md");
  if (!fs.existsSync(filePath)) return null;
  const text = fs.readFileSync(filePath, "utf8");
  const baseline = {};
  let currentStrategy = null;

  for (const line of text.split(/\r?\n/)) {
    const headerMatch = line.match(/^###\s+\d+\.\s+.*?\(`([a-z0-9_-]+)`\)/i);
    if (headerMatch) {
      currentStrategy = headerMatch[1];
      baseline[currentStrategy] = {};
      continue;
    }
    if (!currentStrategy) continue;
    const resMatch = line.match(/^-\s+\*\*ผล\s+`([^`]+)`\*\*:\s*(.+)$/);
    if (!resMatch) continue;
    const scenario = resMatch[1];
    const body = resMatch[2];

    const grabNum = (re) => {
      const m = body.match(re);
      return m ? Number(m[1]) : null;
    };
    const topoutM = body.match(/`Topouts\s*=\s*(\d+)\/(\d+)`/);
    baseline[currentStrategy][scenario] = {
      avgTimeSec: grabNum(/เวลาเฉลี่ย\s*`([\d.]+)s`/),
      avgPps: grabNum(/`([\d.]+)\s*pps`/),
      avgApm: grabNum(/`APM\s*=\s*([\d.]+)`/),
      avgKpp: grabNum(/`KPP\s*=\s*([\d.]+)`/),
      avgFinessePct: grabNum(/`Finesse\s*=\s*([\d.]+)%`/),
      avgLines: grabNum(/เส้นเฉลี่ย\s*`([\d.]+)`/),
      avgAttack: grabNum(/`Avg Attack\s*=\s*([\d.]+)`/),
      totalTST: grabNum(/`TST\s*=\s*(\d+)`/),
      totalTSD: grabNum(/`TSD\s*=\s*(\d+)`/),
      totalTSS: grabNum(/`TSS\s*=\s*(\d+)`/),
      totalQuads: grabNum(/`Quads\s*=\s*(\d+)`/),
      avgMaxB2B: grabNum(/`Max B2B\s*=\s*([\d.]+)`/),
      topouts: topoutM ? Number(topoutM[1]) : null,
      games: topoutM ? Number(topoutM[2]) : 6,
      stuckDrops: grabNum(/`StuckDrops\s*=\s*(\d+)`/)
    };
  }
  return baseline;
}

function printBaselineComparison(summary, ref, label) {
  if (!ref) return;
  const diffs = [];
  const check = (key, refKey = key) => {
    if (ref[refKey] == null || summary[key] == null) return;
    const d = +(summary[key] - ref[refKey]).toFixed(2);
    const sign = d > 0 ? "+" : "";
    diffs.push(`${key}=${summary[key]} (${sign}${d} vs ${ref[refKey]})`);
  };
  check("avgPps");
  check("avgApm");
  check("avgAttack");
  check("avgKpp");
  check("avgFinessePct");
  check("avgTimeSec");
  check("avgLines");
  check("topouts");
  check("stuckDrops");
  console.log(`  [compare ${label}] ${diffs.join(", ")}`);
}

function saveExportData(filePath, payload) {
  const abs = path.isAbsolute(filePath) ? filePath : path.join(ROOT, filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (abs.toLowerCase().endsWith(".csv")) {
    const rows = [];
    if (payload.type === "duel") {
      rows.push("pair,seed,winner,timeSec,A_pps,A_apm,A_attack,A_kpp,A_b2b,B_pps,B_apm,B_attack,B_kpp,B_b2b");
      for (const d of payload.duels) {
        for (const g of d.games) {
          rows.push(
            [
              d.pair,
              g.seed,
              g.winner,
              g.timeSec,
              g.A.pps,
              g.A.apm,
              g.A.attack,
              g.A.kpp,
              g.A.maxB2b,
              g.B.pps,
              g.B.apm,
              g.B.attack,
              g.B.kpp,
              g.B.maxB2b
            ].join(",")
          );
        }
      }
    } else {
      const hasQp = payload.suites.some((s) => s.runs.some((r) => r.quickplay));
      rows.push(
        "strategy,scenario,seed,reason,timeSec,pps,apm,app,pieces,lines,attack,attackSent,linesCancelled,kpp,finesseFaults,finessePct,tst,tsd,tss,allSpins,quads,pc,surgesFired,maxB2b,maxCombo,endHoles,stuckDrops" +
          (hasQp ? ",altitude,maxFloor,peakClimbSpeed,kos" : "")
      );
      for (const s of payload.suites) {
        for (const r of s.runs) {
          const base = [
            s.strategy,
            s.scenario,
            r.seed,
            r.reason,
            r.timeSec,
            r.pps,
            r.apm,
            r.app,
            r.pieces,
            r.lines,
            r.attack,
            r.attackSent,
            r.linesCancelled,
            r.kpp,
            r.finesseFaults,
            r.finessePct,
            r.tst,
            r.tsd,
            r.tss,
            r.allSpins,
            r.quads,
            r.perfectClears,
            r.surgesFired,
            r.maxB2b,
            r.maxCombo,
            r.endHoles,
            r.stuckDrops
          ];
          if (hasQp) {
            const q = r.quickplay || {};
            base.push(q.altitude ?? "", q.maxFloor ?? "", q.peakClimbSpeed ?? "", q.kos ?? "");
          }
          rows.push(base.join(","));
        }
      }
    }
    fs.writeFileSync(abs, rows.join("\n") + "\n", "utf8");
  } else {
    fs.writeFileSync(abs, JSON.stringify(payload, null, 2) + "\n", "utf8");
  }
  console.log(`Saved simulation data -> ${abs}`);
}

module.exports = {
  readManifestVersion,
  aggregateRuns,
  loadStrategyScoresBaseline,
  printBaselineComparison,
  saveExportData
};
