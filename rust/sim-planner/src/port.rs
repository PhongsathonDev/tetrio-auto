//! The Rust port of `sim_planner/` (`bot.js` placement search + `strategies.js` scoring).

#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Map, Value};
use std::collections::HashMap;

const MAX_ROWS: usize = 44;
const WT: [f64; 6] = [
    -4.500158825082766,
    3.4181268101392694,
    -3.2178882868487753,
    -9.348695305445199,
    -7.899265427351652,
    -3.3855972247263626,
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum Piece {
    I = 0,
    O = 1,
    T = 2,
    L = 3,
    J = 4,
    S = 5,
    Z = 6,
}

// Flat (dx, dy) offsets for 7 pieces * 4 rots * 4 cells = 112 pairs (224 i32s).
#[rustfmt::skip]
const PIECE_DATA: [i32; 224] = [
    -1,0, 0,0, 1,0, 2,0,   1,-1, 1,0, 1,1, 1,2,   -1,1, 0,1, 1,1, 2,1,   0,-1, 0,0, 0,1, 0,2,
     0,0, 1,0, 0,1, 1,1,   0,0,  1,0, 0,1, 1,1,    0,0, 1,0, 0,1, 1,1,   0,0,  1,0, 0,1, 1,1,
     0,-1,-1,0, 0,0, 1,0,  1,0,  0,-1,0,0, 0,1,    0,1, 1,0, 0,0,-1,0,  -1,0,  0,1, 0,0, 0,-1,
     1,-1,-1,0, 0,0, 1,0,  0,-1, 0,0, 0,1, 1,1,   -1,0, 0,0, 1,0,-1,1,  -1,-1, 0,-1,0,0, 0,1,
    -1,-1,-1,0, 0,0, 1,0,  0,-1, 1,-1,0,0, 0,1,   -1,0, 0,0, 1,0, 1,1,   0,-1, 0,0, 0,1,-1,1,
     0,-1, 1,-1,-1,0,0,0,  0,-1, 0,0, 1,0, 1,1,    0,0, 1,0,-1,1, 0,1,  -1,-1,-1,0, 0,0, 0,1,
    -1,-1, 0,-1,0,0, 1,0,  1,-1, 0,0, 1,0, 0,1,   -1,0, 0,0, 0,1, 1,1,   0,-1,-1,0, 0,0,-1,1,
];

const SRS_CW_KICKS: [[(i32, i32); 5]; 4] = [
    [(0, 0), (-1, 0), (-1, -1), (0, 2), (-1, 2)],
    [(0, 0), (1, 0), (1, 1), (0, -2), (1, -2)],
    [(0, 0), (1, 0), (1, -1), (0, 2), (1, 2)],
    [(0, 0), (-1, 0), (-1, 1), (0, -2), (-1, -2)],
];

impl Piece {
    fn from_opt(s: &str) -> Option<Self> {
        match s.to_ascii_lowercase().as_str() {
            "i" => Some(Self::I),
            "o" => Some(Self::O),
            "t" => Some(Self::T),
            "l" => Some(Self::L),
            "j" => Some(Self::J),
            "s" => Some(Self::S),
            "z" => Some(Self::Z),
            _ => None,
        }
    }
    fn upper(self) -> &'static str {
        ["I", "O", "T", "L", "J", "S", "Z"][self as usize]
    }
    fn cells(self, r: usize) -> [(i32, i32); 4] {
        let b = (self as usize * 4 + r % 4) * 8;
        [
            (PIECE_DATA[b], PIECE_DATA[b + 1]),
            (PIECE_DATA[b + 2], PIECE_DATA[b + 3]),
            (PIECE_DATA[b + 4], PIECE_DATA[b + 5]),
            (PIECE_DATA[b + 6], PIECE_DATA[b + 7]),
        ]
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum StrategyKind {
    Clean,
    Tetris,
    TSpin,
    Tst,
    Hybrid,
}

impl StrategyKind {
    fn parse(s: &str) -> Self {
        match s {
            "tetris" => Self::Tetris,
            "tspin" => Self::TSpin,
            "tst" => Self::Tst,
            "hybrid" => Self::Hybrid,
            _ => Self::Clean,
        }
    }
    fn allow_tspin(self) -> bool {
        matches!(self, Self::TSpin | Self::Tst | Self::Hybrid)
    }
    fn is_well_col(self, c: usize, w: usize) -> bool {
        matches!(self, Self::Tetris | Self::Hybrid) && c == w - 1
    }
    fn scales(self) -> (f64, f64) {
        match self {
            Self::Clean => (1.15, 1.0),
            Self::Tetris => (1.0, 1.0),
            Self::TSpin => (0.9, 0.8),
            Self::Tst => (0.82, 0.72),
            Self::Hybrid => (0.94, 0.85),
        }
    }
}

#[derive(Clone, Copy)]
struct BitBoard {
    rows: [u32; MAX_ROWS],
    h: usize,
    w: usize,
}

fn cell_solid(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        Value::Object(o) if o.len() == 1 => {
            if o.get("$undefined") == Some(&Value::Bool(true)) {
                return false;
            }
            o.get("$num").and_then(Value::as_str) != Some("-0")
        }
        _ => true,
    }
}

impl BitBoard {
    fn from_vec(board: &[Vec<Value>]) -> Option<Self> {
        let (h, w) = (board.len(), board.first()?.len());
        if !(4..=MAX_ROWS).contains(&h) || !(4..=16).contains(&w) {
            return None;
        }
        let mut rows = [0u32; MAX_ROWS];
        for (r, row) in board.iter().enumerate() {
            if row.len() != w {
                return None;
            }
            let mut mask = 0u32;
            for (c, v) in row.iter().enumerate() {
                if cell_solid(v) {
                    mask |= 1u32 << c;
                }
            }
            rows[r] = mask;
        }
        Some(Self { rows, h, w })
    }
    #[inline]
    fn get(&self, r: usize, c: usize) -> bool {
        (self.rows[r] >> c) & 1 != 0
    }
    #[inline]
    fn set(&mut self, r: usize, c: usize) {
        self.rows[r] |= 1u32 << c;
    }
    fn fits(&self, cells: &[(i32, i32); 4], x: i32, y: i32) -> bool {
        let (h, w) = (self.h as i32, self.w as i32);
        cells.iter().all(|&(cx, cy)| {
            let (c, r) = (x + cx, y + cy);
            c >= 0 && c < w && r >= 0 && r < h && !self.get(r as usize, c as usize)
        })
    }
    fn metrics(&self) -> (i32, i32) {
        let (mut max_h, mut holes) = (0i32, 0i32);
        for c in 0..self.w {
            let mut seen = false;
            for r in 0..self.h {
                if self.get(r, c) {
                    if !seen {
                        seen = true;
                        max_h = max_h.max((self.h - r) as i32);
                    }
                } else if seen {
                    holes += 1;
                }
            }
        }
        (max_h, holes)
    }
}

fn opt_int(obj: Option<&Map<String, Value>>, key: &str, fallback: i32) -> i32 {
    obj.and_then(|m| m.get(key))
        .and_then(js::as_number)
        .filter(|n| n.is_finite())
        .map_or(fallback, |n| n.trunc() as i32)
}
fn opt_str<'a>(obj: Option<&'a Map<String, Value>>, key: &str) -> &'a str {
    obj.and_then(|m| m.get(key))
        .and_then(Value::as_str)
        .unwrap_or("")
}
fn opt_bool(obj: Option<&Map<String, Value>>, key: &str) -> bool {
    match obj.and_then(|m| m.get(key)) {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => true,
        _ => false,
    }
}

