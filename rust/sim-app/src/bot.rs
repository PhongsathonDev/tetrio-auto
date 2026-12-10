#![forbid(unsafe_code)]

use crate::engine::{Key, PlanTrace, TetrioSimEngine};
use crate::planner::{
    BitBoard, CandidateSummary, GravitySearchCtx, HumanStyleCfg, PlanStep, StrategyKind,
    choose_placement_traced, hold_margin_adjust, solve_pc,
};
use crate::rules::{Piece, Rng, get_kick_table};

#[derive(Clone)]
pub struct BotCfg {
    pub is_human: bool,
    pub style_name: String,
    pub style_cfg: HumanStyleCfg,
    pub strategy: StrategyKind,
    pub speed_ms: f64,
    pub lookahead: bool,
    pub tucks: bool,
}

impl BotCfg {
    pub fn new(
        mode: &str,
        style: &str,
        strategy: &str,
        speed_ms: f64,
        lookahead: bool,
        tucks: bool,
    ) -> Self {
        let clamped = speed_ms.round().clamp(6.0, 240.0);
        Self {
            is_human: mode == "human",
            style_name: style.to_string(),
            style_cfg: HumanStyleCfg::from_name(style),
            strategy: StrategyKind::parse(strategy),
            speed_ms: clamped,
            lookahead,
            tucks,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PendingKind {
    Move,
    Rotate,
}

#[derive(Clone, Copy)]
struct PendingAction {
    kind: PendingKind,
    at_ms: f64,
    from_val: i32,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum TuckPhase {
    Entry,
    Drop,
    Slide,
}

#[derive(Clone, Copy)]
struct TuckState {
    entry_x: i32,
    slide_y: f64,
    phase: TuckPhase,
    drop_at: f64,
    last_drop_y: Option<f64>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum SpinPhase {
    Entry,
    Drop,
    Slide,
    Drop2,
    Spin,
    Done,
}

#[derive(Clone, Copy)]
struct TSpinState {
    entry_x: i32,
    entry_y: f64,
    slide_x: Option<i32>,
    spin_y: f64,
    from_r: usize,
    rot_key: Key,
    tspin_lv: i32,
    phase: SpinPhase,
    drop_at: f64,
    last_drop_y: Option<f64>,
}

struct BotPlan {
    r: usize,
    x: i32,
    piece: Piece,
    pre_moves: i32,
    overshoot_x: Option<i32>,
    tuck: Option<TuckState>,
    tspin: Option<TSpinState>,
    tspin_lv: i32,
    pre_drop_paused: bool,
    use180: bool,
    use_das: bool,
    path: Option<Vec<PlanStep>>,
    path_idx: usize,
}

pub struct BotPlayer {
    pub cfg: BotCfg,
    pub rng: Rng,
    pub serial: i32,
    plan: Option<BotPlan>,
    dropped: bool,
    dropped_at: f64,
    hold_used: i32,
    pending: Option<PendingAction>,
    stuck: i32,
    pub stuck_drops: i32,
    next_at: f64,
    last_key_at: f64,
    move_streak: i32,
    move_dir: i32,
    move_held_key: Option<Key>,
    move_held_wall_x: i32,
    move_held_last_x: i32,
    move_held_moved_at: f64,
    move_held_down_at: f64,
    move_held_moved: bool,
    move_held_release_at: f64,
    soft_drop_held: bool,
    combo: i32,
    b2b: i32,
    prev_lines: i32,
    est_gravity: f64,
    last_y: Option<f64>,
    last_y_at: f64,
    last_y_serial: i32,
    is_replan: bool,
    replan_count: i32,
    pub next_loop_at: f64,
}

impl BotPlayer {
    pub fn new(cfg: BotCfg, seed: u32) -> Self {
        Self {
            cfg,
            rng: Rng::new(seed ^ 0x517c_c1b7),
            serial: -1,
            plan: None,
            dropped: false,
            dropped_at: 0.0,
            hold_used: -1,
            pending: None,
            stuck: 0,
            stuck_drops: 0,
            next_at: 0.0,
            last_key_at: -1000.0,
            move_streak: 0,
            move_dir: 0,
            move_held_key: None,
            move_held_wall_x: 0,
            move_held_last_x: 0,
            move_held_moved_at: 0.0,
            move_held_down_at: 0.0,
            move_held_moved: false,
            move_held_release_at: 0.0,
            soft_drop_held: false,
            combo: 0,
            b2b: 0,
            prev_lines: 0,
            est_gravity: 0.02,
            last_y: None,
            last_y_at: 0.0,
            last_y_serial: -1,
            is_replan: false,
            replan_count: 0,
            next_loop_at: 8.0,
        }
    }

    fn bell_random(&mut self, min: f64, max: f64) -> f64 {
        let u = (self.rng.next_f64() + self.rng.next_f64()) * 0.5;
        min + u * (max - min)
    }

    fn jitter_delay(&mut self, base: f64) -> f64 {
        base * self.bell_random(0.76, 1.24)
    }

    fn step_delay(&mut self, act: f64, strict_net: bool, mult: f64, floor_ms: f64) -> f64 {
        if !self.cfg.is_human {
            return act;
        }
        let min_f = if strict_net {
            34.0
        } else if self.cfg.style_name == "master" && act < 18.0 {
            floor_ms.min(act * 1.15).max(4.0)
        } else {
            floor_ms
        };
        min_f.max(self.jitter_delay(act * mult))
    }

    fn release_soft_drop(&mut self, eng: &mut TetrioSimEngine) {
        if self.soft_drop_held {
            eng.push_input(false, Key::SoftDrop, 0.9);
        }
        self.soft_drop_held = false;
    }

    fn release_move_key(&mut self, eng: &mut TetrioSimEngine, force_all: bool) -> bool {
        let Some(key) = self.move_held_key else {
            return false;
        };
        let min_hold =
            if !eng.net_socket && self.cfg.style_name == "master" && self.cfg.speed_ms <= 12.0 {
                22.0
            } else {
                34.0
            };
        if !force_all && eng.now_ms - self.move_held_down_at < min_hold {
            return false;
        }
        eng.push_input(false, key, 0.9);
        self.move_held_key = None;
        self.move_held_wall_x = 0;
        self.move_held_last_x = 0;
        self.move_held_moved_at = 0.0;
        self.move_held_down_at = 0.0;
        self.move_held_moved = false;
        self.move_held_release_at = 0.0;
        self.last_key_at = eng.now_ms;
        true
    }

    fn find_das_target(
        bb: &BitBoard,
        piece: Piece,
        r: usize,
        from_x: i32,
        target_x: i32,
        py_ceil: i32,
        est_gravity: f64,
    ) -> Option<(Key, i32)> {
        let dx = target_x - from_x;
        if dx.abs() < 2 {
            return None;
        }
        let cells = piece.cells(r);
        let w = bb.w as i32;
        let min_ox = cells.iter().map(|c| c.0).min().unwrap_or(0);
        let max_ox = cells.iter().map(|c| c.0).max().unwrap_or(0);
        let min_x = -min_ox;
        let max_x = w - 1 - max_ox;
        let dir = if dx > 0 { 1 } else { -1 };
        let wall_x = if dir < 0 { min_x } else { max_x };
        if target_x != wall_x && target_x != wall_x - dir {
            return None;
        }
        if est_gravity >= 4.0 {
            let mut sim_y = py_ceil;
            let mut tx = from_x;
            loop {
                if !bb.fits(&cells, tx, sim_y) {
                    return None;
                }
                while bb.fits(&cells, tx, sim_y + 1) {
                    sim_y += 1;
                }
                if tx == wall_x {
                    break;
                }
                tx += dir;
            }
            let key = if dir > 0 {
                Key::MoveRight
            } else {
                Key::MoveLeft
            };
            return Some((key, wall_x));
        }
        let extra_fall = (est_gravity * 8.0).ceil().clamp(1.0, 3.0) as i32;
        let mut sim_y = py_ceil;
        let mut tx = from_x;
        loop {
            if !bb.fits(&cells, tx, sim_y) {
                return None;
            }
            if est_gravity < 0.15 {
                if !bb.fits(&cells, tx, py_ceil + 1) {
                    return None;
                }
            } else {
                let mut dropped = 0;
                while dropped < extra_fall && bb.fits(&cells, tx, sim_y + 1) {
                    sim_y += 1;
                    dropped += 1;
                }
            }
            if tx == wall_x {
                break;
            }
            tx += dir;
        }
        let key = if dir > 0 {
            Key::MoveRight
        } else {
            Key::MoveLeft
        };
        Some((key, wall_x))
    }

    fn start_das_hold(
        &mut self,
        eng: &mut TetrioSimEngine,
        key: Key,
        wall_x: i32,
        cur_x: i32,
    ) -> bool {
        if self.move_held_key.is_some() {
            return false;
        }
        eng.push_input(true, key, 0.12);
        self.move_held_key = Some(key);
        self.move_held_wall_x = wall_x;
        self.move_held_last_x = cur_x;
        self.move_held_moved_at = eng.now_ms;
        self.move_held_down_at = eng.now_ms;
        self.move_held_moved = false;
        self.move_held_release_at = 0.0;
        self.last_key_at = eng.now_ms;
        true
    }

    fn reset_piece_state(&mut self, eng: &mut TetrioSimEngine) {
        self.release_soft_drop(eng);
        self.release_move_key(eng, true);
        self.plan = None;
        self.dropped = false;
        self.hold_used = -1;
        self.pending = None;
        self.stuck = 0;
        self.next_at = 0.0;
        self.move_streak = 0;
        self.move_dir = 0;
        self.is_replan = false;
        self.replan_count = 0;
    }

    fn record_send_time(&mut self, eng: &TetrioSimEngine) {
        self.last_key_at = eng.now_ms;
    }

    fn compute_clearance(bb: &BitBoard, piece: Piece, r: usize, x: i32, cur_y: i32) -> i32 {
        let cells = piece.cells(r);
        let mut fy = cur_y;
        while bb.fits(&cells, x, fy + 1) {
            fy += 1;
        }
        (fy - cur_y).max(0)
    }

    fn can_apply_step(
        bb: &BitBoard,
        piece: Piece,
        r: usize,
        x: i32,
        cur_y: i32,
        step: PlanStep,
    ) -> bool {
        let cells = piece.cells(r);
        match step {
            PlanStep::MoveLeft => bb.fits(&cells, x - 1, cur_y),
            PlanStep::MoveRight => bb.fits(&cells, x + 1, cur_y),
            PlanStep::RotateCW | PlanStep::RotateCCW | PlanStep::Rotate180 => {
                let dr = match step {
                    PlanStep::RotateCW => 1,
                    PlanStep::RotateCCW => 3,
                    PlanStep::Rotate180 => 2,
                    _ => 0,
                };
                let nr = (r + dr) % 4;
                let n_cells = piece.cells(nr);
                get_kick_table(piece, r, nr)
                    .into_iter()
                    .any(|(kx, ky)| bb.fits(&n_cells, x + kx, cur_y + ky))
            }
        }
    }

    fn step_to_key(step: PlanStep) -> Key {
        match step {
            PlanStep::MoveLeft => Key::MoveLeft,
            PlanStep::MoveRight => Key::MoveRight,
            PlanStep::RotateCW => Key::RotateCW,
            PlanStep::RotateCCW => Key::RotateCCW,
            PlanStep::Rotate180 => Key::Rotate180,
        }
    }

    fn send(&mut self, eng: &mut TetrioSimEngine, keys: &[Key]) {
        self.last_key_at = eng.now_ms;
        if self.cfg.is_human && keys.len() == 1 {
            let down = ((0.08 + self.rng.next_f64() * 0.28) * 100.0).round() / 100.0;
            let up =
                (((down + 0.12 + self.rng.next_f64() * 0.24) * 100.0).round() / 100.0).min(0.95);
            eng.push_input(true, keys[0], down);
            eng.push_input(false, keys[0], up);
            return;
        }
        let mut subframe = 0.0_f64;
        for &k in keys {
            subframe = (((subframe + 0.1) * 100.0).round() / 100.0).min(0.95);
            eng.push_input(true, k, subframe);
            eng.push_input(false, k, subframe);
        }
    }

    fn send_repeat(&mut self, eng: &mut TetrioSimEngine, key: Key, count: usize) {
        let keys = vec![key; count];
        self.send(eng, &keys);
    }

    pub fn tick(&mut self, eng: &mut TetrioSimEngine, now_ms: f64) {
        if !eng.playing || eng.pause || !eng.started || eng.sleep_frames > 0 {
            return;
        }
        let strict_net = eng.net_socket;
        let serial = eng.stats.piecesplaced;
        let total_lines = eng.stats.lines;
        if serial != self.serial {
            if self.serial == -1 || serial < self.serial {
                self.combo = 0;
                self.b2b = 0;
                self.prev_lines = total_lines;
                self.est_gravity = 0.02;
                self.last_y = None;
                self.last_y_serial = -1;
            } else {
                let cleared = (total_lines - self.prev_lines).max(0);
                self.prev_lines = total_lines;
                if cleared > 0 {
                    self.combo += 1;
                    let had_ts = self
                        .plan
                        .as_ref()
                        .is_some_and(|p| p.tspin_lv > 0 || p.tspin.is_some());
                    if cleared == 4 || had_ts {
                        self.b2b += 1;
                    } else {
                        self.b2b = 0;
                    }
                } else {
                    self.combo = 0;
                }
            }
            self.serial = serial;
            self.reset_piece_state(eng);
        }

        if self.dropped {
            if now_ms - self.dropped_at > 2500.0 {
                self.dropped = false;
                self.plan = None;
            } else {
                return;
            }
        }

        let Some(piece) = eng.falling else {
            return;
        };

        // Measure falling speed from live piece.y deltas (independent of private fields).
        if self.last_y_serial != serial {
            self.last_y_serial = serial;
            self.last_y = Some(piece.y);
            self.last_y_at = now_ms;
            if !self.soft_drop_held && piece.y >= 20.0 && piece.locking > 0 {
                self.est_gravity = self.est_gravity.max(20.0);
            }
        } else if !self.soft_drop_held && piece.locking == 0 {
            if let Some(py) = self.last_y {
                if piece.y > py + 0.001 && now_ms > self.last_y_at {
                    let dt_frames = (now_ms - self.last_y_at) / (1000.0 / 60.0);
                    let sample_g = (piece.y - py) / dt_frames.max(0.1);
                    if sample_g > self.est_gravity {
                        self.est_gravity = 0.25 * self.est_gravity + 0.75 * sample_g;
                    } else {
                        self.est_gravity = 0.7 * self.est_gravity + 0.3 * sample_g;
                    }
                    self.last_y = Some(piece.y);
                    self.last_y_at = now_ms;
                } else if piece.y < py - 0.001 {
                    self.last_y = Some(piece.y);
                    self.last_y_at = now_ms;
                }
            } else {
                self.last_y = Some(piece.y);
                self.last_y_at = now_ms;
            }
        } else {
            self.last_y = Some(piece.y);
            self.last_y_at = now_ms;
        }

        let is_human = self.cfg.is_human;
        let style_cfg = self.cfg.style_cfg;
        let skill = if is_human {
            ((style_cfg.beam as f64 - 2.0) / 6.0).clamp(0.0, 1.0)
        } else {
            1.0
        };
        let min_act = if strict_net { 34.0 } else { 6.0 };
        let act = self.cfg.speed_ms.max(min_act);
        let ack_timeout = if strict_net { 500.0 } else { 180.0 };
        let max_batch = if strict_net || is_human { 1 } else { 10 };

        let wakeup_lk = if is_human {
            (21.0 - 7.0 * skill).round() as i32
        } else {
            14
        };
        if self.move_held_key.is_some() {
            if piece.x != self.move_held_last_x {
                self.move_held_last_x = piece.x;
                self.move_held_moved_at = now_ms;
                self.move_held_moved = true;
            }
            if piece.x == self.move_held_wall_x {
                let fast_das_release = !strict_net
                    && is_human
                    && self.cfg.style_name == "master"
                    && act <= 12.0
                    && self.move_held_moved;
                if is_human && piece.locking == 0 && !fast_das_release {
                    if self.move_held_release_at == 0.0 {
                        self.move_held_release_at = now_ms + self.bell_random(12.0, 34.0);
                        return;
                    }
                    if now_ms < self.move_held_release_at {
                        return;
                    }
                }
                if !self.release_move_key(eng, false) {
                    return;
                }
                self.pending = None;
                self.stuck = 0;
                self.move_streak = 0;
                self.move_dir = 0;
                let plan_x = self.plan.as_ref().map_or(piece.x, |p| p.x);
                let wait = if piece.x == plan_x {
                    if fast_das_release {
                        self.step_delay(act, strict_net, 0.25, 4.0)
                    } else if strict_net {
                        self.step_delay(act, strict_net, 0.32, 36.0)
                    } else if is_human {
                        self.step_delay(act, strict_net, 0.28, 24.0)
                    } else {
                        20.0
                    }
                } else if strict_net {
                    self.step_delay(act, strict_net, 0.48, 42.0)
                } else if is_human {
                    self.step_delay(act, strict_net, 0.36, 22.0)
                } else {
                    24.0_f64.max(act)
                };
                self.next_at = now_ms + wait;
                return;
            }
            self.move_held_release_at = 0.0;
            let wait_limit = if self.move_held_moved {
                if strict_net { 200.0 } else { 120.0 }
            } else if piece.locking > 0 {
                if strict_net { 160.0 } else { 110.0 }
            } else if strict_net {
                360.0
            } else {
                260.0
            };
            if now_ms - self.move_held_moved_at >= wait_limit
                || (!self.move_held_moved && piece.locking >= 16)
            {
                if !self.release_move_key(eng, piece.locking >= 16) {
                    return;
                }
                if let Some(pl) = &mut self.plan {
                    pl.use_das = false;
                }
                self.next_at = now_ms + if strict_net { 36.0 } else { 24.0 };
                return;
            }
            return;
        }

        let aligned_now = self
            .plan
            .as_ref()
            .is_some_and(|pl| piece.x == pl.x && piece.r == pl.r);
        let early_lock_wakeup = piece.locking >= wakeup_lk
            && self.pending.is_none()
            && self.plan.is_some()
            && (!is_human || now_ms - self.last_key_at >= if aligned_now { 28.0 } else { 36.0 });

        if now_ms < self.next_at && !early_lock_wakeup {
            return;
        }

        if let Some(pend) = self.pending {
            let done = match pend.kind {
                PendingKind::Move => piece.x != pend.from_val,
                PendingKind::Rotate => piece.r as i32 != pend.from_val,
            };
            if !done {
                let fast_blocked_ms = if strict_net {
                    160.0
                } else if is_human {
                    (act * 0.6).clamp(48.0, 85.0)
                } else {
                    35.0
                };
                let fast_blocked = (piece.locking > 0 || (!strict_net && self.est_gravity >= 0.25))
                    && now_ms - pend.at_ms >= fast_blocked_ms;
                if !fast_blocked && now_ms - pend.at_ms < ack_timeout {
                    return;
                }
                self.pending = None;
                if (self.est_gravity >= 0.25 || piece.locking > 0)
                    && self.replan_count < 4
                    && piece.locking < 24
                {
                    self.release_soft_drop(eng);
                    self.plan = None;
                    self.is_replan = true;
                    self.replan_count += 1;
                    self.stuck = 0;
                    return;
                }
                self.stuck += 1;
                if let Some(pl) = &mut self.plan
                    && pl.pre_moves > 0
                {
                    pl.pre_moves = 0;
                }
                if self.stuck > 3 || self.replan_count >= 4 || piece.locking >= 24 {
                    self.release_soft_drop(eng);
                    self.send(eng, &[Key::HardDrop]);
                    self.dropped = true;
                    self.dropped_at = now_ms;
                    self.stuck_drops += 1;
                    if let Some(ref mut pt) = eng.pending_plan_trace {
                        pt.stuck_drop = true;
                    }
                    self.next_at = now_ms + self.step_delay(act, strict_net, 1.0, 10.0);
                    return;
                }
            } else {
                self.pending = None;
                self.stuck = 0;
            }
        }

        if self.plan.is_none() {
            let visible_h = eng.height as i32;
            let bb = eng.bitboard();
            let (stack_height, holes) = bb.metrics();
            let strat = self.cfg.strategy;
            let allow_soft_drop = !strict_net;
            let allow_tucks = self.cfg.tucks && allow_soft_drop;
            let allow_tspin = allow_soft_drop && (self.cfg.tucks || strat.allow_tspin());
            let next_type = eng.bag.front().copied();
            let next_next_type = eng.bag.get(1).copied();
            let next3_type = eng.bag.get(2).copied();

            let cur_y = (piece.y.ceil() as i32).clamp(0, (eng.total_rows as i32) - 1);
            let clearance = Self::compute_clearance(&bb, piece.piece, piece.r, piece.x, cur_y);
            let g = self.est_gravity;
            let pending_garbage = eng.get_pending_garbage_count();
            let avail_frames = if piece.locking > 0 {
                f64::from((30 - piece.locking).max(0))
            } else if g > 0.05 {
                (f64::from(clearance) / g) + 18.0
            } else {
                999.0
            };
            let urgent = avail_frames < 55.0 || piece.locking > 0 || g >= 0.25;
            let pressure_urgent = urgent
                || g >= 0.12
                || avail_frames < 85.0
                || pending_garbage >= 4
                || stack_height >= 13;
            let use_bfs = self.is_replan || piece.locking > 0 || clearance <= 6 || g >= 0.25;

            let step_ms = if is_human { act * 0.85 } else { act };
            let step_frames = (step_ms / (1000.0 / 60.0)).max(1.0);
            let fall_per_step = if g >= 4.0 {
                40
            } else if g >= 0.15 {
                (g * step_frames).round().max(1.0) as i32
            } else {
                0
            };

            let mut pre_think_ms = 0.0;
            if is_human && !self.is_replan {
                let hf = 1.0 + ((stack_height as f64 / visible_h as f64) * 0.35).min(0.35);
                let hd = if self.hold_used == serial { 0.65 } else { 1.0 };
                let mut think =
                    act * self.bell_random(style_cfg.think_min, style_cfg.think_max) * hf * hd;
                let pause_prob = if pressure_urgent {
                    0.0
                } else {
                    style_cfg.pause_chance
                };
                if self.rng.next_f64() < pause_prob {
                    let ps = (act / 55.0).clamp(0.35, 1.4);
                    think += self.bell_random(style_cfg.pause_min, style_cfg.pause_max) * ps;
                }
                if urgent {
                    let factor = ((avail_frames - 22.0) / 33.0).clamp(0.0, 1.0);
                    think *= factor;
                } else if pressure_urgent {
                    let avail_scale = if avail_frames < 85.0 {
                        ((avail_frames - 20.0) / 65.0).clamp(0.25, 1.0)
                    } else {
                        1.0
                    };
                    let pressure_scale = if pending_garbage >= 6 || stack_height >= 14 {
                        0.62
                    } else {
                        0.78
                    };
                    think *= avail_scale.min(pressure_scale);
                }
                let base_floor = if strict_net {
                    34.0
                } else if self.cfg.style_name == "master" && act < 18.0 {
                    (act * 1.35).clamp(6.0, 18.0)
                } else {
                    18.0
                };
                let urgent_floor = if urgent {
                    act * (1.35 - 1.13 * skill)
                } else {
                    0.0
                };
                pre_think_ms = think.max(base_floor).max(urgent_floor);
            }

            let init_drop = if use_bfs && g >= 0.15 && piece.locking == 0 {
                if g >= 4.0 {
                    40
                } else {
                    (g * (pre_think_ms / (1000.0 / 60.0))).floor() as i32
                }
            } else {
                0
            };
            let mut search_y = cur_y;
            if init_drop > 0 {
                let cells = piece.piece.cells(piece.r);
                let mut d = 0;
                while d < init_drop && bb.fits(&cells, piece.x, search_y + 1) {
                    search_y += 1;
                    d += 1;
                }
            }

            let gctx = if use_bfs {
                let max_fl_base = ((3.0 + 9.0 * skill).round() as i32)
                    .min(14 - piece.lock_resets)
                    .max(2);
                let max_pl_base = (5.0 + 13.0 * skill).round() as usize;
                let tight_lock =
                    piece.locking >= 22 || self.replan_count >= 3 || piece.lock_resets >= 10;
                let mid_lock = piece.locking >= 14 || self.replan_count >= 2;
                let max_fl = if tight_lock {
                    max_fl_base.min(2)
                } else if mid_lock {
                    max_fl_base.min(3)
                } else {
                    max_fl_base
                };
                let max_pl = if tight_lock {
                    max_pl_base.min(3)
                } else if mid_lock {
                    max_pl_base.min(5)
                } else {
                    max_pl_base
                };
                let max_rots = if tight_lock {
                    1
                } else if mid_lock || (g >= 0.4 && skill < 0.85) {
                    2
                } else {
                    3
                };
                Some(GravitySearchCtx {
                    cur_x: piece.x,
                    cur_y: search_y,
                    cur_r: piece.r,
                    fall_per_step,
                    allow_180: eng.allow180,
                    max_floor_steps: max_fl,
                    max_path_len: max_pl,
                    max_rots,
                    allow_floor_tspin: skill >= 0.45 && !mid_lock,
                })
            } else {
                None
            };

            let pc_hint = if strat == StrategyKind::AllClear && !use_bfs && !self.is_replan {
                let bag_vec: Vec<Piece> = eng.bag.iter().copied().take(6).collect();
                solve_pc(
                    &bb,
                    piece.piece,
                    eng.hold,
                    &bag_vec,
                    !eng.holdlocked && self.hold_used != serial,
                )
            } else {
                None
            };

            if let Some((true, _)) = pc_hint {
                self.send(eng, &[Key::Hold]);
                self.record_send_time(eng);
                self.hold_used = serial;
                self.move_streak = 0;
                self.move_dir = 0;
                self.next_at = now_ms
                    + self.step_delay(act, strict_net, if urgent { 0.55 } else { 1.15 }, 10.0);
                return;
            }

            let mut top_cands: Vec<CandidateSummary> = Vec::new();
            let (best, pc_locked) = if let Some((false, Some(pc_cand))) = pc_hint {
                (pc_cand, true)
            } else {
                let top_opt = if eng.record_telemetry {
                    Some(&mut top_cands)
                } else {
                    None
                };
                let Some(chosen) = choose_placement_traced(
                    &bb,
                    piece.piece,
                    piece.r,
                    next_type,
                    eng.hold,
                    next_next_type,
                    next3_type,
                    strat,
                    self.cfg.lookahead,
                    allow_tucks && !use_bfs,
                    allow_tspin,
                    is_human && !self.is_replan && piece.locking < 12,
                    &style_cfg,
                    stack_height,
                    visible_h,
                    self.combo,
                    self.b2b,
                    serial,
                    false,
                    pending_garbage,
                    g,
                    gctx,
                    &mut self.rng,
                    top_opt,
                ) else {
                    return;
                };
                (chosen, false)
            };

            if !pc_locked && !self.is_replan && !eng.holdlocked && self.hold_used != serial {
                let alt = eng.hold.or(next_type);
                let mut should_hold = false;
                let p_upper = piece.piece.upper();
                let alt_upper = alt.map_or("", Piece::upper);
                let hold_upper_ctx = eng.hold.map_or("", Piece::upper);

                if is_human
                    && !urgent
                    && !strat.strict_opener()
                    && serial < 2
                    && eng.hold.is_none()
                    && matches!(piece.piece, Piece::S | Piece::Z)
                    && let Some(ap) = alt
                    && !matches!(ap, Piece::S | Piece::Z)
                    && self.rng.next_f64() < 0.75
                {
                    should_hold = true;
                } else if let Some(ap) = alt
                    && ap != piece.piece
                {
                    let alt_next = if eng.hold.is_some() {
                        eng.bag.front().copied()
                    } else {
                        eng.bag.get(1).copied()
                    };
                    let alt_nn = if eng.hold.is_some() {
                        eng.bag.get(1).copied()
                    } else {
                        eng.bag.get(2).copied()
                    };
                    let alt_n3 = if eng.hold.is_some() {
                        eng.bag.get(2).copied()
                    } else {
                        eng.bag.get(3).copied()
                    };
                    let alt_gctx = if g >= 0.25 {
                        let spawn_y = if bb.fits(&ap.cells(0), 4, 18) { 18 } else { 17 };
                        Some(GravitySearchCtx {
                            cur_x: 4,
                            cur_y: spawn_y,
                            cur_r: 0,
                            fall_per_step,
                            allow_180: eng.allow180,
                            max_floor_steps: (3.0 + 9.0 * skill).round() as i32,
                            max_path_len: (5.0 + 13.0 * skill).round() as usize,
                            max_rots: 3,
                            allow_floor_tspin: skill >= 0.45,
                        })
                    } else {
                        None
                    };
                    let mut alt_cands: Vec<CandidateSummary> = Vec::new();
                    let alt_top_opt = if eng.record_telemetry {
                        Some(&mut alt_cands)
                    } else {
                        None
                    };
                    if let Some(alt_best) = choose_placement_traced(
                        &bb,
                        ap,
                        0,
                        alt_next,
                        Some(piece.piece),
                        alt_nn,
                        alt_n3,
                        strat,
                        self.cfg.lookahead,
                        false,
                        allow_tspin,
                        false,
                        &style_cfg,
                        stack_height,
                        visible_h,
                        self.combo,
                        self.b2b,
                        serial,
                        true,
                        pending_garbage,
                        g,
                        alt_gctx,
                        &mut self.rng,
                        alt_top_opt,
                    ) {
                        if eng.record_telemetry && !alt_cands.is_empty() {
                            top_cands.extend(alt_cands.into_iter().take(2));
                        }
                        let base_margin =
                            if is_human {
                                let floor: f64 = if strict_net { 45.0 } else { 0.0 };
                                floor.max(self.bell_random(
                                    style_cfg.hold_margin_min,
                                    style_cfg.hold_margin_max,
                                ))
                            } else if strict_net {
                                45.0
                            } else {
                                25.0
                            };
                        let adj = hold_margin_adjust(
                            strat,
                            p_upper,
                            hold_upper_ctx,
                            best.tspin_lv,
                            alt_best.tspin_lv,
                            alt_best.lines_cleared,
                            serial,
                            stack_height,
                            holes,
                            self.b2b,
                            self.combo,
                        );
                        let extra_cancel_adj = if pending_garbage >= 4
                            && best.lines_cleared == 0
                            && (alt_best.lines_cleared > 0 || alt_best.tspin_lv >= 2)
                        {
                            -f64::from((pending_garbage * 3).min(28))
                        } else {
                            0.0
                        };
                        if alt_best.score > best.score + base_margin + adj + extra_cancel_adj {
                            should_hold = true;
                        }
                    }
                }

                if should_hold {
                    self.send(eng, &[Key::Hold]);
                    self.record_send_time(eng);
                    self.hold_used = serial;
                    self.move_streak = 0;
                    self.move_dir = 0;
                    self.next_at = now_ms
                        + self.step_delay(act, strict_net, if urgent { 0.55 } else { 1.15 }, 10.0);
                    let _ = alt_upper;
                    return;
                }
            }

            let w = eng.width as i32;
            let dx_abs = (best.x - piece.x).abs();
            let use_das = (!is_human && strict_net)
                || (is_human && self.rng.next_f64() < style_cfg.das_finesse_chance);
            let py_ceil = (piece.y.ceil() as i32).max(0);
            let wants_das = use_das
                && best.path.is_none()
                && best.tuck.is_none()
                && best.tspin.is_none()
                && Self::find_das_target(
                    &bb,
                    piece.piece,
                    best.r,
                    piece.x,
                    best.x,
                    py_ceil,
                    self.est_gravity,
                )
                .is_some();
            let can_pre_move = is_human
                && !pressure_urgent
                && best.path.is_none()
                && !wants_das
                && best.tuck.is_none()
                && best.tspin.is_none()
                && dx_abs >= 2
                && best.r != piece.r
                && best.x >= 1
                && best.x <= w - 2
                && stack_height < visible_h - 5
                && self.rng.next_f64() < style_cfg.move_first_chance;

            let mut overshoot_x = None;
            if is_human
                && !pressure_urgent
                && best.path.is_none()
                && !wants_das
                && best.tuck.is_none()
                && best.tspin.is_none()
                && !can_pre_move
                && dx_abs >= 2
                && best.x >= 1
                && best.x <= w - 2
                && self.rng.next_f64() < style_cfg.overshoot_chance
            {
                let dir = if best.x > piece.x { 1 } else { -1 };
                let cx = best.x + dir;
                let cells = piece.piece.cells(best.r);
                let py_floor = piece.y.floor().max(0.0) as i32;
                let py_ceil = piece.y.ceil().max(0.0) as i32;
                if bb.fits(&cells, cx, py_floor) && bb.fits(&cells, cx, py_ceil) {
                    overshoot_x = Some(cx);
                }
            }

            let tuck = best.tuck.map(|t| TuckState {
                entry_x: t.entry_x,
                slide_y: f64::from(t.slide_y),
                phase: TuckPhase::Entry,
                drop_at: 0.0,
                last_drop_y: None,
            });
            let tspin = best.tspin.map(|t| TSpinState {
                entry_x: t.entry_x,
                entry_y: f64::from(t.entry_y),
                slide_x: t.slide_x,
                spin_y: f64::from(t.spin_y),
                from_r: t.from_r,
                rot_key: if t.rot_key == "rotateCW" {
                    Key::RotateCW
                } else {
                    Key::RotateCCW
                },
                tspin_lv: t.tspin,
                phase: SpinPhase::Entry,
                drop_at: 0.0,
                last_drop_y: None,
            });
            let use180 = !is_human || self.rng.next_f64() < style_cfg.use180_chance;
            self.is_replan = false;
            if eng.record_telemetry {
                let path_strs = best
                    .path
                    .as_ref()
                    .map(|p| {
                        p.iter()
                            .map(|s| match s {
                                PlanStep::MoveLeft => "L".to_string(),
                                PlanStep::MoveRight => "R".to_string(),
                                PlanStep::RotateCW => "CW".to_string(),
                                PlanStep::RotateCCW => "CCW".to_string(),
                                PlanStep::Rotate180 => "180".to_string(),
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                eng.pending_plan_trace = Some(PlanTrace {
                    piece: piece.piece.upper().to_string(),
                    x: best.x,
                    r: best.r,
                    y: best.y,
                    score: (best.score * 100.0).round() / 100.0,
                    tspin_lv: best.tspin_lv,
                    is_tuck: best.tuck.is_some(),
                    use_hold: eng.used_hold_on_piece,
                    use_180: use180,
                    use_das,
                    pc_locked,
                    replan_count: self.replan_count,
                    path: path_strs,
                    top_candidates: top_cands,
                    stuck_drop: false,
                });
            }
            self.plan = Some(BotPlan {
                r: best.r,
                x: best.x,
                piece: piece.piece,
                pre_moves: i32::from(can_pre_move),
                overshoot_x,
                tuck,
                tspin,
                tspin_lv: best.tspin_lv,
                pre_drop_paused: pressure_urgent
                    || piece.locking > 0
                    || (!strict_net && self.cfg.style_name == "master" && act <= 12.0),
                use180,
                use_das,
                path: best.path,
                path_idx: 0,
            });

            if is_human && pre_think_ms > 0.0 {
                self.next_at = now_ms + pre_think_ms;
                return;
            }
        }

        let Some(pl) = self.plan.as_mut() else {
            return;
        };
        if piece.piece != pl.piece {
            self.plan = None;
            return;
        }

        // BFS path-guided execution (high gravity / replan / 20G).
        if let Some(step) = pl.path.as_ref().and_then(|p| p.get(pl.path_idx).copied()) {
            let bb = eng.bitboard();
            let cur_y = (piece.y.ceil() as i32).clamp(0, (eng.total_rows as i32) - 1);
            if !Self::can_apply_step(&bb, piece.piece, piece.r, piece.x, cur_y, step) {
                if self.replan_count >= 4 || piece.locking >= 24 || piece.lock_resets >= 10 {
                    self.release_soft_drop(eng);
                    self.send(eng, &[Key::HardDrop]);
                    self.dropped = true;
                    self.dropped_at = now_ms;
                    self.next_at = now_ms + self.step_delay(act, strict_net, 0.95, 10.0);
                    return;
                }
                // Path blocked by faster drop: replan immediately from current position!
                self.plan = None;
                self.is_replan = true;
                self.replan_count += 1;
                return;
            }
            let plan_x = pl.x;
            let plan_r = pl.r;
            let use_das = pl.use_das;
            let path_slice = pl.path.as_deref().unwrap_or(&[]);
            let rem_steps = path_slice.len().saturating_sub(pl.path_idx);
            let all_same_move = use_das
                && (is_human || strict_net)
                && matches!(step, PlanStep::MoveLeft | PlanStep::MoveRight)
                && rem_steps >= 2
                && piece.r == plan_r
                && path_slice[pl.path_idx..].iter().all(|&s| s == step);
            if all_same_move
                && let Some((das_key, wall_x)) = Self::find_das_target(
                    &bb,
                    piece.piece,
                    piece.r,
                    piece.x,
                    plan_x,
                    cur_y,
                    self.est_gravity,
                )
            {
                let exact_wall = wall_x == plan_x;
                let tapback_wall = !exact_wall
                    && rem_steps >= 3
                    && (wall_x - plan_x).abs() == 1
                    && self.est_gravity < 0.35
                    && Self::compute_clearance(&bb, piece.piece, piece.r, piece.x, cur_y) >= 4;
                if (exact_wall || tapback_wall)
                    && self.start_das_hold(eng, das_key, wall_x, piece.x)
                {
                    if let Some(pl_mut) = self.plan.as_mut() {
                        if tapback_wall {
                            pl_mut.path = None;
                            pl_mut.path_idx = 0;
                        } else if let Some(p_vec) = pl_mut.path.as_ref() {
                            pl_mut.path_idx = p_vec.len();
                        }
                    }
                    return;
                }
            }
            let key = Self::step_to_key(step);
            let is_move = matches!(step, PlanStep::MoveLeft | PlanStep::MoveRight);
            let from_val = if is_move { piece.x } else { piece.r as i32 };
            if let Some(pl_mut) = self.plan.as_mut() {
                pl_mut.path_idx += 1;
            }

            self.send(eng, &[key]);
            self.record_send_time(eng);
            self.pending = Some(PendingAction {
                kind: if is_move {
                    PendingKind::Move
                } else {
                    PendingKind::Rotate
                },
                at_ms: now_ms,
                from_val,
            });
            let mult = if is_human {
                let path_pace = 1.32 - 0.40 * skill;
                if is_move {
                    let dir = if step == PlanStep::MoveRight { 1 } else { -1 };
                    self.move_streak = if self.move_dir == dir {
                        self.move_streak + 1
                    } else {
                        1
                    };
                    self.move_dir = dir;
                    let base_m = match self.move_streak {
                        1 => 0.88,
                        2 => 0.78,
                        _ => style_cfg.arr_factor,
                    };
                    base_m * path_pace
                } else {
                    self.move_streak = 0;
                    0.82 * path_pace
                }
            } else {
                1.0
            };
            self.next_at = now_ms + self.step_delay(act, strict_net, mult, 11.0);
            return;
        }
        if pl.path.is_some() && (piece.x != pl.x || piece.r != pl.r) {
            if self.replan_count >= 4 || piece.locking >= 24 {
                self.release_soft_drop(eng);
                self.send(eng, &[Key::HardDrop]);
                self.dropped = true;
                self.dropped_at = now_ms;
                self.next_at = now_ms + self.step_delay(act, strict_net, 0.95, 10.0);
                return;
            }
            // Path finished: verify we actually reached target (x, r); if not, replan!
            self.plan = None;
            self.is_replan = true;
            self.replan_count += 1;
            return;
        }

        if pl.pre_moves > 0 && piece.x != pl.x && piece.r != pl.r {
            let dir = if pl.x > piece.x { 1 } else { -1 };
            let key = if dir > 0 {
                Key::MoveRight
            } else {
                Key::MoveLeft
            };
            pl.pre_moves -= 1;
            self.send(eng, &[key]);
            self.move_streak = if self.move_dir == dir {
                self.move_streak + 1
            } else {
                1
            };
            self.move_dir = dir;
            self.pending = Some(PendingAction {
                kind: PendingKind::Move,
                at_ms: now_ms,
                from_val: piece.x,
            });
            self.next_at = now_ms + self.step_delay(act, strict_net, 1.0, 10.0);
            return;
        }

        let plan_r = pl.r;
        let plan_x = pl.x;
        let use180 = pl.use180;

        // Handle T-Spin execution phases
        if let Some(mut ts) = pl.tspin {
            let _ = ts.tspin_lv;
            if ts.phase == SpinPhase::Entry {
                if piece.r != ts.from_r {
                    self.rotate_toward(eng, piece.r, ts.from_r, use180, act, strict_net, now_ms);
                    return;
                }
                if piece.x != ts.entry_x {
                    self.move_toward_x(
                        eng, piece.x, ts.entry_x, max_batch, act, strict_net, now_ms,
                    );
                    return;
                }
                ts.phase = SpinPhase::Drop;
                ts.drop_at = now_ms;
                ts.last_drop_y = None;
                self.plan.as_mut().unwrap().tspin = Some(ts);
            }
            if ts.phase == SpinPhase::Drop {
                let landed = piece.locking > 0 && piece.y >= ts.entry_y - 1.25;
                if piece.y < ts.entry_y - 0.08 && !landed {
                    if ts.last_drop_y.is_none_or(|ly| piece.y > ly + 0.05) {
                        ts.last_drop_y = Some(piece.y);
                        ts.drop_at = now_ms;
                        self.plan.as_mut().unwrap().tspin = Some(ts);
                    } else if now_ms - ts.drop_at >= 1200.0 {
                        self.release_soft_drop(eng);
                        self.plan = None;
                        return;
                    }
                    if !self.soft_drop_held {
                        eng.push_input(true, Key::SoftDrop, 0.15);
                        self.soft_drop_held = true;
                    }
                    return;
                }
                self.release_soft_drop(eng);
                ts.phase = if ts.slide_x.is_some_and(|sx| sx != ts.entry_x) {
                    SpinPhase::Slide
                } else {
                    SpinPhase::Spin
                };
                self.plan.as_mut().unwrap().tspin = Some(ts);
            }
            if ts.phase == SpinPhase::Slide {
                let sx = ts.slide_x.unwrap();
                if piece.x != sx {
                    self.move_toward_x(eng, piece.x, sx, max_batch, act, strict_net, now_ms);
                    return;
                }
                if ts.spin_y > ts.entry_y {
                    ts.phase = SpinPhase::Drop2;
                    ts.drop_at = now_ms;
                    ts.last_drop_y = None;
                } else {
                    ts.phase = SpinPhase::Spin;
                }
                self.plan.as_mut().unwrap().tspin = Some(ts);
            }
            if ts.phase == SpinPhase::Drop2 {
                let landed = piece.locking > 0 && piece.y >= ts.spin_y - 1.25;
                if piece.y < ts.spin_y - 0.08 && !landed {
                    if ts.last_drop_y.is_none_or(|ly| piece.y > ly + 0.05) {
                        ts.last_drop_y = Some(piece.y);
                        ts.drop_at = now_ms;
                        self.plan.as_mut().unwrap().tspin = Some(ts);
                    } else if now_ms - ts.drop_at >= 1200.0 {
                        self.release_soft_drop(eng);
                        self.plan = None;
                        return;
                    }
                    if !self.soft_drop_held {
                        eng.push_input(true, Key::SoftDrop, 0.15);
                        self.soft_drop_held = true;
                    }
                    return;
                }
                self.release_soft_drop(eng);
                ts.phase = SpinPhase::Spin;
                self.plan.as_mut().unwrap().tspin = Some(ts);
            }
            if ts.phase == SpinPhase::Spin {
                if piece.r != plan_r {
                    self.send(eng, &[ts.rot_key]);
                    self.move_streak = 0;
                    self.pending = Some(PendingAction {
                        kind: PendingKind::Rotate,
                        at_ms: now_ms,
                        from_val: piece.r as i32,
                    });
                    self.next_at = now_ms + self.step_delay(act, strict_net, 0.95, 10.0);
                    return;
                }
                ts.phase = SpinPhase::Done;
                self.plan.as_mut().unwrap().tspin = Some(ts);
            }
        }

        let (has_tuck, has_tspin, has_path) = {
            let p_ref = self.plan.as_ref().unwrap();
            (
                p_ref.tuck.is_some(),
                p_ref.tspin.is_some(),
                p_ref.path.is_some(),
            )
        };
        let can_fast_finish = !strict_net
            && is_human
            && self.cfg.style_name == "master"
            && act <= 12.0
            && !has_tuck
            && !has_tspin
            && !has_path;

        if piece.r != plan_r {
            let dx = plan_x - piece.x;
            if can_fast_finish && dx.abs() <= 2 {
                let bb = eng.bitboard();
                let cur_y = (piece.y.ceil() as i32).clamp(0, (eng.total_rows as i32) - 1);
                let cells_r = piece.piece.cells(plan_r);
                let dir = if dx > 0 { 1 } else { -1 };
                let path_ok = bb.fits(&cells_r, piece.x, cur_y)
                    && (dx.abs() < 1 || bb.fits(&cells_r, piece.x + dir, cur_y))
                    && (dx.abs() < 2 || bb.fits(&cells_r, plan_x, cur_y));
                if path_ok {
                    let d = (plan_r + 4 - piece.r) % 4;
                    let mut keys: Vec<Key> = if d == 2 {
                        if eng.allow180 && use180 {
                            vec![Key::Rotate180]
                        } else {
                            vec![Key::RotateCW, Key::RotateCW]
                        }
                    } else if d == 3 {
                        vec![Key::RotateCCW]
                    } else {
                        vec![Key::RotateCW]
                    };
                    if dx != 0 {
                        let mkey = if dx > 0 {
                            Key::MoveRight
                        } else {
                            Key::MoveLeft
                        };
                        for _ in 0..dx.abs() {
                            keys.push(mkey);
                        }
                    }
                    keys.push(Key::HardDrop);
                    self.send(eng, &keys);
                    self.dropped = true;
                    self.dropped_at = now_ms;
                    self.next_at = now_ms + self.step_delay(act, strict_net, 0.95, 6.0);
                    return;
                }
            }
            self.rotate_toward(eng, piece.r, plan_r, use180, act, strict_net, now_ms);
            return;
        }

        if let Some(mut tuck) = self.plan.as_ref().unwrap().tuck {
            if tuck.phase == TuckPhase::Entry {
                if piece.x != tuck.entry_x {
                    self.move_toward_x(
                        eng,
                        piece.x,
                        tuck.entry_x,
                        max_batch,
                        act,
                        strict_net,
                        now_ms,
                    );
                    return;
                }
                tuck.phase = TuckPhase::Drop;
                tuck.drop_at = now_ms;
                tuck.last_drop_y = None;
                self.plan.as_mut().unwrap().tuck = Some(tuck);
            }
            if tuck.phase == TuckPhase::Drop {
                let landed = piece.locking > 0 && piece.y >= tuck.slide_y - 1.25;
                if piece.y < tuck.slide_y - 0.08 && !landed {
                    if tuck.last_drop_y.is_none_or(|ly| piece.y > ly + 0.05) {
                        tuck.last_drop_y = Some(piece.y);
                        tuck.drop_at = now_ms;
                        self.plan.as_mut().unwrap().tuck = Some(tuck);
                    } else if now_ms - tuck.drop_at >= 1200.0 {
                        self.release_soft_drop(eng);
                        self.plan = None;
                        return;
                    }
                    if !self.soft_drop_held {
                        eng.push_input(true, Key::SoftDrop, 0.15);
                        self.soft_drop_held = true;
                    }
                    return;
                }
                self.release_soft_drop(eng);
                tuck.phase = TuckPhase::Slide;
                self.plan.as_mut().unwrap().tuck = Some(tuck);
            }
        }

        if let Some(ox) = self.plan.as_ref().unwrap().overshoot_x {
            if piece.x != ox {
                let dir = if ox > piece.x { 1 } else { -1 };
                let key = if dir > 0 {
                    Key::MoveRight
                } else {
                    Key::MoveLeft
                };
                self.send(eng, &[key]);
                self.move_streak = if self.move_dir == dir {
                    self.move_streak + 1
                } else {
                    1
                };
                self.move_dir = dir;
                self.pending = Some(PendingAction {
                    kind: PendingKind::Move,
                    at_ms: now_ms,
                    from_val: piece.x,
                });
                let mult = if self.move_streak >= 3 {
                    style_cfg.arr_factor
                } else {
                    1.0
                };
                self.next_at = now_ms + self.step_delay(act, strict_net, mult, 11.0);
                return;
            }
            self.plan.as_mut().unwrap().overshoot_x = None;
        }

        if piece.x != plan_x {
            let py_ceil = (piece.y.ceil() as i32).max(0);
            if self
                .plan
                .as_ref()
                .is_some_and(|p| p.use_das && p.tuck.is_none() && p.tspin.is_none())
                && (is_human || strict_net)
            {
                let bb = eng.bitboard();
                if let Some((key, wall_x)) = Self::find_das_target(
                    &bb,
                    piece.piece,
                    piece.r,
                    piece.x,
                    plan_x,
                    py_ceil,
                    self.est_gravity,
                ) && self.start_das_hold(eng, key, wall_x, piece.x)
                {
                    return;
                }
            }
            let dx = plan_x - piece.x;
            if can_fast_finish && (dx.abs() == 1 || dx.abs() == 2) {
                let key = if dx > 0 {
                    Key::MoveRight
                } else {
                    Key::MoveLeft
                };
                if dx.abs() == 1 {
                    self.send(eng, &[key, Key::HardDrop]);
                } else {
                    self.send(eng, &[key, key, Key::HardDrop]);
                }
                self.dropped = true;
                self.dropped_at = now_ms;
                self.next_at = now_ms + self.step_delay(act, strict_net, 0.95, 6.0);
                return;
            }
            let dir = if dx > 0 { 1 } else { -1 };
            let count = (dx.unsigned_abs() as usize).min(max_batch);
            let key = if dir > 0 {
                Key::MoveRight
            } else {
                Key::MoveLeft
            };
            self.send_repeat(eng, key, count);
            self.pending = Some(PendingAction {
                kind: PendingKind::Move,
                at_ms: now_ms,
                from_val: piece.x,
            });
            if is_human {
                self.move_streak = if self.move_dir == dir {
                    self.move_streak + 1
                } else {
                    1
                };
                self.move_dir = dir;
                let mult = match self.move_streak {
                    1 => 1.0,
                    2 => 1.08,
                    _ => style_cfg.arr_factor,
                };
                self.next_at = now_ms + self.step_delay(act, strict_net, mult, 11.0);
            } else {
                self.next_at = now_ms + act;
            }
            return;
        }

        if is_human
            && !self.plan.as_ref().unwrap().pre_drop_paused
            && piece.locking == 0
            && self.est_gravity < 0.12
            && eng.get_pending_garbage_count() < 4
        {
            self.plan.as_mut().unwrap().pre_drop_paused = true;
            let mult = self.bell_random(style_cfg.pre_drop_min, style_cfg.pre_drop_max);
            if mult > 0.05 {
                self.next_at = now_ms + self.step_delay(act, strict_net, mult, 12.0);
                return;
            }
        }

        self.send(eng, &[Key::HardDrop]);
        self.dropped = true;
        self.dropped_at = now_ms;
        self.next_at = now_ms + self.step_delay(act, strict_net, 0.95, 10.0);
    }

    #[allow(clippy::too_many_arguments)]
    fn rotate_toward(
        &mut self,
        eng: &mut TetrioSimEngine,
        cur_r: usize,
        target_r: usize,
        use180: bool,
        act: f64,
        strict_net: bool,
        now_ms: f64,
    ) {
        let d = (target_r + 4 - cur_r) % 4;
        let keys: Vec<Key> = if d == 2 {
            if self.cfg.is_human {
                vec![if eng.allow180 && use180 {
                    Key::Rotate180
                } else {
                    Key::RotateCW
                }]
            } else if eng.allow180 {
                vec![Key::Rotate180]
            } else {
                vec![Key::RotateCW, Key::RotateCW]
            }
        } else {
            vec![if d == 1 {
                Key::RotateCW
            } else {
                Key::RotateCCW
            }]
        };
        self.send(eng, &keys);
        self.move_streak = 0;
        self.pending = Some(PendingAction {
            kind: PendingKind::Rotate,
            at_ms: now_ms,
            from_val: cur_r as i32,
        });
        self.next_at = now_ms + self.step_delay(act, strict_net, 0.95, 10.0);
    }

    #[allow(clippy::too_many_arguments)]
    fn move_toward_x(
        &mut self,
        eng: &mut TetrioSimEngine,
        cur_x: i32,
        target_x: i32,
        max_batch: usize,
        act: f64,
        strict_net: bool,
        now_ms: f64,
    ) {
        let dx = target_x - cur_x;
        let key = if dx > 0 {
            Key::MoveRight
        } else {
            Key::MoveLeft
        };
        let count = (dx.unsigned_abs() as usize).min(max_batch);
        self.send_repeat(eng, key, count);
        self.pending = Some(PendingAction {
            kind: PendingKind::Move,
            at_ms: now_ms,
            from_val: cur_x,
        });
        self.next_at = now_ms + self.step_delay(act, strict_net, 0.9, 10.0);
    }
}
