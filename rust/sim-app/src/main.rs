#![forbid(unsafe_code)]

mod bot;
mod engine;
mod planner;
mod quickplay;
mod rules;

use bot::{BotCfg, BotPlayer};
use engine::{AnomalyDigest, EngineOpts, MoveTrace, TetrioSimEngine};
use quickplay::{QuickPlaySim, QuickPlayStats};
use rayon::prelude::*;
use serde::Serialize;
use std::env;
use std::fs;
use std::path::Path;
use std::time::Instant;

#[derive(Clone)]
struct CliOpts {
    strategy: String,
    mode: String,
    style: String,
    speed_ms: f64,
    sdf: f64,
    das_ms: f64,
    arr_ms: f64,
    gravity: f64,
    net: String,
    scenario: String,
    time_sec: Option<f64>,
    seeds: usize,
    seed: u32,
    max_pieces: i32,
    max_pieces_set: bool,
    lookahead: bool,
    tucks: bool,
    allow180: bool,
    all_mini_plus: bool,
    cheese_every: i32,
    cheese_lines: i32,
    incoming_apm: Option<f64>,
    incoming_delay_ms: f64,
    messiness: f64,
    garbage_cap: i32,
    qp_expert: bool,
    duel: Option<String>,
    duel_delay_ms: f64,
    threads: Option<usize>,
    save: Option<String>,
    telemetry: bool,
    trace: Option<String>,
    test_rules: bool,
    json: bool,
    verbose: bool,
}

impl Default for CliOpts {
    fn default() -> Self {
        Self {
            strategy: "hybrid".into(),
            mode: "human".into(),
            style: "master".into(),
            speed_ms: 30.0,
            sdf: 41.0,
            das_ms: 86.7,
            arr_ms: 0.0,
            gravity: 0.02,
            net: "keyboard".into(),
            scenario: "timed".into(),
            time_sec: None,
            seeds: 5,
            seed: 1000,
            max_pieces: 160,
            max_pieces_set: false,
            lookahead: true,
            tucks: true,
            allow180: true,
            all_mini_plus: true,
            cheese_every: 9,
            cheese_lines: 2,
            incoming_apm: None,
            incoming_delay_ms: 450.0,
            messiness: 0.7,
            garbage_cap: 8,
            qp_expert: false,
            duel: None,
            duel_delay_ms: 450.0,
            threads: None,
            save: None,
            telemetry: false,
            trace: None,
            test_rules: false,
            json: false,
            verbose: false,
        }
    }
}