fn score_tsd_targets(board: &BitBoard, holes: i32, max_base_holes: i32) -> (f64, i32, bool) {
    let (w, h) = (board.w, board.h);
    let (mut adj, mut slots, mut bases, mut well_edge) = (0.0, 0, 0, false);
    for r in 2..h.saturating_sub(1) {
        for c in 1..w.saturating_sub(1) {
            if board.get(r, c)
                || board.get(r, c - 1)
                || board.get(r, c + 1)
                || board.get(r + 1, c)
                || !board.get(r + 1, c - 1)
                || !board.get(r + 1, c + 1)
                || (r + 2 < h && !board.get(r + 2, c))
                || board.get(r - 1, c)
            {
                continue;
            }
            let (lr, rr) = (board.get(r - 1, c - 1), board.get(r - 1, c + 1));
            if lr != rr {
                let oc = if lr { c + 1 } else { c - 1 };
                if (0..r).all(|ur| !board.get(ur, c) && !board.get(ur, oc)) {
                    slots += 1;
                    well_edge |= c >= w - 3;
                    adj += 52.0 + board.rows[r + 1].count_ones() as f64;
                    if slots >= 2 {
                        break;
                    }
                }
            } else if !lr
                && !rr
                && holes <= max_base_holes
                && bases == 0
                && (0..r)
                    .all(|ur| !board.get(ur, c - 1) && !board.get(ur, c) && !board.get(ur, c + 1))
            {
                bases += 1;
                adj += 18.0;
            }
        }
        if slots >= 2 {
            break;
        }
    }
    (adj, slots, well_edge)
}

