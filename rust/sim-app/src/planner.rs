#![forbid(unsafe_code)]

use crate::rules::{JLSTZ_CW_KICKS, Piece};

pub const MAX_ROWS: usize = 40;
pub const BOARD_W: usize = 10;

const WT: [f64; 6] = [
    -4.500158825082766,
    3.4181268101392694,
    -3.2178882868487753,
    -9.348695305445199,
    -7.899265427351652,
    -3.3855972247263626,
];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum StrategyKind {
    Clean,
    Tetris,
    TSpin,
    Tst,
    Hybrid,
}

impl StrategyKind {
    pub fn parse(s: &str) -> Self {
        match s {
            "tetris" => Self::Tetris,
            "tspin" => Self::TSpin,
            "tst" => Self::Tst,
            "hybrid" => Self::Hybrid,
            _ => Self::Clean,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Clean => "clean",
            Self::Tetris => "tetris",
            Self::TSpin => "tspin",
            Self::Tst => "tst",
            Self::Hybrid => "hybrid",
        }
    }

    pub fn allow_tspin(self) -> bool {
        matches!(self, Self::TSpin | Self::Tst | Self::Hybrid)
    }

    pub fn strict_opener(self) -> bool {
        matches!(self, Self::Tst)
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
                move_first_chance: 0.38,
                overshoot_chance: 0.08,
                use180_chance: 0.35,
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
                move_first_chance: 0.35,
                overshoot_chance: 0.05,
                use180_chance: 0.55,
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
                move_first_chance: 0.28,
                overshoot_chance: 0.01,
                use180_chance: 0.85,
                hold_margin_min: 22.0,
                hold_margin_max: 34.0,
            },
            "master" => Self {
                beam: 8,
                think_min: 0.75,
                think_max: 1.35,
                pause_chance: 0.01,
                pause_min: 25.0,
                pause_max: 75.0,
                pre_drop_min: 0.18,
                pre_drop_max: 0.48,
                arr_factor: 0.32,
                temp: 1.4,
                max_gap: 1.8,
                slip_chance: 0.002,
                slip_gap: 3.5,
                move_first_chance: 0.22,
                overshoot_chance: 0.003,
                use180_chance: 0.95,
                hold_margin_min: 18.0,
                hold_margin_max: 28.0,
            },
            _ => Self {
                // balanced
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
                move_first_chance: 0.32,
                overshoot_chance: 0.03,
                use180_chance: 0.7,
                hold_margin_min: 24.0,
                hold_margin_max: 42.0,
            },
        }
    }
}

#[derive(Clone, Copy)]
pub struct BitBoard {
    pub rows: [u16; MAX_ROWS],
    pub h: usize,
    pub w: usize,
}

impl BitBoard {
    pub fn from_bytes(board: &[[u8; BOARD_W]; MAX_ROWS]) -> Self {
        let mut rows = [0u16; MAX_ROWS];
        for (r, row) in board.iter().enumerate() {
            let mut m = 0u16;
            for (c, &v) in row.iter().enumerate() {
                if v != 0 {
                    m |= 1u16 << c;
                }
            }
            rows[r] = m;
        }
        Self {
            rows,
            h: MAX_ROWS,
            w: BOARD_W,
        }
    }

    #[inline]
    pub fn get(&self, r: usize, c: usize) -> bool {
        (self.rows[r] >> c) & 1 != 0
    }

    #[inline]
    fn set(&mut self, r: usize, c: usize) {
        self.rows[r] |= 1u16 << c;
    }

    pub fn fits(&self, cells: &[(i32, i32); 4], x: i32, y: i32) -> bool {
        let (h, w) = (self.h as i32, self.w as i32);
        cells.iter().all(|&(cx, cy)| {
            let (c, r) = (x + cx, y + cy);
            c >= 0 && c < w && r >= 0 && r < h && !self.get(r as usize, c as usize)
        })
    }

