mod eval;
mod search;
mod strategies;

pub use eval::{BOARD_W, BitBoard, MAX_ROWS};
pub use search::{
    CandidateSummary, GravitySearchCtx, HumanStyleCfg, PlanStep, choose_placement_traced, solve_pc,
};
pub use strategies::{StrategyKind, hold_margin_adjust};