fn score_tst_targets(board: &BitBoard) -> f64 {
    let (w, h) = (board.w as i32, board.h as i32);
    let mut best = 0.0f64;
    let solid =
        |c: i32, r: i32| c < 0 || c >= w || r >= h || (r >= 0 && board.get(r as usize, c as usize));
    let empty =
        |c: i32, r: i32| c >= 0 && c < w && r >= 0 && r < h && !board.get(r as usize, c as usize);
    let sky =
        |c: i32, mr: i32| c >= 0 && c < w && (0..=mr).all(|ur| !board.get(ur as usize, c as usize));
    let min_r = board
        .rows
        .iter()
        .enumerate()
        .take(board.h)
        .find(|(_, row)| **row != 0)
        .map_or(h - 1, |(r, _)| r as i32);

    for ty in 4.max(min_r - 1)..(h - 1) {
        for tx in 1..(w - 1) {
            if !empty(tx, ty - 1)
                || !empty(tx, ty)
                || !empty(tx, ty + 1)
                || !solid(tx, ty + 2)
                || !empty(tx, ty - 2)
            {
                continue;
            }
            for dir in [1i32, -1i32] {
                let (outer, snout, s1, s2, s3) =
                    (tx - dir, tx + dir, tx + 2 * dir, tx + 3 * dir, tx + 4 * dir);
                if snout < 0
                    || snout >= w
                    || outer < 0
                    || outer >= w
                    || !empty(snout, ty)
                    || !solid(snout, ty + 1)
                    || !empty(snout, ty - 2)
                    || !solid(outer, ty - 1)
                    || !solid(outer, ty)
                    || !solid(outer, ty + 1)
                {
                    continue;
                }
                let (corner, tooth) = (solid(snout, ty - 1), solid(tx, ty - 3));
                let sl1 = s1 >= 0
                    && s1 < w
                    && s2 >= 0
                    && s2 < w
                    && empty(s1, ty - 2)
                    && empty(s2, ty - 2)
                    && empty(snout, ty - 3)
                    && empty(s1, ty - 3)
                    && sky(snout, ty - 3)
                    && sky(s1, ty - 3)
                    && sky(s2, ty - 2)
                    && (solid(s1, ty - 1) || solid(s2, ty - 1) || corner);
                let sl2 = !sl1
                    && s2 >= 0
                    && s2 < w
                    && s3 >= 0
                    && s3 < w
                    && empty(s1, ty - 2)
                    && empty(s2, ty - 2)
                    && empty(s3, ty - 2)
                    && empty(s1, ty - 3)
                    && empty(s2, ty - 3)
                    && sky(s1, ty - 3)
                    && sky(s2, ty - 3)
                    && sky(s3, ty - 2)
                    && (solid(s1, ty - 1) || solid(s2, ty - 1) || solid(s3, ty - 1));
                let can_slide = sl1 || sl2;
                let u = ty as usize;
                let rf = (board.rows[u - 1].count_ones()
                    + board.rows[u].count_ones()
                    + board.rows[u + 1].count_ones()) as f64;
                let sc = if corner && tooth && can_slide {
                    148.0 + rf * 2.2
                } else if corner && can_slide && sky(tx, ty - 3) {
                    84.0 + rf * 1.1
                } else if tooth && empty(snout, ty - 1) && can_slide {
                    62.0 + rf * 0.8
                } else if corner && empty(tx, ty - 3) && empty(s1, ty - 2) {
                    36.0 + rf * 0.5
                } else {
                    0.0
                };
                best = best.max(sc);
            }
        }
    }
    best
}

// Packed (col, row_from_bottom, weight_x2) triples; all opener weights are exact 0.5 multiples.
const DT_FILL: &[i32] = &[
    0, 0, 9, 1, 0, 9, 3, 0, 9, 4, 0, 8, 5, 0, 8, 6, 0, 7, 7, 0, 7, 8, 0, 6, 9, 0, 6, 0, 1, 9, 1, 1,
    9, 4, 1, 7, 5, 1, 7, 6, 1, 6, 7, 1, 6, 8, 1, 6, 9, 1, 6, 1, 2, 13, 3, 2, 16, 4, 2, 7, 5, 2, 6,
    7, 2, 5, 8, 2, 5, 1, 3, 13, 1, 4, 13, 2, 4, 24,
];
const DT_EMPTY: &[i32] = &[
    2, 0, 32, 2, 1, 32, 3, 1, 28, 2, 2, 32, 2, 3, 30, 3, 3, 28, 4, 3, 24, 5, 3, 20, 3, 4, 20, 4, 4,
    18,
];
const CS_FILL: &[i32] = &[
    0, 0, 8, 1, 0, 12, 3, 0, 12, 4, 0, 7, 5, 0, 7, 6, 0, 6, 7, 0, 6, 8, 0, 6, 9, 0, 6, 0, 1, 8, 1,
    1, 13, 3, 1, 12, 4, 1, 7, 5, 1, 6, 6, 1, 6, 7, 1, 6, 1, 2, 13, 4, 2, 7, 5, 2, 6, 1, 3, 13, 3,
    3, 17, 2, 5, 24,
];
const CS_EMPTY: &[i32] = &[
    2, 0, 30, 2, 1, 32, 2, 2, 32, 3, 2, 28, 2, 3, 30, 1, 4, 16, 2, 4, 30, 3, 4, 26, 4, 4, 22, 5, 4,
    18, 3, 5, 20, 4, 5, 16,
];

