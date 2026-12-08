use super::strategies::{StrategyKind, StrategyScoreArgs, strategy_score_adjust};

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

#[derive(Clone, Copy)]
pub struct BitBoard {
    pub rows: [u16; MAX_ROWS],
    pub solid_rows: u64,
    pub h: usize,
    pub w: usize,
}

impl BitBoard {
    pub fn from_bytes(board: &[[u8; BOARD_W]; MAX_ROWS]) -> Self {
        let mut rows = [0u16; MAX_ROWS];
        let mut solid_rows = 0u64;
        for (r, row) in board.iter().enumerate() {
            let mut m = 0u16;
            let mut all_solid = true;
            for (c, &v) in row.iter().enumerate() {
                if v != 0 {
                    m |= 1u16 << c;
                }
                if v != b'#' {
                    all_solid = false;
                }
            }
            rows[r] = m;
            if all_solid {
                solid_rows |= 1u64 << r;
            }
        }
        Self {
            rows,
            solid_rows,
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

pub(super) struct EvalCtx<'a> {
    pub strat: StrategyKind,
    pub tspin: i32,
    pub combo: i32,
    pub b2b: i32,
    pub piece_upper: &'a str,
    pub pieces_placed: i32,
    pub hold_upper: &'a str,
    pub prev_holes: i32,
    pub prev_stack_h: i32,
    pub pending_garbage: i32,
}

pub(super) struct EvalResult {
    pub score: f64,
    pub holes: i32,
    pub lines_cleared: i32,
    pub next_board: BitBoard,
}

pub(super) fn eval_board_inner(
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
        solid_rows: 0,
        h,
        w,
    };
    for r in (0..h).rev() {
        let is_solid = (b.solid_rows >> r) & 1 != 0;
        if !is_solid && b.rows[r] == full_mask {
            if full_len < 4 {
                full_rows[full_len] = r;
                full_len += 1;
            }
        } else {
            dst -= 1;
            a.rows[dst] = b.rows[r];
            if is_solid {
                a.solid_rows |= 1u64 << dst;
            }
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

    let (sh_base, sw_base, sl) = ctx.strat.scales();
    let is_b2b_engine = ctx.strat == StrategyKind::B2bCombo;
    let sh = if is_b2b_engine && ctx.prev_holes == 0 {
        5.50
    } else {
        sh_base
    };
    let sw = if is_b2b_engine && holes > 0 {
        sw_base * 0.35
    } else {
        sw_base
    };
    let mut score = WT[0] * sl * (h as i32 - max_row) as f64
        + WT[1] * f64::from(eroded)
        + WT[2] * f64::from(row_trans)
        + WT[3] * f64::from(col_trans)
        + WT[4] * sh * f64::from(holes)
        + WT[5] * sw * f64::from(wells);

    let lc = full_len as i32;
    score += strategy_score_adjust(&StrategyScoreArgs {
        strat: ctx.strat,
        board: &a,
        tspin: ctx.tspin,
        lc,
        combo: ctx.combo,
        b2b: ctx.b2b,
        holes,
        covered_blocks,
        max_h,
        col_heights: &col_heights,
        placed_mask,
        piece_upper: ctx.piece_upper,
        pieces_placed: ctx.pieces_placed,
        hold_upper: ctx.hold_upper,
        prev_holes: ctx.prev_holes,
        prev_stack_h: ctx.prev_stack_h,
        pending_garbage: ctx.pending_garbage,
    });

    if ctx.pending_garbage > 0 {
        let pg = ctx.pending_garbage;
        let is_b2b_clear = lc == 4 || (ctx.tspin > 0 && lc > 0);
        let in_real_danger = ctx.prev_stack_h >= 14;
        if lc > 0 {
            if ctx.b2b == 0 || is_b2b_clear || in_real_danger {
                let stack_pressure = if ctx.prev_stack_h >= 12 { 3.5 } else { 2.2 };
                score += f64::from(pg.min(8)) * stack_pressure;
            }
            let base_atk = if ctx.tspin == 2 {
                match lc {
                    3 => 6,
                    2 => 4,
                    _ => 2,
                }
            } else if lc == 4 {
                4
            } else {
                (lc - 1).max(0)
            };
            let b2b_atk = if ctx.b2b > 0 && (lc == 4 || ctx.tspin > 0) {
                1
            } else {
                0
            };
            let combo_atk = if ctx.combo >= 2 {
                (ctx.combo / 2).min(4)
            } else {
                0
            };
            let cancelled = pg.min(base_atk + b2b_atk + combo_atk);
            score += f64::from(cancelled) * 4.5;
            if pg >= 6
                && ctx.b2b >= 4
                && lc < 4
                && ctx.tspin == 0
                && (ctx.prev_stack_h >= 12 || pg >= 8)
            {
                score += 30.0 + f64::from(ctx.b2b.min(6)) * 4.0;
            }
        } else if pg >= 3 {
            let eff_h = max_h + pg.min(8);
            if eff_h >= 18 {
                let pen = (f64::from(eff_h - 17) * 11.0 + f64::from(pg.min(8)) * 2.5).min(60.0);
                score -= pen;
            }
        }
    }

    EvalResult {
        score,
        holes,
        lines_cleared: lc,
        next_board: a,
    }
}