fn parse_args() -> CliOpts {
    let args: Vec<String> = env::args().collect();
    let mut o = CliOpts::default();
    let mut i = 1;
    while i < args.len() {
        let a = args[i].as_str();
        let next = |idx: &mut usize| -> String {
            *idx += 1;
            args.get(*idx).cloned().unwrap_or_default()
        };
        match a {
            "--strategy" => o.strategy = next(&mut i),
            "--mode" => o.mode = next(&mut i),
            "--style" => o.style = next(&mut i),
            "--speed" => o.speed_ms = next(&mut i).parse().unwrap_or(o.speed_ms),
            "--sdf" => o.sdf = next(&mut i).parse().unwrap_or(o.sdf),
            "--das-ms" => o.das_ms = next(&mut i).parse().unwrap_or(o.das_ms),
            "--arr-ms" => o.arr_ms = next(&mut i).parse().unwrap_or(o.arr_ms),
            "--gravity" => o.gravity = next(&mut i).parse().unwrap_or(o.gravity),
            "--net" => o.net = next(&mut i),
            "--scenario" => o.scenario = next(&mut i),
            "--time" => o.time_sec = next(&mut i).parse().ok(),
            "--seeds" => o.seeds = next(&mut i).parse().unwrap_or(o.seeds),
            "--seed" => o.seed = next(&mut i).parse().unwrap_or(o.seed),
            "--max-pieces" => {
                o.max_pieces = next(&mut i).parse().unwrap_or(o.max_pieces);
                o.max_pieces_set = true;
            }
            "--cheese-every" => o.cheese_every = next(&mut i).parse().unwrap_or(o.cheese_every),
            "--cheese-lines" => o.cheese_lines = next(&mut i).parse().unwrap_or(o.cheese_lines),
            "--incoming-apm" => o.incoming_apm = next(&mut i).parse().ok(),
            "--incoming-delay" => {
                o.incoming_delay_ms = next(&mut i).parse().unwrap_or(o.incoming_delay_ms);
            }
            "--messiness" => o.messiness = next(&mut i).parse().unwrap_or(o.messiness),
            "--garbage-cap" => o.garbage_cap = next(&mut i).parse().unwrap_or(o.garbage_cap),
            "--qp-expert" => o.qp_expert = true,
            "--lookahead" => o.lookahead = next(&mut i) != "0",
            "--tucks" => o.tucks = next(&mut i) != "0",
            "--allow180" => o.allow180 = next(&mut i) != "0",
            "--all-mini" => o.all_mini_plus = next(&mut i) != "0",
            "--duel" => o.duel = Some(next(&mut i)),
            "--duel-delay" => o.duel_delay_ms = next(&mut i).parse().unwrap_or(o.duel_delay_ms),
            "--threads" => o.threads = next(&mut i).parse().ok(),
            "--save" => o.save = Some(next(&mut i)),
            "--telemetry" => o.telemetry = true,
            "--trace" => {
                let p = if args
                    .get(i + 1)
                    .is_some_and(|s| !s.is_empty() && !s.starts_with("--"))
                {
                    next(&mut i)
                } else {
                    "sim_trace.json".to_string()
                };
                o.telemetry = true;
                o.trace = Some(p.clone());
                if o.save.is_none() {
                    o.save = Some(p);
                }
            }
            "--test-rules" => o.test_rules = true,
            "--json" => o.json = true,
            "--verbose" => o.verbose = true,
            _ => {}
        }
        i += 1;
    }
    o
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct RunResult {
    seed: u32,
    reason: String,
    time_sec: f64,
    pps: f64,
    apm: f64,
    app: f64,
    pieces: i32,
    lines: i32,
    attack: i32,
    attack_sent: i32,
    lines_cancelled: i32,
    garbage_received: i32,
    garbage_cleared: i32,
    max_b2b: i32,
    max_combo: i32,
    tspins: i32,
    minis: i32,
    tss: i32,
    tsd: i32,
    tst: i32,
    all_spins: i32,
    quads: i32,
    perfect_clears: i32,
    surges_fired: i32,
    surge_lines: i32,
    clutch_clears: i32,
    holds: i32,
    kpp: f64,
    total_keys: i32,
    finesse_faults: i32,
    finesse_pct: f64,
    exec_faults: i32,
    exec_clean_pct: f64,
    avg_height: f64,
    peak_height: i32,
    avg_holes: f64,
    end_holes: i32,
    stuck_drops: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    quickplay: Option<QuickPlayStats>,
    #[serde(skip_serializing_if = "Option::is_none")]
    anomalies: Option<AnomalyDigest>,
    #[serde(skip_serializing_if = "Option::is_none")]
    telemetry: Option<Vec<MoveTrace>>,
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}
fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}
fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn summarize_run(
    seed: u32,
    eng: &TetrioSimEngine,
    bot: &BotPlayer,
    now_ms: f64,
    max_ms: f64,
    override_reason: Option<&str>,
) -> RunResult {
    let (end_holes, max_h) = eng.measure_board();
    let secs = (now_ms / 1000.0).max(0.05);
    let p = eng.stats.piecesplaced;
    let pieces = f64::from(p.max(1));
    let reason = override_reason
        .or(eng.gameoverreason)
        .unwrap_or(if now_ms >= max_ms {
            "timeout"
        } else {
            "unknown"
        })
        .to_string();

    RunResult {
        seed,
        reason,
        time_sec: round2(now_ms / 1000.0),
        pps: round2(f64::from(p) / secs),
        apm: round2((f64::from(eng.attack) / secs) * 60.0),
        app: round3(f64::from(eng.attack) / pieces),
        pieces: p,
        lines: eng.stats.lines,
        attack: eng.attack,
        attack_sent: eng.attack_sent,
        lines_cancelled: eng.stats.lines_cancelled,
        garbage_received: eng.stats.garbage_received,
        garbage_cleared: eng.stats.garbage_cleared,
        max_b2b: eng.max_b2b,
        max_combo: eng.max_combo,
        tspins: eng.stats.tspins,
        minis: eng.stats.tspin_minis,
        tss: eng.stats.tspin_singles,
        tsd: eng.stats.tspin_doubles,
        tst: eng.stats.tspin_triples,
        all_spins: eng.stats.all_spin_minis,
        quads: eng.stats.quads,
        perfect_clears: eng.stats.perfect_clears,
        surges_fired: eng.stats.surges_fired,
        surge_lines: eng.stats.surge_lines,
        clutch_clears: eng.stats.clutch_clears,
        holds: eng.stats.holds,
        kpp: round2(f64::from(eng.stats.total_keys) / pieces),
        total_keys: eng.stats.total_keys,
        finesse_faults: eng.stats.finesse_faults,
        finesse_pct: round1(
            ((f64::from(p - eng.stats.finesse_fault_pieces) / pieces) * 100.0).max(0.0),
        ),
        exec_faults: eng.stats.exec_faults,
        exec_clean_pct: round1(
            ((f64::from(p - eng.stats.exec_fault_pieces) / pieces) * 100.0).max(0.0),
        ),
        avg_height: round2(eng.piece_height_sum as f64 / pieces),
        peak_height: max_h.max(eng.max_stack_height),
        avg_holes: round2(eng.piece_hole_sum as f64 / pieces),
        end_holes,
        stuck_drops: bot.stuck_drops,
        quickplay: None,
        anomalies: if eng.record_telemetry {
            Some(AnomalyDigest::from_moves(&eng.telemetry))
        } else {
            None
        },
        telemetry: if eng.record_telemetry {
            Some(eng.telemetry.clone())
        } else {
            None
        },
    }
}