fn score_opener_blueprints(board: &BitBoard) -> f64 {
    let (w, h) = (board.w as i32, board.h as i32);
    let eval_bp = |fill: &[i32], empty: &[i32], mirror: bool| -> f64 {
        let mut s = 0.0;
        for &[c, rb, wt2] in fill.as_chunks::<3>().0 {
            let (r, cc) = (h - 1 - rb, if mirror { w - 1 - c } else { c });
            if r >= 0 && cc >= 0 && cc < w && board.get(r as usize, cc as usize) {
                s += wt2 as f64 * 0.5;
            }
        }
        for &[c, rb, pen2] in empty.as_chunks::<3>().0 {
            let (r, cc) = (h - 1 - rb, if mirror { w - 1 - c } else { c });
            if r >= 0 && cc >= 0 && cc < w && board.get(r as usize, cc as usize) {
                s -= pen2 as f64 * 0.5;
            }
        }
        s
    };
    [
        eval_bp(DT_FILL, DT_EMPTY, false),
        eval_bp(DT_FILL, DT_EMPTY, true),
        eval_bp(CS_FILL, CS_EMPTY, false),
        eval_bp(CS_FILL, CS_EMPTY, true),
    ]
    .into_iter()
    .fold(f64::NEG_INFINITY, f64::max)
}

// [tsd, tst, tss, mini, quad, qb2b, b2b_tsd, b2b_tss, pen, max_h]
fn score_clear(tspin: i32, lc: i32, b2b: i32, holes: i32, mh: i32, p: &[f64; 10]) -> f64 {
    let b = if b2b > 0 { 1.0 } else { 0.0 };
    if tspin == 2 && lc >= 2 {
        (if lc == 3 { p[1] } else { p[0] }) + b * p[6]
    } else if tspin == 2 && lc == 1 {
        p[2] + b * p[7]
    } else if tspin == 1 && lc >= 1 {
        p[3]
    } else if lc == 4 {
        p[4] + b * p[5]
    } else if lc > 0 && holes == 0 && mh < p[9] as i32 {
        p[8]
    } else {
        0.0
    }
}

struct EvalCtx<'a> {
    strat: StrategyKind,
    tspin: i32,
    b2b: i32,
    piece_upper: &'a str,
    pieces_placed: i32,
    hold_upper: &'a str,
    prev_holes: i32,
    prev_stack_h: i32,
}
struct EvalResult {
    score: f64,
    holes: i32,
    lines_cleared: i32,
    tspin: i32,
    next_board: BitBoard,
}

