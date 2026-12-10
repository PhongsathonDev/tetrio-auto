#![forbid(unsafe_code)]

use crate::engine::TetrioSimEngine;
use crate::rules::Rng;
use serde::Serialize;

pub struct FloorSpec {
    pub name: &'static str,
    pub threshold_m: f64,
    pub incoming_apm: f64,
    pub messiness: f64,
    pub gravity: f64,
}

pub const ZENITH_FLOORS: [FloorSpec; 10] = [
    FloorSpec {
        name: "Hall of Beginnings",
        threshold_m: 0.0,
        incoming_apm: 12.0,
        messiness: 0.30,
        gravity: 0.020,
    },
    FloorSpec {
        name: "The Hotel",
        threshold_m: 50.0,
        incoming_apm: 18.0,
        messiness: 0.38,
        gravity: 0.050,
    },
    FloorSpec {
        name: "The Casino",
        threshold_m: 150.0,
        incoming_apm: 24.0,
        messiness: 0.45,
        gravity: 0.090,
    },
    FloorSpec {
        name: "The Arena",
        threshold_m: 300.0,
        incoming_apm: 32.0,
        messiness: 0.52,
        gravity: 0.130,
    },
    FloorSpec {
        name: "The Museum",
        threshold_m: 450.0,
        incoming_apm: 42.0,
        messiness: 0.58,
        gravity: 0.180,
    },
    FloorSpec {
        name: "Abandoned Offices",
        threshold_m: 650.0,
        incoming_apm: 54.0,
        messiness: 0.64,
        gravity: 0.250,
    },
    FloorSpec {
        name: "The Laboratory",
        threshold_m: 850.0,
        incoming_apm: 68.0,
        messiness: 0.70,
        gravity: 0.300,
    },
    FloorSpec {
        name: "The Core",
        threshold_m: 1100.0,
        incoming_apm: 84.0,
        messiness: 0.76,
        gravity: 0.340,
    },
    FloorSpec {
        name: "Corruption",
        threshold_m: 1350.0,
        incoming_apm: 102.0,
        messiness: 0.82,
        gravity: 0.400,
    },
    FloorSpec {
        name: "Platform of the Gods",
        threshold_m: 1650.0,
        incoming_apm: 122.0,
        messiness: 0.88,
        gravity: 0.480,
    },
];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickPlayStats {
    pub altitude: f64,
    pub max_floor: usize,
    pub floor_name: String,
    pub peak_climb_speed: f64,
    pub avg_climb_speed: f64,
    pub kos: i32,
    pub fatigue_stage: usize,
    pub hyperspeed: bool,
    pub floor_times_sec: Vec<f64>,
}

pub struct QuickPlaySim {
    pub expert: bool,
    pub override_apm: Option<f64>,
    pub base_gravity: f64,
    pub incoming_delay_ms: f64,
    pub altitude: f64,
    pub floor: usize,
    pub climb_speed: f64,
    pub peak_climb_speed: f64,
    pub climb_speed_sum: f64,
    pub frames: u64,
    pub kos: i32,
    pub ko_progress: i32,
    pub fatigue_stage: usize,
    pub garbage_mult: f64,
    pub hyperspeed: bool,
    pub floor_times_sec: Vec<f64>,
    prev_attack_sent: i32,
    prev_lines_cancelled: i32,
    attack_rng: Rng,
    next_attack_at_ms: f64,
}

impl QuickPlaySim {
    pub fn new(
        seed: u32,
        expert: bool,
        override_apm: Option<f64>,
        base_gravity: f64,
        incoming_delay_ms: f64,
    ) -> Self {
        let mut attack_rng = Rng::new(seed.wrapping_add(7919));
        let f1_apm =
            override_apm.unwrap_or(ZENITH_FLOORS[0].incoming_apm) * if expert { 1.25 } else { 1.0 };
        let first_at = if f1_apm > 0.0 {
            let jitter = 0.7 + attack_rng.next_f64() * 0.6;
            ((4.0 / f1_apm) * 60_000.0 * jitter).clamp(2500.0, 12_000.0)
        } else {
            f64::INFINITY
        };
        Self {
            expert,
            override_apm,
            base_gravity,
            incoming_delay_ms,
            altitude: 0.0,
            floor: 1,
            climb_speed: 1.0,
            peak_climb_speed: 1.0,
            climb_speed_sum: 0.0,
            frames: 0,
            kos: 0,
            ko_progress: 0,
            fatigue_stage: 0,
            garbage_mult: 1.0,
            hyperspeed: false,
            floor_times_sec: vec![0.0],
            prev_attack_sent: 0,
            prev_lines_cancelled: 0,
            attack_rng,
            next_attack_at_ms: first_at,
        }
    }