fn next_attack_packet(rng: &mut rules::Rng) -> i32 {
    let u = rng.next_f64();
    if u < 0.12 {
        2
    } else if u < 0.55 {
        4
    } else if u < 0.82 {
        5
    } else if u < 0.94 {
        6
    } else {
        8
    }
}

fn run_single_game(seed: u32, strategy: &str, opts: &CliOpts) -> RunResult {
    let scen: &'static str = match opts.scenario.as_str() {
        "cheese" => "cheese",
        "zen" => "zen",
        "vs" | "attacked" => "vs",
        "timed" | "blitz" => "timed",
        "quickplay" | "zenith" => "quickplay",
        _ => "40l",
    };
    let is_quickplay = scen == "quickplay";
    let is_timed = scen == "timed" || scen == "vs";
    let incoming_apm = opts
        .incoming_apm
        .unwrap_or(if scen == "vs" { 80.0 } else { 0.0 });
    let max_pieces = if (is_timed || is_quickplay) && !opts.max_pieces_set {
        10_000
    } else {
        opts.max_pieces
    };
    let eng_opts = EngineOpts {
        seed,
        sdf: opts.sdf,
        das_ms: opts.das_ms,
        arr_ms: opts.arr_ms,
        gravity: opts.gravity,
        net_socket: opts.net == "socket",
        allow180: opts.allow180,
        all_mini_plus: opts.all_mini_plus,
        scenario: scen,
        cheese_every: opts.cheese_every,
        cheese_lines: opts.cheese_lines,
        messiness: opts.messiness,
        garbage_cap: opts.garbage_cap,
        max_pieces,
        record_telemetry: opts.telemetry,
        ..Default::default()
    };
    let mut eng = TetrioSimEngine::new(&eng_opts);
    let cfg = BotCfg::new(
        &opts.mode,
        &opts.style,
        strategy,
        opts.speed_ms,
        opts.lookahead,
        opts.tucks,
    );
    let mut bot = BotPlayer::new(cfg, seed);

    let frame_ms = 1000.0 / 60.0;
    let max_ms = opts.time_sec.unwrap_or(if is_quickplay {
        780.0
    } else if is_timed {
        120.0
    } else {
        420.0
    }) * 1000.0;
    let mut virtual_now = 0.0;
    let mut qp_sim = if is_quickplay {
        Some(QuickPlaySim::new(
            seed,
            opts.qp_expert,
            opts.incoming_apm,
            opts.gravity,
            opts.incoming_delay_ms,
        ))
    } else {
        None
    };
    let mut attack_rng = rules::Rng::new(seed.wrapping_add(303));
    let mut next_attack_at = if !is_quickplay && incoming_apm > 0.0 {
        (4500.0 * (80.0 / incoming_apm.max(20.0))).clamp(1500.0, 6000.0)
    } else {
        f64::INFINITY
    };

    while eng.playing && virtual_now < max_ms {
        virtual_now += frame_ms;
        if let Some(ref mut qp) = qp_sim {
            qp.step(&mut eng, virtual_now, frame_ms);
        } else if incoming_apm > 0.0 && virtual_now >= next_attack_at {
            let lines = next_attack_packet(&mut attack_rng);
            eng.queue_incoming_garbage(lines, opts.incoming_delay_ms, opts.messiness);
            let base_ms = (f64::from(lines) / incoming_apm) * 60_000.0;
            let jitter = 0.65 + attack_rng.next_f64() * 0.70;
            next_attack_at = virtual_now + base_ms * jitter;
        }
        while bot.next_loop_at <= virtual_now {
            let t = bot.next_loop_at;
            bot.tick(&mut eng, t);
            bot.next_loop_at = t + 8.0;
        }
        eng.step_frame(virtual_now);
    }

    let mut res = summarize_run(seed, &eng, &bot, virtual_now, max_ms, None);
    if let Some(qp) = qp_sim {
        res.quickplay = Some(qp.stats());
    }
    res
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SuiteSummary {
    strategy: String,
    scenario: String,
    mode: String,
    sdf: f64,
    das_ms: f64,
    arr_ms: f64,
    gravity: f64,
    net: String,
    messiness: f64,
    wall_ms: u128,
    games: usize,
    avg_time_sec: f64,
    avg_pps: f64,
    avg_apm: f64,
    avg_app: f64,
    avg_lines: f64,
    avg_attack: f64,
    avg_attack_sent: f64,
    avg_cancelled: f64,
    avg_garbage_received: f64,
    avg_garbage_cleared: f64,
    avg_kpp: f64,
    avg_finesse_pct: f64,
    total_finesse_faults: i32,
    total_exec_faults: i32,
    total_tst: i32,
    total_tsd: i32,
    total_tss: i32,
    total_minis: i32,
    total_all_spins: i32,
    total_quads: i32,
    total_pc: i32,
    total_surges: i32,
    total_surge_lines: i32,
    total_clutch_clears: i32,
    avg_max_b2b: f64,
    avg_max_combo: f64,
    avg_height: f64,
    avg_end_holes: f64,
    stuck_drops: i32,
    topouts: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    avg_altitude: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_altitude: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    avg_floor: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    avg_peak_climb_speed: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    avg_kos: Option<f64>,
    runs: Vec<RunResult>,
}