fn eval_board_inner(
    board: &BitBoard,
    cells: &[(i32, i32); 4],
    x: i32,
    y: i32,
    ctx: &EvalCtx<'_>,
) -> EvalResult {
    let (h, w) = (board.h, board.w);
    let mut b = *board;
    let (mut max_row, mut placed_mask) = (-1i32, 0u32);
    for &(cx, cy) in cells {
        let (ax, r) = (x + cx, y + cy);
        b.set(r as usize, ax as usize);
        max_row = max_row.max(r);
        if (0..31).contains(&ax) {
            placed_mask |= 1u32 << ax;
        }
    }

    let full_mask = (1u32 << w) - 1;
    let (mut full_rows, mut full_len, mut dst) = ([0usize; 4], 0usize, h);
    let mut a = BitBoard {
        rows: [0u32; MAX_ROWS],
        h,
        w,
    };
    for r in (0..h).rev() {
        if b.rows[r] == full_mask {
            if full_len < 4 {
                full_rows[full_len] = r;
                full_len += 1;
            }
        } else {
            dst -= 1;
            a.rows[dst] = b.rows[r];
        }
    }
    let eroded = if full_len > 0 {
        cells
            .iter()
            .filter(|&&(_, cy)| full_rows[..full_len].contains(&((y + cy) as usize)))
            .count() as i32
    } else {
        0
    };

    let mut row_trans = 0i32;
    for r in 0..h {
        let mut prev = true;
        for c in 0..w {
            let cur = a.get(r, c);
            if cur != prev {
                row_trans += 1;
            }
            prev = cur;
        }
        if !prev {
            row_trans += 1;
        }
    }

    let (mut col_trans, mut holes, mut covered_blocks, mut max_h) = (0, 0, 0, 0);
    let mut col_heights = [0i32; 16];
    for (c, slot) in col_heights.iter_mut().enumerate().take(w) {
        let (mut prev, mut above, mut choles, mut ch) = (false, 0, 0, 0);
        for r in 0..h {
            let cur = a.get(r, c);
            if cur != prev {
                col_trans += 1;
            }
            prev = cur;
            if cur {
                if above == 0 {
                    ch = (h - r) as i32;
                }
                above += 1;
            } else if above > 0 {
                choles += 1;
            }
        }
        if !prev {
            col_trans += 1;
        }
        *slot = ch;
        max_h = max_h.max(ch);
        holes += choles;
        if choles > 0 {
            covered_blocks += above;
        }
    }

    let mut wells = 0i32;
    for c in 0..w {
        if ctx.strat.is_well_col(c, w) {
            continue;
        }
        let mut depth = 0i32;
        for r in 0..h {
            if !a.get(r, c) && (c == 0 || a.get(r, c - 1)) && (c == w - 1 || a.get(r, c + 1)) {
                depth += 1;
                wells += depth;
            } else {
                depth = 0;
            }
        }
    }

    let (sh, sw) = ctx.strat.scales();
    let mut score = WT[0] * (h as i32 - max_row) as f64
        + WT[1] * f64::from(eroded)
        + WT[2] * f64::from(row_trans)
        + WT[3] * f64::from(col_trans)
        + WT[4] * sh * f64::from(holes)
        + WT[5] * sw * f64::from(wells);

    let lc = full_len as i32;
    let placed_in_col = |col: usize| (placed_mask & (1u32 << col)) != 0;
    score += match ctx.strat {
        StrategyKind::Clean => {
            if covered_blocks == 0 {
                0.0
            } else {
                f64::from(lc) * 12.0 - f64::from(covered_blocks) * 2.2
            }
        }
        StrategyKind::Tetris => {
            let wc = w - 1;
            if lc == 4 {
                48.0
            } else {
                let mut adj = if lc > 0 && holes == 0 { -4.0 } else { 0.0 };
                if placed_in_col(wc) {
                    adj -= if holes == 0 { 22.0 } else { 8.0 };
                }
                if (0..h).all(|r| !a.get(r, wc)) {
                    adj += 7.0;
                }
                adj
            }
        }
        StrategyKind::TSpin => {
            let p = [85.0, 105.0, 45.0, 20.0, 42.0, 10.0, 15.0, 8.0, -7.0, 13.0];
            score_clear(ctx.tspin, lc, ctx.b2b, holes, max_h, &p)
                + score_tsd_targets(&a, holes, 0).0
        }
        StrategyKind::Tst => {
            let emergency = max_h >= 15 || (holes >= 9 && covered_blocks >= 18);
            let tst_sc = if max_h >= 15 {
                0.0
            } else {
                score_tst_targets(&a)
            };
            let pp = ctx.pieces_placed;
            let p = [
                if tst_sc >= 70.0 && (0..16).contains(&pp) {
                    78.0
                } else {
                    106.0
                },
                210.0,
                if (0..18).contains(&pp) { 16.0 } else { 38.0 },
                14.0,
                48.0,
                12.0,
                if lc == 3 { 28.0 } else { 18.0 },
                8.0,
                -10.0,
                13.0,
            ];
            let mut adj = score_clear(ctx.tspin, lc, ctx.b2b, holes, max_h, &p);
            if ctx.piece_upper == "T" && ctx.tspin == 0 && (0..12).contains(&pp) {
                adj -= 28.0;
            }
            if emergency && tst_sc < 90.0 {
                adj += f64::from(lc) * 14.0 - f64::from(covered_blocks) * 2.1;
            } else {
                let tsd_adj = score_tsd_targets(&a, holes, 0).0;
                adj += tst_sc + tsd_adj * if tst_sc >= 60.0 { 0.45 } else { 0.72 };
                if (0..14).contains(&pp) && max_h <= 11 && holes <= 6 {
                    adj += score_opener_blueprints(&a)
                        * 0.85
                        * 0.3_f64.max(1.0 - f64::from(pp) / 15.0);
                }
            }
            adj
        }
        StrategyKind::Hybrid => {
            let ch = if ctx.prev_holes >= 0 {
                ctx.prev_holes
            } else {
                holes
            };
            let ch_h = if ctx.prev_stack_h >= 0 {
                ctx.prev_stack_h
            } else {
                max_h
            };
            let wc = w - 1;
            let (tsd_adj, slots, well_edge) = if max_h >= 16 {
                (0.0, 0, false)
            } else {
                score_tsd_targets(&a, holes, 1)
            };
            if !(slots > 0 && holes <= 2 && ch_h < 11) && (ch >= 2 || ch_h >= 11) {
                let p = [94.0, 115.0, 48.0, 22.0, 58.0, 14.0, 15.0, 8.0, 0.0, 0.0];
                let mut adj = score_clear(ctx.tspin, lc, ctx.b2b, holes, max_h, &p)
                    + f64::from(lc) * if ch_h >= 13 { 22.0 } else { 14.0 };
                if ctx.prev_holes >= 0 {
                    if holes < ch {
                        adj += f64::from(ch - holes) * 20.0;
                    } else if holes > ch && slots == 0 {
                        adj -= f64::from(holes - ch) * 18.0;
                    }
                }
                if covered_blocks > 0 {
                    adj -= f64::from(covered_blocks) * 1.45;
                }
                if ch_h < 13 && slots > 0 && holes <= ch + 1 {
                    adj += tsd_adj * 0.65;
                }
                adj
            } else {
                let p = [110.0, 132.0, 38.0, 18.0, 72.0, 16.0, 18.0, 8.0, -12.0, 11.0];
                let mut adj = score_clear(ctx.tspin, lc, ctx.b2b, holes, max_h, &p);
                if col_heights[wc] == 0 {
                    adj += 12.0;
                }
                if placed_in_col(wc) && slots == 0 && lc < 4 && ctx.tspin == 0 {
                    adj -= if holes == 0 { 18.0 } else { 10.0 };
                }
                adj += tsd_adj;
                if slots > 0 && holes <= 2 {
                    if well_edge {
                        adj += 12.0;
                    }
                    if ctx.hold_upper == "T" {
                        adj += 20.0;
                    }
                }
                adj
            }
        }
    };
    EvalResult {
        score,
        holes,
        lines_cleared: lc,
        tspin: ctx.tspin,
        next_board: a,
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

#[derive(Clone)]
struct Candidate {
    r: usize,
    x: i32,
    y: i32,
    steps: i32,
    lv: i32,
    holes: i32,
    lc: i32,
    score1: f64,
    score: f64,
    flags: u8, // bit0: tuck, bit1: ts, bit2: hold_la, bit3: nz
    next_board: BitBoard,
}

const F_TUCK: u8 = 1;
const F_TS: u8 = 2;
const F_HOLD_LA: u8 = 4;
const F_NZ: u8 = 8;

fn cell_key(x: i32, y: i32, cells: &[(i32, i32); 4], lv: i32) -> String {
    let mut s = cells.map(|(cx, cy)| format!("{},{}", x + cx, y + cy));
    s.sort();
    if lv != 0 {
        format!("{}|ts{}", s.join(";"), lv)
    } else {
        s.join(";")
    }
}

struct SearchCfg<'a> {
    preferred_r: usize,
    strat: StrategyKind,
    allow_tucks: bool,
    allow_tspin: bool,
    b2b: i32,
    pieces_placed: i32,
    hold_upper: &'a str,
}

fn find_placements_inner(board: &BitBoard, piece: Piece, cfg: &SearchCfg<'_>) -> Vec<Candidate> {
    let (w, prev_m, piece_upper, is_t) = (
        board.w as i32,
        board.metrics(),
        piece.upper(),
        piece == Piece::T,
    );
    let mut list: Vec<Candidate> = Vec::with_capacity(64);
    let mut by_cells: HashMap<String, usize> = HashMap::with_capacity(64);

    let mut rec =
        |r: usize, x: i32, y: i32, cells: &[(i32, i32); 4], flags: u8, lv: i32, slide: bool| {
            let key = cell_key(x, y, cells, lv);
            let d = (r + 4 - cfg.preferred_r) % 4;
            let ts = (flags & F_TS) != 0;
            let steps = if d == 3 { 1 } else { d as i32 }
                + if (flags & (F_TUCK | F_TS)) != 0 {
                    2 + if ts && slide { 2 } else { 0 }
                } else {
                    0
                };
            if let Some(&idx) = by_cells.get(&key) {
                if steps < list[idx].steps {
                    let c = &mut list[idx];
                    c.r = r;
                    c.x = x;
                    c.y = y;
                    c.steps = steps;
                    c.flags = flags;
                    c.lv = lv;
                    c.score = c.score1;
                }
            } else {
                let ctx = EvalCtx {
                    strat: cfg.strat,
                    tspin: lv,
                    b2b: cfg.b2b,
                    piece_upper,
                    pieces_placed: cfg.pieces_placed,
                    hold_upper: cfg.hold_upper,
                    prev_holes: prev_m.1,
                    prev_stack_h: prev_m.0,
                };
                let res = eval_board_inner(board, cells, x, y, &ctx);
                by_cells.insert(key, list.len());
                list.push(Candidate {
                    r,
                    x,
                    y,
                    steps,
                    lv,
                    holes: res.holes,
                    lc: res.lines_cleared,
                    score1: res.score,
                    score: res.score,
                    flags,
                    next_board: res.next_board,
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
        let (min_ox, max_ox, min_oy) = (
            cells.iter().map(|c| c.0).min().unwrap_or(0),
            cells.iter().map(|c| c.0).max().unwrap_or(0),
            cells.iter().map(|c| c.1).min().unwrap_or(0),
        );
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
            rec(
                r,
                x,
                y,
                &cells,
                if min_ox == 0 && x == 0 { F_NZ } else { 0 },
                0,
                false,
            );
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
                        rec(r, tx, ty, &cells, F_TUCK, 0, false);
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
                let Some(p_tc) = prev.t_center else { continue };
                let kicks = if dir == 1 {
                    SRS_CW_KICKS[prev_r]
                } else {
                    SRS_CW_KICKS[target_r].map(|(kx, ky)| (-kx, -ky))
                };
                let mut try_entry = |ex: i32, ey: i32, slide: bool| {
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
                                rec(target_r, tx, ty, &target.cells, F_TS, lv, slide);
                            }
                        }
                        break;
                    }
                };
                for &(sx, dy) in &prev.drop_ys {
                    try_entry(sx, dy, false);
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
                                try_entry(cx, cy, true);
                            }
                        }
                    }
                }
            }
        }
    }
    list
}

