use super::eval::BitBoard;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum StrategyKind {
    Clean,
    Tetris,
    TSpin,
    Tst,
    Hybrid,
    Surge,
    Stall,
    AllClear,
    Zenith,
    B2bCombo,
    QuickPlay,
}

impl StrategyKind {
    pub fn parse(s: &str) -> Self {
        match s {
            "tetris" => Self::Tetris,
            "tspin" => Self::TSpin,
            "tst" => Self::Tst,
            "hybrid" => Self::Hybrid,
            "surge" => Self::Surge,
            "stall" => Self::Stall,
            "allclear" => Self::AllClear,
            "zenith" => Self::Zenith,
            "b2bcombo" => Self::B2bCombo,
            "quickplay" => Self::QuickPlay,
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
            Self::Surge => "surge",
            Self::Stall => "stall",
            Self::AllClear => "allclear",
            Self::Zenith => "zenith",
            Self::B2bCombo => "b2bcombo",
            Self::QuickPlay => "quickplay",
        }
    }

    pub fn allow_tspin(self) -> bool {
        matches!(
            self,
            Self::TSpin
                | Self::Tst
                | Self::Hybrid
                | Self::Surge
                | Self::Stall
                | Self::AllClear
                | Self::Zenith
                | Self::B2bCombo
                | Self::QuickPlay
        )
    }

    pub fn strict_opener(self) -> bool {
        matches!(self, Self::Tst)
    }

    pub(super) fn is_well_col(self, c: usize, w: usize) -> bool {
        match self {
            Self::Tetris | Self::Hybrid | Self::Surge => c == w - 1,
            Self::Zenith => c == w.saturating_sub(4),
            Self::B2bCombo | Self::QuickPlay => c == w - 1,
            _ => false,
        }
    }

