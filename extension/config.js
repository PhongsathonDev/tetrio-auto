/*
 * TETR.IO Auto - configuration, weights & human-style profiles
 *
 * Loaded after hook.js and strategies.js in the page's MAIN world.
 * Initializes window.__TA_CORE shared by planner.js, executor.js, and ui.js.
 */
(() => {
  "use strict";
  if (window.__TA_CORE) return;

  const TA = window.__TA;
  if (!TA) {
    console.warn("[TETR.IO Auto] hook missing");
    return;
  }

  const STRATEGIES = window.__TA_STRATEGIES;
  if (!STRATEGIES || !Object.keys(STRATEGIES).length) {
    console.warn("[TETR.IO Auto] strategies missing");
    return;
  }

  const LS_KEY = "__tetrio_auto_settings_v2";
  const MIN_ACT_MS = 6;
  const MAX_ACT_MS = 240;
  const SLIDER_MAX = 200;

  const DEFAULT_STRATEGY = STRATEGIES.clean ? "clean" : Object.keys(STRATEGIES)[0];
  const getStrategy = (key) => STRATEGIES[key] || STRATEGIES[DEFAULT_STRATEGY];

  const HUMAN_STYLES = {
    beginner: {
      label: "Beginner",
      beam: 2,
      thinkMin: 2.6,
      thinkMax: 4.5,
      pauseChance: 0.16,
      pauseMin: 150,
      pauseMax: 420,
      preDropMin: 0.85,
      preDropMax: 1.85,
      arrFactor: 0.82,
      temp: 8.5,
      maxGap: 12.5,
      slipChance: 0.09,
      slipGap: 20,
      moveFirstChance: 0.25,
      overshootChance: 0.05,
      use180Chance: 0.50,
      dasFinesseChance: 0.45,
      holdMarginMin: 34,
      holdMarginMax: 62
    },
    casual: {
      label: "Casual",
      beam: 3,
      thinkMin: 2.0,
      thinkMax: 3.6,
      pauseChance: 0.11,
      pauseMin: 110,
      pauseMax: 320,
      preDropMin: 0.65,
      preDropMax: 1.5,
      arrFactor: 0.68,
      temp: 6.0,
      maxGap: 9.0,
      slipChance: 0.05,
      slipGap: 15,
      moveFirstChance: 0.20,
      overshootChance: 0.03,
      use180Chance: 0.72,
      dasFinesseChance: 0.68,
      holdMarginMin: 28,
      holdMarginMax: 52
    },
    balanced: {
      label: "Balanced",
      beam: 5,
      thinkMin: 1.45,
      thinkMax: 2.7,
      pauseChance: 0.06,
      pauseMin: 75,
      pauseMax: 210,
      preDropMin: 0.45,
      preDropMax: 1.1,
      arrFactor: 0.54,
      temp: 3.6,
      maxGap: 5.5,
      slipChance: 0.02,
      slipGap: 11,
      moveFirstChance: 0.14,
      overshootChance: 0.015,
      use180Chance: 0.85,
      dasFinesseChance: 0.84,
      holdMarginMin: 24,
      holdMarginMax: 42
    },
    pro: {
      label: "Pro",
      beam: 7,
      thinkMin: 1.0,
      thinkMax: 1.85,
      pauseChance: 0.025,
      pauseMin: 45,
      pauseMax: 125,
      preDropMin: 0.3,
      preDropMax: 0.78,
      arrFactor: 0.42,
      temp: 2.2,
      maxGap: 3.2,
      slipChance: 0.008,
      slipGap: 6.5,
      moveFirstChance: 0.08,
      overshootChance: 0.005,
      use180Chance: 0.94,
      dasFinesseChance: 0.92,
      holdMarginMin: 22,
      holdMarginMax: 34
    },
    master: {
      label: "Master",
      beam: 8,
      thinkMin: 0.75,
      thinkMax: 1.35,
      pauseChance: 0.01,
      pauseMin: 25,
      pauseMax: 75,
      preDropMin: 0.18,
      preDropMax: 0.48,
      arrFactor: 0.32,
      temp: 1.4,
      maxGap: 1.8,
      slipChance: 0.002,
      slipGap: 3.5,
      moveFirstChance: 0.04,
      overshootChance: 0.002,
      use180Chance: 0.98,
      dasFinesseChance: 0.96,
      holdMarginMin: 18,
      holdMarginMax: 28
    }
  };

  const DEFAULTS = {
    speedMs: 28,
    mode: "bot",
    humanStyle: "balanced",
    strategy: "clean",
    lookahead: true,
    tucks: true,
    autoRetry: false,
    x: null,
    y: null,
    collapsed: false
  };

  // Dellacherie / El-Tetris weights (higher score is better).
  const WT = {
    landing: -4.500158825082766,
    eroded: 3.4181268101392694,
    rowTrans: -3.2178882868487753,
    colTrans: -9.348695305445199,
    holes: -7.899265427351652,
    wells: -3.3855972247263626
  };

  function clampActMs(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return DEFAULTS.speedMs;
    return Math.max(MIN_ACT_MS, Math.min(MAX_ACT_MS, n));
  }

  function sliderToMs(t) {
    const clamped = Math.max(0, Math.min(SLIDER_MAX, Number(t) || 0));
    return clampActMs(
      MAX_ACT_MS * Math.pow(MIN_ACT_MS / MAX_ACT_MS, clamped / SLIDER_MAX)
    );
  }

  function msToSlider(ms) {
    const clamped = clampActMs(ms);
    return Math.round(
      SLIDER_MAX * (Math.log(clamped / MAX_ACT_MS) / Math.log(MIN_ACT_MS / MAX_ACT_MS))
    );
  }

  let settings = { ...DEFAULTS };
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || "{}");
    settings = { ...DEFAULTS, ...raw };
  } catch (e) {
    /* ignore */
  }
  settings.speedMs = clampActMs(settings.speedMs);
  if (settings.mode !== "bot" && settings.mode !== "human") settings.mode = "bot";
  if (!HUMAN_STYLES[settings.humanStyle]) settings.humanStyle = "balanced";
  if (!STRATEGIES[settings.strategy]) settings.strategy = DEFAULT_STRATEGY;
  settings.lookahead = !!settings.lookahead;
  settings.tucks = !!settings.tucks;

  function saveSettings() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(settings));
    } catch (e) {
      /* ignore */
    }
  }

  function bellRandom(min, max) {
    const u = (Math.random() + Math.random()) * 0.5;
    return min + u * (max - min);
  }

  function jitterDelay(base, spread = 0.24) {
    return base * bellRandom(1 - spread, 1 + spread);
  }

  window.__TA_CORE = {
    LS_KEY,
    MIN_ACT_MS,
    MAX_ACT_MS,
    SLIDER_MAX,
    DEFAULT_STRATEGY,
    getStrategy,
    HUMAN_STYLES,
    DEFAULTS,
    WT,
    settings,
    clampActMs,
    sliderToMs,
    msToSlider,
    saveSettings,
    bellRandom,
    jitterDelay,
    planner: null,
    executor: null,
    onUiTick: null,
    onUiUpdate: null,
    uiInitialized: false
  };
})();
