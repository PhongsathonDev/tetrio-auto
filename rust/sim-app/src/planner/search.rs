use std::collections::VecDeque;

use serde::Serialize;

use crate::rules::{JLSTZ_CW_KICKS, Piece, get_kick_table};

use super::eval::{BitBoard, EvalCtx, eval_board_inner};
use super::strategies::StrategyKind;

#[derive(Clone, Copy, Debug)]
pub struct HumanStyleCfg {
    pub beam: usize,
    pub think_min: f64,
    pub think_max: f64,
    pub pause_chance: f64,
    pub pause_min: f64,
    pub pause_max: f64,
    pub pre_drop_min: f64,
    pub pre_drop_max: f64,
    pub arr_factor: f64,
    pub temp: f64,
    pub max_gap: f64,
    pub slip_chance: f64,
    pub slip_gap: f64,
    pub move_first_chance: f64,
    pub overshoot_chance: f64,
    pub use180_chance: f64,
    pub das_finesse_chance: f64,
    pub hold_margin_min: f64,
    pub hold_margin_max: f64,
}

impl HumanStyleCfg {
    pub fn from_name(name: &str) -> Self {
        match name {
            "beginner" => Self {
                beam: 2,
                think_min: 2.6,
                think_max: 4.5,
                pause_chance: 0.16,
                pause_min: 150.0,
                pause_max: 420.0,
                pre_drop_min: 0.85,
                pre_drop_max: 1.85,
                arr_factor: 0.82,
                temp: 8.5,
                max_gap: 12.5,
                slip_chance: 0.09,
                slip_gap: 20.0,
                move_first_chance: 0.25,
                overshoot_chance: 0.05,
                use180_chance: 0.5,
                das_finesse_chance: 0.45,
                hold_margin_min: 34.0,
                hold_margin_max: 62.0,
            },
            "casual" => Self {
                beam: 3,
                think_min: 2.0,
                think_max: 3.6,
                pause_chance: 0.11,
                pause_min: 110.0,
                pause_max: 320.0,
                pre_drop_min: 0.65,
                pre_drop_max: 1.5,
                arr_factor: 0.68,
                temp: 6.0,
                max_gap: 9.0,
                slip_chance: 0.05,
                slip_gap: 15.0,
                move_first_chance: 0.2,
                overshoot_chance: 0.03,
                use180_chance: 0.72,
                das_finesse_chance: 0.68,
                hold_margin_min: 28.0,
                hold_margin_max: 52.0,
            },
            "pro" => Self {
                beam: 7,
                think_min: 1.0,
                think_max: 1.85,
                pause_chance: 0.025,
                pause_min: 45.0,
                pause_max: 125.0,
                pre_drop_min: 0.3,
                pre_drop_max: 0.78,
                arr_factor: 0.42,
                temp: 2.2,
                max_gap: 3.2,
                slip_chance: 0.008,
                slip_gap: 6.5,
                move_first_chance: 0.08,
                overshoot_chance: 0.005,
                use180_chance: 0.94,
                das_finesse_chance: 0.96,
                hold_margin_min: 22.0,
                hold_margin_max: 34.0,
            },
            "master" => Self {
                beam: 10,
                think_min: 0.75,
                think_max: 1.35,
                pause_chance: 0.01,
                pause_min: 25.0,
                pause_max: 75.0,
                pre_drop_min: 0.18,
                pre_drop_max: 0.48,
                arr_factor: 0.32,
                temp: 0.0,
                max_gap: 0.0,
                slip_chance: 0.0,
                slip_gap: 0.0,
                move_first_chance: 0.04,
                overshoot_chance: 0.0,
                use180_chance: 1.0,
                das_finesse_chance: 1.0,
                hold_margin_min: 8.0,
                hold_margin_max: 14.0,
            },
            _ => Self {
                beam: 5,
                think_min: 1.45,
                think_max: 2.7,
                pause_chance: 0.06,
                pause_min: 75.0,
                pause_max: 210.0,
                pre_drop_min: 0.45,
                pre_drop_max: 1.1,
                arr_factor: 0.54,
                temp: 3.6,
                max_gap: 5.5,
                slip_chance: 0.02,
                slip_gap: 11.0,
                move_first_chance: 0.14,
                overshoot_chance: 0.015,
                use180_chance: 0.85,
                das_finesse_chance: 0.90,
                hold_margin_min: 24.0,
                hold_margin_max: 42.0,
            },
        }
    }
}

#[derive(Clone, Copy)]
struct TCenter {
    x: i32,
    y: i32,
    fx: i32,
    fy: i32,
}

fn find_t_center(cells: &[(i32, i32); 4]) -> Option<TCenter> {
    for i in 0..4 {
        let (mut dist, mut sx, mut sy) = (0, 0, 0);
        for j in 0..4 {
            if i != j {
                let (dx, dy) = (cells[j].0 - cells[i].0, cells[j].1 - cells[i].1);
                dist += dx.abs() + dy.abs();
                sx += dx;
                sy += dy;
            }
        }
        if dist == 3 {
            return Some(TCenter {
                x: cells[i].0,
                y: cells[i].1,
                fx: sx,
                fy: sy,
            });
        }
    }
    None
}

fn check_t_spin(board: &BitBoard, c: TCenter, x: i32, y: i32, is_test5: bool) -> i32 {
    let (h, w, cx, cy) = (board.h as i32, board.w as i32, x + c.x, y + c.y);
    let solid = |bx: i32, by: i32| {
        bx < 0 || bx >= w || by >= h || (by >= 0 && board.get(by as usize, bx as usize))
    };
    let corners = i32::from(solid(cx - 1, cy - 1))
        + i32::from(solid(cx + 1, cy - 1))
        + i32::from(solid(cx - 1, cy + 1))
        + i32::from(solid(cx + 1, cy + 1));
    if corners < 3 {
        return 0;
    }
    let (f1, f2) = if c.fx != 0 {
        (solid(cx + c.fx, cy - 1), solid(cx + c.fx, cy + 1))
    } else {
        (solid(cx - 1, cy + c.fy), solid(cx + 1, cy + c.fy))
    };
    if (f1 && f2) || is_test5 { 2 } else { 1 }
}