    pub(super) fn scales(self) -> (f64, f64, f64) {
        match self {
            Self::Clean => (1.15, 1.0, 1.0),
            Self::Tetris => (1.0, 1.0, 1.0),
            Self::TSpin => (0.9, 0.8, 1.0),
            Self::Tst => (0.82, 0.72, 1.0),
            Self::Hybrid => (0.94, 0.85, 1.0),
            Self::Surge => (0.92, 0.84, 1.0),
            Self::Stall => (1.18, 1.05, 1.0),
            Self::AllClear => (1.55, 1.15, 0.18),
            Self::Zenith => (0.94, 0.85, 1.0),
            Self::B2bCombo => (0.96, 1.35, 1.08),
            Self::QuickPlay => (0.95, 1.32, 1.06),
        }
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

pub(super) struct StrategyScoreArgs<'a> {
    pub strat: StrategyKind,
    pub board: &'a BitBoard,
    pub tspin: i32,
    pub lc: i32,
    pub combo: i32,
    pub b2b: i32,
    pub holes: i32,
    pub covered_blocks: i32,
    pub max_h: i32,
    pub col_heights: &'a [i32; 16],
    pub placed_mask: u32,
    pub piece_upper: &'a str,
    pub pieces_placed: i32,
    pub hold_upper: &'a str,
    pub prev_holes: i32,
    pub prev_stack_h: i32,
    pub pending_garbage: i32,
}

pub(super) fn strategy_score_adjust(args: &StrategyScoreArgs<'_>) -> f64 {
    let (w, h) = (args.board.w, args.board.h);
    let placed_in_col = |col: usize| (args.placed_mask & (1u32 << col)) != 0;
    match args.strat {
        StrategyKind::Clean => {
            if args.covered_blocks == 0 {
                0.0
            } else {
                f64::from(args.lc) * 12.0 - f64::from(args.covered_blocks) * 2.2
            }
        }
        StrategyKind::Tetris => {
            let wc = w - 1;
            if args.lc == 4 {
                48.0
            } else {
                let mut adj = if args.lc > 0 && args.holes == 0 {
                    -4.0
                } else {
                    0.0
                };
                if placed_in_col(wc) {
                    adj -= if args.holes == 0 { 22.0 } else { 8.0 };
                }
                if (0..h).all(|r| !args.board.get(r, wc)) {
                    adj += 7.0;
                }
                adj
            }
        }
        StrategyKind::TSpin => {
            let ch = if args.prev_holes >= 0 {
                args.prev_holes
            } else {
                args.holes
            };
            let ch_h = if args.prev_stack_h >= 0 {
                args.prev_stack_h
            } else {
                args.max_h
            };
            let (tsd_adj, slots, _) = if args.max_h >= 16 {
                (0.0, 0, false)
            } else {
                score_tsd_targets(args.board, args.holes, 0)
            };
            if !(slots > 0 && args.holes <= 2 && ch_h < 10) && (ch >= 2 || ch_h >= 11) {
                let p = [90.0, 115.0, 48.0, 22.0, 56.0, 12.0, 15.0, 8.0, 0.0, 0.0];
                let mut adj =
                    score_clear(args.tspin, args.lc, args.b2b, args.holes, args.max_h, &p)
                        + f64::from(args.lc) * if ch_h >= 13 { 20.0 } else { 14.0 }
                        + if args.lc > 0 && args.combo >= 1 {
                            f64::from(args.combo.min(5)) * 5.0
                        } else {
                            0.0
                        };
                if args.prev_holes >= 0 {
                    if args.holes < ch {
                        adj += f64::from(ch - args.holes) * 22.0;
                    } else if args.holes > ch && slots == 0 {
                        adj -= f64::from(args.holes - ch) * 18.0;
                    }
                }
                if args.covered_blocks > 0 {
                    adj -= f64::from(args.covered_blocks) * 1.5;
                }
                if ch_h < 12 && slots > 0 && args.holes <= ch + 1 {
                    adj += tsd_adj * 0.55;
                }
                adj
            } else {
                let p = [85.0, 105.0, 45.0, 20.0, 42.0, 10.0, 15.0, 8.0, -7.0, 13.0];
                score_clear(args.tspin, args.lc, args.b2b, args.holes, args.max_h, &p) + tsd_adj
            }
        }
        StrategyKind::Tst => {
            let ch = if args.prev_holes >= 0 {
                args.prev_holes
            } else {
                args.holes
            };
            let ch_h = if args.prev_stack_h >= 0 {
                args.prev_stack_h
            } else {
                args.max_h
            };
            let pp = args.pieces_placed;
            let tst_sc = if args.max_h >= 15 {
                0.0
            } else {
                score_tst_targets(args.board)
            };
            let pressured = ch_h >= 12 || (ch >= 2 && !(0..8).contains(&pp)) || ch >= 7;
            let p = [
                if tst_sc >= 70.0 && (0..16).contains(&pp) {
                    78.0
                } else if pressured {
                    98.0
                } else {
                    106.0
                },
                if pressured { 190.0 } else { 210.0 },
                if (0..18).contains(&pp) && !pressured {
                    16.0
                } else {
                    40.0
                },
                if pressured { 20.0 } else { 14.0 },
                if pressured { 58.0 } else { 48.0 },
                12.0,
                if args.lc == 3 { 28.0 } else { 18.0 },
                8.0,
                if pressured { 0.0 } else { -10.0 },
                if pressured { 0.0 } else { 13.0 },
            ];
            let mut adj = score_clear(args.tspin, args.lc, args.b2b, args.holes, args.max_h, &p);
            if args.piece_upper == "T" && args.tspin == 0 && (0..12).contains(&pp) && !pressured {
                adj -= 28.0;
            }
            let (tsd_adj, slots, _) = if args.max_h >= 16 {
                (0.0, 0, false)
            } else {
                score_tsd_targets(args.board, args.holes, 0)
            };
            if pressured && tst_sc < 90.0 {
                adj += f64::from(args.lc) * if ch_h >= 13 { 22.0 } else { 15.0 }
                    + if args.lc > 0 && args.combo >= 1 {
                        f64::from(args.combo.min(5)) * 5.0
                    } else {
                        0.0
                    };
                if args.prev_holes >= 0 {
                    if args.holes < ch {
                        adj += f64::from(ch - args.holes) * 22.0;
                    } else if args.holes > ch && slots == 0 {
                        adj -= f64::from(args.holes - ch) * 18.0;
                    }
                }
                if args.covered_blocks > 0 {
                    adj -= f64::from(args.covered_blocks) * 1.55;
                }
                if ch_h < 12 && slots > 0 && args.holes <= ch + 1 {
                    adj += tsd_adj * 0.65;
                }
            } else {
                adj += tst_sc + tsd_adj * if tst_sc >= 60.0 { 0.45 } else { 0.72 };
                if (0..14).contains(&pp) && args.max_h <= 11 && args.holes <= 6 {
                    adj += score_opener_blueprints(args.board)
                        * 0.85
                        * 0.3_f64.max(1.0 - f64::from(pp) / 15.0);
                }
            }
            adj
        }
        StrategyKind::Hybrid => {
            let ch = if args.prev_holes >= 0 {
                args.prev_holes
            } else {
                args.holes
            };
            let ch_h = if args.prev_stack_h >= 0 {
                args.prev_stack_h
            } else {
                args.max_h
            };
            let wc = w - 1;
            let (tsd_adj, slots, well_edge) = if args.max_h >= 16 {
                (0.0, 0, false)
            } else {
                score_tsd_targets(args.board, args.holes, 1)
            };
            if !(slots > 0 && args.holes <= 2 && ch_h < 11) && (ch >= 2 || ch_h >= 11) {
                let p = [94.0, 115.0, 48.0, 22.0, 58.0, 14.0, 15.0, 8.0, 0.0, 0.0];
                let mut adj =
                    score_clear(args.tspin, args.lc, args.b2b, args.holes, args.max_h, &p)
                        + f64::from(args.lc) * if ch_h >= 13 { 22.0 } else { 14.0 };
                if args.prev_holes >= 0 {
                    if args.holes < ch {
                        adj += f64::from(ch - args.holes) * 20.0;
                    } else if args.holes > ch && slots == 0 {
                        adj -= f64::from(args.holes - ch) * 18.0;
                    }
                }
                if args.covered_blocks > 0 {
                    adj -= f64::from(args.covered_blocks) * 1.45;
                }
                if ch_h < 13 && slots > 0 && args.holes <= ch + 1 {
                    adj += tsd_adj * 0.65;
                }
                adj
            } else {
                let p = [110.0, 132.0, 38.0, 18.0, 72.0, 16.0, 18.0, 8.0, -12.0, 11.0];
                let mut adj =
                    score_clear(args.tspin, args.lc, args.b2b, args.holes, args.max_h, &p);
                if args.col_heights[wc] == 0 {
                    adj += 12.0;
                }
                if placed_in_col(wc) && slots == 0 && args.lc < 4 && args.tspin == 0 {
                    adj -= if args.holes == 0 { 18.0 } else { 10.0 };
                }
                adj += tsd_adj;
                if slots > 0 && args.holes <= 2 {
                    if well_edge {
                        adj += 12.0;
                    }
                    if args.hold_upper == "T" {
                        adj += 20.0;
                    }
                }
                adj
            }
        }
        StrategyKind::Surge => {
            let ch = if args.prev_holes >= 0 {
                args.prev_holes
            } else {
                args.holes
            };
            let ch_h = if args.prev_stack_h >= 0 {
                args.prev_stack_h
            } else {
                args.max_h
            };
            let wc = w - 1;
            let (tsd_adj, slots, well_edge) = if args.max_h >= 16 {
                (0.0, 0, false)
            } else {
                score_tsd_targets(args.board, args.holes, 0)
            };
            let has_surge = args.b2b >= 5;
            let surge_lines = if has_surge {
                f64::from((args.b2b - 1).min(12))
            } else {
                0.0
            };
            let should_release = has_surge
                && (ch_h >= 12
                    || ch >= 4
                    || args.holes >= 5
                    || (args.b2b >= 6 && (ch_h >= 9 || ch >= 2 || args.holes >= 3))
                    || args.b2b >= 8);
            let in_emergency = !has_surge
                && !(slots > 0 && args.holes <= 2 && ch_h < 12)
                && (ch_h >= 14 || (ch >= 4 && ch_h >= 10 && args.b2b < 3) || ch >= 5);

            if should_release {
                let is_b2b_clear = args.lc == 4 || (args.tspin > 0 && args.lc > 0);
                let mut adj = if args.tspin == 2 && args.lc >= 2 {
                    (if args.lc == 3 { 126.0 } else { 102.0 }) + 16.0
                } else if args.tspin == 2 && args.lc == 1 {
                    58.0
                } else if args.tspin == 1 && args.lc >= 1 {
                    28.0
                } else if args.lc == 4 {
                    82.0
                } else if args.lc > 0 && !is_b2b_clear {
                    // Controlled Surge release: cash out charged Surge waves + clean stack.
                    surge_lines * 13.0 + f64::from(args.lc) * 22.0
                } else {
                    0.0
                };
                if args.prev_holes >= 0 {
                    if args.holes < ch {
                        adj += f64::from(ch - args.holes) * 22.0;
                    } else if args.holes > ch && slots == 0 {
                        adj -= f64::from(args.holes - ch) * 18.0;
                    }
                }
                if args.covered_blocks > 0 {
                    adj -= f64::from(args.covered_blocks) * 1.4;
                }
                adj
            } else if in_emergency {
                let p = [96.0, 118.0, 62.0, 28.0, 78.0, 16.0, 18.0, 12.0, 0.0, 0.0];
                let mut adj =
                    score_clear(args.tspin, args.lc, args.b2b, args.holes, args.max_h, &p)
                        + f64::from(args.lc) * if ch_h >= 14 { 24.0 } else { 15.0 };
                if args.b2b >= 3 && ch_h < 13 && args.lc > 0 && args.lc < 4 && args.tspin == 0 {
                    adj -= 20.0;
                }
                if args.prev_holes >= 0 {
                    if args.holes < ch {
                        adj += f64::from(ch - args.holes) * 22.0;
                    } else if args.holes > ch && slots == 0 {
                        adj -= f64::from(args.holes - ch) * 18.0;
                    }
                }
                if args.covered_blocks > 0 {
                    adj -= f64::from(args.covered_blocks) * 1.5;
                }
                if ch_h < 13 && slots > 0 && args.holes <= ch + 1 {
                    adj += tsd_adj * 0.55;
                }
                adj
            } else {
                let b2b_boost = f64::from(args.b2b.min(6)) * 5.0;
                let rush_surge = if args.b2b == 4 { 22.0 } else { 0.0 };
                let mut adj = if args.tspin == 2 && args.lc >= 2 {
                    (if args.lc == 3 { 145.0 } else { 118.0 }) + b2b_boost + rush_surge
                } else if args.tspin == 2 && args.lc == 1 {
                    68.0 + b2b_boost + rush_surge * 0.8
                } else if args.tspin == 1 && args.lc >= 1 {
                    42.0 + if args.b2b > 0 { 14.0 } else { 0.0 }
                } else if args.lc == 4 {
                    108.0 + b2b_boost + rush_surge
                } else if args.lc > 0 {
                    // Fiercely protect active B2B chain against accidental non-B2B skims.
                    if args.b2b > 0 {
                        -(80.0 + f64::from(args.b2b.min(6)) * 10.0 + f64::from(args.lc) * 6.0)
                    } else if args.holes <= 2 && args.max_h < 12 {
                        -(28.0 + f64::from(args.lc) * 4.0)
                    } else {
                        -10.0
                    }
                } else {
                    0.0
                };
                if args.col_heights[wc] == 0 {
                    adj += 18.0;
                }
                if placed_in_col(wc) && slots == 0 && args.lc < 4 && args.tspin == 0 {
                    adj -= if args.holes == 0 { 26.0 } else { 14.0 };
                }
                if args.holes == 0 {
                    adj += 9.0;
                }
                // Only invest heavily in TSD setups when stack is clean or T is ready in Hold.
                let tsd_scale = if args.hold_upper == "T" || args.piece_upper == "T" {
                    if args.holes <= 1 { 0.88 } else { 0.55 }
                } else if args.holes == 0 {
                    0.52
                } else {
                    0.30
                };
                adj += tsd_adj * tsd_scale;
                if slots > 0 && args.holes <= 1 {
                    if well_edge {
                        adj += 10.0;
                    }
                    if args.hold_upper == "T" {
                        adj += 22.0;
                    }
                }
                adj
            }
        }
        StrategyKind::Stall => {
            let ch = if args.prev_holes >= 0 {
                args.prev_holes
            } else {
                args.holes
            };
            let ch_h = if args.prev_stack_h >= 0 {
                args.prev_stack_h
            } else {
                args.max_h
            };
            let emergency = ch_h >= 13 || ch >= 4;
            let in_counter =
                !emergency && (ch >= 1 || args.holes >= 1 || ch_h >= 8 || args.max_h >= 9);

            if emergency {
                let p = [96.0, 118.0, 50.0, 26.0, 74.0, 16.0, 14.0, 8.0, 0.0, 0.0];
                let mut adj =
                    score_clear(args.tspin, args.lc, args.b2b, args.holes, args.max_h, &p)
                        + f64::from(args.lc) * if ch_h >= 15 { 30.0 } else { 25.0 };
                if args.prev_holes >= 0 {
                    if args.holes < ch {
                        adj += f64::from(ch - args.holes) * 28.0;
                    } else if args.holes > ch {
                        adj -= f64::from(args.holes - ch) * 22.0;
                    }
                }
                if args.covered_blocks > 0 {
                    adj -= f64::from(args.covered_blocks) * 1.75;
                }
                if args.lc > 0 && args.combo >= 1 {
                    adj += f64::from(args.combo.min(6)) * 8.5;
                }
                adj
            } else if in_counter {
                let (tsd_adj, slots, _) = if args.max_h >= 14 {
                    (0.0, 0, false)
                } else {
                    score_tsd_targets(args.board, args.holes, 1)
                };
                let p = [108.0, 124.0, 50.0, 25.0, 72.0, 16.0, 16.0, 8.0, 0.0, 0.0];
                let mut adj =
                    score_clear(args.tspin, args.lc, args.b2b, args.holes, args.max_h, &p)
                        + f64::from(args.lc) * if ch_h >= 10 { 20.0 } else { 17.0 };
                if args.prev_holes >= 0 {
                    if args.holes < ch {
                        adj += f64::from(ch - args.holes) * 26.0;
                    } else if args.holes > ch && !(slots > 0 && args.holes <= 2 && ch_h < 10) {
                        adj -= f64::from(args.holes - ch) * 21.0;
                    }
                }
                if args.covered_blocks > 0 {
                    adj -= f64::from(args.covered_blocks) * 1.6;
                }
                if args.lc > 0 && args.combo >= 1 {
                    adj += f64::from(args.combo.min(6)) * 8.5;
                }
                if ch_h < 11 && slots > 0 && args.holes <= ch + 1 {
                    adj += tsd_adj * 0.6;
                }
                adj
            } else {
                // Calm / even-match stall mode: stay ultra-low (height 2-4), hole-free, and non-lethal.
                let mut adj = 0.0;
                if args.max_h <= 3 {
                    adj += 8.0;
                } else if args.max_h >= 6 {
                    adj -= f64::from(args.max_h - 5) * 6.0;
                }
                if args.lc == 4 || (args.tspin == 2 && args.lc >= 2) {
                    adj += 14.0;
                } else if (args.lc == 1 || args.lc == 2) && ch_h >= 3 {
                    adj += 9.0;
                } else if args.lc == 3 && ch_h >= 4 {
                    adj += 7.0;
                }
                if args.covered_blocks > 0 {
                    adj -= f64::from(args.covered_blocks) * 2.2;
                }
                adj
            }
        }
        StrategyKind::AllClear => score_allclear(args),
        StrategyKind::Zenith => score_zenith(args),
        StrategyKind::B2bCombo => score_b2bcombo(args),
        StrategyKind::QuickPlay => score_quickplay(args),
    }
}

fn score_b2bcombo(args: &StrategyScoreArgs<'_>) -> f64 {
    let w = args.board.w;
    let wc = w - 1;
    let ch = if args.prev_holes >= 0 {
        args.prev_holes
    } else {
        args.holes
    };
    let ch_h = if args.prev_stack_h >= 0 {
        args.prev_stack_h
    } else {
        args.max_h
    };
    let spawn_h = args.col_heights[3..=6].iter().copied().max().unwrap_or(0);

    // Clean board (no garbage holes): preserve pure 9-0 + Donate TSD B2B engine.
    if ch == 0 {
        let (tsd_adj, slots, _well_edge) = if args.max_h >= 16 || args.holes > 8 {
            (0.0, 0, false)
        } else {
            score_tsd_targets(args.board, args.holes, 0)
        };
        let in_emergency = !(slots > 0 && args.holes <= 2 && spawn_h < 16 && ch_h < 18)
            && (spawn_h >= 16 || ch_h >= 18);
        if in_emergency {
            let p = [96.0, 120.0, 64.0, 32.0, 82.0, 16.0, 18.0, 14.0, 0.0, 0.0];
            let mut adj = score_clear(args.tspin, args.lc, args.b2b, args.holes, args.max_h, &p)
                + f64::from(args.lc) * if ch_h >= 15 { 24.0 } else { 15.0 };
            if args.lc > 0 && args.combo > 0 {
                adj += f64::from(args.combo.min(8)) * 12.0;
            }
            if args.b2b >= 2
                && args.holes == 0
                && spawn_h == 16
                && ch_h < 19
                && args.lc > 0
                && args.lc < 4
                && args.tspin == 0
            {
                adj -= 260.0;
            }
            if args.covered_blocks > 0 {
                adj -= f64::from(args.covered_blocks) * 1.5;
            }
            return adj;
        }

        let b2b_boost = f64::from(args.b2b.min(16)) * 6.0;
        let is_b2b_clear = args.lc == 4 || (args.tspin > 0 && args.lc > 0);
        let mut adj = if args.tspin == 2 && args.lc >= 2 {
            (if args.lc == 3 { 195.0 } else { 175.0 }) + b2b_boost
        } else if args.tspin == 2 && args.lc == 1 {
            132.0 + b2b_boost
        } else if args.tspin == 1 && args.lc >= 1 {
            (if args.lc >= 2 { 120.0 } else { 112.0 })
                + if args.b2b > 0 { 36.0 } else { 20.0 }
                + if args.combo > 0 { 24.0 } else { 0.0 }
        } else if args.lc == 4 {
            155.0 + b2b_boost
        } else if args.lc > 0 {
            if args.b2b > 0 {
                -650.0
            } else if args.holes == 0 && ch_h < 10 {
                -(160.0 + f64::from(args.lc) * 14.0)
            } else if ch_h >= 10 {
                f64::from(args.lc) * 14.0
            } else {
                -20.0
            }
        } else if args.max_h >= 9 {
            -f64::from(args.max_h - 8) * 11.0
        } else {
            0.0
        };
        if args.piece_upper == "T" && args.tspin == 0 && args.lc > 0 {
            adj -= 70.0;
        }
        if is_b2b_clear && args.combo > 0 {
            adj += 22.0 + f64::from(args.combo.min(8)) * 14.0;
        }
        if ch_h < 18 {
            if args.col_heights[wc] == 0 {
                adj += 32.0;
            }
            let placed_in_well = wc < 31 && ((args.placed_mask >> wc) & 1 != 0);
            if placed_in_well && args.lc < 4 && args.col_heights[wc] <= 2 {
                adj -= if args.b2b > 0 { 250.0 } else { 95.0 };
            }
        }
        if args.holes == 0 {
            adj += 36.0;
        }
        if args.covered_blocks > 0 {
            adj -= f64::from(args.covered_blocks) * 6.0;
        }
        let mut stack_bump = 0;
        let mut stack_min = i32::MAX;
        let mut stack_max = 0;
        for c in 0..wc {
            let ch_c = args.col_heights[c];
            stack_min = stack_min.min(ch_c);
            stack_max = stack_max.max(ch_c);
            if c + 1 < wc {
                stack_bump += (ch_c - args.col_heights[c + 1]).abs();
            }
        }
        if stack_bump > 4 {
            adj -= f64::from(stack_bump - 4) * 3.0;
        }
        let spread = (stack_max - stack_min).max(0);
        if spread > 3 {
            adj -= f64::from(spread - 3) * 3.0;
        }
        if args.holes == 0 && args.lc == 0 && stack_min > 0 {
            adj += f64::from(stack_min.min(8)) * 6.0;
        }
        let tsd_scale = if args.max_h >= 15 || args.holes > 1 {
            0.0
        } else if args.hold_upper == "T" || args.piece_upper == "T" {
            0.78
        } else if args.holes == 0 {
            0.48
        } else {
            0.25
        };
        adj += tsd_adj * tsd_scale;
        if slots > 0 && args.holes <= 1 && args.hold_upper == "T" && args.max_h < 12 {
            adj += 16.0;
        }
        return adj;
    }

    // Garbage on board (ch > 0): dig down using T-Spins, All-Spin Minis, and Quads while preserving B2B.
    let (tsd_adj, slots, well_edge) = if args.max_h >= 16 {
        (0.0, 0, false)
    } else {
        score_tsd_targets(args.board, args.holes, ch + 2)
    };
    let in_emergency = !(slots > 0 && args.holes <= ch + 1 && spawn_h < 14 && ch_h < 14)
        && (spawn_h >= 14 || ch_h >= 13 || (ch >= 4 && ch_h >= 12));

    if in_emergency {
        let p = [96.0, 118.0, 56.0, 26.0, 74.0, 14.0, 16.0, 10.0, 0.0, 0.0];
        let mut adj = score_clear(args.tspin, args.lc, args.b2b, args.holes, args.max_h, &p)
            + f64::from(args.lc) * if ch_h >= 14 { 24.0 } else { 16.0 };
        if args.tspin == 2 && args.lc >= 1 {
            adj += 115.0;
        } else if args.tspin == 1 && args.lc >= 1 {
            adj += 95.0;
        } else if args.lc == 4 {
            adj += 115.0;
        }
        if args.lc > 0 && args.combo > 0 {
            adj += f64::from(args.combo.min(8)) * 12.0;
        }
        if args.b2b >= 1
            && args.lc > 0
            && args.lc < 4
            && args.tspin == 0
            && ch_h < 14
            && spawn_h < 14
        {
            adj -= 75.0;
        }
        if args.holes < ch {
            adj += f64::from(ch - args.holes) * 24.0;
        } else if args.holes > ch && slots == 0 {
            adj -= f64::from(args.holes - ch) * 20.0;
        }
        if args.covered_blocks > 0 {
            adj -= f64::from(args.covered_blocks) * 1.5;
        }
        if ch_h < 13 && slots > 0 && args.holes <= ch + 1 {
            adj += tsd_adj * 0.70;
        }
        return adj;
    }

    let b2b_boost = f64::from(args.b2b.min(20)) * 5.0;
    let is_b2b_clear = args.lc == 4 || (args.tspin > 0 && args.lc > 0);
    let mut adj = if args.tspin == 2 && args.lc >= 2 {
        (if args.lc == 3 { 195.0 } else { 175.0 }) + b2b_boost
    } else if args.tspin == 2 && args.lc == 1 {
        135.0 + b2b_boost
    } else if args.tspin == 1 && args.lc >= 1 {
        (if args.lc >= 2 { 134.0 } else { 122.0 })
            + b2b_boost * 0.85
            + if args.combo > 0 { 18.0 } else { 0.0 }
    } else if args.lc == 4 {
        160.0 + b2b_boost
    } else if args.lc > 0 {
        if args.b2b > 0 {
            -(420.0 + f64::from(args.b2b.min(20)) * 12.0)
        } else if args.holes < ch {
            f64::from(ch - args.holes) * 22.0 + f64::from(args.lc) * 8.0
        } else {
            -28.0
        }
    } else if args.max_h >= 10 {
        -f64::from(args.max_h - 9) * 9.0
    } else {
        0.0
    };

    if args.piece_upper == "T" && args.tspin == 0 && args.lc > 0 {
        adj -= 52.0;
    }
    if is_b2b_clear && args.holes < ch {
        adj += f64::from(ch - args.holes) * 58.0;
    } else if is_b2b_clear {
        adj += 22.0;
    }
    if is_b2b_clear && args.combo > 0 {
        adj += 18.0 + f64::from(args.combo.min(8)) * 12.0;
    }
    if args.lc == 0 && args.holes > ch && slots == 0 {
        adj -= f64::from(args.holes - ch) * 22.0;
    }
    if args.covered_blocks > 0 {
        adj -= f64::from(args.covered_blocks) * 1.65;
    }
    if args.max_h < 15 {
        adj += tsd_adj * 1.15;
    }
    if slots > 0 && args.holes <= ch + 2 {
        if well_edge {
            adj += 12.0;
        }
        if args.hold_upper == "T" {
            adj += 22.0;
        }
    }
    adj
}

fn score_quickplay(args: &StrategyScoreArgs<'_>) -> f64 {
    let w = args.board.w;
    let wc = w - 1;
    let ch = if args.prev_holes >= 0 {
        args.prev_holes
    } else {
        args.holes
    };
    let ch_h = if args.prev_stack_h >= 0 {
        args.prev_stack_h
    } else {
        args.max_h
    };
    let spawn_h = args.col_heights[3..=6].iter().copied().max().unwrap_or(0);
    let pg = args.pending_garbage.max(0);
    let is_t_piece = args.piece_upper == "T";
    let is_all_mini = args.tspin > 0 && !is_t_piece;
    let has_surge = args.b2b >= 5;
    let surge_lines = if has_surge {
        f64::from((args.b2b - 1).min(16))
    } else {
        0.0
    };

    // 1. Controlled Surge Release: cash out charged Surge when pressured, under heavy garbage, or >= 8 B2B.
    let should_release = has_surge
        && (spawn_h >= 12
            || ch_h >= 11
            || ch >= 4
            || args.holes >= 5
            || (pg >= 4 && ch_h >= 9)
            || (args.b2b >= 6 && (ch >= 3 || ch_h >= 10 || pg >= 3))
            || args.b2b >= 8);

    if should_release {
        let is_b2b_clear = args.lc == 4 || (args.tspin > 0 && args.lc > 0);
        let mut adj = if !is_all_mini && args.tspin == 2 && args.lc >= 2 {
            (if args.lc == 3 { 145.0 } else { 118.0 }) + 16.0
        } else if !is_all_mini && args.tspin == 2 && args.lc == 1 {
            68.0
        } else if args.tspin > 0 && args.lc >= 1 {
            if is_all_mini {
                if args.lc >= 2 { 48.0 } else { 12.0 }
            } else if args.lc >= 2 {
                58.0
            } else {
                42.0
            }
        } else if args.lc == 4 {
            98.0
        } else if args.lc > 0 && !is_b2b_clear {
            surge_lines * 16.0 + f64::from(args.lc) * 28.0
        } else {
            0.0
        };
        if args.lc > 0 && args.combo > 0 {
            adj += f64::from(args.combo.min(8)) * 12.0;
        }
        if args.prev_holes >= 0 {
            if args.holes < ch {
                adj += f64::from(ch - args.holes) * 24.0;
            } else if args.holes > ch {
                adj -= f64::from(args.holes - ch) * 18.0;
            }
        }
        if args.covered_blocks > 0 {
            adj -= f64::from(args.covered_blocks) * 1.45;
        }
        return adj;
    }

    let (tsd_adj, slots, well_edge) = if args.max_h >= 16 {
        (0.0, 0, false)
    } else {
        score_tsd_targets(args.board, args.holes, 1)
    };

    let solid_cnt = args.board.solid_rows.count_ones() as i32;
    let safe_h = (11 - solid_cnt.min(4)).max(7);

    // 2. Emergency Survival / Downstack mode (hybrid's proven F10 survival + Fatigue solid-row adaptation).
    let in_emergency = !(slots > 0 && args.holes <= 2 && ch_h < safe_h && solid_cnt < 2)
        && (spawn_h > safe_h
            || ch_h >= safe_h
            || ch >= 4
            || args.holes >= 6
            || (ch >= 3 && ch_h >= safe_h - 2)
            || (pg >= 5 && ch_h >= safe_h - 1));

    if in_emergency {
        let p = [96.0, 118.0, 52.0, 24.0, 74.0, 14.0, 16.0, 10.0, 0.0, 0.0];
        let rush_s = if args.b2b == 4 && ch_h < safe_h {
            32.0
        } else {
            0.0
        };
        let mut adj = score_clear(
            if is_all_mini && args.lc == 1 && (args.b2b < 3 || args.holes > ch) {
                0
            } else {
                args.tspin
            },
            args.lc,
            args.b2b,
            args.holes,
            args.max_h,
            &p,
        ) + f64::from(args.lc)
            * if ch_h >= safe_h + 2 || solid_cnt >= 2 {
                25.0
            } else {
                15.0
            }
            + if args.lc == 4 || (args.tspin > 0 && args.lc > 0) {
                rush_s
            } else {
                0.0
            };
        if is_all_mini && args.lc >= 2 && args.holes <= ch {
            adj += 36.0;
        }
        if args.lc > 0 && args.combo > 0 {
            adj += f64::from(args.combo.min(8)) * 11.0;
        }
        let protect_lim = if args.holes <= 1 { safe_h + 2 } else { safe_h };
        if args.b2b >= 2
            && ch_h < protect_lim
            && args.holes <= 1
            && solid_cnt < 2
            && pg < 5
            && args.lc > 0
            && args.lc < 4
            && args.tspin == 0
        {
            adj -= if args.b2b >= 4 { 85.0 } else { 55.0 };
        }
        if args.prev_holes >= 0 {
            if args.holes < ch {
                adj += f64::from(ch - args.holes) * 24.0;
            } else if args.holes > ch && slots == 0 {
                adj -= f64::from(args.holes - ch) * 18.0;
            }
        }
        if args.covered_blocks > 0 {
            adj -= f64::from(args.covered_blocks) * 1.45;
        }
        if ch_h < safe_h + 1 && solid_cnt < 2 && slots > 0 && args.holes <= ch + 1 {
            adj += tsd_adj * 0.72;
        }
        return adj;
    }

    // 3. Offense / B2B-Surge Engine: build TSDs + Quads + clean All-Mini+ into Surge!
    let b2b_boost = f64::from(args.b2b.min(10)) * 5.5;
    let rush_surge = if args.b2b == 4 { 32.0 } else { 0.0 };
    let b2b_break_pen = if args.b2b >= 2 {
        -150.0
    } else if args.b2b >= 1 {
        -90.0
    } else {
        -12.0
    };
    let p = [
        118.0 + b2b_boost + rush_surge,
        142.0 + b2b_boost + rush_surge,
        44.0,
        20.0,
        104.0 + b2b_boost + rush_surge,
        16.0,
        18.0,
        10.0,
        b2b_break_pen,
        14.0,
    ];
    let mut adj = score_clear(
        if is_all_mini && args.lc == 1 && (args.b2b < 2 || args.holes > ch) {
            0
        } else {
            args.tspin
        },
        args.lc,
        args.b2b,
        args.holes,
        args.max_h,
        &p,
    );
    if is_all_mini && args.lc >= 1 {
        if args.holes > ch {
            adj -= 38.0;
        } else if args.lc >= 2 {
            adj += 40.0 + b2b_boost * 0.5;
        } else if args.b2b >= 2 && args.holes < ch {
            adj += 28.0;
        }
    }
    if is_t_piece && args.tspin == 0 && args.lc > 0 {
        adj -= 45.0;
    }
    if args.col_heights[wc] == 0 {
        adj += 14.0;
    }
    let placed_in_well = wc < 31 && ((args.placed_mask >> wc) & 1 != 0);
    if placed_in_well && slots == 0 && args.lc < 4 && args.tspin == 0 {
        adj -= if args.holes == 0 { 22.0 } else { 12.0 };
    }
    adj += tsd_adj;
    if slots > 0 && args.holes <= 2 {
        if well_edge {
            adj += 12.0;
        }
        if args.hold_upper == "T" {
            adj += 22.0;
        }
    }
    adj
}

fn score_zenith(args: &StrategyScoreArgs<'_>) -> f64 {
    let w = args.board.w;
    let wc = w.saturating_sub(4);
    let ch = if args.prev_holes >= 0 {
        args.prev_holes
    } else {
        args.holes
    };
    let ch_h = if args.prev_stack_h >= 0 {
        args.prev_stack_h
    } else {
        args.max_h
    };
    let (tsd_adj, slots, _well_edge) = if args.max_h >= 17 {
        (0.0, 0, false)
    } else {
        score_tsd_targets(args.board, args.holes, 1)
    };
    let has_surge = args.b2b >= 5;
    let surge_lines = if has_surge {
        f64::from((args.b2b - 1).min(16))
    } else {
        0.0
    };
    let should_release = has_surge && (ch_h >= 19 || ch >= 8 || args.holes >= 9);
    let in_emergency =
        !has_surge && !(slots > 0 && args.holes <= 3 && ch_h < 18) && (ch_h >= 19 || ch >= 8);

    if should_release {
        let is_b2b_clear = args.lc == 4 || (args.tspin > 0 && args.lc > 0);
        let mut adj = if args.tspin == 2 && args.lc >= 2 {
            (if args.lc == 3 { 132.0 } else { 108.0 }) + 16.0
        } else if args.tspin == 2 && args.lc == 1 {
            62.0
        } else if args.tspin == 1 && args.lc >= 1 {
            if args.lc >= 2 { 52.0 } else { 40.0 }
        } else if args.lc == 4 {
            88.0
        } else if args.lc > 0 && !is_b2b_clear {
            surge_lines * 14.0 + f64::from(args.lc) * 24.0
        } else {
            0.0
        };
        if args.lc > 0 && args.combo > 0 {
            adj += f64::from(args.combo.min(8)) * 9.0;
        }
        if args.prev_holes >= 0 {
            if args.holes < ch {
                adj += f64::from(ch - args.holes) * 24.0;
            } else if args.holes > ch && slots == 0 {
                adj -= f64::from(args.holes - ch) * 18.0;
            }
        }
        if args.covered_blocks > 0 {
            adj -= f64::from(args.covered_blocks) * 1.4;
        }
        return adj;
    }

    if in_emergency {
        let p = [96.0, 120.0, 64.0, 32.0, 80.0, 16.0, 18.0, 12.0, 0.0, 0.0];
        let mut adj = score_clear(args.tspin, args.lc, args.b2b, args.holes, args.max_h, &p)
            + f64::from(args.lc) * if ch_h >= 14 { 24.0 } else { 15.0 };
        if args.lc > 0 && args.combo > 0 {
            adj += f64::from(args.combo.min(8)) * 9.0;
        }
        if args.b2b >= 3 && ch_h < 13 && args.lc > 0 && args.lc < 4 && args.tspin == 0 {
            adj -= 24.0;
        }
        if args.prev_holes >= 0 {
            if args.holes < ch {
                adj += f64::from(ch - args.holes) * 24.0;
            } else if args.holes > ch && slots == 0 {
                adj -= f64::from(args.holes - ch) * 20.0;
            }
        }
        if args.covered_blocks > 0 {
            adj -= f64::from(args.covered_blocks) * 1.5;
        }
        if ch_h < 13 && slots > 0 && args.holes <= ch + 1 {
            adj += tsd_adj * 0.55;
        }
        return adj;
    }

    let b2b_boost = f64::from(args.b2b.min(10)) * 5.0;
    let rush_surge = if args.b2b == 4 { 24.0 } else { 0.0 };
    let is_b2b_clear = args.lc == 4 || (args.tspin > 0 && args.lc > 0);
    let mut adj = if args.tspin == 2 && args.lc >= 2 {
        (if args.lc == 3 { 155.0 } else { 132.0 }) + b2b_boost + rush_surge
    } else if args.tspin == 2 && args.lc == 1 {
        92.0 + b2b_boost + rush_surge * 0.8
    } else if args.tspin == 1 && args.lc >= 1 {
        (if args.lc >= 2 { 82.0 } else { 70.0 }) + if args.b2b > 0 { 28.0 } else { 14.0 }
    } else if args.lc == 4 {
        118.0 + b2b_boost + rush_surge
    } else if args.lc > 0 {
        if args.b2b > 0 {
            -450.0
        } else if args.combo >= 2 && (args.holes > 0 || ch_h >= 13) {
            f64::from(args.combo.min(8)) * 10.0 + f64::from(args.lc) * 8.0
        } else if args.holes <= 2 && args.max_h < 16 {
            -(110.0 + f64::from(args.lc) * 10.0)
        } else {
            -25.0
        }
    } else {
        0.0
    };
    if args.piece_upper == "T" && args.tspin == 0 && args.lc > 0 {
        adj -= 65.0;
    }
    if is_b2b_clear && args.combo > 0 {
        adj += 14.0 + f64::from(args.combo.min(8)) * 10.0;
    }

    if args.holes <= 1 && ch_h < 12 {
        if args.col_heights[wc] == 0 {
            adj += 18.0;
        }
        let placed_in_well = wc < 31 && ((args.placed_mask >> wc) & 1 != 0);
        if placed_in_well && args.lc < 4 {
            adj -= if args.holes == 0 { 26.0 } else { 14.0 };
        }
    }

    if args.holes == 0 {
        adj += 10.0;
    }

    let tsd_scale = if args.hold_upper == "T" || args.piece_upper == "T" {
        if args.holes <= 1 { 1.22 } else { 0.72 }
    } else if args.holes == 0 {
        0.95
    } else if args.holes <= 2 {
        0.55
    } else {
        0.32
    };
    adj += tsd_adj * tsd_scale;
    if slots > 0 && args.holes <= 1 && args.hold_upper == "T" {
        adj += 26.0;
    }
    adj
}

fn score_allclear(args: &StrategyScoreArgs<'_>) -> f64 {
    let mut adj = 0.0;
    // Perfect Clear jackpot (highest priority)
    if args.lc > 0 && args.max_h == 0 {
        return 650.0 + f64::from(args.lc) * 18.0 + f64::from(args.combo.min(4)) * 10.0;
    }

    let ch_h = if args.prev_stack_h >= 0 {
        args.prev_stack_h
    } else {
        args.max_h
    };
    let in_pc_box = args.holes == 0 && args.max_h <= 4 && ch_h <= 5;

    if in_pc_box {
        let box_h: usize = if args.max_h <= 2 { 2 } else { 4 };
        let top_r = args.board.h - box_h;
        let w = args.board.w.min(10);
        let mut visited = [false; 40];
        let mut stack = [(0usize, 0usize); 40];
        let mut total_empty = 0i32;
        let mut good_regions = 0i32;
        let mut bad_regions = 0i32;
        let mut bad_rem = 0i32;

        for r in 0..box_h {
            for c in 0..w {
                let idx = r * 10 + c;
                if visited[idx] || args.board.get(top_r + r, c) {
                    continue;
                }
                visited[idx] = true;
                let mut sp = 1usize;
                stack[0] = (r, c);
                let mut sz = 0i32;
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
                            if !visited[nidx] && !args.board.get(top_r + nr, nc) {
                                visited[nidx] = true;
                                stack[sp] = (nr, nc);
                                sp += 1;
                            }
                        }
                    }
                }
                total_empty += sz;
                if sz % 4 == 0 {
                    good_regions += 1;
                } else {
                    bad_regions += 1;
                    bad_rem += sz % 4;
                }
            }
        }

        if bad_regions == 0 && total_empty > 0 {
            adj += if good_regions == 1 { 52.0 } else { 20.0 };
        } else if bad_regions > 0 {
            adj -= f64::from(bad_regions) * 32.0 + f64::from(bad_rem) * 6.0;
        }

        adj += if args.max_h <= 2 { 32.0 } else { 24.0 };

        // Avoid breaking a clean PC box with premature non-PC line clears
        if args.lc > 0 {
            adj -= match args.lc {
                1 => 56.0,
                2 => 38.0,
                _ => 28.0,
            };
        }

        // Prefer clean 4-high / 0-high columns and PCO-style side-box packing (4x4 on left or right)
        let mut left_wall = 0;
        for &ch in args.col_heights.iter().take(w) {
            if ch == 4 {
                left_wall += 1;
            } else {
                break;
            }
        }
        let mut right_wall = 0;
        for c in (0..w).rev() {
            if args.col_heights[c] == 4 {
                right_wall += 1;
            } else {
                break;
            }
        }
        adj += f64::from(left_wall.max(right_wall)) * 9.0;

        let left4: i32 = args.col_heights[..4.min(w)].iter().sum();
        let right4: i32 = args.col_heights[w.saturating_sub(4)..w].iter().sum();
        let total_blocks: i32 = args.col_heights[..w].iter().sum();
        if total_blocks <= 22 {
            let dominant = left4.max(right4);
            let opposite = left4.min(right4);
            adj += f64::from(dominant) * 3.2;
            if dominant < 12 && opposite > 0 {
                adj -= f64::from(opposite) * 2.4;
            }
        }

        for &ch in args.col_heights.iter().take(w) {
            if ch == 4 {
                adj += 4.5;
            } else if ch == 3 && args.max_h == 4 {
                adj -= 5.0;
            }
        }
    } else {
        // Recovery / Downstack mode: clean holes and drop height back into PC range (<= 4)
        if args.holes > 0 {
            adj -= f64::from(args.holes) * 18.0;
        }
        if args.covered_blocks > 0 {
            adj -= f64::from(args.covered_blocks) * 2.5;
        }
        if args.max_h > 4 {
            adj -= f64::from(args.max_h - 4) * 16.0;
        }
        if args.lc > 0 {
            adj += f64::from(args.lc) * 20.0 + f64::from(args.combo.min(5)) * 7.0;
        }
        if args.prev_holes >= 0 && args.holes < args.prev_holes {
            adj += f64::from(args.prev_holes - args.holes) * 34.0;
        }
        if args.tspin == 2 && args.lc >= 2 {
            adj += 55.0;
        } else if args.tspin == 1 && args.lc >= 1 {
            adj += 25.0;
        }
    }

    adj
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
    b2b: i32,
    combo: i32,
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
            } else if hold_upper == "I" && alt_lines_cleared == 4 {
                -12.0
            } else if holes >= 3 || stack_height >= 11 {
                if hold_upper == "T" { 10.0 } else { 0.0 }
            } else if hold_upper == "T" {
                30.0
            } else if piece_upper == "T" {
                if hold_upper.is_empty() { -30.0 } else { -20.0 }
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
            } else if pieces_placed >= 8 && (holes >= 3 || stack_height >= 11) {
                if hold_upper == "T" { 10.0 } else { 0.0 }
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
        StrategyKind::Surge => {
            if best_tspin_lv > 0 {
                46.0
            } else if hold_upper == "T"
                && alt_tspin_lv == 2
                && (alt_lines_cleared >= 2 || (alt_lines_cleared == 1 && b2b >= 2))
            {
                -22.0
            } else if hold_upper == "I" && alt_lines_cleared == 4 {
                -20.0
            } else if (holes >= 3 || stack_height >= 12) && b2b < 5 {
                if hold_upper == "T" { 14.0 } else { 0.0 }
            } else if hold_upper == "T" {
                26.0
            } else if piece_upper == "T" {
                if hold_upper.is_empty() { -26.0 } else { -18.0 }
            } else if hold_upper == "I" {
                26.0
            } else {
                0.0
            }
        }
        StrategyKind::Stall => {
            let pressured = holes > 0 || stack_height >= 8;
            if best_tspin_lv > 0 && pressured {
                38.0
            } else if hold_upper == "T" && alt_tspin_lv == 2 && alt_lines_cleared >= 2 && pressured
            {
                -18.0
            } else if hold_upper == "I" && alt_lines_cleared == 4 && pressured {
                -16.0
            } else if holes >= 2 || stack_height >= 9 {
                0.0
            } else if hold_upper == "T" {
                22.0
            } else if piece_upper == "T" && hold_upper.is_empty() {
                -20.0
            } else if hold_upper == "I" {
                18.0
            } else {
                0.0
            }
        }
        StrategyKind::AllClear => {
            if holes == 0 && stack_height <= 5 {
                if hold_upper == "I" || hold_upper == "O" {
                    14.0
                } else {
                    8.0
                }
            } else if best_tspin_lv > 0 && (holes > 0 || stack_height >= 6) {
                30.0
            } else {
                0.0
            }
        }
        StrategyKind::Zenith => {
            if best_tspin_lv > 0 {
                46.0
            } else if hold_upper == "T"
                && (alt_tspin_lv == 2 || (alt_tspin_lv == 1 && b2b >= 2 && alt_lines_cleared >= 1))
            {
                -22.0
            } else if hold_upper == "I" && alt_lines_cleared == 4 {
                -20.0
            } else if (holes >= 3 || stack_height >= 12) && b2b < 5 {
                if hold_upper == "T" { 14.0 } else { 0.0 }
            } else if hold_upper == "T" {
                26.0
            } else if piece_upper == "T" {
                if hold_upper.is_empty() { -26.0 } else { -18.0 }
            } else if hold_upper == "I" {
                26.0
            } else {
                0.0
            }
        }
        StrategyKind::QuickPlay => {
            if best_tspin_lv > 0 {
                44.0
            } else if hold_upper == "T"
                && (alt_tspin_lv == 2 || (alt_tspin_lv == 1 && b2b >= 2 && alt_lines_cleared >= 1))
            {
                -20.0
            } else if hold_upper == "I" && alt_lines_cleared == 4 {
                -16.0
            } else if (holes >= 3 || stack_height >= 12) && b2b < 5 {
                if hold_upper == "T" { 12.0 } else { 0.0 }
            } else if hold_upper == "T" {
                28.0
            } else if piece_upper == "T" {
                if hold_upper.is_empty() { -28.0 } else { -18.0 }
            } else if hold_upper == "I" {
                20.0
            } else {
                0.0
            }
        }
        StrategyKind::B2bCombo => {
            if best_tspin_lv > 0 {
                55.0
            } else if combo > 0
                && ((alt_tspin_lv > 0 && alt_lines_cleared >= 1)
                    || (hold_upper == "I" && alt_lines_cleared == 4))
            {
                -36.0
            } else if alt_tspin_lv > 0 && alt_lines_cleared >= 1 {
                -32.0
            } else if hold_upper == "I" && alt_lines_cleared == 4 {
                -36.0
            } else if stack_height >= 14 {
                0.0
            } else if (hold_upper == "T" && stack_height < 13) || (hold_upper == "I" && holes == 0)
            {
                18.0
            } else if (piece_upper == "I" && hold_upper != "I" && holes == 0)
                || (piece_upper == "T" && hold_upper.is_empty() && stack_height < 12)
            {
                -22.0
            } else {
                0.0
            }
        }
    }
}