fn best_1ply_score(
    board: &BitBoard,
    piece: Piece,
    strat: StrategyKind,
    allow_ts: bool,
    b2b: i32,
    pp: i32,
    hold: &str,
) -> f64 {
    let cfg = SearchCfg {
        preferred_r: 0,
        strat,
        allow_tucks: false,
        allow_tspin: strat.allow_tspin() && piece == Piece::T && allow_ts,
        b2b,
        pieces_placed: if pp >= 0 { pp + 1 } else { -1 },
        hold_upper: hold,
    };
    find_placements_inner(board, piece, &cfg)
        .into_iter()
        .map(|c| c.score1)
        .reduce(f64::max)
        .unwrap_or(-999.0)
}

/// Port of `evalPlacement` (`sim_planner/planner.js:114`).
pub fn eval_placement(
    board: Vec<Vec<Value>>,
    piece_type: String,
    opts: Value,
) -> Result<Option<Value>, String> {
    let Some(bb) = BitBoard::from_vec(&board) else {
        return Ok(None);
    };
    let Some(piece) = Piece::from_opt(&piece_type) else {
        return Ok(None);
    };
    let o = opts.as_object();
    let (rot_idx, ix, iy) = (
        opt_int(o, "rot", 0).rem_euclid(4) as usize,
        opt_int(o, "x", 0),
        opt_int(o, "y", 0),
    );
    let cells = piece.cells(rot_idx);
    let (h, w) = (bb.h as i32, bb.w as i32);
    if cells
        .iter()
        .any(|&(cx, cy)| ix + cx < 0 || ix + cx >= w || iy + cy < 0 || iy + cy >= h)
    {
        return Ok(None);
    }
    let sn = opt_str(o, "strategy");
    let hold_up = opt_str(o, "holdUpper").to_ascii_uppercase();
    let ctx = EvalCtx {
        strat: StrategyKind::parse(if sn.is_empty() { "clean" } else { sn }),
        tspin: opt_int(o, "tspinLv", 0),
        b2b: opt_int(o, "b2b", 0),
        piece_upper: piece.upper(),
        pieces_placed: opt_int(o, "piecesPlaced", -1),
        hold_upper: &hold_up,
        prev_holes: opt_int(o, "prevHoles", -1),
        prev_stack_h: opt_int(o, "prevStackHeight", -1),
    };
    let res = eval_board_inner(&bb, &cells, ix, iy, &ctx);
    let mut out = Map::new();
    out.insert("score".into(), Value::from(res.score));
    out.insert("holes".into(), Value::from(res.holes));
    out.insert("linesCleared".into(), Value::from(res.lines_cleared));
    out.insert("tspin".into(), Value::from(res.tspin));
    Ok(Some(Value::Object(out)))
}