#[derive(Clone, Copy)]
pub struct TuckSpec {
    pub entry_x: i32,
    pub slide_y: i32,
}

#[derive(Clone, Copy)]
pub struct TSpinSpec {
    pub entry_x: i32,
    pub entry_y: i32,
    pub slide_x: Option<i32>,
    pub spin_y: i32,
    pub from_r: usize,
    pub rot_key: &'static str,
    pub tspin: i32,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum PlanStep {
    MoveLeft,
    MoveRight,
    RotateCW,
    RotateCCW,
    Rotate180,
}

#[derive(Clone, Copy)]
pub struct GravitySearchCtx {
    pub cur_x: i32,
    pub cur_y: i32,
    pub cur_r: usize,
    pub fall_per_step: i32,
    pub allow_180: bool,
    pub max_floor_steps: i32,
    pub max_path_len: usize,
    pub max_rots: i32,
    pub allow_floor_tspin: bool,
}

#[derive(Clone)]
pub struct PlacementCandidate {
    pub r: usize,
    pub x: i32,
    pub y: i32,
    pub steps: i32,
    pub tuck: Option<TuckSpec>,
    pub tspin: Option<TSpinSpec>,
    pub tspin_lv: i32,
    pub holes: i32,
    pub lines_cleared: i32,
    pub score1: f64,
    pub score: f64,
    pub next_board: BitBoard,
    pub path: Option<Vec<PlanStep>>,
}

#[inline]
fn pack_cells_key(x: i32, y: i32, cells: &[(i32, i32); 4], lv: i32) -> u64 {
    let mut coords = [0u16; 4];
    for i in 0..4 {
        let bx = (x + cells[i].0 + 16) as u16;
        let by = (y + cells[i].1 + 16) as u16;
        coords[i] = (bx << 7) | by;
    }
    coords.sort_unstable();
    ((coords[0] as u64) << 48)
        | ((coords[1] as u64) << 32)
        | ((coords[2] as u64) << 16)
        | (coords[3] as u64)
        | ((lv as u64) << 62)
}

struct SearchCfg<'a> {
    preferred_r: usize,
    strat: StrategyKind,
    allow_tucks: bool,
    allow_tspin: bool,
    combo: i32,
    b2b: i32,
    pieces_placed: i32,
    hold_upper: &'a str,
    pending_garbage: i32,
}

