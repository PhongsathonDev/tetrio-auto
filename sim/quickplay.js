"use strict";

const { makeRng } = require("./engine");

const ZENITH_FLOORS = [
  { floor: 1, name: "Hall of Beginnings", thresholdM: 0, incomingApm: 12, messiness: 0.30, gravity: 0.020 },
  { floor: 2, name: "The Hotel", thresholdM: 50, incomingApm: 18, messiness: 0.38, gravity: 0.025 },
  { floor: 3, name: "The Casino", thresholdM: 150, incomingApm: 24, messiness: 0.45, gravity: 0.030 },
  { floor: 4, name: "The Arena", thresholdM: 300, incomingApm: 32, messiness: 0.52, gravity: 0.035 },
  { floor: 5, name: "The Museum", thresholdM: 450, incomingApm: 42, messiness: 0.58, gravity: 0.045 },
  { floor: 6, name: "Abandoned Offices", thresholdM: 650, incomingApm: 54, messiness: 0.64, gravity: 0.055 },
  { floor: 7, name: "The Laboratory", thresholdM: 850, incomingApm: 68, messiness: 0.70, gravity: 0.070 },
  { floor: 8, name: "The Core", thresholdM: 1100, incomingApm: 84, messiness: 0.76, gravity: 0.090 },
  { floor: 9, name: "Corruption", thresholdM: 1350, incomingApm: 102, messiness: 0.82, gravity: 0.120 },
  { floor: 10, name: "Platform of the Gods", thresholdM: 1650, incomingApm: 122, messiness: 0.88, gravity: 0.160 }
];

class QuickPlaySim {
  constructor(seed, opts = {}) {
    this.expert = !!opts.expert;
    this.overrideApm = opts.incomingApm != null ? Number(opts.incomingApm) : null;
    this.baseGravity = opts.baseGravity != null ? Number(opts.baseGravity) : 0.02;
    this.incomingDelayMs = opts.incomingDelayMs != null ? Number(opts.incomingDelayMs) : 450;

    this.altitude = 0;
    this.floor = 1;
    this.climbSpeed = 1.0;
    this.peakClimbSpeed = 1.0;
    this.climbSpeedSum = 0;
    this.frames = 0;
    this.kos = 0;
    this.koProgress = 0;
    this.fatigueStage = 0;
    this.garbageMult = 1.0;
    this.hyperspeed = false;
    this.floorTimesSec = [0];

    this._prevAttackSent = 0;
    this._prevLinesCancelled = 0;
    this._attackRng = makeRng((seed + 7919) >>> 0);

    const f1Apm = (this.overrideApm != null ? this.overrideApm : ZENITH_FLOORS[0].incomingApm) * (this.expert ? 1.25 : 1.0);
    if (f1Apm > 0) {
      const jitter = 0.7 + this._attackRng() * 0.6;
      this._nextAttackAtMs = Math.min(12000, Math.max(2500, (4.0 / f1Apm) * 60000 * jitter));
    } else {
      this._nextAttackAtMs = Infinity;
    }
  }

  _nextPacket() {
    const u = this._attackRng();
    let base;
    if (u < 0.14) base = 2;
    else if (u < 0.56) base = 4;
    else if (u < 0.80) base = 5;
    else if (u < 0.92) base = 6;
    else base = this.floor >= 6 ? 8 : 6;
    return Math.max(1, Math.round(base * this.garbageMult));
  }