    fn next_packet(&mut self) -> i32 {
        let u = self.attack_rng.next_f64();
        let base = if u < 0.14 {
            2
        } else if u < 0.56 {
            4
        } else if u < 0.80 {
            5
        } else if u < 0.92 {
            6
        } else {
            // Triggers Windup (>= 8 lines) on higher floors
            if self.floor >= 6 { 8 } else { 6 }
        };
        let scaled = ((f64::from(base)) * self.garbage_mult).round() as i32;
        scaled.max(1)
    }

    pub fn step(&mut self, eng: &mut TetrioSimEngine, now_ms: f64, frame_ms: f64) {
        let dt_sec = frame_ms / 1000.0;
        let time_sec = now_ms / 1000.0;

        // 1. Passive climb & Climb Speed decay
        self.altitude += self.climb_speed * 0.25 * dt_sec;
        if self.climb_speed > 1.0 {
            let decay = 0.035 * (self.climb_speed - 1.0).powf(1.35) * dt_sec;
            self.climb_speed = (self.climb_speed - decay).max(1.0);
        }
        self.climb_speed_sum += self.climb_speed;
        self.frames += 1;

        // 2. Offense / Cancel -> Climb Speed, Bonus Altitude, and KOs
        let sent = eng.attack_sent - self.prev_attack_sent;
        let cancelled = eng.stats.lines_cancelled - self.prev_lines_cancelled;
        self.prev_attack_sent = eng.attack_sent;
        self.prev_lines_cancelled = eng.stats.lines_cancelled;

        let cancel_weight = if self.expert { 0.0 } else { 0.5 };
        let effective = f64::from(sent) + cancel_weight * f64::from(cancelled);
        if effective > 0.0 {
            self.altitude += self.climb_speed * 0.25 * effective;
            let gain = effective * (0.14 / (1.0 + 0.07 * (self.climb_speed - 1.0)));
            self.climb_speed += gain;
            if self.climb_speed > self.peak_climb_speed {
                self.peak_climb_speed = self.climb_speed;
            }
        }

        if sent > 0 {
            self.ko_progress += sent;
            let threshold = if sent >= 8 { 18 } else { 24 };
            while self.ko_progress >= threshold {
                self.ko_progress -= threshold;
                self.kos += 1;
                // KO grants 15 attack-equivalent bonus altitude
                self.altitude += self.climb_speed * 0.25 * 15.0;
                self.climb_speed += 0.65 / (1.0 + 0.07 * (self.climb_speed - 1.0));
                if self.climb_speed > self.peak_climb_speed {
                    self.peak_climb_speed = self.climb_speed;
                }
            }
        }

        // 3. Hyperspeed check (high climb speed on early floors)
        if !self.hyperspeed
            && ((self.floor <= 2 && self.climb_speed >= 8.0)
                || (self.floor <= 5 && self.climb_speed >= 9.0))
        {
            self.hyperspeed = true;
        }

        // 4. Floor progression & gravity scaling
        while self.floor < 10 && self.altitude >= ZENITH_FLOORS[self.floor].threshold_m {
            self.floor += 1;
            self.floor_times_sec
                .push((time_sec * 100.0).round() / 100.0);
        }
        let spec = &ZENITH_FLOORS[self.floor - 1];
        if (self.base_gravity - 0.02).abs() < 1e-6 {
            eng.gravity = spec.gravity;
        }

        // 5. Fatigue schedule (8:00, 9:00, 10:00, 11:00, 12:00)
        if self.fatigue_stage == 0 && time_sec >= 480.0 {
            self.fatigue_stage = 1;
            eng.add_solid_garbage(2);
        }
        if self.fatigue_stage == 1 && time_sec >= 540.0 {
            self.fatigue_stage = 2;
            self.garbage_mult = 1.25;
        }
        if self.fatigue_stage == 2 && time_sec >= 600.0 {
            self.fatigue_stage = 3;
            eng.add_solid_garbage(3);
        }
        if self.fatigue_stage == 3 && time_sec >= 660.0 {
            self.fatigue_stage = 4;
            self.garbage_mult = 1.50;
        }
        if self.fatigue_stage == 4 && time_sec >= 720.0 {
            self.fatigue_stage = 5;
            eng.add_solid_garbage(5);
        }

        // 6. Incoming garbage with Windup splitting for >= 8 lines
        if eng.playing && now_ms >= self.next_attack_at_ms {
            let apm = self.override_apm.unwrap_or(spec.incoming_apm)
                * if self.expert { 1.25 } else { 1.0 };
            if apm > 0.0 {
                let total_lines = self.next_packet();
                let mess = if self.expert {
                    (spec.messiness + 0.12).min(0.95)
                } else {
                    spec.messiness
                };
                if total_lines >= 8 {
                    let mut rem = total_lines;
                    let mut chunk_idx = 0;
                    while rem > 0 {
                        let chunk = rem.min(4);
                        eng.queue_incoming_garbage(
                            chunk,
                            self.incoming_delay_ms + f64::from(chunk_idx) * 450.0,
                            mess,
                        );
                        rem -= chunk;
                        chunk_idx += 1;
                    }
                } else {
                    eng.queue_incoming_garbage(total_lines, self.incoming_delay_ms, mess);
                }
                let base_ms = (f64::from(total_lines) / apm) * 60_000.0;
                let jitter = 0.65 + self.attack_rng.next_f64() * 0.70;
                self.next_attack_at_ms = now_ms + base_ms * jitter;
            } else {
                self.next_attack_at_ms = f64::INFINITY;
            }
        }
    }

