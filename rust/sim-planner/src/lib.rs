//! JS bindings for `sim_planner/`: generated from the signatures in `port.rs` by rust-anything.
//! Regenerate with `rust-anything refresh` after changing them.

use napi_derive::napi;

pub mod js;
pub mod port;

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

/// `evalPlacement`.
#[napi(js_name = "evalPlacement")]
pub fn eval_placement(board: String, piece_type: String, opts: String) -> napi::Result<String> {
    run(move || {
        let board = crate::js::from_json(&board)?;
        let opts = crate::js::from_json(&opts)?;
        let out = port::eval_placement(board, piece_type, opts)?;
        crate::js::to_json(&out)
    })
}

/// `chooseBestPlacement`.
#[napi(js_name = "chooseBestPlacement")]
pub fn choose_best_placement(
    board: String,
    piece_type: String,
    opts: String,
) -> napi::Result<String> {
    run(move || {
        let board = crate::js::from_json(&board)?;
        let opts = crate::js::from_json(&opts)?;
        let out = port::choose_best_placement(board, piece_type, opts)?;
        crate::js::to_json(&out)
    })
}