    pub fn metrics(&self) -> (i32, i32) {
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

    let full_mask = (1u16 << w) - 1;
    let (mut full_rows, mut full_len, mut dst) = ([0usize; 4], 0usize, h);
    let mut a = BitBoard {
        rows: [0u16; MAX_ROWS],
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

pub struct SearchCfg<'a> {
    pub preferred_r: usize,
    pub strat: StrategyKind,
    pub allow_tucks: bool,
    pub allow_tspin: bool,
    pub b2b: i32,
    pub pieces_placed: i32,
    pub hold_upper: &'a str,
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
                b2b: cfg.b2b,
                piece_upper,
                pieces_placed: cfg.pieces_placed,
                hold_upper: cfg.hold_upper,
                prev_holes: prev_m.1,
                prev_stack_h: prev_m.0,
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

#[allow(clippy::too_many_arguments)]
pub fn choose_placement(
    board: &BitBoard,
    piece: Piece,
    preferred_r: usize,
    next_type: Option<Piece>,
    hold_type: Option<Piece>,
    next_next_type: Option<Piece>,
    strat: StrategyKind,
    use_lookahead: bool,
    allow_tucks: bool,
    allow_tspin: bool,
    is_human: bool,
    style_cfg: &HumanStyleCfg,
    stack_height: i32,
    visible_h: i32,
    b2b: i32,
    pieces_placed: i32,
    is_hold_eval: bool,
    rng: &mut crate::rules::Rng,
) -> Option<PlacementCandidate> {
    let base_hold = hold_type.map_or("", Piece::upper);
    let cfg = SearchCfg {
        preferred_r,
        strat,
        allow_tucks,
        allow_tspin,
        b2b,
        pieces_placed,
        hold_upper: base_hold,
    };
    let mut all = find_placements_inner(board, piece, &cfg);
    if all.is_empty() {
        return None;
    }

    all.sort_by(|a, b| {
        b.score1
            .partial_cmp(&a.score1)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    if use_lookahead && let Some(next_piece) = next_type {
        let next_upper = next_piece.upper();
        let (mut alt_next, mut alt_hold, mut alt_pen, mut alt_cap) =
            (None, base_hold, 0.0, usize::MAX);
        if let Some(hp) = hold_type
            && hp != next_piece
        {
            alt_next = Some(hp);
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
            alt_hold = next_upper;
            alt_pen = 8.5;
            alt_cap = 3;
        }

        let base_beam = if is_human { style_cfg.beam } else { 8 };
        let has_imminent_t = strat.allow_tspin() && (base_hold == "T" || next_upper == "T");
        let beam = if has_imminent_t || hold_type.is_some() {
            base_beam + 2
        } else {
            base_beam
        };
        let limit = beam.min(all.len());

        for (i, c1) in all.iter_mut().take(limit).enumerate() {
            let lc = c1.lines_cleared;
            let next_b2b = if lc > 0 {
                if lc == 4 || c1.tspin_lv > 0 {
                    b2b + 1
                } else {
                    0
                }
            } else {
                b2b
            };
            let mut best_2ply = best_1ply_score(
                &c1.next_board,
                next_piece,
                strat,
                allow_tspin,
                next_b2b,
                pieces_placed,
                base_hold,
            );
            if let Some(ap) = alt_next
                && i < alt_cap
            {
                let ab = best_1ply_score(
                    &c1.next_board,
                    ap,
                    strat,
                    allow_tspin,
                    next_b2b,
                    pieces_placed,
                    alt_hold,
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

#[allow(clippy::too_many_arguments)]
pub fn hold_margin_adjust(
    strat: StrategyKind,
    piece_upper: &str,
    hold_upper: &str,
    best_tspin_lv: i32,
    alt_tspin_lv: i32,
    alt_lines_cleared: i32,
    pieces_placed: i32,
    stack_height: i32,
    holes: i32,
) -> f64 {
    match strat {
        StrategyKind::Clean => 0.0,
        StrategyKind::Tetris => {
            if hold_upper == "I" && alt_lines_cleared == 4 {
                -14.0
            } else if hold_upper == "I" {
                22.0
            } else {
                0.0
            }
        }
        StrategyKind::TSpin => {
            if best_tspin_lv > 0 {
                40.0
            } else if hold_upper == "T" && alt_tspin_lv == 2 && alt_lines_cleared >= 2 {
                -18.0
            } else if hold_upper == "T" {
                30.0
            } else if piece_upper == "T" {
                if hold_upper.is_empty() { -30.0 } else { -20.0 }
            } else if hold_upper == "I" && alt_lines_cleared == 4 {
                -12.0
            } else if hold_upper == "I" {
                10.0
            } else {
                0.0
            }
        }
        StrategyKind::Tst => {
            if best_tspin_lv > 0 {
                45.0
            } else if hold_upper == "T" && alt_tspin_lv == 2 && alt_lines_cleared == 3 {
                -30.0
            } else if hold_upper == "T"
                && alt_tspin_lv == 2
                && alt_lines_cleared == 2
                && pieces_placed >= 14
            {
                -14.0
            } else if (0..12).contains(&pieces_placed)
                && piece_upper == "T"
                && hold_upper.is_empty()
            {
                -55.0
            } else if hold_upper == "T" {
                34.0
            } else if piece_upper == "T" {
                if hold_upper.is_empty() { -34.0 } else { -22.0 }
            } else if hold_upper == "I" && alt_lines_cleared == 4 {
                -10.0
            } else if hold_upper == "I" {
                10.0
            } else {
                0.0
            }
        }
        StrategyKind::Hybrid => {
            if best_tspin_lv > 0 {
                42.0
            } else if hold_upper == "T" && alt_tspin_lv == 2 && alt_lines_cleared >= 2 {
                -18.0
            } else if hold_upper == "I" && alt_lines_cleared == 4 {
                -12.0
            } else if holes >= 3 || stack_height >= 11 {
                if hold_upper == "T" { 12.0 } else { 0.0 }
            } else if hold_upper == "T" {
                28.0
            } else if piece_upper == "T" {
                if hold_upper.is_empty() { -28.0 } else { -18.0 }
            } else if hold_upper == "I" {
                18.0
            } else {
                0.0
            }
        }
    }
}
