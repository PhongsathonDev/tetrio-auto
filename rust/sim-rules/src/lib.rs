//! JS bindings for `sim_units/`: generated from the signatures in `port.rs` by rust-anything.
//! Regenerate with `rust-anything refresh` after changing them.

use napi_derive::napi;

pub mod js;
pub mod port;
pub mod wire;

#[allow(unused_imports)]
use serde_json::Value;

fn panic_message(payload: &(dyn std::any::Any + Send)) -> String {
    payload
        .downcast_ref::<&str>()
        .map(|s| (*s).to_string())
        .or_else(|| payload.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "unknown panic".into())
}

#[allow(dead_code)]
fn run<T>(f: impl FnOnce() -> Result<T, String>) -> napi::Result<T> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(result) => result.map_err(napi::Error::from_reason),
        Err(payload) => Err(napi::Error::from_reason(format!(
            "Rust panic: {}",
            panic_message(&*payload)
        ))),
    }
}

/// `getPieceDef`.
#[napi(js_name = "getPieceDef")]
pub fn get_piece_def(piece_type: String, r: f64) -> napi::Result<String> {
    run(move || {
        let out = port::get_piece_def(piece_type, r)?;
        crate::js::to_json(&out)
    })
}

/// `getPieceCells`.
#[napi(js_name = "getPieceCells")]
pub fn get_piece_cells(piece_type: String, r: f64) -> napi::Result<String> {
    run(move || {
        let out = port::get_piece_cells(piece_type, r)?;
        crate::js::to_json(&out)
    })
}

/// `getKickTable`.
#[napi(js_name = "getKickTable")]
pub fn get_kick_table(piece_type: String, from_r: f64, to_r: f64) -> napi::Result<String> {
    run(move || {
        let out = port::get_kick_table(piece_type, from_r, to_r)?;
        crate::js::to_json(&out)
    })
}

/// `nextRngState`.
#[napi(js_name = "nextRngState")]
pub fn next_rng_state(state: f64) -> napi::Result<f64> {
    run(move || {
        let out = port::next_rng_state(state)?;
        Ok(out)
    })
}

/// `splitSurgeWaves`.
#[napi(js_name = "splitSurgeWaves")]
pub fn split_surge_waves(total_lines: f64, waves: Option<f64>) -> napi::Result<Vec<f64>> {
    run(move || {
        let out = port::split_surge_waves(total_lines, waves)?;
        Ok(out)
    })
}

/// `calcClearAttack`.
#[napi(js_name = "calcClearAttack")]
pub fn calc_clear_attack(
    cleared: f64,
    tspin_lv: f64,
    all_spin_mini: bool,
    perfect_clear: bool,
    b2b: f64,
    surge_charge: f64,
    combo: f64,
) -> napi::Result<String> {
    run(move || {
        let out = port::calc_clear_attack(
            cleared,
            tspin_lv,
            all_spin_mini,
            perfect_clear,
            b2b,
            surge_charge,
            combo,
        )?;
        crate::js::to_json(&out)
    })
}

// ---- the binary wire ------------------------------------------------------------------------

type WireBuffers = (
    napi::bindgen_prelude::Uint8Array,
    napi::bindgen_prelude::Uint8Array,
    napi::bindgen_prelude::Uint32Array,
);

