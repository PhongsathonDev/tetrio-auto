#![forbid(unsafe_code)]

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
#[repr(u8)]
pub enum Piece {
    I = 0,
    O = 1,
    T = 2,
    L = 3,
    J = 4,
    S = 5,
    Z = 6,
}

pub const ALL_PIECES: [Piece; 7] = [
    Piece::I,
    Piece::O,
    Piece::T,
    Piece::L,
    Piece::J,
    Piece::S,
    Piece::Z,
];

impl Piece {
    pub fn upper(self) -> &'static str {
        ["I", "O", "T", "L", "J", "S", "Z"][self as usize]
    }

    pub fn lower_byte(self) -> u8 {
        b"iotljsz"[self as usize]
    }

    pub fn cells(self, r: usize) -> [(i32, i32); 4] {
        let b = (self as usize * 4 + (r % 4)) * 8;
        [
            (PIECE_DATA[b], PIECE_DATA[b + 1]),
            (PIECE_DATA[b + 2], PIECE_DATA[b + 3]),
            (PIECE_DATA[b + 4], PIECE_DATA[b + 5]),
            (PIECE_DATA[b + 6], PIECE_DATA[b + 7]),
        ]
    }
}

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

pub const JLSTZ_CW_KICKS: [[(i32, i32); 5]; 4] = [
    [(0, 0), (-1, 0), (-1, -1), (0, 2), (-1, 2)],
    [(0, 0), (1, 0), (1, 1), (0, -2), (1, -2)],
    [(0, 0), (1, 0), (1, -1), (0, 2), (1, 2)],
    [(0, 0), (-1, 0), (-1, 1), (0, -2), (-1, -2)],
];

const KICKS_180: [[(i32, i32); 6]; 4] = [
    [(0, 0), (0, -1), (1, -1), (-1, -1), (1, 0), (-1, 0)],
    [(0, 0), (1, 0), (1, -2), (1, -1), (0, -2), (0, -1)],
    [(0, 0), (0, 1), (-1, -1), (1, -1), (-1, 0), (1, 0)],
    [(0, 0), (-1, 0), (-1, -2), (-1, -1), (0, -2), (0, -1)],
];

const I_CW_KICKS: [[(i32, i32); 5]; 4] = [
    [(0, 0), (1, 0), (-2, 0), (-2, 1), (1, -2)],
    [(0, 0), (-1, 0), (2, 0), (-1, -2), (2, 1)],
    [(0, 0), (-1, 0), (2, 0), (-1, 2), (2, -1)],
    [(0, 0), (1, 0), (-2, 0), (1, 2), (-2, -1)],
];

const I_CCW_KICKS: [[(i32, i32); 5]; 4] = [
    [(0, 0), (-1, 0), (2, 0), (2, 1), (-1, -2)],
    [(0, 0), (-1, 0), (2, 0), (-1, 2), (2, -1)],
    [(0, 0), (1, 0), (-2, 0), (1, 2), (-2, -1)],
    [(0, 0), (1, 0), (-2, 0), (1, -2), (-2, 1)],
];

pub fn get_kick_table(piece: Piece, from_r: usize, to_r: usize) -> Vec<(i32, i32)> {
    if piece == Piece::O {
        return vec![(0, 0)];
    }
    let fr = from_r % 4;
    let tr = to_r % 4;
    let d = (tr + 4 - fr) % 4;
    if d == 2 {
        return KICKS_180[fr].to_vec();
    }
    if piece == Piece::I {
        if d == 1 {
            return I_CW_KICKS[fr].to_vec();
        }
        if d == 3 {
            return I_CCW_KICKS[fr].to_vec();
        }
        return vec![(0, 0)];
    }
    if d == 1 {
        return JLSTZ_CW_KICKS[fr].to_vec();
    }
    if d == 3 {
        return JLSTZ_CW_KICKS[tr]
            .iter()
            .map(|&(dx, dy)| (-dx, -dy))
            .collect();
    }
    vec![(0, 0)]
}

#[derive(Clone)]
pub struct Rng {
    state: u32,
}

impl Rng {
    pub fn new(seed: u32) -> Self {
        Self {
            state: if seed == 0 { 1 } else { seed },
        }
    }

    pub fn next_f64(&mut self) -> f64 {
        self.state = self
            .state
            .wrapping_mul(1_664_525)
            .wrapping_add(1_013_904_223);
        f64::from(self.state) / 4_294_967_296.0
    }
}

pub fn split_surge_waves(total_lines: i32, waves: usize) -> Vec<i32> {
    if total_lines <= 0 || waves == 0 {
        return Vec::new();
    }
    let count = waves.min(total_lines as usize);
    let base = total_lines / count as i32;
    let mut rem = total_lines % count as i32;
    let mut out = Vec::with_capacity(count);
    for _ in 0..count {
        out.push(
            base + if rem > 0 {
                rem -= 1;
                1
            } else {
                0
            },
        );
    }
    out
}

pub struct ClearAttackResult {
    pub attack_this_clear: i32,
    pub released_surge: i32,
    pub new_b2b: i32,
    pub new_surge_charge: i32,
    pub new_combo: i32,
}

pub fn calc_clear_attack(
    cleared: i32,
    tspin_lv: i32,
    all_spin_mini: bool,
    perfect_clear: bool,
    b2b: i32,
    surge_charge: i32,
    combo: i32,
) -> ClearAttackResult {
    if cleared <= 0 {
        return ClearAttackResult {
            attack_this_clear: 0,
            released_surge: 0,
            new_b2b: b2b,
            new_surge_charge: surge_charge,
            new_combo: 0,
        };
    }

    let new_combo = combo + 1;
    let is_b2b = cleared == 4 || tspin_lv > 0 || (all_spin_mini && cleared > 0) || perfect_clear;

    let base_atk = if tspin_lv == 2 {
        cleared * 2
    } else if tspin_lv == 1 || all_spin_mini {
        (cleared - 1).max(0)
    } else {
        match cleared {
            4 => 4,
            3 => 2,
            2 => 1,
            _ => 0,
        }
    };

    let mut new_b2b = b2b;
    let mut new_surge_charge = surge_charge;
    let mut released_surge = 0;
    let mut b2b_bonus = 0;

    if is_b2b {
        new_b2b += 1;
        if new_b2b > 1 {
            b2b_bonus = 1;
        }
        let b2b_tier = new_b2b - 1;
        if b2b_tier >= 4 {
            new_surge_charge = new_surge_charge.max(b2b_tier);
        }
    } else {
        if surge_charge > 0 {
            released_surge = surge_charge;
            new_surge_charge = 0;
        }
        new_b2b = 0;
    }

    let combo_level = (new_combo - 1).max(0);
    let mut attack_this_clear = if base_atk == 0 {
        if combo_level > 0 {
            (f64::from(combo_level) * 1.25).ln_1p().floor() as i32
        } else {
            0
        }
    } else {
        (f64::from(base_atk + b2b_bonus) * (1.0 + 0.25 * f64::from(combo_level))).floor() as i32
    };
    if perfect_clear {
        attack_this_clear += 5;
    }

    ClearAttackResult {
        attack_this_clear,
        released_surge,
        new_b2b,
        new_surge_charge,
        new_combo,
    }
}
