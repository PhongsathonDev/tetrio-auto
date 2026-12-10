#![forbid(unsafe_code)]

use crate::planner::{BOARD_W, BitBoard, CandidateSummary, MAX_ROWS};
use crate::rules::{ALL_PIECES, Piece, Rng, calc_clear_attack, get_kick_table, split_surge_waves};
use serde::Serialize;
use std::collections::VecDeque;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Key {
    MoveLeft,
    MoveRight,
    RotateCW,
    RotateCCW,
    Rotate180,
    SoftDrop,
    HardDrop,
    Hold,
}

#[derive(Clone, Copy)]
pub struct InputEvent {
    pub keydown: bool,
    pub key: Key,
    pub subframe: f64,
}

#[derive(Clone, Copy)]
pub struct FallingPiece {
    pub piece: Piece,
    pub x: i32,
    pub y: f64,
    pub r: usize,
    pub locking: i32,
    pub lock_resets: i32,
    pub lowest_row: i32,
}

#[derive(Clone, Copy)]
pub struct GarbagePacket {
    pub lines: i32,
    pub messiness: f64,
}

#[derive(Clone, Copy)]
pub struct IncomingPacket {
    pub at_ms: f64,
    pub lines: i32,
    pub messiness: f64,
}

#[derive(Clone, Copy)]
pub struct DelayedEvent {
    pub at_ms: f64,
    pub ev: InputEvent,
}

#[derive(Default, Clone)]
pub struct EngineStats {
    pub piecesplaced: i32,
    pub lines: i32,
    pub singles: i32,
    pub doubles: i32,
    pub triples: i32,
    pub quads: i32,
    pub tspins: i32,
    pub tspin_minis: i32,
    pub tspin_singles: i32,
    pub tspin_doubles: i32,
    pub tspin_triples: i32,
    pub all_spin_minis: i32,
    pub perfect_clears: i32,
    pub surges_fired: i32,
    pub surge_lines: i32,
    pub lines_cancelled: i32,
    pub garbage_received: i32,
    pub garbage_cleared: i32,
    pub clutch_clears: i32,
    pub holds: i32,
    pub total_keys: i32,
    pub move_keys: i32,
    pub rot_keys: i32,
    pub soft_drop_presses: i32,
    pub hard_drop_presses: i32,
    pub finesse_faults: i32,
    pub finesse_fault_pieces: i32,
    pub exec_faults: i32,
    pub exec_fault_pieces: i32,
}

#[derive(Clone)]
pub struct EngineOpts {
    pub seed: u32,
    pub bag_seed: Option<u32>,
    pub garbage_seed: Option<u32>,
    pub sdf: f64,
    pub das_ms: f64,
    pub arr_ms: f64,
    pub net_socket: bool,
    pub socket_latency_ms: f64,
    pub allow180: bool,
    pub all_mini_plus: bool,
    pub gravity: f64,
    pub scenario: &'static str,
    pub cheese_every: i32,
    pub cheese_lines: i32,
    pub messiness: f64,
    pub garbage_cap: i32,
    pub max_pieces: i32,
    pub are_frames: i32,
    pub record_telemetry: bool,
}

