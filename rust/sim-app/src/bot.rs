#![forbid(unsafe_code)]

use crate::engine::{Key, TetrioSimEngine};
use crate::planner::{HumanStyleCfg, StrategyKind, choose_placement, hold_margin_adjust};
use crate::rules::{Piece, Rng};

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
    pre_drop_paused: bool,
    use180: bool,
    use_das: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum DropStatus {
    Wait,
    Released,
    Ready,
    Abort,
}

pub struct BotPlayer {
    pub cfg: BotCfg,
    pub rng: Rng,
    pub serial: i32,
    plan: Option<BotPlan>,
    dropped: bool,
    dropped_at: f64,
    hold_used: i32,
    thought_serial: i32,
    pending: Option<PendingAction>,
    stuck: i32,
    pub stuck_drops: i32,
    next_at: f64,
    move_streak: i32,
    move_dir: i32,
    move_held_key: Option<Key>,
    move_held_wall_x: i32,
    move_held_last_x: i32,
    move_held_moved_at: f64,
    move_held_moved: bool,
    move_held_release_at: f64,
    soft_drop_held: bool,
    soft_drop_down_at: f64,
    combo: i32,
    b2b: i32,
    prev_lines: i32,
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
            thought_serial: -1,
            pending: None,
            stuck: 0,
            stuck_drops: 0,
            next_at: 0.0,
            move_streak: 0,
            move_dir: 0,
            move_held_key: None,
            move_held_wall_x: 0,
            move_held_last_x: 0,
            move_held_moved_at: 0.0,
            move_held_moved: false,
            move_held_release_at: 0.0,
            soft_drop_held: false,
            soft_drop_down_at: 0.0,
            combo: 0,
            b2b: 0,
            prev_lines: 0,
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
        let min_f = if strict_net { 36.0 } else { floor_ms };
        min_f.max(self.jitter_delay(act * mult))
    }

    fn release_soft_drop(&mut self, eng: &mut TetrioSimEngine) -> bool {
        let was_held = self.soft_drop_held;
        if was_held {
            let up = if self.cfg.is_human {
                ((0.52 + self.rng.next_f64() * 0.36) * 100.0).round() / 100.0
            } else {
                0.85
            };
            eng.push_input(false, Key::SoftDrop, up);
        }
        self.soft_drop_held = false;
        self.soft_drop_down_at = 0.0;
        was_held
    }

    fn release_move_key(&mut self, eng: &mut TetrioSimEngine) {
        if let Some(k) = self.move_held_key.take() {
            let up = if self.cfg.is_human {
                ((0.55 + self.rng.next_f64() * 0.35) * 100.0).round() / 100.0
            } else {
                0.85
            };
            eng.push_input(false, k, up);
        }
        self.move_held_wall_x = 0;
        self.move_held_last_x = 0;
        self.move_held_moved_at = 0.0;
        self.move_held_moved = false;
        self.move_held_release_at = 0.0;
    }

    fn reset_piece_state(&mut self, eng: &mut TetrioSimEngine) {
        self.release_soft_drop(eng);
        self.release_move_key(eng);
        self.plan = None;
        self.dropped = false;
        self.hold_used = -1;
        self.pending = None;
        self.stuck = 0;
        self.next_at = 0.0;
        self.move_streak = 0;
        self.move_dir = 0;
    }

    fn find_das_target(
        eng: &TetrioSimEngine,
        piece_type: Piece,
        r: usize,
        from_x: i32,
        target_x: i32,
        py_ceil: i32,
    ) -> Option<(Key, i32)> {
        let dx = target_x - from_x;
        if dx.abs() < 3 {
            return None;
        }
        let cells = piece_type.cells(r);
        let min_ox = cells.iter().map(|c| c.0).min().unwrap_or(0);
        let max_ox = cells.iter().map(|c| c.0).max().unwrap_or(0);
        let min_x = -min_ox;
        let max_x = eng.width as i32 - 1 - max_ox;
        let dir = if dx > 0 { 1 } else { -1 };
        let wall_x = if dir < 0 { min_x } else { max_x };
        if target_x != wall_x && target_x != wall_x - dir {
            return None;
        }
        let mut tx = from_x;
        loop {
            if !eng.fits(piece_type, r, tx, f64::from(py_ceil))
                || !eng.fits(piece_type, r, tx, f64::from(py_ceil + 1))
                || !eng.fits(piece_type, r, tx, f64::from(py_ceil + 2))
            {
                return None;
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
        now_ms: f64,
    ) {
        let down = if self.cfg.is_human {
            ((0.08 + self.rng.next_f64() * 0.28) * 100.0).round() / 100.0
        } else {
            0.15
        };
        eng.push_input(true, key, down);
        self.move_held_key = Some(key);
        self.move_held_wall_x = wall_x;
        self.move_held_last_x = cur_x;
        self.move_held_moved_at = now_ms;
        self.move_held_moved = false;
        self.move_held_release_at = 0.0;
    }

    #[allow(clippy::too_many_arguments)]
    fn soft_drop_toward_y(
        &mut self,
        eng: &mut TetrioSimEngine,
        piece: crate::engine::FallingPiece,
        target_y: f64,
        drop_at: &mut f64,
        last_drop_y: &mut Option<f64>,
        strict_net: bool,
        act: f64,
        now_ms: f64,
    ) -> DropStatus {
        let lk = piece.locking;
        let landed = lk > 0 && piece.y >= target_y - 1.25;
        if lk >= 3 && piece.y < target_y - 1.25 {
            self.release_soft_drop(eng);
            self.next_at = now_ms + self.step_delay(act, strict_net, 0.45, 24.0);
            return DropStatus::Abort;
        }
        if piece.y < target_y - 0.08 && !landed {
            if last_drop_y.is_none_or(|ly| piece.y > ly + 0.05) {
                *last_drop_y = Some(piece.y);
                *drop_at = now_ms;
            } else if now_ms - *drop_at >= if strict_net { 1600.0 } else { 1200.0 } {
                self.release_soft_drop(eng);
                self.next_at = now_ms + self.step_delay(act, strict_net, 0.45, 24.0);
                return DropStatus::Abort;
            }
            if !self.soft_drop_held {
                let down = if self.cfg.is_human {
                    ((0.08 + self.rng.next_f64() * 0.28) * 100.0).round() / 100.0
                } else {
                    0.15
                };
                eng.push_input(true, Key::SoftDrop, down);
                self.soft_drop_held = true;
                self.soft_drop_down_at = now_ms;
            }
            return DropStatus::Wait;
        }
        if self.soft_drop_held {
            let min_hold = if strict_net { 34.0 } else { 24.0 };
            if now_ms - self.soft_drop_down_at < min_hold && lk < 18 {
                return DropStatus::Wait;
            }
            self.release_soft_drop(eng);
            if strict_net || self.cfg.is_human {
                let min_wait = if strict_net { 36.0 } else { 22.0 };
                let wait_ms = if lk >= 22 {
                    0.0
                } else if lk >= 16 {
                    min_wait
                } else {
                    (act * 0.38).round().clamp(min_wait, 54.0)
                };
                if wait_ms > 0.0 {
                    self.next_at = now_ms + wait_ms;
                    return DropStatus::Released;
                }
            }
        }
        DropStatus::Ready
    }

    fn send(&mut self, eng: &mut TetrioSimEngine, keys: &[Key]) {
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
        if !eng.playing || eng.pause || !eng.started {
            return;
        }
        if eng.sleep_frames > 0 {
            self.release_soft_drop(eng);
            self.release_move_key(eng);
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
                self.thought_serial = -1;
            } else {
                let cleared = (total_lines - self.prev_lines).max(0);
                self.prev_lines = total_lines;
                if cleared > 0 {
                    self.combo += 1;
                    let had_ts = self.plan.as_ref().is_some_and(|p| p.tspin.is_some());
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

        let is_human = self.cfg.is_human;
        let style_cfg = self.cfg.style_cfg;
        let min_act = if strict_net { 34.0 } else { 6.0 };
        let act = self.cfg.speed_ms.max(min_act);
        let ack_timeout = if strict_net { 500.0 } else { 180.0 };
        let max_batch = if strict_net || is_human { 1 } else { 10 };

        if now_ms < self.next_at {
            return;
        }

        if let Some(pend) = self.pending {
            let done = match pend.kind {
                PendingKind::Move => piece.x != pend.from_val,
                PendingKind::Rotate => piece.r as i32 != pend.from_val,
            };
            if !done {
                if now_ms - pend.at_ms < ack_timeout {
                    return;
                }
                self.pending = None;
                self.stuck += 1;
                if let Some(pl) = &mut self.plan
                    && pl.pre_moves > 0
                {
                    pl.pre_moves = 0;
                }
                if self.stuck > 3 {
                    self.release_soft_drop(eng);
                    self.release_move_key(eng);
                    self.send(eng, &[Key::HardDrop]);
                    self.dropped = true;
                    self.dropped_at = now_ms;
                    self.stuck_drops += 1;
                    self.next_at = now_ms + self.step_delay(act, strict_net, 1.0, 10.0);
                    return;
                }
            } else {
                self.pending = None;
                self.stuck = 0;
            }
        }

        if self.move_held_key.is_some() {
            if piece.x != self.move_held_last_x {
                self.move_held_last_x = piece.x;
                self.move_held_moved_at = now_ms;
                self.move_held_moved = true;
            }
            if piece.x == self.move_held_wall_x {
                if is_human && piece.locking == 0 {
                    if self.move_held_release_at == 0.0 {
                        self.move_held_release_at = now_ms + self.bell_random(24.0, 68.0);
                        return;
                    }
                    if now_ms < self.move_held_release_at {
                        return;
                    }
                }
                self.release_move_key(eng);
                self.pending = None;
                self.stuck = 0;
                self.move_streak = 0;
                self.move_dir = 0;
                let plan_x = self.plan.as_ref().map_or(piece.x, |p| p.x);
                if piece.x == plan_x {
                    let wait = if strict_net {
                        self.step_delay(act, strict_net, 0.32, 36.0)
                    } else if is_human {
                        self.step_delay(act, strict_net, 0.24, 24.0)
                    } else {
                        20.0
                    };
                    self.next_at = now_ms + wait;
                } else {
                    let wait = if strict_net {
                        self.step_delay(act, strict_net, 0.48, 42.0)
                    } else if is_human {
                        self.step_delay(act, strict_net, 0.40, 24.0)
                    } else {
                        act.max(24.0)
                    };
                    self.next_at = now_ms + wait;
                }
                return;
            }
            self.move_held_release_at = 0.0;
            let wait_limit = if self.move_held_moved {
                if strict_net { 240.0 } else { 160.0 }
            } else if strict_net {
                550.0
            } else {
                420.0
            };
            if now_ms - self.move_held_moved_at >= wait_limit {
                self.release_move_key(eng);
                if let Some(pl) = &mut self.plan {
                    pl.use_das = false;
                }
                self.next_at = now_ms + if strict_net { 36.0 } else { 24.0 };
                return;
            }
            return;
        }

        if self.plan.is_none() {
            let visible_h = eng.height as i32;
            let bb = eng.bitboard();
            let (stack_height, holes) = bb.metrics();
            let strat = self.cfg.strategy;
            let allow_soft_drop = true;
            let allow_tucks = self.cfg.tucks && allow_soft_drop;
            let allow_tspin = allow_soft_drop && (self.cfg.tucks || strat.allow_tspin());
            let next_type = eng.bag.front().copied();
            let next_next_type = eng.bag.get(1).copied();

            let Some(best) = choose_placement(
                &bb,
                piece.piece,
                piece.r,
                next_type,
                eng.hold,
                next_next_type,
                strat,
                self.cfg.lookahead,
                allow_tucks,
                allow_tspin,
                is_human,
                &style_cfg,
                stack_height,
                visible_h,
                self.b2b,
                serial,
                false,
                &mut self.rng,
            ) else {
                return;
            };

            if !eng.holdlocked && self.hold_used != serial {
                let alt = eng.hold.or(next_type);
                let mut should_hold = false;
                let p_upper = piece.piece.upper();
                let alt_upper = alt.map_or("", Piece::upper);
                let hold_upper_ctx = eng.hold.map_or("", Piece::upper);

                if is_human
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
                    if let Some(alt_best) = choose_placement(
                        &bb,
                        ap,
                        0,
                        alt_next,
                        Some(piece.piece),
                        alt_nn,
                        strat,
                        self.cfg.lookahead,
                        false,
                        allow_tspin,
                        false,
                        &style_cfg,
                        stack_height,
                        visible_h,
                        self.b2b,
                        serial,
                        true,
                        &mut self.rng,
                    ) {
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
                        );
                        if alt_best.score > best.score + base_margin + adj {
                            should_hold = true;
                        }
                    }
                }

                if should_hold {
                    self.send(eng, &[Key::Hold]);
                    self.hold_used = serial;
                    self.move_streak = 0;
                    self.move_dir = 0;
                    self.next_at = now_ms + self.step_delay(act, strict_net, 1.15, 10.0);
                    let _ = alt_upper;
                    return;
                }
            }

            let w = eng.width as i32;
            let dx_abs = (best.x - piece.x).abs();
            let use_das = (!is_human && strict_net)
                || (is_human && self.rng.next_f64() < style_cfg.das_finesse_chance);
            let py_ceil = piece.y.ceil().max(0.0) as i32;
            let wants_das = use_das
                && best.tuck.is_none()
                && best.tspin.is_none()
                && Self::find_das_target(eng, piece.piece, best.r, piece.x, best.x, py_ceil)
                    .is_some();

            let can_pre_move = is_human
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
            self.plan = Some(BotPlan {
                r: best.r,
                x: best.x,
                piece: piece.piece,
                pre_moves: i32::from(can_pre_move),
                overshoot_x,
                tuck,
                tspin,
                pre_drop_paused: false,
                use180,
                use_das,
            });

            if is_human && self.thought_serial != serial {
                self.thought_serial = serial;
                let hf = 1.0 + ((stack_height as f64 / visible_h as f64) * 0.35).min(0.35);
                let hd = if self.hold_used == serial { 0.65 } else { 1.0 };
                let mut think =
                    act * self.bell_random(style_cfg.think_min, style_cfg.think_max) * hf * hd;
                if self.rng.next_f64() < style_cfg.pause_chance {
                    let ps = (act / 55.0).clamp(0.35, 1.4);
                    think += self.bell_random(style_cfg.pause_min, style_cfg.pause_max) * ps;
                }
                let min_think = if strict_net { 34.0 } else { 18.0 };
                self.next_at = now_ms + think.max(min_think);
            }
            return;
        }

        let Some(pl) = self.plan.as_mut() else {
            return;
        };
        if piece.piece != pl.piece {
            self.plan = None;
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
        let use_das = pl.use_das;

        // Handle T-Spin execution phases
        if let Some(mut ts) = pl.tspin {
            let _ = ts.tspin_lv;
            if ts.phase == SpinPhase::Entry {
                if piece.r != ts.from_r {
                    self.rotate_toward(
                        eng,
                        piece.r,
                        ts.from_r,
                        use180,
                        piece.x != ts.entry_x,
                        act,
                        strict_net,
                        now_ms,
                    );
                    return;
                }
                if piece.x != ts.entry_x {
                    self.move_toward_x(
                        eng, piece, ts.entry_x, use_das, max_batch, act, strict_net, now_ms,
                    );
                    return;
                }
                ts.phase = SpinPhase::Drop;
                ts.drop_at = now_ms;
                ts.last_drop_y = None;
                self.plan.as_mut().unwrap().tspin = Some(ts);
            }
            if ts.phase == SpinPhase::Drop {
                let status = self.soft_drop_toward_y(
                    eng,
                    piece,
                    ts.entry_y,
                    &mut ts.drop_at,
                    &mut ts.last_drop_y,
                    strict_net,
                    act,
                    now_ms,
                );
                self.plan.as_mut().unwrap().tspin = Some(ts);
                match status {
                    DropStatus::Abort => {
                        self.plan = None;
                        return;
                    }
                    DropStatus::Wait | DropStatus::Released => return,
                    DropStatus::Ready => {}
                }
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
                    self.move_toward_x(eng, piece, sx, false, max_batch, act, strict_net, now_ms);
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
                let status = self.soft_drop_toward_y(
                    eng,
                    piece,
                    ts.spin_y,
                    &mut ts.drop_at,
                    &mut ts.last_drop_y,
                    strict_net,
                    act,
                    now_ms,
                );
                self.plan.as_mut().unwrap().tspin = Some(ts);
                match status {
                    DropStatus::Abort => {
                        self.plan = None;
                        return;
                    }
                    DropStatus::Wait | DropStatus::Released => return,
                    DropStatus::Ready => {}
                }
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
                    self.next_at = now_ms + self.step_delay(act, strict_net, 0.62, 16.0);
                    return;
                }
                ts.phase = SpinPhase::Done;
                let pl_mut = self.plan.as_mut().unwrap();
                pl_mut.tspin = Some(ts);
                pl_mut.pre_drop_paused = true;
            }
        }

        if piece.r != plan_r {
            self.rotate_toward(
                eng,
                piece.r,
                plan_r,
                use180,
                piece.x != plan_x,
                act,
                strict_net,
                now_ms,
            );
            return;
        }

        if let Some(mut tuck) = self.plan.as_ref().unwrap().tuck {
            if tuck.phase == TuckPhase::Entry {
                if piece.x != tuck.entry_x {
                    self.move_toward_x(
                        eng,
                        piece,
                        tuck.entry_x,
                        use_das,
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
                let status = self.soft_drop_toward_y(
                    eng,
                    piece,
                    tuck.slide_y,
                    &mut tuck.drop_at,
                    &mut tuck.last_drop_y,
                    strict_net,
                    act,
                    now_ms,
                );
                self.plan.as_mut().unwrap().tuck = Some(tuck);
                match status {
                    DropStatus::Abort => {
                        self.plan = None;
                        return;
                    }
                    DropStatus::Wait | DropStatus::Released => return,
                    DropStatus::Ready => {}
                }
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
            let py_ceil = piece.y.ceil().max(0.0) as i32;
            if use_das
                && (is_human || strict_net)
                && self
                    .plan
                    .as_ref()
                    .is_none_or(|p| p.tuck.is_none() && p.tspin.is_none())
                && let Some((key, wall_x)) =
                    Self::find_das_target(eng, piece.piece, piece.r, piece.x, plan_x, py_ceil)
            {
                self.start_das_hold(eng, key, wall_x, piece.x, now_ms);
                return;
            }
            let dx = plan_x - piece.x;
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
                    1 => 0.95,
                    2 => 0.78,
                    _ => style_cfg.arr_factor,
                };
                self.next_at = now_ms + self.step_delay(act, strict_net, mult, 11.0);
            } else {
                self.next_at = now_ms + act;
            }
            return;
        }

        if is_human && !self.plan.as_ref().unwrap().pre_drop_paused && piece.locking < 16 {
            self.plan.as_mut().unwrap().pre_drop_paused = true;
            let mult = self.bell_random(style_cfg.pre_drop_min, style_cfg.pre_drop_max);
            self.next_at = now_ms + self.step_delay(act, strict_net, mult, 12.0);
            return;
        }

        if strict_net && piece.locking >= 25 {
            self.dropped = true;
            self.dropped_at = now_ms;
            return;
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
        has_more_move: bool,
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
        let mult = if self.cfg.is_human {
            if has_more_move { 0.72 } else { 0.78 }
        } else {
            0.95
        };
        self.next_at = now_ms + self.step_delay(act, strict_net, mult, 16.0);
    }

    #[allow(clippy::too_many_arguments)]
    fn move_toward_x(
        &mut self,
        eng: &mut TetrioSimEngine,
        piece: crate::engine::FallingPiece,
        target_x: i32,
        use_das: bool,
        max_batch: usize,
        act: f64,
        strict_net: bool,
        now_ms: f64,
    ) {
        let cur_x = piece.x;
        let py_ceil = piece.y.ceil().max(0.0) as i32;
        if use_das
            && (self.cfg.is_human || strict_net)
            && let Some((key, wall_x)) =
                Self::find_das_target(eng, piece.piece, piece.r, cur_x, target_x, py_ceil)
        {
            self.start_das_hold(eng, key, wall_x, cur_x, now_ms);
            return;
        }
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
        self.next_at = now_ms + self.step_delay(act, strict_net, 0.85, 12.0);
    }
}
