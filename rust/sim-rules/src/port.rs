//! The Rust port of `sim_units/`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Map, Value, json};

type PieceDef = (&'static str, i32, i32, &'static [[[i32; 2]; 4]]);

const PIECE_DEFS: [PieceDef; 7] = [
    (
        "t",
        1,
        1,
        &[
            [[1, 0], [0, 1], [1, 1], [2, 1]],
            [[2, 1], [1, 0], [1, 1], [1, 2]],
            [[1, 2], [2, 1], [1, 1], [0, 1]],
            [[0, 1], [1, 2], [1, 1], [1, 0]],
        ],
    ),
    (
        "i",
        1,
        1,
        &[
            [[0, 1], [1, 1], [2, 1], [3, 1]],
            [[2, 0], [2, 1], [2, 2], [2, 3]],
            [[0, 2], [1, 2], [2, 2], [3, 2]],
            [[1, 0], [1, 1], [1, 2], [1, 3]],
        ],
    ),
    ("o", 0, 0, &[[[0, 0], [1, 0], [0, 1], [1, 1]]]),
    (
        "l",
        1,
        1,
        &[
            [[2, 0], [0, 1], [1, 1], [2, 1]],
            [[1, 0], [1, 1], [1, 2], [2, 2]],
            [[0, 1], [1, 1], [2, 1], [0, 2]],
            [[0, 0], [1, 0], [1, 1], [1, 2]],
        ],
    ),
    (
        "j",
        1,
        1,
        &[
            [[0, 0], [0, 1], [1, 1], [2, 1]],
            [[1, 0], [2, 0], [1, 1], [1, 2]],
            [[0, 1], [1, 1], [2, 1], [2, 2]],
            [[1, 0], [1, 1], [1, 2], [0, 2]],
        ],
    ),
    (
        "s",
        1,
        1,
        &[
            [[1, 0], [2, 0], [0, 1], [1, 1]],
            [[1, 0], [1, 1], [2, 1], [2, 2]],
            [[1, 1], [2, 1], [0, 2], [1, 2]],
            [[0, 0], [0, 1], [1, 1], [1, 2]],
        ],
    ),
    (
        "z",
        1,
        1,
        &[
            [[0, 0], [1, 0], [1, 1], [2, 1]],
            [[2, 0], [1, 1], [2, 1], [1, 2]],
            [[0, 1], [1, 1], [1, 2], [2, 2]],
            [[1, 0], [0, 1], [1, 1], [0, 2]],
        ],
    ),
];