    pub fn stats(&self) -> QuickPlayStats {
        let avg_csp = if self.frames > 0 {
            self.climb_speed_sum / (self.frames as f64)
        } else {
            1.0
        };
        QuickPlayStats {
            altitude: (self.altitude * 100.0).round() / 100.0,
            max_floor: self.floor,
            floor_name: ZENITH_FLOORS[self.floor - 1].name.to_string(),
            peak_climb_speed: (self.peak_climb_speed * 100.0).round() / 100.0,
            avg_climb_speed: (avg_csp * 100.0).round() / 100.0,
            kos: self.kos,
            fatigue_stage: self.fatigue_stage,
            hyperspeed: self.hyperspeed,
            floor_times_sec: self.floor_times_sec.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::{EngineOpts, FallingPiece};
    use crate::rules::Piece;

    #[test]
    fn quickplay_climb_floor_and_fatigue_solid_garbage() {
        let mut eng = TetrioSimEngine::new(&EngineOpts {
            seed: 42,
            scenario: "zen",
            ..Default::default()
        });
        let mut qp = QuickPlaySim::new(42, false, Some(0.0), 0.02, 450.0);

        // Simulate 1 second passive climb at Climb Speed 1.0 -> 0.25m
        let frame_ms = 1000.0 / 60.0;
        for i in 1..=60 {
            qp.step(&mut eng, (i as f64) * frame_ms, frame_ms);
        }
        assert!((qp.altitude - 0.25).abs() < 0.01);
        assert_eq!(qp.floor, 1);

        // Simulate sending 200 lines of attack -> should climb past Floor 2 (50m)
        eng.attack_sent += 200;
        qp.step(&mut eng, 1000.0 + frame_ms, frame_ms);
        assert!(qp.altitude >= 50.0);
        assert!(qp.floor >= 2);
        assert!(qp.kos >= 1);

        // Floor 6+ ramps >= 0.25G (high-G BFS), Floor 10 reaches >= 0.45G
        eng.attack_sent += 4000;
        qp.step(&mut eng, 2000.0 + frame_ms, frame_ms);
        assert_eq!(qp.floor, 10);
        assert!(eng.gravity >= 0.45);

        // Fatigue at 8:00 (480s) adds 2 un-clearable solid garbage rows
        qp.step(&mut eng, 480_000.0, frame_ms);
        assert_eq!(qp.fatigue_stage, 1);
        assert!(eng.board[eng.total_rows - 1].iter().all(|&v| v == b'#'));
        assert!(eng.board[eng.total_rows - 2].iter().all(|&v| v == b'#'));

        // Locking a piece should NOT clear the solid garbage rows
        eng.falling = Some(FallingPiece {
            piece: Piece::O,
            x: 4,
            y: (eng.total_rows - 4) as f64 - 0.02,
            r: 0,
            locking: 0,
            lock_resets: 0,
            lowest_row: (eng.total_rows - 4) as i32,
        });
        eng.lock_piece(false);
        assert!(eng.board[eng.total_rows - 1].iter().all(|&v| v == b'#'));
        assert!(eng.board[eng.total_rows - 2].iter().all(|&v| v == b'#'));

        // Fatigue stages 2..5 (9:00..12:00) -> 1.50x mult and 10 total solid rows
        qp.step(&mut eng, 540_000.0, frame_ms);
        assert_eq!(qp.fatigue_stage, 2);
        assert!((qp.garbage_mult - 1.25).abs() < 1e-6);
        qp.step(&mut eng, 600_000.0, frame_ms);
        assert_eq!(qp.fatigue_stage, 3);
        qp.step(&mut eng, 660_000.0, frame_ms);
        assert_eq!(qp.fatigue_stage, 4);
        assert!((qp.garbage_mult - 1.50).abs() < 1e-6);
        qp.step(&mut eng, 720_000.0, frame_ms);
        assert_eq!(qp.fatigue_stage, 5);
        for row in &eng.board[(eng.total_rows - 10)..eng.total_rows] {
            assert!(row.iter().all(|&v| v == b'#'));
        }
    }

    #[test]
    fn quickplay_expert_ignores_cancel_bonus() {
        let mut eng = TetrioSimEngine::new(&EngineOpts {
            seed: 7,
            scenario: "zen",
            ..Default::default()
        });
        let mut qp = QuickPlaySim::new(7, true, Some(0.0), 0.02, 450.0);
        let frame_ms = 1000.0 / 60.0;
        eng.stats.lines_cancelled += 20;
        qp.step(&mut eng, frame_ms, frame_ms);
        assert!((qp.climb_speed - 1.0).abs() < 1e-6);
        assert!((qp.altitude - 0.25 * frame_ms / 1000.0).abs() < 1e-6);
    }

    #[test]
    fn planner_ignores_solid_garbage_rows_as_clearable() {
        let mut eng = TetrioSimEngine::new(&EngineOpts {
            seed: 11,
            scenario: "zen",
            ..Default::default()
        });
        eng.add_solid_garbage(2);
        let bb = eng.bitboard();
        assert_eq!(
            bb.solid_rows & (1u64 << (eng.total_rows - 1)),
            1u64 << (eng.total_rows - 1)
        );
        assert_eq!(
            bb.solid_rows & (1u64 << (eng.total_rows - 2)),
            1u64 << (eng.total_rows - 2)
        );
        let mut bot = crate::bot::BotPlayer::new(
            crate::bot::BotCfg::new("bot", "master", "clean", 28.0, true, true),
            11,
        );
        let frame_ms = 1000.0 / 60.0;
        let mut t = 0.0;
        while eng.stats.piecesplaced == 0 && t < 5000.0 {
            t += frame_ms;
            while bot.next_loop_at <= t {
                let lt = bot.next_loop_at;
                bot.tick(&mut eng, lt);
                bot.next_loop_at = lt + 8.0;
            }
            eng.step_frame(t);
        }
        assert_eq!(eng.stats.piecesplaced, 1);
        assert_eq!(eng.stats.lines, 0);
        assert!(eng.board[eng.total_rows - 1].iter().all(|&v| v == b'#'));
        assert!(eng.board[eng.total_rows - 2].iter().all(|&v| v == b'#'));
    }
}