impl Default for EngineOpts {
    fn default() -> Self {
        Self {
            seed: 1,
            bag_seed: None,
            garbage_seed: None,
            sdf: 41.0,
            das_ms: 86.7,
            arr_ms: 0.0,
            net_socket: false,
            socket_latency_ms: 35.0,
            allow180: true,
            all_mini_plus: true,
            gravity: 0.02,
            scenario: "40l",
            cheese_every: 9,
            cheese_lines: 2,
            messiness: 0.7,
            garbage_cap: 8,
            max_pieces: 160,
            are_frames: 0,
            record_telemetry: false,
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanTrace {
    pub piece: String,
    pub x: i32,
    pub r: usize,
    pub y: i32,
    pub score: f64,
    pub tspin_lv: i32,
    pub is_tuck: bool,
    pub use_hold: bool,
    pub use_180: bool,
    pub use_das: bool,
    pub pc_locked: bool,
    pub replan_count: i32,
    pub path: Vec<String>,
    pub top_candidates: Vec<CandidateSummary>,
    pub stuck_drop: bool,
}

#[derive(Clone)]
pub struct SpawnSnapshot {
    pub spawn_at_ms: f64,
    pub spawn_piece: String,
    pub hold_before: Option<String>,
    pub next: Vec<String>,
    pub height_before: i32,
    pub holes_before: i32,
    pub pending_garbage_before: i32,
    pub b2b_before: i32,
    pub combo_before: i32,
    pub surge_before: i32,
    pub board_before: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputEventTrace {
    pub t_ms: f64,
    pub frame: u64,
    pub subframe: f64,
    #[serde(rename = "type")]
    pub kind: &'static str,
    pub key: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dwell_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gap_ms: Option<f64>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct InputHygieneDigest {
    pub same_frame_down_up: usize,
    pub short_dwell: usize,
    pub short_gap: usize,
    pub double_down: usize,
    pub orphan_up: usize,
    pub backward_subframe: usize,
    pub min_dwell_ms: Option<f64>,
    pub avg_dwell_ms: Option<f64>,
    pub min_gap_ms: Option<f64>,
    pub avg_gap_ms: Option<f64>,
    pub anomaly_pieces: Vec<i32>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveTrace {
    pub piece_index: i32,
    pub spawn_at_ms: f64,
    pub lock_at_ms: f64,
    pub spawn_piece: String,
    pub hold_before: Option<String>,
    pub next: Vec<String>,
    pub height_before: i32,
    pub holes_before: i32,
    pub pending_garbage_before: i32,
    pub b2b_before: i32,
    pub combo_before: i32,
    pub surge_before: i32,
    pub board_before: Vec<String>,

    pub plan: Option<PlanTrace>,

    pub actual_piece: String,
    pub actual_x: i32,
    pub actual_r: usize,
    pub actual_y: i32,
    pub used_hold: bool,
    pub keys: Vec<String>,
    pub input_events: Vec<InputEventTrace>,
    pub key_count: usize,
    pub exec_faults: i32,
    pub finesse_faults: i32,
    pub stuck_drop: bool,
    pub mismatch: bool,

    pub cleared: i32,
    pub tspin_lv: i32,
    pub all_spin_mini: bool,
    pub perfect_clear: bool,
    pub attack: i32,
    pub surge_released: i32,
    pub lines_cancelled: i32,
    pub garbage_flushed: i32,
    pub b2b_after: i32,
    pub combo_after: i32,
    pub surge_after: i32,
    pub height_after: i32,
    pub holes_after: i32,
    pub holes_delta: i32,
    pub height_delta: i32,
    pub board_after: Vec<String>,

    pub flags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game_over_reason: Option<String>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct AnomalyDigest {
    pub total_moves: usize,
    pub mismatches: Vec<i32>,
    pub stuck_drops: Vec<i32>,
    pub hole_created: Vec<i32>,
    pub multi_hole: Vec<i32>,
    pub b2b_broken: Vec<i32>,
    pub high_stack: Vec<i32>,
    pub exec_faults: Vec<i32>,
    pub replans: Vec<i32>,
    pub input_hygiene: InputHygieneDigest,
}

impl AnomalyDigest {
    pub fn from_moves(moves: &[MoveTrace]) -> Self {
        let mut d = Self {
            total_moves: moves.len(),
            ..Default::default()
        };
        let mut dwell_sum = 0.0;
        let mut dwell_cnt = 0usize;
        let mut gap_sum = 0.0;
        let mut gap_cnt = 0usize;
        for m in moves {
            let mut has_hygiene_anomaly = false;
            for f in &m.flags {
                match f.as_str() {
                    "MISDROP_MISMATCH" => d.mismatches.push(m.piece_index),
                    "STUCK_DROP" => d.stuck_drops.push(m.piece_index),
                    "HOLE_CREATED" => d.hole_created.push(m.piece_index),
                    "MULTI_HOLE" => d.multi_hole.push(m.piece_index),
                    "B2B_BROKEN" => d.b2b_broken.push(m.piece_index),
                    "HIGH_STACK" => d.high_stack.push(m.piece_index),
                    "EXEC_FAULT" => d.exec_faults.push(m.piece_index),
                    "REPLAN" => d.replans.push(m.piece_index),
                    "INPUT_SAME_FRAME_DOWN_UP" => {
                        d.input_hygiene.same_frame_down_up += 1;
                        has_hygiene_anomaly = true;
                    }
                    "INPUT_SHORT_DWELL" => {
                        d.input_hygiene.short_dwell += 1;
                        has_hygiene_anomaly = true;
                    }
                    "INPUT_SHORT_GAP" => {
                        d.input_hygiene.short_gap += 1;
                        has_hygiene_anomaly = true;
                    }
                    "INPUT_DOUBLE_DOWN" => {
                        d.input_hygiene.double_down += 1;
                        has_hygiene_anomaly = true;
                    }
                    "INPUT_ORPHAN_UP" => {
                        d.input_hygiene.orphan_up += 1;
                        has_hygiene_anomaly = true;
                    }
                    "INPUT_BACKWARD_SUBFRAME" => {
                        d.input_hygiene.backward_subframe += 1;
                        has_hygiene_anomaly = true;
                    }
                    _ => {}
                }
            }
            if has_hygiene_anomaly && d.input_hygiene.anomaly_pieces.len() < 30 {
                d.input_hygiene.anomaly_pieces.push(m.piece_index);
            }
            for ev in &m.input_events {
                if let Some(dw) = ev.dwell_ms {
                    dwell_sum += dw;
                    dwell_cnt += 1;
                    d.input_hygiene.min_dwell_ms =
                        Some(d.input_hygiene.min_dwell_ms.map_or(dw, |cur| cur.min(dw)));
                }
                if let Some(gp) = ev.gap_ms {
                    gap_sum += gp;
                    gap_cnt += 1;
                    d.input_hygiene.min_gap_ms =
                        Some(d.input_hygiene.min_gap_ms.map_or(gp, |cur| cur.min(gp)));
                }
            }
        }
        if dwell_cnt > 0 {
            d.input_hygiene.avg_dwell_ms =
                Some(((dwell_sum / dwell_cnt as f64) * 100.0).round() / 100.0);
        }
        if gap_cnt > 0 {
            d.input_hygiene.avg_gap_ms = Some(((gap_sum / gap_cnt as f64) * 100.0).round() / 100.0);
        }
        d
    }
}

pub fn key_name(k: Key) -> &'static str {
    match k {
        Key::MoveLeft => "left",
        Key::MoveRight => "right",
        Key::RotateCW => "cw",
        Key::RotateCCW => "ccw",
        Key::Rotate180 => "180",
        Key::SoftDrop => "sd",
        Key::HardDrop => "hd",
        Key::Hold => "hold",
    }
}

pub fn board_ascii(board: &[[u8; BOARD_W]; MAX_ROWS], total_rows: usize) -> Vec<String> {
    let mut top = total_rows;
    for (r, row) in board.iter().enumerate().take(total_rows) {
        if row.iter().any(|&v| v != 0) {
            top = r;
            break;
        }
    }
    if top == total_rows {
        return Vec::new();
    }
    let mut out = Vec::with_capacity(total_rows - top);
    for row in board.iter().take(total_rows).skip(top) {
        let mut s = String::with_capacity(BOARD_W);
        for &v in row {
            let ch = match v {
                0 => '.',
                b'g' => 'G',
                b'i' => 'I',
                b'o' => 'O',
                b't' => 'T',
                b'l' => 'L',
                b'j' => 'J',
                b's' => 'S',
                b'z' => 'Z',
                _ => '#',
            };
            s.push(ch);
        }
        out.push(s);
    }
    out
}

pub struct TetrioSimEngine {
    pub bag_rng: Rng,
    pub garbage_rng: Rng,
    pub width: usize,
    pub height: usize,
    pub buffer: usize,
    pub total_rows: usize,
    pub sdf: f64,
    pub allow180: bool,
    pub all_mini_plus: bool,
    pub gravity: f64,
    pub net_socket: bool,
    pub socket_latency_ms: f64,
    pub target_lines: i32,
    pub cheese_every: i32,
    pub cheese_lines: i32,
    pub messiness: f64,
    pub garbage_cap: i32,
    pub max_pieces: i32,
    pub are_frames: i32,

    pub board: [[u8; BOARD_W]; MAX_ROWS],
    pub bag: VecDeque<Piece>,
    pub hold: Option<Piece>,
    pub holdlocked: bool,
    pub falling: Option<FallingPiece>,
    pub sleep_frames: i32,
    pub soft_drop_held: bool,
    pub move_held_dir: i32,
    pub move_hold_ms: f64,
    pub arr_accum_ms: f64,
    pub das_ms: f64,
    pub arr_ms: f64,
    pub last_action_was_rotate: bool,
    pub last_rotate_was_90: bool,
    pub last_kick_index: usize,

    pub b2b: i32,
    pub surge_charge: i32,
    pub combo: i32,
    pub max_b2b: i32,
    pub max_combo: i32,
    pub attack: i32,
    pub attack_sent: i32,
    pub next_cheese_at: i32,

    pub pending_garbage: VecDeque<GarbagePacket>,
    pub incoming_packets: Vec<IncomingPacket>,
    pub outgoing_packets: Vec<i32>,
    pub last_garbage_col: usize,

    pub stats: EngineStats,
    pub piece_keys: Vec<Key>,
    pub piece_height_sum: i64,
    pub piece_hole_sum: i64,
    pub max_stack_height: i32,
    pub used_hold_on_piece: bool,
    pub used_soft_drop_on_piece: bool,

    pub playing: bool,
    pub started: bool,
    pub pause: bool,
    pub gameoverreason: Option<&'static str>,

    pub events: Vec<InputEvent>,
    pub delayed_events: Vec<DelayedEvent>,
    pub now_ms: f64,
    pub sim_frame: u64,
    pub record_telemetry: bool,
    pub telemetry: Vec<MoveTrace>,
    pub pending_plan_trace: Option<PlanTrace>,
    pub spawn_snapshot: Option<SpawnSnapshot>,
    pub last_garbage_flushed: i32,
    pub last_lines_cancelled: i32,
    pub piece_input_events: Vec<InputEventTrace>,
    pub piece_hygiene_flags: Vec<&'static str>,
    input_downs: [Option<(u64, f64)>; 8],
    input_last_up: [Option<f64>; 8],
    prev_input_frame: Option<u64>,
    prev_input_sub: f64,
}

impl TetrioSimEngine {
    pub fn new(opts: &EngineOpts) -> Self {
        let bag_rng = Rng::new(opts.bag_seed.unwrap_or(opts.seed));
        let mut garbage_rng = Rng::new(opts.garbage_seed.unwrap_or(opts.seed) ^ 0x9e37_79b9);
        let last_garbage_col = (garbage_rng.next_f64() * BOARD_W as f64).floor() as usize;

        let target_lines = if opts.scenario == "40l" { 40 } else { 0 };
        let (cheese_every, cheese_lines) = if opts.scenario == "cheese" {
            (opts.cheese_every.max(1), opts.cheese_lines.max(1))
        } else {
            (0, 0)
        };

        let mut eng = Self {
            bag_rng,
            garbage_rng,
            width: BOARD_W,
            height: 20,
            buffer: 20,
            total_rows: MAX_ROWS,
            sdf: opts.sdf,
            allow180: opts.allow180,
            all_mini_plus: opts.all_mini_plus,
            gravity: opts.gravity,
            net_socket: opts.net_socket,
            socket_latency_ms: opts.socket_latency_ms,
            target_lines,
            cheese_every,
            cheese_lines,
            messiness: opts.messiness,
            garbage_cap: opts.garbage_cap,
            max_pieces: opts.max_pieces,
            are_frames: opts.are_frames,
            board: [[0u8; BOARD_W]; MAX_ROWS],
            bag: VecDeque::with_capacity(21),
            hold: None,
            holdlocked: false,
            falling: None,
            sleep_frames: 0,
            soft_drop_held: false,
            move_held_dir: 0,
            move_hold_ms: 0.0,
            arr_accum_ms: 0.0,
            das_ms: opts.das_ms,
            arr_ms: opts.arr_ms,
            last_action_was_rotate: false,
            last_rotate_was_90: false,
            last_kick_index: 0,
            b2b: 0,
            surge_charge: 0,
            combo: 0,
            max_b2b: 0,
            max_combo: 0,
            attack: 0,
            attack_sent: 0,
            next_cheese_at: if cheese_every > 0 {
                cheese_every
            } else {
                i32::MAX
            },
            pending_garbage: VecDeque::new(),
            incoming_packets: Vec::new(),
            outgoing_packets: Vec::new(),
            last_garbage_col,
            stats: EngineStats::default(),
            piece_keys: Vec::with_capacity(16),
            piece_height_sum: 0,
            piece_hole_sum: 0,
            max_stack_height: 0,
            used_hold_on_piece: false,
            used_soft_drop_on_piece: false,
            playing: true,
            started: true,
            pause: false,
            gameoverreason: None,
            events: Vec::with_capacity(16),
            delayed_events: Vec::new(),
            now_ms: 0.0,
            sim_frame: 0,
            record_telemetry: opts.record_telemetry,
            telemetry: Vec::new(),
            pending_plan_trace: None,
            spawn_snapshot: None,
            last_garbage_flushed: 0,
            last_lines_cancelled: 0,
            piece_input_events: Vec::new(),
            piece_hygiene_flags: Vec::new(),
            input_downs: [None; 8],
            input_last_up: [None; 8],
            prev_input_frame: None,
            prev_input_sub: -1.0,
        };
        eng.refill_bag();
        eng.spawn_next();
        eng
    }

    pub fn bitboard(&self) -> BitBoard {
        BitBoard::from_bytes(&self.board)
    }

    pub fn refill_bag(&mut self) {
        while self.bag.len() < 14 {
            let mut a = ALL_PIECES;
            for i in (1..a.len()).rev() {
                let j = (self.bag_rng.next_f64() * (i + 1) as f64).floor() as usize;
                a.swap(i, j);
            }
            for p in a {
                self.bag.push_back(p);
            }
        }
    }

    pub fn fits(&self, piece: Piece, r: usize, x: i32, y: f64) -> bool {
        let cells = piece.cells(r);
        let iy = y.ceil() as i32;
        for (cx, cy) in cells {
            let c = x + cx;
            let row = iy + cy;
            if c < 0 || c >= self.width as i32 || row < 0 || row >= self.total_rows as i32 {
                return false;
            }
            if self.board[row as usize][c as usize] != 0 {
                return false;
            }
        }
        true
    }

    pub fn spawn_piece(&mut self, piece: Piece) {
        let x = 4;
        let base_y = (self.buffer - 3) as f64 + 0.98;
        let iy = base_y.ceil();
        let spawn_y = if self.fits(piece, 0, x, iy) {
            base_y
        } else if self.fits(piece, 0, x, iy - 1.0) {
            base_y - 1.0
        } else {
            self.playing = false;
            self.gameoverreason = Some("topout");
            self.falling = None;
            if self.record_telemetry {
                let (holes, max_height) = self.measure_board();
                let board_now = board_ascii(&self.board, self.total_rows);
                let next: Vec<String> = self
                    .bag
                    .iter()
                    .take(5)
                    .map(|p| p.upper().to_string())
                    .collect();
                self.telemetry.push(MoveTrace {
                    piece_index: self.stats.piecesplaced + 1,
                    spawn_at_ms: (self.now_ms * 100.0).round() / 100.0,
                    lock_at_ms: (self.now_ms * 100.0).round() / 100.0,
                    spawn_piece: piece.upper().to_string(),
                    hold_before: self.hold.map(|p| p.upper().to_string()),
                    next,
                    height_before: max_height,
                    holes_before: holes,
                    pending_garbage_before: self.get_pending_garbage_count(),
                    b2b_before: self.b2b,
                    combo_before: self.combo,
                    surge_before: self.surge_charge,
                    board_before: board_now.clone(),
                    plan: None,
                    actual_piece: piece.upper().to_string(),
                    actual_x: x,
                    actual_r: 0,
                    actual_y: iy as i32,
                    used_hold: false,
                    keys: Vec::new(),
                    input_events: Vec::new(),
                    key_count: 0,
                    exec_faults: 0,
                    finesse_faults: 0,
                    stuck_drop: false,
                    mismatch: false,
                    cleared: 0,
                    tspin_lv: 0,
                    all_spin_mini: false,
                    perfect_clear: false,
                    attack: 0,
                    surge_released: 0,
                    lines_cancelled: 0,
                    garbage_flushed: 0,
                    b2b_after: self.b2b,
                    combo_after: self.combo,
                    surge_after: self.surge_charge,
                    height_after: max_height,
                    holes_after: holes,
                    holes_delta: 0,
                    height_delta: 0,
                    board_after: board_now,
                    flags: vec!["GAME_OVER".into(), "TOP_OUT".into()],
                    game_over_reason: Some("topout".into()),
                });
            }
            return;
        };
        self.falling = Some(FallingPiece {
            piece,
            x,
            y: spawn_y,
            r: 0,
            locking: 0,
            lock_resets: 0,
            lowest_row: spawn_y.ceil() as i32,
        });
        self.holdlocked = false;
        self.last_action_was_rotate = false;
        self.last_rotate_was_90 = false;
        self.last_kick_index = 0;
        if self.record_telemetry && !self.used_hold_on_piece {
            self.capture_spawn_snapshot(piece);
        }
    }

    pub fn capture_spawn_snapshot(&mut self, piece: Piece) {
        let (holes_before, height_before) = self.measure_board();
        let next: Vec<String> = self
            .bag
            .iter()
            .take(5)
            .map(|p| p.upper().to_string())
            .collect();
        self.spawn_snapshot = Some(SpawnSnapshot {
            spawn_at_ms: (self.now_ms * 100.0).round() / 100.0,
            spawn_piece: piece.upper().to_string(),
            hold_before: self.hold.map(|p| p.upper().to_string()),
            next,
            height_before,
            holes_before,
            pending_garbage_before: self.get_pending_garbage_count(),
            b2b_before: self.b2b,
            combo_before: self.combo,
            surge_before: self.surge_charge,
            board_before: board_ascii(&self.board, self.total_rows),
        });
        self.pending_plan_trace = None;
        self.last_garbage_flushed = 0;
        self.last_lines_cancelled = 0;
    }

    pub fn spawn_next(&mut self) {
        self.refill_bag();
        if let Some(next) = self.bag.pop_front() {
            self.spawn_piece(next);
        }
    }

    pub fn queue_incoming_garbage(&mut self, lines: i32, delay_ms: f64, messiness: f64) {
        if lines <= 0 {
            return;
        }
        if delay_ms > 0.0 {
            self.incoming_packets.push(IncomingPacket {
                at_ms: self.now_ms + delay_ms,
                lines,
                messiness,
            });
        } else {
            self.pending_garbage
                .push_back(GarbagePacket { lines, messiness });
        }
    }

    pub fn cancel_pending_garbage(&mut self, attack_lines: i32) -> i32 {
        let mut rem = attack_lines;
        let mut cancelled = 0;
        while rem > 0 && !self.pending_garbage.is_empty() {
            let front = &mut self.pending_garbage[0];
            if front.lines <= rem {
                rem -= front.lines;
                cancelled += front.lines;
                self.pending_garbage.pop_front();
            } else {
                front.lines -= rem;
                cancelled += rem;
                rem = 0;
            }
        }
        if cancelled > 0 {
            self.stats.lines_cancelled += cancelled;
            self.last_lines_cancelled += cancelled;
        }
        rem
    }

    pub fn get_pending_garbage_count(&self) -> i32 {
        self.pending_garbage.iter().map(|p| p.lines).sum()
    }

    pub fn flush_pending_garbage(&mut self, cap: i32) -> i32 {
        if self.pending_garbage.is_empty() || cap <= 0 {
            return 0;
        }
        let mut rem_cap = cap;
        let mut added = 0;
        let mut overflowed = false;

        while rem_cap > 0 && !self.pending_garbage.is_empty() {
            let take = rem_cap.min(self.pending_garbage[0].lines);
            let mess = self.pending_garbage[0].messiness;
            let mut gap = self.last_garbage_col;
            if mess > 0.0 && self.garbage_rng.next_f64() < mess {
                gap = (self.garbage_rng.next_f64() * self.width as f64).floor() as usize;
            }
            for i in 0..take {
                if i > 0 && mess > 0.0 && self.garbage_rng.next_f64() < mess {
                    gap = (self.garbage_rng.next_f64() * self.width as f64).floor() as usize;
                }
                if self.board[0].iter().any(|&v| v != 0) {
                    overflowed = true;
                }
                self.board.copy_within(1..self.total_rows, 0);
                let mut row = [b'g'; BOARD_W];
                row[gap] = 0;
                self.board[self.total_rows - 1] = row;
                added += 1;
            }
            self.last_garbage_col = gap;
            self.pending_garbage[0].lines -= take;
            rem_cap -= take;
            if self.pending_garbage[0].lines <= 0 {
                self.pending_garbage.pop_front();
            }
        }

        self.stats.garbage_received += added;
        self.last_garbage_flushed += added;
        if overflowed {
            self.playing = false;
            self.gameoverreason = Some("topout");
            self.falling = None;
        }
        added
    }

    pub fn add_garbage(&mut self, lines: i32, messiness: f64) -> i32 {
        if lines <= 0 {
            return 0;
        }
        self.pending_garbage
            .push_back(GarbagePacket { lines, messiness });
        self.flush_pending_garbage(lines)
    }

    /// Pushes `lines` un-clearable solid garbage rows (e.g., Quick Play Fatigue) from the bottom.
    pub fn add_solid_garbage(&mut self, lines: i32) -> i32 {
        if lines <= 0 {
            return 0;
        }
        let mut overflowed = false;
        for _ in 0..lines {
            if self.board[0].iter().any(|&v| v != 0) {
                overflowed = true;
            }
            self.board.copy_within(1..self.total_rows, 0);
            self.board[self.total_rows - 1] = [b'#'; BOARD_W];
        }
        self.stats.garbage_received += lines;
        if overflowed {
            self.playing = false;
            self.gameoverreason = Some("topout");
            self.falling = None;
        } else if let Some(mut f) = self.falling
            && !self.fits(f.piece, f.r, f.x, f.y)
        {
            f.y -= f64::from(lines);
            f.lowest_row = f.y.ceil() as i32;
            if !self.fits(f.piece, f.r, f.x, f.y) {
                self.playing = false;
                self.gameoverreason = Some("topout");
                self.falling = None;
            } else {
                self.falling = Some(f);
            }
        }
        lines
    }

    pub fn push_input(&mut self, keydown: bool, key: Key, subframe: f64) {
        if self.record_telemetry {
            let frame = self.sim_frame;
            let frame_ms = 1000.0 / 60.0;
            let t_ms = ((self.now_ms + subframe * frame_ms) * 100.0).round() / 100.0;
            let exact = frame as f64 + subframe;
            if self.prev_input_frame == Some(frame) && subframe < self.prev_input_sub - 1e-6 {
                self.push_hygiene_flag("INPUT_BACKWARD_SUBFRAME");
            }
            self.prev_input_frame = Some(frame);
            self.prev_input_sub = subframe;

            let kidx = key as usize;
            let mut dwell_ms = None;
            let mut gap_ms = None;
            if keydown {
                if self.input_downs[kidx].is_some() {
                    self.push_hygiene_flag("INPUT_DOUBLE_DOWN");
                }
                if let Some(prev_up_exact) = self.input_last_up[kidx] {
                    let g = ((exact - prev_up_exact) * frame_ms * 100.0).round() / 100.0;
                    gap_ms = Some(g);
                    if g < 16.0 {
                        self.push_hygiene_flag("INPUT_SHORT_GAP");
                    }
                }
                self.input_downs[kidx] = Some((frame, exact));
            } else if let Some((down_frame, down_exact)) = self.input_downs[kidx].take() {
                let d = ((exact - down_exact) * frame_ms * 100.0).round() / 100.0;
                dwell_ms = Some(d);
                if frame == down_frame {
                    self.push_hygiene_flag("INPUT_SAME_FRAME_DOWN_UP");
                } else if d < 16.0 {
                    self.push_hygiene_flag("INPUT_SHORT_DWELL");
                }
                self.input_last_up[kidx] = Some(exact);
            } else {
                self.push_hygiene_flag("INPUT_ORPHAN_UP");
                self.input_last_up[kidx] = Some(exact);
            }

            let key_str = match key {
                Key::MoveLeft => "moveLeft",
                Key::MoveRight => "moveRight",
                Key::RotateCW => "rotateCW",
                Key::RotateCCW => "rotateCCW",
                Key::Rotate180 => "rotate180",
                Key::SoftDrop => "softDrop",
                Key::HardDrop => "hardDrop",
                Key::Hold => "hold",
            };
            self.piece_input_events.push(InputEventTrace {
                t_ms,
                frame,
                subframe: (subframe * 100.0).round() / 100.0,
                kind: if keydown { "down" } else { "up" },
                key: key_str,
                dwell_ms,
                gap_ms,
            });
        }
        let ev = InputEvent {
            keydown,
            key,
            subframe,
        };
        if self.net_socket && self.socket_latency_ms > 0.0 {
            self.delayed_events.push(DelayedEvent {
                at_ms: self.now_ms + self.socket_latency_ms,
                ev,
            });
        } else {
            self.events.push(ev);
        }
    }

    fn push_hygiene_flag(&mut self, flag: &'static str) {
        if !self.piece_hygiene_flags.contains(&flag) {
            self.piece_hygiene_flags.push(flag);
        }
    }

    fn reset_lock_on_action(&mut self) {
        if let Some(p) = &mut self.falling
            && p.locking > 0
            && p.lock_resets < 15
        {
            p.locking = 0;
            p.lock_resets += 1;
        }
    }

    pub fn move_piece(&mut self, dx: i32) -> bool {
        let Some(p) = self.falling else {
            return false;
        };
        let iy = p.y.ceil();
        if self.fits(p.piece, p.r, p.x + dx, iy) {
            if let Some(pf) = &mut self.falling {
                pf.x += dx;
            }
            self.last_action_was_rotate = false;
            self.last_rotate_was_90 = false;
            self.reset_lock_on_action();
            true
        } else {
            false
        }
    }

    pub fn rotate_piece(&mut self, delta_r: i32) -> bool {
        let Some(p) = self.falling else {
            return false;
        };
        let target_r = (p.r as i32 + delta_r).rem_euclid(4) as usize;
        let kicks = get_kick_table(p.piece, p.r, target_r);
        let is90 = delta_r.abs() == 1 || delta_r.abs() == 3;
        let iy = p.y.ceil() as i32;
        for (k, &(kx, ky)) in kicks.iter().enumerate() {
            let nx = p.x + kx;
            let ny = iy + ky;
            if self.fits(p.piece, target_r, nx, f64::from(ny)) {
                let mut reset_new_row = false;
                if let Some(pf) = &mut self.falling {
                    pf.x = nx;
                    if ky != 0 {
                        let frac = pf.y.ceil() - pf.y;
                        pf.y = f64::from(ny) - frac;
                    }
                    pf.r = target_r;
                    if ny > pf.lowest_row {
                        pf.lowest_row = ny;
                        pf.locking = 0;
                        pf.lock_resets = 0;
                        reset_new_row = true;
                    }
                }
                self.last_action_was_rotate = true;
                self.last_rotate_was_90 = is90;
                self.last_kick_index = k;
                if !reset_new_row {
                    self.reset_lock_on_action();
                }
                return true;
            }
        }
        false
    }

    fn detect_t_spin(&self, p: FallingPiece, lock_y: i32) -> i32 {
        if p.piece != Piece::T || !self.last_action_was_rotate {
            return 0;
        }
        let cx = p.x;
        let cy = lock_y;
        let solid = |bx: i32, by: i32| -> bool {
            if bx < 0 || bx >= self.width as i32 || by >= self.total_rows as i32 {
                true
            } else if by < 0 {
                false
            } else {
                self.board[by as usize][bx as usize] != 0
            }
        };
        let corners = i32::from(solid(cx - 1, cy - 1))
            + i32::from(solid(cx + 1, cy - 1))
            + i32::from(solid(cx - 1, cy + 1))
            + i32::from(solid(cx + 1, cy + 1));
        if corners < 3 {
            return 0;
        }
        let (f1, f2) = match p.r {
            0 => (solid(cx - 1, cy - 1), solid(cx + 1, cy - 1)),
            1 => (solid(cx + 1, cy - 1), solid(cx + 1, cy + 1)),
            2 => (solid(cx - 1, cy + 1), solid(cx + 1, cy + 1)),
            _ => (solid(cx - 1, cy - 1), solid(cx - 1, cy + 1)),
        };
        if (f1 && f2) || (self.last_rotate_was_90 && self.last_kick_index == 4) {
            2
        } else {
            1
        }
    }

    fn is_immobile(&self, piece: Piece, r: usize, x: i32, y: f64) -> bool {
        !self.fits(piece, r, x - 1, y)
            && !self.fits(piece, r, x + 1, y)
            && !self.fits(piece, r, x, y - 1.0)
    }

    pub fn measure_board(&self) -> (i32, i32) {
        let mut holes = 0;
        let mut max_height = 0;
        for c in 0..self.width {
            let mut seen = false;
            for r in 0..self.total_rows {
                if self.board[r][c] != 0 {
                    if !seen {
                        seen = true;
                        max_height = max_height.max((self.total_rows - r) as i32);
                    }
                } else if seen {
                    holes += 1;
                }
            }
        }
        (holes, max_height)
    }

    fn score_piece_finesse(&self, piece: Piece, target_x: i32, target_r: usize) -> (i32, i32) {
        let actual = self.piece_keys.len() as i32;
        let mut prev_move: Option<Key> = None;
        let mut reversals = 0i32;
        let mut rot_count = 0i32;
        for &k in &self.piece_keys {
            match k {
                Key::MoveLeft | Key::MoveRight => {
                    if let Some(pm) = prev_move
                        && pm != k
                    {
                        reversals += 1;
                    }
                    prev_move = Some(k);
                }
                Key::RotateCW | Key::RotateCCW | Key::Rotate180 => {
                    rot_count += 1;
                }
                _ => {}
            }
        }

        let rot_steps = if piece == Piece::O || target_r == 0 {
            0
        } else if target_r == 2 {
            if self.allow180 { 1 } else { 2 }
        } else {
            1
        };
        let abs_dx = (target_x - 4).abs();
        let hold_k = i32::from(self.used_hold_on_piece);
        let exec_opt = abs_dx + rot_steps + 1 + hold_k;
        let exec_faults = if self.used_soft_drop_on_piece {
            reversals + (rot_count - 3).max(0)
        } else {
            (actual - exec_opt).max(0) + reversals
        };

        let cells = piece.cells(target_r);
        let min_ox = cells.iter().map(|c| c.0).min().unwrap_or(0);
        let max_ox = cells.iter().map(|c| c.0).max().unwrap_or(0);
        let min_x = -min_ox;
        let max_x = self.width as i32 - 1 - max_ox;
        let das_left = 1 + (target_x - min_x).abs();
        let das_right = 1 + (max_x - target_x).abs();
        let opt_h = abs_dx.min(das_left).min(das_right);
        let fin_opt = opt_h + rot_steps + 1 + hold_k;
        let finesse_faults = if self.used_soft_drop_on_piece {
            reversals
        } else {
            (actual - fin_opt).max(0)
        };
        (exec_faults, finesse_faults)
    }

    pub fn lock_piece(&mut self, hard_drop: bool) {
        let Some(p) = self.falling else {
            return;
        };
        let cur_row = p.y.ceil() as i32;
        let mut ly = cur_row;
        while self.fits(p.piece, p.r, p.x, f64::from(ly + 1)) {
            ly += 1;
        }
        if hard_drop && ly > cur_row {
            self.last_action_was_rotate = false;
            self.last_rotate_was_90 = false;
        }

        let tspin_lv = self.detect_t_spin(p, ly);
        let all_spin_mini = self.all_mini_plus
            && p.piece != Piece::T
            && self.last_action_was_rotate
            && self.is_immobile(p.piece, p.r, p.x, f64::from(ly));

        let cells = p.piece.cells(p.r);
        let mut all_above_visible = true;
        let marker = p.piece.lower_byte();
        for (cx, cy) in cells {
            let bx = p.x + cx;
            let by = ly + cy;
            if by >= self.buffer as i32 {
                all_above_visible = false;
            }
            if by >= 0 && by < self.total_rows as i32 && bx >= 0 && bx < self.width as i32 {
                self.board[by as usize][bx as usize] = marker;
            }
        }

        let mut cleared = 0;
        let mut garbage_cleared = 0;
        let mut dst = self.total_rows;
        for r in (0..self.total_rows).rev() {
            if self.board[r].iter().all(|&v| v != 0 && v != b'#') {
                if self.board[r].contains(&b'g') {
                    garbage_cleared += 1;
                }
                cleared += 1;
            } else {
                dst -= 1;
                self.board[dst] = self.board[r];
            }
        }
        self.board[..dst].fill([0u8; BOARD_W]);

        if all_above_visible && cleared == 0 {
            self.stats.piecesplaced += 1;
            self.playing = false;
            self.gameoverreason = Some("lockout");
            self.falling = None;
            if self.record_telemetry {
                let (holes, max_height) = self.measure_board();
                self.push_move_trace(
                    p,
                    ly,
                    0,
                    tspin_lv,
                    all_spin_mini,
                    false,
                    0,
                    0,
                    0,
                    0,
                    holes,
                    max_height,
                    Some("lockout"),
                );
            }
            return;
        }
        if all_above_visible && cleared > 0 {
            self.stats.clutch_clears += 1;
        }

        let perfect_clear = cleared > 0 && self.board.iter().all(|row| row.iter().all(|&v| v == 0));

        self.stats.piecesplaced += 1;
        self.stats.lines += cleared;
        self.stats.garbage_cleared += garbage_cleared;
        if perfect_clear {
            self.stats.perfect_clears += 1;
        }
        if tspin_lv > 0 {
            self.stats.tspins += 1;
            if tspin_lv == 1 {
                self.stats.tspin_minis += 1;
            } else if cleared == 1 {
                self.stats.tspin_singles += 1;
            } else if cleared == 2 {
                self.stats.tspin_doubles += 1;
            } else if cleared == 3 {
                self.stats.tspin_triples += 1;
            }
        } else if all_spin_mini && cleared > 0 {
            self.stats.all_spin_minis += 1;
        } else if cleared == 1 {
            self.stats.singles += 1;
        } else if cleared == 2 {
            self.stats.doubles += 1;
        } else if cleared == 3 {
            self.stats.triples += 1;
        } else if cleared == 4 {
            self.stats.quads += 1;
        }

        let mut gross_attack = 0;
        let mut released_surge = 0;
        if cleared > 0 {
            let atk = calc_clear_attack(
                cleared,
                tspin_lv,
                all_spin_mini,
                perfect_clear,
                self.b2b,
                self.surge_charge,
                self.combo,
            );
            self.combo = atk.new_combo;
            self.max_combo = self.max_combo.max(self.combo);
            self.b2b = atk.new_b2b;
            self.max_b2b = self.max_b2b.max(self.b2b);
            self.surge_charge = atk.new_surge_charge;
            released_surge = atk.released_surge;
            if atk.released_surge > 0 {
                self.stats.surges_fired += 1;
                self.stats.surge_lines += atk.released_surge;
            }
            gross_attack = atk.attack_this_clear + atk.released_surge;
            self.attack += gross_attack;

            let rem_main = self.cancel_pending_garbage(atk.attack_this_clear);
            if rem_main > 0 {
                self.outgoing_packets.push(rem_main);
                self.attack_sent += rem_main;
            }
            if atk.released_surge > 0 {
                let rem_surge = self.cancel_pending_garbage(atk.released_surge);
                if rem_surge > 0 {
                    for w in split_surge_waves(rem_surge, 3) {
                        self.outgoing_packets.push(w);
                    }
                    self.attack_sent += rem_surge;
                }
            }
        } else {
            self.combo = 0;
            self.flush_pending_garbage(self.garbage_cap);
            if !self.playing {
                if self.record_telemetry {
                    let (holes, max_height) = self.measure_board();
                    self.push_move_trace(
                        p,
                        ly,
                        cleared,
                        tspin_lv,
                        all_spin_mini,
                        perfect_clear,
                        gross_attack,
                        released_surge,
                        0,
                        0,
                        holes,
                        max_height,
                        self.gameoverreason,
                    );
                }
                return;
            }
        }

        let (exec_faults, finesse_faults) = self.score_piece_finesse(p.piece, p.x, p.r);
        self.stats.exec_faults += exec_faults;
        if exec_faults > 0 {
            self.stats.exec_fault_pieces += 1;
        }
        self.stats.finesse_faults += finesse_faults;
        if finesse_faults > 0 {
            self.stats.finesse_fault_pieces += 1;
        }

        let (holes, max_height) = self.measure_board();
        self.piece_height_sum += i64::from(max_height);
        self.piece_hole_sum += i64::from(holes);
        self.max_stack_height = self.max_stack_height.max(max_height);

        if self.record_telemetry {
            self.push_move_trace(
                p,
                ly,
                cleared,
                tspin_lv,
                all_spin_mini,
                perfect_clear,
                gross_attack,
                released_surge,
                exec_faults,
                finesse_faults,
                holes,
                max_height,
                None,
            );
        }

        self.piece_keys.clear();
        self.piece_input_events.clear();
        self.piece_hygiene_flags.clear();
        self.used_hold_on_piece = false;
        self.used_soft_drop_on_piece = false;
        self.falling = None;
        // Key hold state belongs to the input controller, not the locked piece.
        if self.target_lines > 0 && self.stats.lines >= self.target_lines {
            self.playing = false;
            self.gameoverreason = Some("clear");
            return;
        }
        if self.max_pieces > 0 && self.stats.piecesplaced >= self.max_pieces {
            self.playing = false;
            self.gameoverreason = Some("limit");
            return;
        }
        if self.cheese_every > 0 && self.stats.piecesplaced >= self.next_cheese_at {
            self.next_cheese_at += self.cheese_every;
            self.add_garbage(self.cheese_lines, self.messiness);
            if !self.playing {
                return;
            }
        }
        self.sleep_frames = self.are_frames;
        if self.sleep_frames == 0 {
            self.spawn_next();
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn push_move_trace(
        &mut self,
        p: FallingPiece,
        ly: i32,
        cleared: i32,
        tspin_lv: i32,
        all_spin_mini: bool,
        perfect_clear: bool,
        attack: i32,
        surge_released: i32,
        exec_faults: i32,
        finesse_faults: i32,
        holes: i32,
        max_height: i32,
        game_over_reason: Option<&'static str>,
    ) {
        let snap = self.spawn_snapshot.take();
        let plan = self.pending_plan_trace.take();
        let actual_piece = p.piece.upper().to_string();
        let stuck_drop = plan.as_ref().is_some_and(|pt| pt.stuck_drop);
        let mismatch = plan.as_ref().is_some_and(|pt| {
            pt.piece != actual_piece || pt.x != p.x || pt.r != p.r || (pt.y - ly).abs() > 0
        });
        let holes_before = snap.as_ref().map_or(0, |s| s.holes_before);
        let height_before = snap.as_ref().map_or(0, |s| s.height_before);
        let b2b_before = snap.as_ref().map_or(0, |s| s.b2b_before);
        let holes_delta = holes - holes_before;
        let height_delta = max_height - height_before;

        let mut flags: Vec<String> = Vec::new();
        if mismatch {
            flags.push("MISDROP_MISMATCH".into());
        }
        if stuck_drop {
            flags.push("STUCK_DROP".into());
        }
        if holes_delta > 0 {
            flags.push("HOLE_CREATED".into());
        }
        if holes_delta >= 2 {
            flags.push("MULTI_HOLE".into());
        }
        if max_height >= 14 {
            flags.push("HIGH_STACK".into());
        }
        if b2b_before >= 2 && self.b2b == 0 {
            flags.push("B2B_BROKEN".into());
        }
        if exec_faults > 0 {
            flags.push("EXEC_FAULT".into());
        }
        if finesse_faults > 0 {
            flags.push("FINESSE_FAULT".into());
        }
        if plan.as_ref().is_some_and(|pt| pt.replan_count > 0) {
            flags.push("REPLAN".into());
        }
        if self.last_garbage_flushed > 0 {
            flags.push("GARBAGE_FLUSHED".into());
        }
        if game_over_reason.is_some() {
            flags.push("GAME_OVER".into());
        }
        for &hf in &self.piece_hygiene_flags {
            flags.push(hf.to_string());
        }

        let keys: Vec<String> = self
            .piece_keys
            .iter()
            .map(|&k| key_name(k).to_string())
            .collect();
        let key_count = keys.len();

        let (
            spawn_at_ms,
            spawn_piece,
            hold_before,
            next,
            pending_garbage_before,
            combo_before,
            surge_before,
            board_before,
        ) = match snap {
            Some(s) => (
                s.spawn_at_ms,
                s.spawn_piece,
                s.hold_before,
                s.next,
                s.pending_garbage_before,
                s.combo_before,
                s.surge_before,
                s.board_before,
            ),
            None => (
                (self.now_ms * 100.0).round() / 100.0,
                actual_piece.clone(),
                self.hold.map(|h| h.upper().to_string()),
                Vec::new(),
                0,
                0,
                0,
                Vec::new(),
            ),
        };

        self.telemetry.push(MoveTrace {
            piece_index: self.stats.piecesplaced,
            spawn_at_ms,
            lock_at_ms: (self.now_ms * 100.0).round() / 100.0,
            spawn_piece,
            hold_before,
            next,
            height_before,
            holes_before,
            pending_garbage_before,
            b2b_before,
            combo_before,
            surge_before,
            board_before,
            plan,
            actual_piece,
            actual_x: p.x,
            actual_r: p.r,
            actual_y: ly,
            used_hold: self.used_hold_on_piece,
            keys,
            input_events: std::mem::take(&mut self.piece_input_events),
            key_count,
            exec_faults,
            finesse_faults,
            stuck_drop,
            mismatch,
            cleared,
            tspin_lv,
            all_spin_mini: all_spin_mini && cleared > 0,
            perfect_clear,
            attack,
            surge_released,
            lines_cancelled: self.last_lines_cancelled,
            garbage_flushed: self.last_garbage_flushed,
            b2b_after: self.b2b,
            combo_after: self.combo,
            surge_after: self.surge_charge,
            height_after: max_height,
            holes_after: holes,
            holes_delta,
            height_delta,
            board_after: board_ascii(&self.board, self.total_rows),
            flags,
            game_over_reason: game_over_reason.map(str::to_string),
        });
    }

    pub fn do_hold(&mut self) {
        let Some(p) = self.falling else {
            return;
        };
        if self.holdlocked {
            return;
        }
        let prev = p.piece;
        self.stats.holds += 1;
        self.used_hold_on_piece = true;
        if let Some(held) = self.hold {
            self.hold = Some(prev);
            self.spawn_piece(held);
        } else {
            self.hold = Some(prev);
            self.spawn_next();
        }
        self.holdlocked = true;
    }

    fn record_key_press(&mut self, key: Key) {
        self.stats.total_keys += 1;
        self.piece_keys.push(key);
        match key {
            Key::MoveLeft | Key::MoveRight => self.stats.move_keys += 1,
            Key::RotateCW | Key::RotateCCW | Key::Rotate180 => self.stats.rot_keys += 1,
            Key::SoftDrop => {
                self.stats.soft_drop_presses += 1;
                self.used_soft_drop_on_piece = true;
            }
            Key::HardDrop => self.stats.hard_drop_presses += 1,
            Key::Hold => {}
        }
    }

    pub fn step_frame(&mut self, now_ms: f64) {
        self.now_ms = now_ms;
        self.sim_frame += 1;
        if !self.playing || self.pause {
            return;
        }

        let mut i = 0;
        while i < self.incoming_packets.len() {
            if self.incoming_packets[i].at_ms <= now_ms {
                let pkt = self.incoming_packets.remove(i);
                self.pending_garbage.push_back(GarbagePacket {
                    lines: pkt.lines,
                    messiness: pkt.messiness,
                });
            } else {
                i += 1;
            }
        }

        let mut j = 0;
        while j < self.delayed_events.len() {
            if self.delayed_events[j].at_ms <= now_ms {
                let d = self.delayed_events.remove(j);
                self.events.push(d.ev);
            } else {
                j += 1;
            }
        }

        if self.sleep_frames > 0 {
            if !self.events.is_empty() {
                let mut sleep_batch = std::mem::take(&mut self.events);
                sleep_batch.sort_by(|a, b| {
                    a.subframe
                        .partial_cmp(&b.subframe)
                        .unwrap_or(std::cmp::Ordering::Equal)
                });
                for ev in sleep_batch {
                    if ev.key == Key::SoftDrop {
                        if ev.keydown && !self.soft_drop_held {
                            self.record_key_press(Key::SoftDrop);
                        }
                        self.soft_drop_held = ev.keydown;
                    } else if matches!(ev.key, Key::MoveLeft | Key::MoveRight) {
                        let dir = if ev.key == Key::MoveLeft { -1 } else { 1 };
                        if ev.keydown {
                            if self.move_held_dir != dir {
                                self.record_key_press(ev.key);
                                self.move_held_dir = dir;
                                self.move_hold_ms = 0.0;
                                self.arr_accum_ms = 0.0;
                            }
                        } else if self.move_held_dir == dir {
                            self.move_held_dir = 0;
                            self.move_hold_ms = 0.0;
                            self.arr_accum_ms = 0.0;
                        }
                    }
                }
            }
            if self.move_held_dir != 0 {
                self.move_hold_ms += 1000.0 / 60.0;
            }
            self.sleep_frames -= 1;
            if self.sleep_frames == 0 && self.falling.is_none() {
                self.spawn_next();
            }
            return;
        }

        if !self.events.is_empty() {
            let mut batch = std::mem::take(&mut self.events);
            batch.sort_by(|a, b| {
                a.subframe
                    .partial_cmp(&b.subframe)
                    .unwrap_or(std::cmp::Ordering::Equal)
            });
            for ev in batch {
                if self.falling.is_none() {
                    break;
                }
                if ev.key == Key::SoftDrop {
                    if ev.keydown && !self.soft_drop_held {
                        self.record_key_press(Key::SoftDrop);
                    }
                    self.soft_drop_held = ev.keydown;
                    continue;
                }
                if matches!(ev.key, Key::MoveLeft | Key::MoveRight) {
                    let dir = if ev.key == Key::MoveLeft { -1 } else { 1 };
                    if ev.keydown {
                        if self.move_held_dir != dir {
                            self.record_key_press(ev.key);
                            self.move_piece(dir);
                            self.move_held_dir = dir;
                            self.move_hold_ms = 0.0;
                            self.arr_accum_ms = 0.0;
                        }
                    } else if self.move_held_dir == dir {
                        self.move_held_dir = 0;
                        self.move_hold_ms = 0.0;
                        self.arr_accum_ms = 0.0;
                    }
                    continue;
                }
                if !ev.keydown {
                    continue;
                }
                self.record_key_press(ev.key);
                match ev.key {
                    Key::MoveLeft | Key::MoveRight => {}
                    Key::RotateCW => {
                        self.rotate_piece(1);
                    }
                    Key::RotateCCW => {
                        self.rotate_piece(-1);
                    }
                    Key::Rotate180 => {
                        if self.allow180 {
                            self.rotate_piece(2);
                        }
                    }
                    Key::Hold => self.do_hold(),
                    Key::HardDrop => self.lock_piece(true),
                    Key::SoftDrop => {}
                }
            }
        }

        if self.falling.is_some() && self.move_held_dir != 0 {
            let frame_dt = 1000.0 / 60.0;
            self.move_hold_ms += frame_dt;
            if self.move_hold_ms >= self.das_ms {
                if self.arr_ms <= 0.0 {
                    while self.move_piece(self.move_held_dir) {}
                } else {
                    self.arr_accum_ms += frame_dt;
                    while self.arr_accum_ms >= self.arr_ms {
                        self.arr_accum_ms -= self.arr_ms;
                        if !self.move_piece(self.move_held_dir) {
                            break;
                        }
                    }
                }
            }
        }

        let Some(p) = self.falling else {
            return;
        };

        let fall = if self.soft_drop_held {
            if self.sdf >= 41.0 {
                self.total_rows as f64
            } else {
                (self.gravity * self.sdf).max(0.085 * self.sdf)
            }
        } else {
            self.gravity
        };

        let prev_row = p.y.ceil() as i32;
        let target_y = p.y + fall;
        let mut iy = prev_row;
        let dest_row = target_y.ceil() as i32;
        while iy < dest_row && self.fits(p.piece, p.r, p.x, f64::from(iy + 1)) {
            iy += 1;
        }
        if iy > prev_row {
            self.last_action_was_rotate = false;
            self.last_rotate_was_90 = false;
        }
        let floor_hit = !self.fits(p.piece, p.r, p.x, f64::from(iy + 1));
        if floor_hit && target_y >= f64::from(iy) - 0.02 {
            let mut should_lock = false;
            if let Some(pf) = &mut self.falling {
                pf.y = pf.y.max(f64::from(iy) - 0.02);
                if iy > pf.lowest_row {
                    pf.lowest_row = iy;
                    pf.lock_resets = 0;
                }
                pf.locking += 1;
                if pf.locking >= 30 {
                    should_lock = true;
                }
            }
            if should_lock {
                self.lock_piece(false);
            }
        } else if let Some(pf) = &mut self.falling {
            pf.y = target_y;
            let new_row = pf.y.ceil() as i32;
            if new_row > pf.lowest_row {
                pf.lowest_row = new_row;
                pf.locking = 0;
                pf.lock_resets = 0;
            }
        }
    }

    pub fn drain_outgoing_attacks(&mut self) -> Vec<i32> {
        std::mem::take(&mut self.outgoing_packets)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spawn_height_mirrors_tetrio() {
        let e = TetrioSimEngine::new(&EngineOpts {
            seed: 42,
            ..Default::default()
        });
        let f = e.falling.unwrap();
        assert_eq!(f.x, 4);
        assert_eq!(f.y.ceil() as i32, 18);
    }

    #[test]
    fn srs_plus_i_kicks_symmetric() {
        assert_eq!(
            get_kick_table(Piece::I, 0, 1),
            vec![(0, 0), (1, 0), (-2, 0), (-2, 1), (1, -2)]
        );
        assert_eq!(
            get_kick_table(Piece::I, 1, 0),
            vec![(0, 0), (-1, 0), (2, 0), (-1, 2), (2, -1)]
        );
    }

    #[test]
    fn kicks_180_upward_in_screen_coords() {
        assert_eq!(
            get_kick_table(Piece::T, 1, 3),
            vec![(0, 0), (1, 0), (1, -2), (1, -1), (0, -2), (0, -1)]
        );
        assert_eq!(
            get_kick_table(Piece::T, 3, 1),
            vec![(0, 0), (-1, 0), (-1, -2), (-1, -1), (0, -2), (0, -1)]
        );
    }

    #[test]
    fn tspin_requires_no_fall_and_test5_90deg() {
        let mut e = TetrioSimEngine::new(&EngineOpts {
            seed: 7,
            ..Default::default()
        });
        for c in 0..10 {
            if c != 4 {
                e.board[39][c] = b'x';
            }
            if c != 3 && c != 4 && c != 5 {
                e.board[38][c] = b'x';
            }
        }
        e.board[37][3] = b'x';
        e.falling = Some(FallingPiece {
            piece: Piece::T,
            x: 4,
            y: 38.0,
            r: 0,
            locking: 0,
            lock_resets: 0,
            lowest_row: 38,
        });
        assert!(e.rotate_piece(1));
        assert!(e.rotate_piece(1));
        e.lock_piece(true);
        assert_eq!(e.stats.tspin_doubles, 1);

        let mut e2 = TetrioSimEngine::new(&EngineOpts {
            seed: 7,
            ..Default::default()
        });
        e2.board[37][3] = b'x';
        e2.board[37][5] = b'x';
        e2.board[39][3] = b'x';
        e2.falling = Some(FallingPiece {
            piece: Piece::T,
            x: 4,
            y: 38.0,
            r: 2,
            locking: 0,
            lock_resets: 0,
            lowest_row: 38,
        });
        e2.last_action_was_rotate = true;
        e2.last_rotate_was_90 = false;
        e2.last_kick_index = 4;
        assert_eq!(e2.detect_t_spin(e2.falling.unwrap(), 38), 1);
        e2.last_rotate_was_90 = true;
        assert_eq!(e2.detect_t_spin(e2.falling.unwrap(), 38), 2);
    }

    #[test]
    fn all_mini_plus_and_b2b() {
        let mut e = TetrioSimEngine::new(&EngineOpts {
            seed: 1,
            all_mini_plus: true,
            ..Default::default()
        });
        e.board[39].fill(b'g');
        for (c, cell) in e.board[38].iter_mut().enumerate() {
            if c != 4 && c != 5 {
                *cell = b'g';
            }
        }
        e.board[37][7] = b'g';
        e.board[36][5] = b'g';
        e.board[36][6] = b'g';
        e.board[39][5] = 0;
        e.falling = Some(FallingPiece {
            piece: Piece::S,
            x: 5,
            y: 37.98,
            r: 3,
            locking: 0,
            lock_resets: 0,
            lowest_row: 38,
        });
        assert!(e.rotate_piece(1));
        e.lock_piece(false);
        assert_eq!(e.stats.all_spin_minis, 1);
        assert_eq!(e.b2b, 1);
    }

    #[test]
    fn perfect_clear_bonus_and_b2b() {
        let mut e = TetrioSimEngine::new(&EngineOpts {
            seed: 1,
            scenario: "zen",
            ..Default::default()
        });
        for (c, cell) in e.board[39].iter_mut().enumerate() {
            if !(3..=6).contains(&c) {
                *cell = b'g';
            }
        }
        e.falling = Some(FallingPiece {
            piece: Piece::I,
            x: 4,
            y: 38.98,
            r: 0,
            locking: 0,
            lock_resets: 0,
            lowest_row: 39,
        });
        e.lock_piece(false);
        assert_eq!(e.stats.perfect_clears, 1);
        assert_eq!(e.attack, 5);
        assert_eq!(e.b2b, 1);
    }

    #[test]
    fn season2_surge_charge_and_3waves() {
        let mut e = TetrioSimEngine::new(&EngineOpts {
            seed: 1,
            scenario: "zen",
            ..Default::default()
        });
        for _ in 0..5 {
            for row in e.board.iter_mut().skip(36) {
                row[..9].fill(b'g');
            }
            e.falling = Some(FallingPiece {
                piece: Piece::I,
                x: 8,
                y: 36.98,
                r: 1,
                locking: 0,
                lock_resets: 0,
                lowest_row: 37,
            });
            e.lock_piece(false);
        }
        assert_eq!(e.b2b, 5);
        assert_eq!(e.surge_charge, 4);

        e.board[37][0] = b'g';
        for row in e.board.iter_mut().skip(38) {
            for (c, cell) in row.iter_mut().enumerate() {
                if c != 4 && c != 5 {
                    *cell = b'g';
                }
            }
        }
        e.falling = Some(FallingPiece {
            piece: Piece::O,
            x: 4,
            y: 37.98,
            r: 0,
            locking: 0,
            lock_resets: 0,
            lowest_row: 38,
        });
        let _ = e.drain_outgoing_attacks();
        e.lock_piece(false);
        assert_eq!(e.stats.surges_fired, 1);
        assert_eq!(e.stats.surge_lines, 4);
        assert_eq!(e.b2b, 0);
        assert_eq!(e.drain_outgoing_attacks(), vec![2, 2, 1, 1]);
    }

    #[test]
    fn combo_single_log_vs_quad() {
        let mut e = TetrioSimEngine::new(&EngineOpts {
            seed: 1,
            scenario: "zen",
            ..Default::default()
        });
        for _ in 0..3 {
            e.board[38][0] = b'g';
            for (c, cell) in e.board[39].iter_mut().enumerate() {
                if !(3..=6).contains(&c) {
                    *cell = b'g';
                }
            }
            e.falling = Some(FallingPiece {
                piece: Piece::I,
                x: 4,
                y: 38.98,
                r: 0,
                locking: 0,
                lock_resets: 0,
                lowest_row: 39,
            });
            e.lock_piece(false);
        }
        assert_eq!(e.combo, 3);
        assert_eq!(e.attack, 1);

        e.board[35][0] = b'g';
        for row in e.board.iter_mut().skip(36) {
            row[..9].fill(b'g');
        }
        e.falling = Some(FallingPiece {
            piece: Piece::I,
            x: 8,
            y: 36.98,
            r: 1,
            locking: 0,
            lock_resets: 0,
            lowest_row: 37,
        });
        let before = e.attack;
        e.lock_piece(false);
        assert_eq!(e.attack - before, 7);
    }

    #[test]
    fn garbage_cancel_cap_lockout_clutch() {
        let mut e = TetrioSimEngine::new(&EngineOpts {
            seed: 1,
            scenario: "zen",
            garbage_cap: 8,
            messiness: 0.0,
            ..Default::default()
        });
        e.queue_incoming_garbage(10, 0.0, 0.0);
        e.board[35][0] = b'g';
        for row in e.board.iter_mut().skip(36) {
            row[..9].fill(b'g');
        }
        e.falling = Some(FallingPiece {
            piece: Piece::I,
            x: 8,
            y: 36.98,
            r: 1,
            locking: 0,
            lock_resets: 0,
            lowest_row: 37,
        });
        e.lock_piece(false);
        assert_eq!(e.stats.lines_cancelled, 4);
        assert_eq!(e.get_pending_garbage_count(), 6);

        e.queue_incoming_garbage(5, 0.0, 0.0);
        e.falling = Some(FallingPiece {
            piece: Piece::O,
            x: 4,
            y: 37.98,
            r: 0,
            locking: 0,
            lock_resets: 0,
            lowest_row: 38,
        });
        e.lock_piece(false);
        assert_eq!(e.stats.garbage_received, 8);
        assert_eq!(e.get_pending_garbage_count(), 3);
    }

    #[test]
    fn lock_delay_resets_lock_resets() {
        let mut e = TetrioSimEngine::new(&EngineOpts {
            seed: 1,
            gravity: 0.5,
            ..Default::default()
        });
        e.board[38][4] = b'g';
        e.falling = Some(FallingPiece {
            piece: Piece::O,
            x: 4,
            y: 36.98,
            r: 0,
            locking: 10,
            lock_resets: 12,
            lowest_row: 37,
        });
        assert!(e.move_piece(2));
        e.step_frame(16.0);
        assert_eq!(e.falling.unwrap().lowest_row, 38);
        assert_eq!(e.falling.unwrap().lock_resets, 0);
    }

    #[test]
    fn held_move_key_persists_across_lock_and_are_frames() {
        let mut e = TetrioSimEngine::new(&EngineOpts {
            seed: 77,
            das_ms: 85.0,
            arr_ms: 0.0,
            are_frames: 2,
            ..Default::default()
        });
        let frame_ms = 1000.0 / 60.0;
        e.push_input(true, Key::MoveRight, 0.1);
        e.step_frame(frame_ms);
        e.push_input(true, Key::HardDrop, 0.2);
        e.step_frame(2.0 * frame_ms);
        assert_eq!(e.stats.piecesplaced, 1);
        assert_eq!(e.move_held_dir, 1);
        e.step_frame(3.0 * frame_ms);
        e.step_frame(4.0 * frame_ms);
        e.step_frame(5.0 * frame_ms);
        e.step_frame(6.0 * frame_ms);
        e.step_frame(7.0 * frame_ms);
        assert!(e.falling.unwrap().x >= 7);
        e.push_input(false, Key::MoveRight, 0.5);
        e.step_frame(8.0 * frame_ms);
        assert_eq!(e.move_held_dir, 0);
    }
}