/// Port of `chooseBestPlacement` (`sim_planner/planner.js:163`).
pub fn choose_best_placement(
    board: Vec<Vec<Value>>,
    piece_type: String,
    opts: Value,
) -> Result<Option<Value>, String> {
    let Some(bb) = BitBoard::from_vec(&board) else {
        return Ok(None);
    };
    let Some(piece) = Piece::from_opt(&piece_type) else {
        return Ok(None);
    };
    let o = opts.as_object();
    let pref_r = opt_int(o, "preferredR", 0).rem_euclid(4) as usize;
    let (nt, ht, nnt) = (
        Piece::from_opt(opt_str(o, "nextType")),
        Piece::from_opt(opt_str(o, "holdType")),
        Piece::from_opt(opt_str(o, "nextNextType")),
    );
    let sn = opt_str(o, "strategy");
    let strat = StrategyKind::parse(if sn.is_empty() { "clean" } else { sn });
    let (base_b2b, base_pieces, allow_ts) = (
        opt_int(o, "b2b", 0),
        opt_int(o, "piecesPlaced", -1),
        opt_bool(o, "allowTSpin"),
    );
    let base_hold = ht.map_or("", Piece::upper);

    let cfg = SearchCfg {
        preferred_r: pref_r,
        strat,
        allow_tucks: opt_bool(o, "allowTucks"),
        allow_tspin: allow_ts,
        b2b: base_b2b,
        pieces_placed: base_pieces,
        hold_upper: base_hold,
    };
    let mut all = find_placements_inner(&bb, piece, &cfg);
    if all.is_empty() {
        return Ok(None);
    }
    all.sort_by(|a, b| {
        b.score1
            .partial_cmp(&a.score1)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    if opt_bool(o, "useLookahead")
        && let Some(next_piece) = nt
    {
        let next_upper = next_piece.upper();
        let (mut alt_next, mut alt_hold, mut alt_pen, mut alt_cap) =
            (None, base_hold, 0.0, usize::MAX);
        if let Some(hp) = ht
            && hp != next_piece
        {
            alt_next = Some(hp);
            alt_hold = next_upper;
            alt_pen = if strat.allow_tspin() && hp == Piece::T {
                2.5
            } else {
                5.5
            };
        } else if ht.is_none()
            && let Some(nnp) = nnt
            && nnp != next_piece
        {
            alt_next = Some(nnp);
            alt_hold = next_upper;
            alt_pen = 8.5;
            alt_cap = 3;
        }
        let beam =
            if (strat.allow_tspin() && (base_hold == "T" || next_upper == "T")) || ht.is_some() {
                10
            } else {
                8
            };
        let limit = beam.min(all.len());
        for (i, c1) in all.iter_mut().take(limit).enumerate() {
            let lc = c1.lc;
            let next_b2b = if lc > 0 {
                if lc == 4 || c1.lv > 0 {
                    base_b2b + 1
                } else {
                    0
                }
            } else {
                base_b2b
            };
            let mut best_2ply = best_1ply_score(
                &c1.next_board,
                next_piece,
                strat,
                allow_ts,
                next_b2b,
                base_pieces,
                base_hold,
            );
            if let Some(ap) = alt_next
                && i < alt_cap
            {
                let ab = best_1ply_score(
                    &c1.next_board,
                    ap,
                    strat,
                    allow_ts,
                    next_b2b,
                    base_pieces,
                    alt_hold,
                ) - alt_pen;
                if ab > best_2ply {
                    best_2ply = ab;
                    c1.flags |= F_HOLD_LA;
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

    let c = if (all[0].flags & F_TUCK) != 0
        && let Some(s) = all.iter().find(|c| (c.flags & (F_TUCK | F_TS)) == 0)
        && all[0].score - s.score < 6.0
    {
        s
    } else {
        &all[0]
    };

    let out = Map::from_iter([
        ("r".into(), Value::from(c.r as i32)),
        (
            "x".into(),
            js::number(if (c.flags & F_NZ) != 0 {
                -0.0
            } else {
                f64::from(c.x)
            }),
        ),
        ("y".into(), Value::from(c.y)),
        ("steps".into(), Value::from(c.steps)),
        ("tuck".into(), Value::Bool((c.flags & F_TUCK) != 0)),
        ("tspinLv".into(), Value::from(c.lv)),
        ("holes".into(), Value::from(c.holes)),
        ("linesCleared".into(), Value::from(c.lc)),
        ("score1".into(), Value::from(c.score1)),
        ("score".into(), Value::from(c.score)),
        (
            "holdLookahead".into(),
            Value::Bool((c.flags & F_HOLD_LA) != 0),
        ),
    ]);
    Ok(Some(Value::Object(out)))
}