thread_local! {
    static WIRE: std::cell::RefCell<Option<WireBuffers>> = const { std::cell::RefCell::new(None) };
    static PENDING: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
    static SCRATCH: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Registers the argument, result and argument-length buffers `index.cjs` uses.
#[napi(js_name = "rustAnythingWireInit")]
pub fn rust_anything_wire_init(
    input: napi::bindgen_prelude::Uint8Array,
    output: napi::bindgen_prelude::Uint8Array,
    mut len: napi::bindgen_prelude::Uint32Array,
) {
    WIRE.with(|w| {
        let mut w = w.borrow_mut();
        if let Some((_, _, old)) = w.as_mut() {
            // SAFETY: the call is synchronous; JS does not touch `wLen` until it returns.
            let old = unsafe { old.as_mut() };
            if let Some(owner) = old.get_mut(1) {
                *owner = 0;
            }
        }
        // SAFETY: the call is synchronous; JS does not touch `wLen` until it returns.
        if let Some(owner) = unsafe { len.as_mut() }.get_mut(1) {
            *owner = 1;
        }
        *w = Some((input, output, len));
    });
}

/// Copies a result that did not fit into the (now larger) result buffer.
#[napi(js_name = "rustAnythingWireFlush")]
pub fn rust_anything_wire_flush() -> f64 {
    let bytes = PENDING.with(|p| std::mem::take(&mut *p.borrow_mut()));
    WIRE.with(|w| {
        let mut w = w.borrow_mut();
        let Some((_, output, _)) = w.as_mut() else {
            return -1.0;
        };
        // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
        let out = unsafe { output.as_mut() };
        let n = bytes.len().min(out.len());
        out[..n].copy_from_slice(&bytes[..n]);
        n as f64
    })
}

/// Reads the argument bytes (`wLen[0]` of them), runs `f`, and writes its result; a negative
/// return is the size of a result that did not fit, kept for `rustAnythingWireFlush`.
fn wire_io(
    f: impl FnOnce(&mut wire::Reader, &mut wire::Writer) -> Result<(), String>,
) -> napi::Result<f64> {
    WIRE.with(|cell| {
        let mut guard = cell.borrow_mut();
        let Some((input, output, len)) = guard.as_mut() else {
            return Err(napi::Error::from_reason(
                "rust-anything: the wire buffers are not registered",
            ));
        };
        let len = (len.first().copied().unwrap_or(0) as usize).min(input.len());
        let mut w = wire::Writer(SCRATCH.with(|s| std::mem::take(&mut *s.borrow_mut())));
        w.0.clear();
        let result = run(|| f(&mut wire::Reader::new(&input[..len]), &mut w));
        let keep = |w: wire::Writer| SCRATCH.with(|s| *s.borrow_mut() = w.0);
        match result {
            // A result of another shape than the TS type: JS runs the call through JSON.
            Err(e) if e.reason.starts_with(wire::MISMATCH) => {
                keep(w);
                return Ok(f64::NAN);
            }
            Err(e) => {
                keep(w);
                let mut m = wire::Writer::default();
                m.string16(&e.reason);
                // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
                let out = unsafe { output.as_mut() };
                if m.0.len() > out.len() {
                    return Err(e);
                }
                out[..m.0.len()].copy_from_slice(&m.0);
                return Ok(f64::INFINITY);
            }
            Ok(()) => {}
        }
        // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
        let out = unsafe { output.as_mut() };
        let n = w.0.len();
        if n > out.len() {
            PENDING.with(|p| *p.borrow_mut() = w.0);
            return Ok(-(n as f64));
        }
        out[..n].copy_from_slice(&w.0);
        keep(w);
        Ok(n as f64)
    })
}

static S_GET_PIECE_DEF_OUT: wire::Schema = wire::Schema::Obj(&[
    ("dx", wire::Schema::Num),
    ("dy", wire::Schema::Num),
    (
        "data",
        wire::Schema::List(&wire::Schema::List(&wire::Schema::Num)),
    ),
]);

/// `getPieceDef` over the binary wire.
#[napi(js_name = "getPieceDefWire")]
pub fn get_piece_def_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let piece_type: String = r.string16()?;
        let r: f64 = r.f64()?;
        let out = &port::get_piece_def(piece_type, r)?;
        wire::write_value(w, out, &S_GET_PIECE_DEF_OUT)?;
        Ok(())
    })
}

/// `getPieceCells` over the binary wire.
#[napi(js_name = "getPieceCellsWire")]
pub fn get_piece_cells_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let piece_type: String = r.string16()?;
        let r: f64 = r.f64()?;
        let out = &port::get_piece_cells(piece_type, r)?;
        w.tag(1);
        w.count(out.len());
        for x0 in out.iter() {
            w.tag(1);
            w.count(x0.len());
            for x1 in x0.iter() {
                w.f64(*x1);
            }
        }
        Ok(())
    })
}

static S_GET_KICK_TABLE_OUT: wire::Schema =
    wire::Schema::List(&wire::Schema::List(&wire::Schema::Num));

/// `getKickTable` over the binary wire.
#[napi(js_name = "getKickTableWire")]
pub fn get_kick_table_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let piece_type: String = r.string16()?;
        let from_r: f64 = r.f64()?;
        let to_r: f64 = r.f64()?;
        let out = &port::get_kick_table(piece_type, from_r, to_r)?;
        wire::write_value(w, out, &S_GET_KICK_TABLE_OUT)?;
        Ok(())
    })
}

/// `nextRngState` over the binary wire.
#[napi(js_name = "nextRngStateWire")]
pub fn next_rng_state_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let state: f64 = r.f64()?;
        let out = &port::next_rng_state(state)?;
        w.f64(*out);
        Ok(())
    })
}

/// `splitSurgeWaves` over the binary wire.
#[napi(js_name = "splitSurgeWavesWire")]
pub fn split_surge_waves_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let total_lines: f64 = r.f64()?;
        let waves: Option<f64> = r.opt_js(|r| r.f64())?;
        let out = &port::split_surge_waves(total_lines, waves)?;
        w.tag(1);
        w.count(out.len());
        for x0 in out.iter() {
            w.f64(*x0);
        }
        Ok(())
    })
}

static S_CALC_CLEAR_ATTACK_OUT: wire::Schema = wire::Schema::Obj(&[
    ("attackThisClear", wire::Schema::Num),
    ("releasedSurge", wire::Schema::Num),
    ("newB2b", wire::Schema::Num),
    ("newSurgeCharge", wire::Schema::Num),
    ("newCombo", wire::Schema::Num),
    ("isB2bClear", wire::Schema::Bool),
]);

/// `calcClearAttack` over the binary wire.
#[napi(js_name = "calcClearAttackWire")]
pub fn calc_clear_attack_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let cleared: f64 = r.f64()?;
        let tspin_lv: f64 = r.f64()?;
        let all_spin_mini: bool = r.bool()?;
        let perfect_clear: bool = r.bool()?;
        let b2b: f64 = r.f64()?;
        let surge_charge: f64 = r.f64()?;
        let combo: f64 = r.f64()?;
        let out = &port::calc_clear_attack(
            cleared,
            tspin_lv,
            all_spin_mini,
            perfect_clear,
            b2b,
            surge_charge,
            combo,
        )?;
        wire::write_value(w, out, &S_CALC_CLEAR_ATTACK_OUT)?;
        Ok(())
    })
}