const JLSTZ_CW_KICKS: [[[i32; 2]; 5]; 4] = [
    [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
    [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
    [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
];

const KICKS_180: [[[i32; 2]; 6]; 4] = [
    [[0, 0], [0, -1], [1, -1], [-1, -1], [1, 0], [-1, 0]],
    [[0, 0], [1, 0], [1, -2], [1, -1], [0, -2], [0, -1]],
    [[0, 0], [0, 1], [-1, -1], [1, -1], [-1, 0], [1, 0]],
    [[0, 0], [-1, 0], [-1, -2], [-1, -1], [0, -2], [0, -1]],
];

fn lookup_piece(piece_type: &str) -> Option<PieceDef> {
    let key = piece_type.to_lowercase();
    PIECE_DEFS
        .iter()
        .find(|&&(name, _, _, _)| name == key)
        .copied()
}

fn exact_rot_index(r: f64) -> Option<usize> {
    let idx = ((r % 4.0) + 4.0) % 4.0;
    if idx.is_finite() && idx.fract() == 0.0 && (0.0..4.0).contains(&idx) {
        Some(idx as usize)
    } else {
        None
    }
}

fn to_uint32(x: f64) -> u32 {
    if !x.is_finite() || x == 0.0 {
        0
    } else {
        x.trunc().rem_euclid(4_294_967_296.0) as u32
    }
}

fn pairs_to_json(pairs: &[[i32; 2]]) -> Value {
    Value::Array(
        pairs
            .iter()
            .map(|&[x, y]| Value::Array(vec![Value::from(x), Value::from(y)]))
            .collect(),
    )
}

/// Port of `getPieceDef` (`sim_units/rules.js:104`).
pub fn get_piece_def(piece_type: String, r: f64) -> Result<Value, String> {
    let (_, dx, dy, rots) = lookup_piece(&piece_type)
        .ok_or_else(|| format!("Error: Unknown piece type: {piece_type}"))?;
    let data = if rots.len() == 1 {
        pairs_to_json(&rots[0])
    } else if let Some(idx) = exact_rot_index(r) {
        pairs_to_json(&rots[idx])
    } else {
        js::undefined()
    };
    let mut out = Map::new();
    out.insert("dx".into(), Value::from(dx));
    out.insert("dy".into(), Value::from(dy));
    out.insert("data".into(), data);
    Ok(Value::Object(out))
}

/// Port of `getPieceCells` (`sim_units/rules.js:119`).
pub fn get_piece_cells(piece_type: String, r: f64) -> Result<Vec<Vec<f64>>, String> {
    let (_, dx, dy, rots) = lookup_piece(&piece_type)
        .ok_or_else(|| format!("Error: Unknown piece type: {piece_type}"))?;
    let cells = if rots.len() == 1 {
        &rots[0]
    } else if let Some(idx) = exact_rot_index(r) {
        &rots[idx]
    } else {
        return Err("TypeError: Cannot read properties of undefined (reading 'map')".into());
    };
    Ok(cells
        .iter()
        .map(|&[cx, cy]| vec![f64::from(cx - dx), f64::from(cy - dy)])
        .collect())
}

/// Port of `getKickTable` (`sim_units/rules.js:130`).
pub fn get_kick_table(piece_type: String, from_r: f64, to_r: f64) -> Result<Value, String> {
    let t = piece_type.to_lowercase();
    if t == "o" {
        return Ok(json!([[0, 0]]));
    }
    let fr = ((from_r % 4.0) + 4.0) % 4.0;
    let tr = ((to_r % 4.0) + 4.0) % 4.0;
    let d = (tr - fr + 4.0) % 4.0;

    if d == 2.0 {
        if let Some(fi) = exact_rot_index(fr) {
            return Ok(pairs_to_json(&KICKS_180[fi]));
        }
        return Ok(js::undefined());
    }

    if t == "i" {
        if let (Some(fi), Some(ti)) = (exact_rot_index(fr), exact_rot_index(tr)) {
            let kicks: [[i32; 2]; 5] = match (fi, ti) {
                (0, 1) => [[0, 0], [1, 0], [-2, 0], [-2, 1], [1, -2]],
                (1, 0) => [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
                (1, 2) => [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
                (2, 1) => [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
                (2, 3) => [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
                (3, 2) => [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
                (3, 0) => [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
                (0, 3) => [[0, 0], [-1, 0], [2, 0], [2, 1], [-1, -2]],
                _ => return Ok(json!([[0, 0]])),
            };
            return Ok(pairs_to_json(&kicks));
        }
        return Ok(json!([[0, 0]]));
    }

    if d == 1.0 {
        if let Some(fi) = exact_rot_index(fr) {
            return Ok(pairs_to_json(&JLSTZ_CW_KICKS[fi]));
        }
        return Ok(js::undefined());
    }

    if d == 3.0 {
        if let Some(ti) = exact_rot_index(tr) {
            let negated = Value::Array(
                JLSTZ_CW_KICKS[ti]
                    .iter()
                    .map(|&[dx, dy]| {
                        Value::Array(vec![js::number(-f64::from(dx)), js::number(-f64::from(dy))])
                    })
                    .collect(),
            );
            return Ok(negated);
        }
        return Err("TypeError: Cannot read properties of undefined (reading 'map')".into());
    }

    Ok(json!([[0, 0]]))
}

/// Port of `nextRngState` (`sim_units/rules.js:147`).
pub fn next_rng_state(state: f64) -> Result<f64, String> {
    let s = to_uint32(state);
    let next = s.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
    Ok(f64::from(next))
}

/// Port of `splitSurgeWaves` (`sim_units/rules.js:156`).
pub fn split_surge_waves(total_lines: f64, waves: Option<f64>) -> Result<Vec<f64>, String> {
    let waves = waves.unwrap_or(3.0);
    if total_lines <= 0.0 || waves <= 0.0 || total_lines.is_nan() || waves.is_nan() {
        return Ok(Vec::new());
    }
    let count = total_lines.min(waves);
    if count > 100_000_000.0 {
        return Err("RangeError: Invalid array length".into());
    }
    let n = count.ceil() as usize;
    let base = (total_lines / count).floor();
    let mut rem = total_lines % count;
    let mut out = Vec::with_capacity(n);
    for _ in 0..n {
        let add = if rem > 0.0 { 1.0 } else { 0.0 };
        rem -= 1.0;
        out.push(base + add);
    }
    Ok(out)
}

/// Port of `calcClearAttack` (`sim_units/rules.js:178`).
pub fn calc_clear_attack(
    cleared: f64,
    tspin_lv: f64,
    all_spin_mini: bool,
    perfect_clear: bool,
    b2b: f64,
    surge_charge: f64,
    combo: f64,
) -> Result<Value, String> {
    let mut out = Map::new();
    if cleared <= 0.0 {
        out.insert("attackThisClear".into(), js::number(0.0));
        out.insert("releasedSurge".into(), js::number(0.0));
        out.insert("newB2b".into(), js::number(b2b));
        out.insert("newSurgeCharge".into(), js::number(surge_charge));
        out.insert("newCombo".into(), js::number(0.0));
        out.insert("isB2bClear".into(), Value::Bool(false));
        return Ok(Value::Object(out));
    }

    let new_combo = combo + 1.0;
    let is_b2b_clear =
        cleared == 4.0 || tspin_lv > 0.0 || (all_spin_mini && cleared > 0.0) || perfect_clear;

    let base_atk = if tspin_lv == 2.0 {
        cleared * 2.0
    } else if tspin_lv == 1.0 || all_spin_mini {
        let d = cleared - 1.0;
        if d.is_nan() {
            f64::NAN
        } else if d > 0.0 {
            d
        } else {
            0.0
        }
    } else if cleared == 4.0 {
        4.0
    } else if cleared == 3.0 {
        2.0
    } else if cleared == 2.0 {
        1.0
    } else {
        0.0
    };

    let new_b2b;
    let mut new_surge_charge = surge_charge;
    let mut released_surge = 0.0;
    let mut b2b_bonus = 0.0;

    if is_b2b_clear {
        new_b2b = b2b + 1.0;
        b2b_bonus = if new_b2b > 1.0 { 1.0 } else { 0.0 };
        let b2b_tier = new_b2b - 1.0;
        if b2b_tier >= 4.0 {
            new_surge_charge = if surge_charge.is_nan() || b2b_tier.is_nan() {
                f64::NAN
            } else {
                surge_charge.max(b2b_tier)
            };
        }
    } else {
        if surge_charge > 0.0 {
            released_surge = surge_charge;
            new_surge_charge = 0.0;
        }
        new_b2b = 0.0;
    }

    let combo_level = if (new_combo - 1.0).is_nan() {
        f64::NAN
    } else {
        0.0_f64.max(new_combo - 1.0)
    };
    let mut attack_this_clear = if base_atk == 0.0 {
        if combo_level > 0.0 {
            (combo_level * 1.25).ln_1p().floor()
        } else {
            0.0
        }
    } else {
        ((base_atk + b2b_bonus) * (1.0 + 0.25 * combo_level)).floor()
    };
    if perfect_clear {
        attack_this_clear += 5.0;
    }

    out.insert("attackThisClear".into(), js::number(attack_this_clear));
    out.insert("releasedSurge".into(), js::number(released_surge));
    out.insert("newB2b".into(), js::number(new_b2b));
    out.insert("newSurgeCharge".into(), js::number(new_surge_charge));
    out.insert("newCombo".into(), js::number(new_combo));
    out.insert("isB2bClear".into(), Value::Bool(is_b2b_clear));
    Ok(Value::Object(out))
}