fn aggregate(strategy: &str, opts: &CliOpts, wall_ms: u128, runs: Vec<RunResult>) -> SuiteSummary {
    let n = runs.len().max(1) as f64;
    let avg = |f: fn(&RunResult) -> f64| round2(runs.iter().map(f).sum::<f64>() / n);
    let sum_i = |f: fn(&RunResult) -> i32| runs.iter().map(f).sum::<i32>();

    let has_qp = runs.iter().any(|r| r.quickplay.is_some());
    let (avg_altitude, max_altitude, avg_floor, avg_peak_climb_speed, avg_kos) = if has_qp {
        let qp_runs: Vec<&QuickPlayStats> =
            runs.iter().filter_map(|r| r.quickplay.as_ref()).collect();
        let qn = qp_runs.len().max(1) as f64;
        let avg_alt = round2(qp_runs.iter().map(|q| q.altitude).sum::<f64>() / qn);
        let max_alt = round2(qp_runs.iter().map(|q| q.altitude).fold(0.0_f64, f64::max));
        let avg_fl = round2(qp_runs.iter().map(|q| q.max_floor as f64).sum::<f64>() / qn);
        let avg_csp = round2(qp_runs.iter().map(|q| q.peak_climb_speed).sum::<f64>() / qn);
        let avg_k = round2(qp_runs.iter().map(|q| f64::from(q.kos)).sum::<f64>() / qn);
        (
            Some(avg_alt),
            Some(max_alt),
            Some(avg_fl),
            Some(avg_csp),
            Some(avg_k),
        )
    } else {
        (None, None, None, None, None)
    };

    SuiteSummary {
        strategy: strategy.to_string(),
        scenario: opts.scenario.clone(),
        mode: format!("{}/{}@{}ms", opts.mode, opts.style, opts.speed_ms as i32),
        sdf: opts.sdf,
        das_ms: opts.das_ms,
        arr_ms: opts.arr_ms,
        gravity: opts.gravity,
        net: opts.net.clone(),
        messiness: opts.messiness,
        wall_ms,
        games: runs.len(),
        avg_time_sec: avg(|r| r.time_sec),
        avg_pps: avg(|r| r.pps),
        avg_apm: avg(|r| r.apm),
        avg_app: round3(runs.iter().map(|r| r.app).sum::<f64>() / n),
        avg_lines: avg(|r| f64::from(r.lines)),
        avg_attack: avg(|r| f64::from(r.attack)),
        avg_attack_sent: avg(|r| f64::from(r.attack_sent)),
        avg_cancelled: avg(|r| f64::from(r.lines_cancelled)),
        avg_garbage_received: avg(|r| f64::from(r.garbage_received)),
        avg_garbage_cleared: avg(|r| f64::from(r.garbage_cleared)),
        avg_kpp: avg(|r| r.kpp),
        avg_finesse_pct: avg(|r| r.finesse_pct),
        total_finesse_faults: sum_i(|r| r.finesse_faults),
        total_exec_faults: sum_i(|r| r.exec_faults),
        total_tst: sum_i(|r| r.tst),
        total_tsd: sum_i(|r| r.tsd),
        total_tss: sum_i(|r| r.tss),
        total_minis: sum_i(|r| r.minis),
        total_all_spins: sum_i(|r| r.all_spins),
        total_quads: sum_i(|r| r.quads),
        total_pc: sum_i(|r| r.perfect_clears),
        total_surges: sum_i(|r| r.surges_fired),
        total_surge_lines: sum_i(|r| r.surge_lines),
        total_clutch_clears: sum_i(|r| r.clutch_clears),
        avg_max_b2b: avg(|r| f64::from(r.max_b2b)),
        avg_max_combo: avg(|r| f64::from(r.max_combo)),
        avg_height: avg(|r| r.avg_height),
        avg_end_holes: avg(|r| f64::from(r.end_holes)),
        stuck_drops: sum_i(|r| r.stuck_drops),
        topouts: runs
            .iter()
            .filter(|r| r.reason == "topout" || r.reason == "lockout")
            .count(),
        avg_altitude,
        max_altitude,
        avg_floor,
        avg_peak_climb_speed,
        avg_kos,
        runs,
    }
}