  step(engine, nowMs, frameMs) {
    const dtSec = frameMs / 1000;
    const timeSec = nowMs / 1000;

    // 1. Passive climb & Climb Speed decay
    this.altitude += this.climbSpeed * 0.25 * dtSec;
    if (this.climbSpeed > 1.0) {
      const decay = 0.035 * Math.pow(this.climbSpeed - 1.0, 1.35) * dtSec;
      this.climbSpeed = Math.max(1.0, this.climbSpeed - decay);
    }
    this.climbSpeedSum += this.climbSpeed;
    this.frames += 1;

    // 2. Offense / Cancel -> Climb Speed, Bonus Altitude, and KOs
    const sent = engine.attackSent - this._prevAttackSent;
    const cancelled = engine.stats.linesCancelled - this._prevLinesCancelled;
    this._prevAttackSent = engine.attackSent;
    this._prevLinesCancelled = engine.stats.linesCancelled;

    const cancelWeight = this.expert ? 0.0 : 0.5;
    const effective = sent + cancelWeight * cancelled;
    if (effective > 0) {
      this.altitude += this.climbSpeed * 0.25 * effective;
      const gain = effective * (0.14 / (1.0 + 0.07 * (this.climbSpeed - 1.0)));
      this.climbSpeed += gain;
      if (this.climbSpeed > this.peakClimbSpeed) {
        this.peakClimbSpeed = this.climbSpeed;
      }
    }

    if (sent > 0) {
      this.koProgress += sent;
      const threshold = sent >= 8 ? 18 : 24;
      while (this.koProgress >= threshold) {
        this.koProgress -= threshold;
        this.kos += 1;
        this.altitude += this.climbSpeed * 0.25 * 15.0;
        this.climbSpeed += 0.65 / (1.0 + 0.07 * (this.climbSpeed - 1.0));
        if (this.climbSpeed > this.peakClimbSpeed) {
          this.peakClimbSpeed = this.climbSpeed;
        }
      }
    }

    // 3. Hyperspeed check
    if (
      !this.hyperspeed &&
      ((this.floor <= 2 && this.climbSpeed >= 8.0) ||
        (this.floor <= 5 && this.climbSpeed >= 9.0))
    ) {
      this.hyperspeed = true;
    }

    // 4. Floor progression & gravity scaling
    while (this.floor < 10 && this.altitude >= ZENITH_FLOORS[this.floor].thresholdM) {
      this.floor += 1;
      this.floorTimesSec.push(Math.round(timeSec * 100) / 100);
    }
    const spec = ZENITH_FLOORS[this.floor - 1];
    if (Math.abs(this.baseGravity - 0.02) < 1e-6) {
      engine.gravity = spec.gravity;
    }

    // 5. Fatigue schedule (8:00, 9:00, 10:00, 11:00, 12:00)
    if (this.fatigueStage === 0 && timeSec >= 480) {
      this.fatigueStage = 1;
      engine.addSolidGarbage(2);
    }
    if (this.fatigueStage === 1 && timeSec >= 540) {
      this.fatigueStage = 2;
      this.garbageMult = 1.25;
    }
    if (this.fatigueStage === 2 && timeSec >= 600) {
      this.fatigueStage = 3;
      engine.addSolidGarbage(3);
    }
    if (this.fatigueStage === 3 && timeSec >= 660) {
      this.fatigueStage = 4;
      this.garbageMult = 1.50;
    }
    if (this.fatigueStage === 4 && timeSec >= 720) {
      this.fatigueStage = 5;
      engine.addSolidGarbage(5);
    }

    // 6. Incoming garbage with Windup splitting for >= 8 lines
    if (engine.playing && nowMs >= this._nextAttackAtMs) {
      const apm = (this.overrideApm != null ? this.overrideApm : spec.incomingApm) * (this.expert ? 1.25 : 1.0);
      if (apm > 0) {
        const totalLines = this._nextPacket();
        const mess = this.expert ? Math.min(0.95, spec.messiness + 0.12) : spec.messiness;
        if (totalLines >= 8) {
          let rem = totalLines;
          let chunkIdx = 0;
          while (rem > 0) {
            const chunk = Math.min(4, rem);
            engine.queueIncomingGarbage(chunk, this.incomingDelayMs + chunkIdx * 450, mess);
            rem -= chunk;
            chunkIdx++;
          }
        } else {
          engine.queueIncomingGarbage(totalLines, this.incomingDelayMs, mess);
        }
        const baseMs = (totalLines / apm) * 60000;
        const jitter = 0.65 + this._attackRng() * 0.70;
        this._nextAttackAtMs = nowMs + baseMs * jitter;
      } else {
        this._nextAttackAtMs = Infinity;
      }
    }
  }

  stats() {
    const avgCsp = this.frames > 0 ? this.climbSpeedSum / this.frames : 1.0;
    return {
      altitude: +(this.altitude).toFixed(2),
      maxFloor: this.floor,
      floorName: ZENITH_FLOORS[this.floor - 1].name,
      peakClimbSpeed: +(this.peakClimbSpeed).toFixed(2),
      avgClimbSpeed: +(avgCsp).toFixed(2),
      kos: this.kos,
      fatigueStage: this.fatigueStage,
      hyperspeed: this.hyperspeed,
      floorTimesSec: this.floorTimesSec.slice()
    };
  }
}

module.exports = { ZENITH_FLOORS, QuickPlaySim };