fn find_placements_inner(
    board: &BitBoard,
    piece: Piece,
    cfg: &SearchCfg<'_>,
) -> Vec<PlacementCandidate> {
    let (w, prev_m, piece_upper, is_t) = (
        board.w as i32,
        board.metrics(),
        piece.upper(),
        piece == Piece::T,
    );
    let mut list: Vec<PlacementCandidate> = Vec::with_capacity(64);
    let mut keys: Vec<u64> = Vec::with_capacity(64);

    let mut rec = |r: usize,
                   x: i32,
                   y: i32,
                   cells: &[(i32, i32); 4],
                   tuck: Option<TuckSpec>,
                   tspin: Option<TSpinSpec>| {
        let lv = tspin.map_or(0, |t| t.tspin);
        let key = pack_cells_key(x, y, cells, lv);
        let d = (r + 4 - cfg.preferred_r) % 4;
        let rot_s = if d == 3 { 1 } else { d as i32 };
        let slide_s = if tspin.and_then(|t| t.slide_x).is_some() {
            2
        } else {
            0
        };
        let steps = rot_s
            + if tuck.is_some() || tspin.is_some() {
                2 + slide_s
            } else {
                0
            };

        if let Some(pos) = keys.iter().position(|&k| k == key) {
            if steps < list[pos].steps {
                let c = &mut list[pos];
                c.r = r;
                c.x = x;
                c.y = y;
                c.steps = steps;
                c.tuck = tuck;
                c.tspin = tspin;
                c.tspin_lv = lv;
                c.score = c.score1;
            }
        } else {
            let ctx = EvalCtx {
                strat: cfg.strat,
                tspin: lv,
                combo: cfg.combo,
                b2b: cfg.b2b,
                piece_upper,
                pieces_placed: cfg.pieces_placed,
                hold_upper: cfg.hold_upper,
                prev_holes: prev_m.1,
                prev_stack_h: prev_m.0,
                pending_garbage: cfg.pending_garbage,
            };
            let res = eval_board_inner(board, cells, x, y, &ctx);
            keys.push(key);
            list.push(PlacementCandidate {
                r,
                x,
                y,
                steps,
                tuck,
                tspin,
                tspin_lv: lv,
                holes: res.holes,
                lines_cleared: res.lines_cleared,
                score1: res.score,
                score: res.score,
                next_board: res.next_board,
                path: None,
            });
        }
    };

    struct RotInfo {
        cells: [(i32, i32); 4],
        min_oy: i32,
        drop_ys: Vec<(i32, i32)>,
        t_center: Option<TCenter>,
    }
    let mut rot_cache = Vec::with_capacity(4);
    for r in 0..4 {
        let cells = piece.cells(r);
        let min_ox = cells.iter().map(|c| c.0).min().unwrap_or(0);
        let max_ox = cells.iter().map(|c| c.0).max().unwrap_or(0);
        let min_oy = cells.iter().map(|c| c.1).min().unwrap_or(0);
        let mut drop_ys = Vec::with_capacity(10);
        for x in (-min_ox)..=(w - 1 - max_ox) {
            let mut y = -min_oy;
            if !board.fits(&cells, x, y) {
                continue;
            }
            while board.fits(&cells, x, y + 1) {
                y += 1;
            }
            drop_ys.push((x, y));
            rec(r, x, y, &cells, None, None);
        }
        if cfg.allow_tucks {
            for &(ex, dy) in &drop_ys {
                if dy <= -min_oy {
                    continue;
                }
                for dir in [-1, 1] {
                    let tx = ex + dir;
                    if tx < -min_ox || tx > w - 1 - max_ox {
                        continue;
                    }
                    let sty = drop_ys
                        .iter()
                        .find(|&&(dx, _)| dx == tx)
                        .map_or(-1, |&(_, y)| y);
                    if !board.fits(&cells, ex, dy) || !board.fits(&cells, tx, dy) {
                        continue;
                    }
                    let mut ty = dy;
                    while board.fits(&cells, tx, ty + 1) {
                        ty += 1;
                    }
                    if ty > sty {
                        rec(
                            r,
                            tx,
                            ty,
                            &cells,
                            Some(TuckSpec {
                                entry_x: ex,
                                slide_y: dy,
                            }),
                            None,
                        );
                    }
                }
            }
        }
        rot_cache.push(RotInfo {
            cells,
            min_oy,
            drop_ys,
            t_center: if is_t { find_t_center(&cells) } else { None },
        });
    }

    if cfg.allow_tspin && is_t {
        for (target_r, target) in rot_cache.iter().enumerate() {
            let Some(t_tc) = target.t_center else {
                continue;
            };
            for dir in [1i32, -1i32] {
                let prev_r = (target_r as i32 - dir).rem_euclid(4) as usize;
                let prev = &rot_cache[prev_r];
                let Some(p_tc) = prev.t_center else {
                    continue;
                };
                let kicks = if dir == 1 {
                    JLSTZ_CW_KICKS[prev_r]
                } else {
                    JLSTZ_CW_KICKS[target_r].map(|(kx, ky)| (-kx, -ky))
                };
                let rot_key = if dir == 1 { "rotateCW" } else { "rotateCCW" };

                let mut try_entry =
                    |sx: i32, slide_y: i32, ex: i32, ey: i32, slide_x: Option<i32>| {
                        if ey <= -prev.min_oy {
                            return;
                        }
                        for (k, &(kx, ky)) in kicks.iter().enumerate() {
                            let (tx, ty) = (ex + p_tc.x + kx - t_tc.x, ey + p_tc.y + ky - t_tc.y);
                            if !board.fits(&target.cells, tx, ty) {
                                continue;
                            }
                            if !board.fits(&target.cells, tx, ty + 1) {
                                let lv = check_t_spin(board, t_tc, tx, ty, k == 4);
                                if lv > 0 {
                                    rec(
                                        target_r,
                                        tx,
                                        ty,
                                        &target.cells,
                                        None,
                                        Some(TSpinSpec {
                                            entry_x: sx,
                                            entry_y: slide_y,
                                            slide_x,
                                            spin_y: ey,
                                            from_r: prev_r,
                                            rot_key,
                                            tspin: lv,
                                        }),
                                    );
                                }
                            }
                            break;
                        }
                    };

                for &(sx, dy) in &prev.drop_ys {
                    try_entry(sx, dy, sx, dy, None);
                    if dy <= -prev.min_oy {
                        continue;
                    }
                    for sd in [-1, 1] {
                        for step in 1..=2 {
                            let cx = sx + sd * step;
                            if !board.fits(&prev.cells, cx, dy) {
                                break;
                            }
                            let mut cy = dy;
                            while board.fits(&prev.cells, cx, cy + 1) && cy - dy < 5 {
                                cy += 1;
                            }
                            if cy - dy < 5 {
                                try_entry(sx, dy, cx, cy, Some(cx));
                            }
                        }
                    }
                }
            }
        }
    } else if cfg.allow_tspin
        && matches!(cfg.strat, StrategyKind::B2bCombo | StrategyKind::QuickPlay)
        && prev_m.1 > 0
        && piece != Piece::O
        && piece != Piece::I
    {
        for (target_r, target) in rot_cache.iter().enumerate() {
            for dir in [1i32, -1i32] {
                let prev_r = (target_r as i32 - dir).rem_euclid(4) as usize;
                let prev = &rot_cache[prev_r];
                let kicks = if dir == 1 {
                    JLSTZ_CW_KICKS[prev_r]
                } else {
                    JLSTZ_CW_KICKS[target_r].map(|(kx, ky)| (-kx, -ky))
                };
                let rot_key = if dir == 1 { "rotateCW" } else { "rotateCCW" };

                let mut try_all_mini =
                    |sx: i32, slide_y: i32, ex: i32, ey: i32, slide_x: Option<i32>| {
                        if ey <= -prev.min_oy {
                            return;
                        }
                        for &(kx, ky) in &kicks {
                            let (tx, ty) = (ex + kx, ey + ky);
                            if !board.fits(&target.cells, tx, ty) {
                                continue;
                            }
                            if !board.fits(&target.cells, tx, ty + 1)
                                && !board.fits(&target.cells, tx - 1, ty)
                                && !board.fits(&target.cells, tx + 1, ty)
                                && !board.fits(&target.cells, tx, ty - 1)
                            {
                                rec(
                                    target_r,
                                    tx,
                                    ty,
                                    &target.cells,
                                    None,
                                    Some(TSpinSpec {
                                        entry_x: sx,
                                        entry_y: slide_y,
                                        slide_x,
                                        spin_y: ey,
                                        from_r: prev_r,
                                        rot_key,
                                        tspin: 1,
                                    }),
                                );
                            }
                            break;
                        }
                    };

                for &(sx, dy) in &prev.drop_ys {
                    try_all_mini(sx, dy, sx, dy, None);
                    if dy <= -prev.min_oy {
                        continue;
                    }
                    for sd in [-1, 1] {
                        let cx = sx + sd;
                        if !board.fits(&prev.cells, cx, dy) {
                            continue;
                        }
                        let mut cy = dy;
                        while board.fits(&prev.cells, cx, cy + 1) && cy - dy < 4 {
                            cy += 1;
                        }
                        if cy - dy < 4 {
                            try_all_mini(sx, dy, cx, cy, Some(cx));
                        }
                    }
                }
            }
        }
    }
    list
}

fn drop_by(board: &BitBoard, cells: &[(i32, i32); 4], x: i32, start_y: i32, max_drop: i32) -> i32 {
    let mut y = start_y;
    let mut dropped = 0;
    while dropped < max_drop && board.fits(cells, x, y + 1) {
        y += 1;
        dropped += 1;
    }
    y
}