fn parse_duel_player_spec(spec: &str, opts: &CliOpts) -> BotCfg {
    let mut parts = spec.split('@');
    let left = parts.next().unwrap_or("");
    let speed = parts
        .next()
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(opts.speed_ms);
    let mut lp = left.split('/');
    let strat = lp
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or(&opts.strategy);
    let mode = lp.next().filter(|s| !s.is_empty()).unwrap_or(&opts.mode);
    let style = lp.next().filter(|s| !s.is_empty()).unwrap_or(&opts.style);
    BotCfg::new(mode, style, strat, speed, opts.lookahead, opts.tucks)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DuelGameResult {
    seed: u32,
    winner: String,
    time_sec: f64,
    #[serde(rename = "A")]
    a: RunResult,
    #[serde(rename = "B")]
    b: RunResult,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DuelPlayerAgg {
    strategy: String,
    mode: String,
    avg_pps: f64,
    avg_apm: f64,
    avg_attack_sent: f64,
    avg_cancelled: f64,
    avg_garbage_received: f64,
    avg_garbage_cleared: f64,
    avg_kpp: f64,
    avg_max_b2b: f64,
    total_surges: i32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DuelSummary {
    pair: String,
    games: usize,
    wall_ms: u128,
    win_rate_a: f64,
    win_rate_b: f64,
    wins_a: usize,
    wins_b: usize,
    draws: usize,
    avg_game_time_sec: f64,
    #[serde(rename = "A")]
    a: DuelPlayerAgg,
    #[serde(rename = "B")]
    b: DuelPlayerAgg,
    game_list: Vec<DuelGameResult>,
}

fn run_duel_game(seed: u32, cfg_a: &BotCfg, cfg_b: &BotCfg, opts: &CliOpts) -> DuelGameResult {
    let max_pieces = if opts.max_pieces_set {
        opts.max_pieces
    } else {
        0
    };
    let base_opts = EngineOpts {
        seed,
        bag_seed: Some(seed),
        sdf: opts.sdf,
        das_ms: opts.das_ms,
        arr_ms: opts.arr_ms,
        gravity: opts.gravity,
        net_socket: opts.net == "socket",
        allow180: opts.allow180,
        all_mini_plus: opts.all_mini_plus,
        messiness: opts.messiness,
        garbage_cap: opts.garbage_cap,
        scenario: "duel",
        max_pieces,
        record_telemetry: opts.telemetry,
        ..Default::default()
    };
    let mut eng_a = TetrioSimEngine::new(&EngineOpts {
        garbage_seed: Some(seed.wrapping_add(101)),
        ..base_opts.clone()
    });
    let mut eng_b = TetrioSimEngine::new(&EngineOpts {
        garbage_seed: Some(seed.wrapping_add(202)),
        ..base_opts
    });
    let mut bot_a = BotPlayer::new(cfg_a.clone(), seed);
    let mut bot_b = BotPlayer::new(cfg_b.clone(), seed);

    let frame_ms = 1000.0 / 60.0;
    let max_ms = 300_000.0;
    let mut virtual_now = 0.0;

    while eng_a.playing && eng_b.playing && virtual_now < max_ms {
        virtual_now += frame_ms;
        while bot_a.next_loop_at <= virtual_now {
            let t = bot_a.next_loop_at;
            bot_a.tick(&mut eng_a, t);
            bot_a.next_loop_at = t + 8.0;
        }
        while bot_b.next_loop_at <= virtual_now {
            let t = bot_b.next_loop_at;
            bot_b.tick(&mut eng_b, t);
            bot_b.next_loop_at = t + 8.0;
        }
        eng_a.step_frame(virtual_now);
        eng_b.step_frame(virtual_now);

        for atk in eng_a.drain_outgoing_attacks() {
            eng_b.queue_incoming_garbage(atk, opts.duel_delay_ms, opts.messiness);
        }
        for atk in eng_b.drain_outgoing_attacks() {
            eng_a.queue_incoming_garbage(atk, opts.duel_delay_ms, opts.messiness);
        }
    }

    let a_ko = matches!(eng_a.gameoverreason, Some("topout" | "lockout"));
    let b_ko = matches!(eng_b.gameoverreason, Some("topout" | "lockout"));
    let winner = if !a_ko && b_ko {
        "A"
    } else if a_ko && !b_ko {
        "B"
    } else if eng_a.attack_sent > eng_b.attack_sent {
        "A"
    } else if eng_b.attack_sent > eng_a.attack_sent {
        "B"
    } else {
        "draw"
    };

    DuelGameResult {
        seed,
        winner: winner.to_string(),
        time_sec: round2(virtual_now / 1000.0),
        a: summarize_run(
            seed,
            &eng_a,
            &bot_a,
            virtual_now,
            max_ms,
            if !a_ko && winner == "A" {
                Some("win")
            } else {
                None
            },
        ),
        b: summarize_run(
            seed,
            &eng_b,
            &bot_b,
            virtual_now,
            max_ms,
            if !b_ko && winner == "B" {
                Some("win")
            } else {
                None
            },
        ),
    }
}

fn agg_duel_player(cfg: &BotCfg, runs: &[&RunResult]) -> DuelPlayerAgg {
    let n = runs.len().max(1) as f64;
    DuelPlayerAgg {
        strategy: cfg.strategy.name().to_string(),
        mode: format!(
            "{}/{}@{}ms",
            if cfg.is_human { "human" } else { "bot" },
            cfg.style_name,
            cfg.speed_ms as i32
        ),
        avg_pps: round2(runs.iter().map(|r| r.pps).sum::<f64>() / n),
        avg_apm: round2(runs.iter().map(|r| r.apm).sum::<f64>() / n),
        avg_attack_sent: round2(runs.iter().map(|r| f64::from(r.attack_sent)).sum::<f64>() / n),
        avg_cancelled: round2(
            runs.iter()
                .map(|r| f64::from(r.lines_cancelled))
                .sum::<f64>()
                / n,
        ),
        avg_garbage_received: round2(
            runs.iter()
                .map(|r| f64::from(r.garbage_received))
                .sum::<f64>()
                / n,
        ),
        avg_garbage_cleared: round2(
            runs.iter()
                .map(|r| f64::from(r.garbage_cleared))
                .sum::<f64>()
                / n,
        ),
        avg_kpp: round2(runs.iter().map(|r| r.kpp).sum::<f64>() / n),
        avg_max_b2b: round2(runs.iter().map(|r| f64::from(r.max_b2b)).sum::<f64>() / n),
        total_surges: runs.iter().map(|r| r.surges_fired).sum(),
    }
}

fn run_duel_suite(opts: &CliOpts) {
    let all_strats = [
        "clean",
        "tetris",
        "tspin",
        "tst",
        "hybrid",
        "surge",
        "stall",
        "allclear",
        "zenith",
        "b2bcombo",
        "quickplay",
    ];
    let mut pairs: Vec<(String, String)> = Vec::new();
    let duel_spec = opts.duel.as_deref().unwrap_or("hybrid:tetris");
    if duel_spec == "matrix" {
        for i in 0..all_strats.len() {
            for j in (i + 1)..all_strats.len() {
                pairs.push((all_strats[i].into(), all_strats[j].into()));
            }
        }
    } else {
        let mut sp = duel_spec.split(':');
        let a = sp.next().filter(|s| !s.is_empty()).unwrap_or("hybrid");
        let b = sp.next().filter(|s| !s.is_empty()).unwrap_or("tetris");
        pairs.push((a.into(), b.into()));
    }

    let mut summaries = Vec::new();
    for (spec_a, spec_b) in pairs {
        let cfg_a = parse_duel_player_spec(&spec_a, opts);
        let cfg_b = parse_duel_player_spec(&spec_b, opts);
        let t0 = Instant::now();
        let seeds: Vec<u32> = (0..opts.seeds)
            .map(|i| opts.seed.wrapping_add((i as u32).wrapping_mul(2719)))
            .collect();
        let games: Vec<DuelGameResult> = seeds
            .par_iter()
            .map(|&s| run_duel_game(s, &cfg_a, &cfg_b, opts))
            .collect();
        let wall_ms = t0.elapsed().as_millis();

        if opts.verbose && !opts.json {
            for g in &games {
                println!(
                    "  [duel {} vs {} seed={}] win={} t={}s | A(atk={},pps={},apm={},b2b={},{}) vs B(atk={},pps={},apm={},b2b={},{})",
                    spec_a,
                    spec_b,
                    g.seed,
                    g.winner,
                    g.time_sec,
                    g.a.attack_sent,
                    g.a.pps,
                    g.a.apm,
                    g.a.max_b2b,
                    g.a.reason,
                    g.b.attack_sent,
                    g.b.pps,
                    g.b.apm,
                    g.b.max_b2b,
                    g.b.reason
                );
            }
        }

        let wins_a = games.iter().filter(|g| g.winner == "A").count();
        let wins_b = games.iter().filter(|g| g.winner == "B").count();
        let draws = games.iter().filter(|g| g.winner == "draw").count();
        let n = games.len().max(1) as f64;
        let runs_a: Vec<&RunResult> = games.iter().map(|g| &g.a).collect();
        let runs_b: Vec<&RunResult> = games.iter().map(|g| &g.b).collect();

        let summary = DuelSummary {
            pair: format!("{spec_a} vs {spec_b}"),
            games: games.len(),
            wall_ms,
            win_rate_a: round1((wins_a as f64 / n) * 100.0),
            win_rate_b: round1((wins_b as f64 / n) * 100.0),
            wins_a,
            wins_b,
            draws,
            avg_game_time_sec: round2(games.iter().map(|g| g.time_sec).sum::<f64>() / n),
            a: agg_duel_player(&cfg_a, &runs_a),
            b: agg_duel_player(&cfg_b, &runs_b),
            game_list: games,
        };
        if !opts.json {
            println!(
                "{} -> A({}: {}W/{:.1}%, apm={}, atk={}, pps={}) vs B({}: {}W/{:.1}%, apm={}, atk={}, pps={}) | draws={} wall={}ms",
                summary.pair,
                summary.a.strategy,
                summary.wins_a,
                summary.win_rate_a,
                summary.a.avg_apm,
                summary.a.avg_attack_sent,
                summary.a.avg_pps,
                summary.b.strategy,
                summary.wins_b,
                summary.win_rate_b,
                summary.b.avg_apm,
                summary.b.avg_attack_sent,
                summary.b.avg_pps,
                summary.draws,
                summary.wall_ms
            );
        }
        summaries.push(summary);
    }

    let json_text = serde_json::to_string_pretty(&summaries).unwrap();
    if opts.json {
        println!("{json_text}");
    }
    if let Some(ref path) = opts.save {
        if let Some(parent) = Path::new(path).parent()
            && !parent.as_os_str().is_empty()
        {
            let _ = fs::create_dir_all(parent);
        }
        fs::write(path, json_text).expect("failed to save duel output");
        println!("Saved simulation data -> {path}");
    }
}

fn main() {
    let opts = parse_args();
    if let Some(threads) = opts.threads {
        let _ = rayon::ThreadPoolBuilder::new()
            .num_threads(threads)
            .build_global();
    }

    if opts.test_rules {
        println!("Run `cargo test` in rust/sim-app for full 10/10 TETR.IO rule unit tests.");
        let e = TetrioSimEngine::new(&EngineOpts {
            seed: 42,
            ..Default::default()
        });
        let f = e.falling.unwrap();
        assert_eq!(f.x, 4);
        assert_eq!(f.y.ceil() as i32, 18);
        println!("  PASS  Quick engine sanity check (spawn x=4, ceil(y)=18)");
        return;
    }

    if opts.duel.is_some() {
        run_duel_suite(&opts);
        return;
    }

    let strats: Vec<&str> = if opts.strategy == "all" {
        vec![
            "clean",
            "tetris",
            "tspin",
            "tst",
            "hybrid",
            "surge",
            "stall",
            "allclear",
            "zenith",
            "b2bcombo",
            "quickplay",
        ]
    } else {
        vec![opts.strategy.as_str()]
    };

    let mut suites = Vec::new();
    for strategy in strats {
        let t0 = Instant::now();
        let seeds: Vec<u32> = (0..opts.seeds)
            .map(|i| opts.seed.wrapping_add((i as u32).wrapping_mul(2719)))
            .collect();
        let runs: Vec<RunResult> = seeds
            .par_iter()
            .map(|&s| run_single_game(s, strategy, &opts))
            .collect();
        let wall_ms = t0.elapsed().as_millis();

        if opts.verbose && !opts.json {
            for r in &runs {
                let g_info = if r.garbage_received > 0 || r.lines_cancelled > 0 {
                    format!(" recv={} canc={}", r.garbage_received, r.lines_cancelled)
                } else {
                    String::new()
                };
                let qp_info = if let Some(ref q) = r.quickplay {
                    format!(
                        " alt={}m F{}({}) csp={} kos={}",
                        q.altitude, q.max_floor, q.floor_name, q.peak_climb_speed, q.kos
                    )
                } else {
                    String::new()
                };
                println!(
                    "  [{} seed={}] {} t={}s pps={} apm={} kpp={} fin={}% L={} P={} TST={} TSD={} TSS={} AllSpin={} Q={} PC={} atk={} b2b={} surge={} holes={}{}{}",
                    strategy,
                    r.seed,
                    r.reason,
                    r.time_sec,
                    r.pps,
                    r.apm,
                    r.kpp,
                    r.finesse_pct,
                    r.lines,
                    r.pieces,
                    r.tst,
                    r.tsd,
                    r.tss,
                    r.all_spins,
                    r.quads,
                    r.perfect_clears,
                    r.attack,
                    r.max_b2b,
                    r.surges_fired,
                    r.end_holes,
                    g_info,
                    qp_info
                );
            }
        }

        let summary = aggregate(strategy, &opts, wall_ms, runs);
        if !opts.json {
            let g_sum = if summary.avg_garbage_received > 0.0 || summary.avg_cancelled > 0.0 {
                format!(
                    ", avgRecv: {}, avgCanc: {}",
                    summary.avg_garbage_received, summary.avg_cancelled
                )
            } else {
                String::new()
            };
            let qp_sum = if let (Some(alt), Some(max_alt), Some(fl), Some(csp), Some(kos)) = (
                summary.avg_altitude,
                summary.max_altitude,
                summary.avg_floor,
                summary.avg_peak_climb_speed,
                summary.avg_kos,
            ) {
                format!(
                    ", avgAltitude: {}m, maxAltitude: {}m, avgFloor: {}, avgPeakCsp: {}, avgKos: {}",
                    alt, max_alt, fl, csp, kos
                )
            } else {
                String::new()
            };
            println!(
                "{{ strategy: '{}', scenario: '{}', mode: '{}', gravity: {}, games: {}, wallMs: {}, avgTimeSec: {}, avgPps: {}, avgApm: {}, avgLines: {}, avgAttack: {}, avgKpp: {}, avgFinessePct: {}, totalTST: {}, totalTSD: {}, totalTSS: {}, totalQuads: {}, avgMaxB2B: {}, totalSurges: {}, totalSurgeLines: {}{}{}, topouts: {}, stuckDrops: {} }}",
                summary.strategy,
                summary.scenario,
                summary.mode,
                summary.gravity,
                summary.games,
                summary.wall_ms,
                summary.avg_time_sec,
                summary.avg_pps,
                summary.avg_apm,
                summary.avg_lines,
                summary.avg_attack,
                summary.avg_kpp,
                summary.avg_finesse_pct,
                summary.total_tst,
                summary.total_tsd,
                summary.total_tss,
                summary.total_quads,
                summary.avg_max_b2b,
                summary.total_surges,
                summary.total_surge_lines,
                g_sum,
                qp_sum,
                summary.topouts,
                summary.stuck_drops
            );
        }
        suites.push(summary);
    }

    let json_text = serde_json::to_string_pretty(&suites).unwrap();
    if opts.json {
        println!("{json_text}");
    }
    if let Some(ref path) = opts.save {
        if let Some(parent) = Path::new(path).parent()
            && !parent.as_os_str().is_empty()
        {
            let _ = fs::create_dir_all(parent);
        }
        fs::write(path, json_text).expect("failed to save suite output");
        println!("Saved simulation data -> {path}");
    }
}
