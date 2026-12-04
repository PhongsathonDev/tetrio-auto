mod eval;
mod search;
mod strategies;

pub use eval::{BOARD_W, BitBoard, MAX_ROWS};
pub use search::{HumanStyleCfg, choose_placement};
pub use strategies::{StrategyKind, hold_margin_adjust};