fn find_reachable_placements(
    board: &BitBoard,
    piece: Piece,
    cfg: &SearchCfg<'_>,
    gctx: GravitySearchCtx,
) -> Vec<PlacementCandidate> {
    let (h, prev_m, piece_upper, is_t) = (
        board.h as i32,
        board.metrics(),
        piece.upper(),
        piece == Piece::T,
    );
    let mut list: Vec<PlacementCandidate> = Vec::with_capacity(64);
    let mut keys: Vec<u64> = Vec::with_capacity(64);

    let cells_rot: [[(i32, i32); 4]; 4] = [
        piece.cells(0),
        piece.cells(1),
        piece.cells(2),
        piece.cells(3),
    ];
    let t_centers: [Option<TCenter>; 4] = if is_t {
        [
            find_t_center(&cells_rot[0]),
            find_t_center(&cells_rot[1]),
            find_t_center(&cells_rot[2]),
            find_t_center(&cells_rot[3]),
        ]
    } else {
        [None, None, None, None]
    };

    let start_cells = &cells_rot[gctx.cur_r % 4];
    if !board.fits(start_cells, gctx.cur_x, gctx.cur_y) {
        return list;
    }

    let fall_step = gctx.fall_per_step.max(0);
    let start_y = if fall_step >= h {
        drop_by(board, start_cells, gctx.cur_x, gctx.cur_y, h)
    } else {
        gctx.cur_y
    };

    // State space: x in -2..11 (14 cols), y in 0..h (40 rows), r in 0..4, last_rot bit => 4480 states.
    const X_OFF: i32 = 2;
    const X_SPAN: usize = 14;
    const R_SPAN: usize = 8;
    let total_states = X_SPAN * (h as usize) * R_SPAN;
    let state_idx = |x: i32, y: i32, r: usize, last_rot: bool| -> Option<usize> {
        let xi = x + X_OFF;
        if xi < 0 || xi >= X_SPAN as i32 || y < 0 || y >= h {
            return None;
        }
        Some((((y as usize) * X_SPAN + (xi as usize)) * 4 + (r % 4)) * 2 + usize::from(last_rot))
    };

    #[derive(Clone)]
    struct Node {
        x: i32,
        y: i32,
        r: usize,
        floor_steps: i32,
        lowest_y: i32,
        last_rot: bool,
        prev_was_rot: bool,
        last_rot_dir: usize,
        last_kicked: bool,
        last_move_dir: i32,
        reversals: i32,
        rot_count: i32,
        last_test5_90: bool,
        path: Vec<PlanStep>,
    }

    fn trailing_move_run(path: &[PlanStep]) -> usize {
        let mut run = 0usize;
        let mut dir_step: Option<PlanStep> = None;
        for &k in path.iter().rev() {
            if k != PlanStep::MoveLeft && k != PlanStep::MoveRight {
                break;
            }
            match dir_step {
                None => dir_step = Some(k),
                Some(d) if d != k => break,
                _ => {}
            }
            run += 1;
        }
        run
    }

    let mut path_meta: Vec<(i32, usize, f64)> = Vec::new();
    let mut visited = vec![false; total_states];
    let mut queue: VecDeque<Node> = VecDeque::with_capacity(256);

    if let Some(idx) = state_idx(gctx.cur_x, start_y, gctx.cur_r % 4, false) {
        visited[idx] = true;
        queue.push_back(Node {
            x: gctx.cur_x,
            y: start_y,
            r: gctx.cur_r % 4,
            floor_steps: 0,
            lowest_y: start_y,
            last_rot: false,
            prev_was_rot: false,
            last_rot_dir: 0,
            last_kicked: false,
            last_move_dir: 0,
            reversals: 0,
            rot_count: 0,
            last_test5_90: false,
            path: Vec::new(),
        });
    }

    let mut rec = |r: usize,
                   x: i32,
                   y: i32,
                   tspin_lv: i32,
                   path: &[PlanStep],
                   rot_count: i32,
                   reversals: i32| {
        let cells = &cells_rot[r];
        let key = pack_cells_key(x, y, cells, tspin_lv);
        let steps = path.len() as i32;
        let trail_run = trailing_move_run(path);
        let extra_rot_pen = if tspin_lv >= 2 {
            ((rot_count - 2).max(0) as f64) * 3.5
        } else {
            ((rot_count - 1).max(0) as f64) * 1.1
        };
        let bfs_penalty = extra_rot_pen + (reversals as f64) * 2.5 + (steps as f64) * 0.18;
        if let Some(pos) = keys.iter().position(|&k| k == key) {
            let (prev_rot, prev_trail, raw_score) = path_meta[pos];
            let better = steps < list[pos].steps
                || (steps == list[pos].steps
                    && (rot_count < prev_rot || (rot_count == prev_rot && trail_run > prev_trail)));
            if better {
                let adj_score = raw_score - bfs_penalty;
                let c = &mut list[pos];
                c.r = r;
                c.x = x;
                c.y = y;
                c.steps = steps;
                c.tspin_lv = tspin_lv;
                c.score1 = adj_score;
                c.score = adj_score;
                c.path = Some(path.to_vec());
                path_meta[pos] = (rot_count, trail_run, raw_score);
            }
        } else {
            let ctx = EvalCtx {
                strat: cfg.strat,
                tspin: tspin_lv,
                combo: cfg.combo,
                b2b: cfg.b2b,
                piece_upper,
                pieces_placed: cfg.pieces_placed,
                hold_upper: cfg.hold_upper,
                prev_holes: prev_m.1,
                prev_stack_h: prev_m.0,
                pending_garbage: cfg.pending_garbage,
            };
            let res = eval_board_inner(board, cells, x, y, &ctx);
            let adj_score = res.score - bfs_penalty;
            keys.push(key);
            path_meta.push((rot_count, trail_run, res.score));
            list.push(PlacementCandidate {
                r,
                x,
                y,
                steps,
                tuck: None,
                tspin: None,
                tspin_lv,
                holes: res.holes,
                lines_cleared: res.lines_cleared,
                score1: adj_score,
                score: adj_score,
                next_board: res.next_board,
                path: Some(path.to_vec()),
            });
        }
    };

    while let Some(cur) = queue.pop_front() {
        let cur_cells = &cells_rot[cur.r];
        let ly = drop_by(board, cur_cells, cur.x, cur.y, h);
        let tspin_lv = if gctx.allow_floor_tspin && cur.last_rot && ly == cur.y {
            if is_t {
                let lv = t_centers[cur.r].map_or(0, |tc| {
                    check_t_spin(board, tc, cur.x, ly, cur.last_test5_90)
                });
                if lv == 1 && (cur.rot_count > 2 || cur.path.len() > 4) {
                    0
                } else {
                    lv
                }
            } else if piece != Piece::O
                && cur.rot_count <= 2
                && cur.path.len() <= 4
                && !board.fits(cur_cells, cur.x - 1, ly)
                && !board.fits(cur_cells, cur.x + 1, ly)
                && !board.fits(cur_cells, cur.x, ly - 1)
            {
                1
            } else {
                0
            }
        } else {
            0
        };
        rec(
            cur.r,
            cur.x,
            ly,
            tspin_lv,
            &cur.path,
            cur.rot_count,
            cur.reversals,
        );

        if cur.path.len() >= gctx.max_path_len {
            continue;
        }
        let on_floor_now = !board.fits(cur_cells, cur.x, cur.y + 1);
        if on_floor_now && cur.floor_steps >= gctx.max_floor_steps {
            continue;
        }

        // Rotations first so trailing horizontal runs stay DAS-eligible at equal step count.
        if cur.rot_count < gctx.max_rots {
            let rots: &[(usize, PlanStep, bool)] = if piece == Piece::O {
                &[]
            } else if gctx.allow_180 {
                &[
                    (1, PlanStep::RotateCW, true),
                    (3, PlanStep::RotateCCW, true),
                    (2, PlanStep::Rotate180, false),
                ]
            } else {
                &[
                    (1, PlanStep::RotateCW, true),
                    (3, PlanStep::RotateCCW, true),
                ]
            };

            for &(dr, step, is_90) in rots {
                let nr = (cur.r + dr) % 4;
                let n_cells = &cells_rot[nr];
                let kicks = get_kick_table(piece, cur.r, nr);
                let mut kicked: Option<(i32, i32, usize)> = None;
                for (k, &(kx, ky)) in kicks.iter().enumerate() {
                    let (tx, ty) = (cur.x + kx, cur.y + ky);
                    if board.fits(n_cells, tx, ty) {
                        kicked = Some((tx, ty, k));
                        break;
                    }
                }
                let Some((rx, ry, kick_idx)) = kicked else {
                    continue;
                };
                let did_kick = kicks[kick_idx].0 != 0 || kicks[kick_idx].1 != 0;
                if cur.prev_was_rot && !cur.last_kicked && !did_kick {
                    if (cur.last_rot_dir + dr).is_multiple_of(4) {
                        continue;
                    }
                    if dr == 2
                        || cur.last_rot_dir == 2
                        || (gctx.allow_180 && cur.last_rot_dir == dr)
                    {
                        continue;
                    }
                }
                let ny = drop_by(board, n_cells, rx, ry, fall_step);
                let did_last_rot = ny == ry;
                let Some(idx) = state_idx(rx, ny, nr, did_last_rot) else {
                    continue;
                };
                if visited[idx] {
                    continue;
                }
                let next_lowest = cur.lowest_y.max(ny);
                let on_floor_next = !board.fits(n_cells, rx, ny + 1);
                let next_floor_steps = if ny > cur.lowest_y {
                    0
                } else if on_floor_now || on_floor_next {
                    cur.floor_steps + 1
                } else {
                    cur.floor_steps
                };
                if on_floor_next && next_floor_steps > gctx.max_floor_steps {
                    continue;
                }
                visited[idx] = true;
                let mut next_path = cur.path.clone();
                next_path.push(step);
                queue.push_back(Node {
                    x: rx,
                    y: ny,
                    r: nr,
                    floor_steps: next_floor_steps,
                    lowest_y: next_lowest,
                    last_rot: ny == ry,
                    prev_was_rot: true,
                    last_rot_dir: dr,
                    last_kicked: did_kick,
                    last_move_dir: cur.last_move_dir,
                    reversals: cur.reversals,
                    rot_count: cur.rot_count + 1,
                    last_test5_90: is_90 && kick_idx == 4,
                    path: next_path,
                });
            }
        }

        // Horizontal moves
        for (dx, step) in [(-1, PlanStep::MoveLeft), (1, PlanStep::MoveRight)] {
            let is_reversal = cur.last_move_dir != 0 && dx == -cur.last_move_dir;
            if is_reversal && cur.reversals >= 1 {
                continue;
            }
            let nx = cur.x + dx;
            // Skip open-sky direction reversals even after rotation; reversals only help on-floor or under overhangs.
            if is_reversal && !on_floor_now && board.fits(cur_cells, nx, (cur.y - fall_step).max(0))
            {
                continue;
            }
            if !board.fits(cur_cells, nx, cur.y) {
                continue;
            }
            let ny = drop_by(board, cur_cells, nx, cur.y, fall_step);
            let Some(idx) = state_idx(nx, ny, cur.r, false) else {
                continue;
            };
            if visited[idx] {
                continue;
            }
            let next_lowest = cur.lowest_y.max(ny);
            let on_floor_next = !board.fits(cur_cells, nx, ny + 1);
            let next_floor_steps = if ny > cur.lowest_y {
                0
            } else if on_floor_now || on_floor_next {
                cur.floor_steps + 1
            } else {
                cur.floor_steps
            };
            if on_floor_next && next_floor_steps > gctx.max_floor_steps {
                continue;
            }
            visited[idx] = true;
            let mut next_path = cur.path.clone();
            next_path.push(step);
            queue.push_back(Node {
                x: nx,
                y: ny,
                r: cur.r,
                floor_steps: next_floor_steps,
                lowest_y: next_lowest,
                last_rot: false,
                prev_was_rot: false,
                last_rot_dir: 0,
                last_kicked: false,
                last_move_dir: dx,
                reversals: cur.reversals + i32::from(is_reversal),
                rot_count: cur.rot_count,
                last_test5_90: false,
                path: next_path,
            });
        }
    }

    list
}

#[allow(clippy::too_many_arguments)]
fn best_1ply_score(
    board: &BitBoard,
    piece: Piece,
    strat: StrategyKind,
    allow_ts: bool,
    combo: i32,
    b2b: i32,
    pp: i32,
    hold: &str,
    high_g_fall: Option<(i32, bool)>,
) -> f64 {
    let cfg = SearchCfg {
        preferred_r: 0,
        strat,
        allow_tucks: false,
        allow_tspin: strat.allow_tspin()
            && allow_ts
            && (piece == Piece::T
                || (matches!(strat, StrategyKind::B2bCombo | StrategyKind::QuickPlay)
                    && piece != Piece::O
                    && piece != Piece::I
                    && board.metrics().1 > 0)),
        combo,
        b2b,
        pieces_placed: if pp >= 0 { pp + 1 } else { -1 },
        hold_upper: hold,
        pending_garbage: 0,
    };
    let cands = if let Some((fall_per_step, allow_180)) = high_g_fall {
        let spawn_y = if board.fits(&piece.cells(0), 4, 18) {
            18
        } else {
            17
        };
        find_reachable_placements(
            board,
            piece,
            &cfg,
            GravitySearchCtx {
                cur_x: 4,
                cur_y: spawn_y,
                cur_r: 0,
                fall_per_step,
                allow_180,
                max_floor_steps: 10,
                max_path_len: 16,
                max_rots: 3,
                allow_floor_tspin: allow_ts,
            },
        )
    } else {
        find_placements_inner(board, piece, &cfg)
    };
    cands
        .into_iter()
        .map(|c| c.score1)
        .reduce(f64::max)
        .unwrap_or(-999.0)
}

#[allow(clippy::too_many_arguments)]
fn eval_2ply_or_3ply(
    board: &BitBoard,
    p2: Piece,
    p3: Option<Piece>,
    p4: Option<Piece>,
    strat: StrategyKind,
    allow_ts: bool,
    combo: i32,
    b2b: i32,
    pp: i32,
    hold: &str,
    high_g_fall: Option<(i32, bool)>,
    beam2: usize,
    beam3: usize,
) -> f64 {
    if beam2 == 0 || high_g_fall.is_some() {
        return best_1ply_score(
            board,
            p2,
            strat,
            allow_ts,
            combo,
            b2b,
            pp,
            hold,
            high_g_fall,
        );
    }
    let Some(p3_piece) = p3 else {
        return best_1ply_score(board, p2, strat, allow_ts, combo, b2b, pp, hold, None);
    };

    let next_pp = if pp >= 0 { pp + 1 } else { -1 };
    let cfg2 = SearchCfg {
        preferred_r: 0,
        strat,
        allow_tucks: false,
        allow_tspin: strat.allow_tspin()
            && allow_ts
            && (p2 == Piece::T
                || (matches!(strat, StrategyKind::B2bCombo | StrategyKind::QuickPlay)
                    && p2 != Piece::O
                    && p2 != Piece::I
                    && board.metrics().1 > 0)),
        combo,
        b2b,
        pieces_placed: next_pp,
        hold_upper: hold,
        pending_garbage: 0,
    };
    let mut cands = find_placements_inner(board, p2, &cfg2);
    if cands.is_empty() {
        return -999.0;
    }
    cands.sort_by(|a, b| {
        b.score1
            .partial_cmp(&a.score1)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let mut best = f64::NEG_INFINITY;
    for c2 in cands.into_iter().take(beam2) {
        let lc2 = c2.lines_cleared;
        let nc2 = if lc2 > 0 { combo + 1 } else { 0 };
        let nb2 = if lc2 > 0 {
            if lc2 == 4 || c2.tspin_lv > 0 {
                b2b + 1
            } else {
                0
            }
        } else {
            b2b
        };
        let s3 = if beam3 > 0 && p4.is_some() {
            eval_2ply_or_3ply(
                &c2.next_board,
                p3_piece,
                p4,
                None,
                strat,
                allow_ts,
                nc2,
                nb2,
                next_pp,
                hold,
                None,
                beam3,
                0,
            )
        } else {
            best_1ply_score(
                &c2.next_board,
                p3_piece,
                strat,
                allow_ts,
                nc2,
                nb2,
                next_pp,
                hold,
                None,
            )
        };
        let combined = 0.70 * c2.score1 + 0.30 * s3;
        if combined > best {
            best = combined;
        }
    }
    best
}

pub fn solve_pc(
    board: &BitBoard,
    cur_piece: Piece,
    hold_piece: Option<Piece>,
    bag: &[Piece],
    can_hold_now: bool,
) -> Option<(bool, Option<PlacementCandidate>)> {
    let (stack_h, holes) = board.metrics();
    if holes > 0 || stack_h == 0 || stack_h > 4 {
        return None;
    }
    let box_h: usize = if stack_h <= 2 { 2 } else { 4 };
    let top_r = board.h - box_h;
    let w = board.w.min(10);
    let mut empty = 0usize;
    for r in 0..box_h {
        for c in 0..w {
            if !board.get(top_r + r, c) {
                empty += 1;
            }
        }
    }
    if empty == 0 || empty > 24 || !empty.is_multiple_of(4) {
        return None;
    }

    let mut queue = Vec::with_capacity(1 + bag.len().min(6));
    queue.push(cur_piece);
    for &p in bag.iter().take(6) {
        queue.push(p);
    }
    let mut nodes_left = if empty > 20 { 3000i32 } else { 1800i32 };
    pc_dfs(
        board,
        box_h,
        0,
        hold_piece,
        &queue,
        can_hold_now,
        &mut nodes_left,
    )
}

fn pc_box_parity_ok(board: &BitBoard, box_h: usize) -> bool {
    let top_r = board.h - box_h;
    let w = board.w.min(10);
    let mut visited = [false; 40];
    let mut stack = [(0usize, 0usize); 40];
    for r in 0..box_h {
        for c in 0..w {
            let idx = r * 10 + c;
            if visited[idx] || board.get(top_r + r, c) {
                continue;
            }
            visited[idx] = true;
            let mut sp = 1usize;
            stack[0] = (r, c);
            let mut sz = 0usize;
            while sp > 0 {
                sp -= 1;
                let (cr, cc) = stack[sp];
                sz += 1;
                let dirs = [
                    (cr.wrapping_sub(1), cc),
                    (cr + 1, cc),
                    (cr, cc.wrapping_sub(1)),
                    (cr, cc + 1),
                ];
                for (nr, nc) in dirs {
                    if nr < box_h && nc < w {
                        let nidx = nr * 10 + nc;
                        if !visited[nidx] && !board.get(top_r + nr, nc) {
                            visited[nidx] = true;
                            stack[sp] = (nr, nc);
                            sp += 1;
                        }
                    }
                }
            }
            if !sz.is_multiple_of(4) {
                return false;
            }
        }
    }
    true
}

fn pc_dfs(
    board: &BitBoard,
    box_h: usize,
    idx: usize,
    hold: Option<Piece>,
    queue: &[Piece],
    can_hold: bool,
    nodes_left: &mut i32,
) -> Option<(bool, Option<PlacementCandidate>)> {
    if *nodes_left <= 0 {
        return None;
    }
    *nodes_left -= 1;

    if !pc_box_parity_ok(board, box_h) {
        return None;
    }
    if idx >= queue.len() {
        return None;
    }

    let p_cur = queue[idx];
    let mut choices: [(bool, Piece, usize, Option<Piece>); 2] =
        [(false, p_cur, idx + 1, hold), (false, p_cur, idx + 1, hold)];
    let mut choice_len = 1usize;
    if can_hold {
        if let Some(hp) = hold {
            if hp != p_cur {
                choices[1] = (true, hp, idx + 1, Some(p_cur));
                choice_len = 2;
            }
        } else if idx + 1 < queue.len() && queue[idx + 1] != p_cur {
            choices[1] = (true, queue[idx + 1], idx + 2, Some(p_cur));
            choice_len = 2;
        }
    }

    for &(use_hold, piece, next_idx, next_hold) in &choices[..choice_len] {
        let cfg = SearchCfg {
            preferred_r: 0,
            strat: StrategyKind::AllClear,
            allow_tucks: idx < 2,
            allow_tspin: idx < 2,
            combo: 0,
            b2b: 0,
            pieces_placed: -1,
            hold_upper: "",
            pending_garbage: 0,
        };
        let mut cands = find_placements_inner(board, piece, &cfg);
        cands.sort_by(|a, b| {
            a.holes.cmp(&b.holes).then_with(|| {
                b.score1
                    .partial_cmp(&a.score1)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
        });
        for c in cands {
            let (nmh, _) = c.next_board.metrics();
            let lc = c.lines_cleared as usize;
            if lc > 0 && nmh == 0 {
                return Some((use_hold, if use_hold { None } else { Some(c) }));
            }
            if lc >= box_h {
                continue;
            }
            let next_box_h = box_h - lc;
            if nmh > next_box_h as i32 {
                continue;
            }
            if pc_dfs(
                &c.next_board,
                next_box_h,
                next_idx,
                next_hold,
                queue,
                true,
                nodes_left,
            )
            .is_some()
            {
                return Some((use_hold, if use_hold { None } else { Some(c) }));
            }
        }
    }
    None
}

#[allow(clippy::too_many_arguments)]
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidateSummary {
    pub piece: String,
    pub x: i32,
    pub r: usize,
    pub y: i32,
    pub score: f64,
    pub score1: f64,
    pub cleared: i32,
    pub tspin_lv: i32,
    pub holes: i32,
    pub is_tuck: bool,
    pub used_hold: bool,
}

#[allow(clippy::too_many_arguments)]
pub fn choose_placement_traced(
    board: &BitBoard,
    piece: Piece,
    preferred_r: usize,
    next_type: Option<Piece>,
    hold_type: Option<Piece>,
    next_next_type: Option<Piece>,
    next3_type: Option<Piece>,
    strat: StrategyKind,
    use_lookahead: bool,
    allow_tucks: bool,
    allow_tspin: bool,
    is_human: bool,
    style_cfg: &HumanStyleCfg,
    stack_height: i32,
    visible_h: i32,
    combo: i32,
    b2b: i32,
    pieces_placed: i32,
    is_hold_eval: bool,
    pending_garbage: i32,
    gravity: f64,
    gravity_ctx: Option<GravitySearchCtx>,
    rng: &mut crate::rules::Rng,
    top_out: Option<&mut Vec<CandidateSummary>>,
) -> Option<PlacementCandidate> {
    let base_hold = hold_type.map_or("", Piece::upper);
    let cfg = SearchCfg {
        preferred_r,
        strat,
        allow_tucks,
        allow_tspin,
        combo,
        b2b,
        pieces_placed,
        hold_upper: base_hold,
        pending_garbage,
    };
    let mut all = if let Some(gctx) = gravity_ctx {
        find_reachable_placements(board, piece, &cfg, gctx)
    } else {
        find_placements_inner(board, piece, &cfg)
    };
    if all.is_empty() {
        return None;
    }

    if gravity >= 0.25 {
        let high_g = gravity >= 1.0;
        for c in &mut all {
            let mut exec_risk = 0.0;
            if let Some(ref path) = c.path
                && path.len() > 3
            {
                exec_risk += ((path.len() - 3) as f64) * if high_g { 6.5 } else { 3.2 };
            }
            if c.tuck.is_some() {
                exec_risk += if high_g { 16.0 } else { 7.0 };
            } else if c.tspin_lv > 0
                && let Some(ref path) = c.path
                && path.len() > 4
            {
                exec_risk += if high_g { 12.0 } else { 5.0 };
            }
            if exec_risk > 0.0 {
                c.score1 -= exec_risk;
                c.score -= exec_risk;
            }
        }
    }

    let high_g_fall = gravity_ctx.and_then(|g| {
        if g.fall_per_step >= 4 || (g.fall_per_step >= 2 && stack_height >= 8) {
            Some((g.fall_per_step, g.allow_180))
        } else {
            None
        }
    });

    all.sort_by(|a, b| {
        b.score1
            .partial_cmp(&a.score1)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    if use_lookahead && let Some(next_piece) = next_type {
        let next_upper = next_piece.upper();
        let (mut alt_next, mut alt_n3, mut alt_hold, mut alt_pen, mut alt_cap) =
            (None, None, base_hold, 0.0, usize::MAX);
        if let Some(hp) = hold_type
            && hp != next_piece
        {
            alt_next = Some(hp);
            alt_n3 = next_next_type;
            alt_hold = next_upper;
            alt_pen = if strat.allow_tspin() && hp == Piece::T {
                2.5
            } else {
                5.5
            };
        } else if !is_hold_eval
            && hold_type.is_none()
            && let Some(nnp) = next_next_type
            && nnp != next_piece
        {
            alt_next = Some(nnp);
            alt_n3 = next3_type;
            alt_hold = next_upper;
            alt_pen = 8.5;
            alt_cap = if strat == StrategyKind::AllClear {
                4
            } else {
                3
            };
        }

        let base_beam = if is_human { style_cfg.beam } else { 8 };
        let is_b2b_engine = matches!(strat, StrategyKind::B2bCombo | StrategyKind::QuickPlay);
        let pc_boost = if (strat == StrategyKind::AllClear && stack_height <= 6 || is_b2b_engine)
            && high_g_fall.is_none()
        {
            2
        } else {
            0
        };
        let has_imminent_t = strat.allow_tspin() && (base_hold == "T" || next_upper == "T");
        let beam = if has_imminent_t || hold_type.is_some() {
            base_beam + 2 + pc_boost
        } else {
            base_beam + pc_boost
        };
        let limit = beam.min(all.len());

        let (beam3_cap, beam2, beam4_cap, beam3) = if high_g_fall.is_some()
            || base_beam < 5
            || (is_hold_eval && strat != StrategyKind::AllClear && !is_b2b_engine)
        {
            (0, 0, 0, 0)
        } else if strat == StrategyKind::AllClear && stack_height <= 6 {
            (
                limit.min(if is_hold_eval { 4 } else { 7 }),
                if is_hold_eval { 2 } else { 4 },
                0,
                0,
            )
        } else if is_b2b_engine {
            if is_hold_eval {
                (limit.min(4), 2, 0, 0)
            } else {
                (limit.min(8), 4, limit.min(4), 2)
            }
        } else {
            (limit.min(base_beam.min(6)), 3, 0, 0)
        };

        for (i, c1) in all.iter_mut().take(limit).enumerate() {
            let lc = c1.lines_cleared;
            let next_combo = if lc > 0 { combo + 1 } else { 0 };
            let next_b2b = if lc > 0 {
                if lc == 4 || c1.tspin_lv > 0 {
                    b2b + 1
                } else {
                    0
                }
            } else {
                b2b
            };
            let b2 = if i < beam3_cap { beam2 } else { 0 };
            let b3 = if i < beam4_cap { beam3 } else { 0 };
            let mut best_2ply = eval_2ply_or_3ply(
                &c1.next_board,
                next_piece,
                next_next_type,
                next3_type,
                strat,
                allow_tspin,
                next_combo,
                next_b2b,
                pieces_placed,
                base_hold,
                high_g_fall,
                b2,
                b3,
            );
            if let Some(ap) = alt_next
                && i < alt_cap
            {
                let ab = eval_2ply_or_3ply(
                    &c1.next_board,
                    ap,
                    alt_n3,
                    None,
                    strat,
                    allow_tspin,
                    next_combo,
                    next_b2b,
                    pieces_placed,
                    alt_hold,
                    high_g_fall,
                    b2,
                    0,
                ) - alt_pen;
                if ab > best_2ply {
                    best_2ply = ab;
                }
            }
            c1.score = c1.score1 + 0.52 * best_2ply;
        }
        all.truncate(limit);
        all.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
    }

    if let Some(out) = top_out {
        for c in all.iter().take(4) {
            out.push(CandidateSummary {
                piece: piece.upper().to_string(),
                x: c.x,
                r: c.r,
                y: c.y,
                score: (c.score * 100.0).round() / 100.0,
                score1: (c.score1 * 100.0).round() / 100.0,
                cleared: c.lines_cleared,
                tspin_lv: c.tspin_lv,
                holes: c.holes,
                is_tuck: c.tuck.is_some(),
                used_hold: is_hold_eval,
            });
        }
    }

    if all[0].tuck.is_some()
        && let Some(idx) = all
            .iter()
            .position(|c| c.tuck.is_none() && c.tspin.is_none())
        && all[0].score - all[idx].score < 6.0
    {
        return Some(all.swap_remove(idx));
    }

    let in_strict_opener = strat.strict_opener() && (0..15).contains(&pieces_placed);
    if !is_human || all[0].tspin_lv > 0 || in_strict_opener {
        return Some(all.swap_remove(0));
    }

    let best_score = all[0].score;
    let best_holes = all[0].holes;
    let danger = stack_height >= 10.max(visible_h - 6);
    let allow_slip = !danger && rng.next_f64() < style_cfg.slip_chance;
    let gap = if danger {
        style_cfg.max_gap * 0.45
    } else if allow_slip {
        style_cfg.slip_gap
    } else {
        style_cfg.max_gap
    };

    let mut pool: Vec<usize> = Vec::with_capacity(5);
    for (i, c) in all.iter().enumerate() {
        if pool.len() >= 5 || best_score - c.score > gap {
            break;
        }
        if !allow_slip && c.holes > best_holes {
            continue;
        }
        if c.tuck.is_some() && i != 0 {
            continue;
        }
        pool.push(i);
    }
    if pool.len() <= 1 {
        return Some(all.swap_remove(0));
    }

    let temp = if danger {
        1.2_f64.max(style_cfg.temp * 0.55)
    } else {
        style_cfg.temp
    };
    let mut total = 0.0;
    let mut weights = Vec::with_capacity(pool.len());
    for &idx in &pool {
        let step_pen = f64::from(all[idx].steps) * 0.35;
        let w = ((all[idx].score - best_score - step_pen) / temp).exp();
        weights.push(w);
        total += w;
    }
    let mut roll = rng.next_f64() * total;
    for (k, &idx) in pool.iter().enumerate() {
        roll -= weights[k];
        if roll <= 0.0 {
            return Some(all.swap_remove(idx));
        }
    }
    Some(all.swap_remove(0))
}
