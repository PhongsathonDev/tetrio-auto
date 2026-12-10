/*
 * TETR.IO Auto - Shadow DOM control panel & hotkeys
 *
 * Loaded after executor.js in the page's MAIN world.
 * Registers UI callbacks on window.__TA_CORE and mounts the panel.
 */
(() => {
  "use strict";
  const TA = window.__TA;
  const core = window.__TA_CORE;
  const STRATEGIES = window.__TA_STRATEGIES;
  const botApi = window.__TA_BOT;
  if (!TA || !core || !STRATEGIES || !botApi || !core.executor || core.uiInitialized) return;
  core.uiInitialized = true;

  const {
    SLIDER_MAX,
    HUMAN_STYLES,
    settings,
    clampActMs,
    sliderToMs,
    msToSlider,
    saveSettings
  } = core;
  const { bot } = botApi;
  const { startBot, stopBot } = core.executor;

  let host = null;
  let shadow = null;
  let els = null;
  let dragging = null;

  function fmtPps() {
    if (!bot.game || !bot.firstAt) return "0.0";
    const S = bot.game.gsm;
    if (!S || !S.stats) return "0.0";
    const secs = Math.max(0.5, (performance.now() - bot.firstAt) / 1000);
    const pcs = Math.max(0, S.stats.piecesplaced - (bot.basePieces || 0));
    return (pcs / secs).toFixed(1);
  }

  function fmtLpm() {
    if (!bot.game || !bot.firstAt) return "0.0";
    const S = bot.game.gsm;
    if (!S || !S.stats) return "0.0";
    const mins = Math.max(1 / 120, (performance.now() - bot.firstAt) / 60000);
    const lns = Math.max(0, S.stats.lines - (bot.baseLines || 0));
    return (lns / mins).toFixed(1);
  }

  function fmtElapsed() {
    if (!bot.firstAt) return "0:00";
    const secs = Math.max(0, Math.floor((performance.now() - bot.firstAt) / 1000));
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  }

  function updatePanelThrottled() {
    const now = performance.now();
    if (now - bot.lastUI < 200) return;
    bot.lastUI = now;
    updatePanel();
  }

  function blockedBy(state) {
    return !!(state && state.controllable === false);
  }

  function updatePanel() {
    if (!els) return;
    const state = TA.getState();
    const dot = els.dot;
    const status = els.status;
    const toggle = els.toggle;

    let text = bot.status;
    if (!state) {
      text = "waiting for TETR.IO";
    } else if (state.controllable === false) {
      text = state.replay ? "replay - not controllable" : "input not controllable";
    } else if (!bot.on) {
      text = state.solo ? "ready - press START" : "online - press START";
    } else if (bot.status === "playing" && state.playing) {
      const modeTag = settings.mode === "human" ? "human " : "";
      text =
        (state.solo ? "running " + modeTag + "- " : "online " + modeTag + "- ") +
        fmtPps() +
        " pps";
    }
    if (bot.lastError) text = "error: " + bot.lastError;

    const isOk = bot.on && bot.status === "playing";
    status.textContent = text;
    status.className = "status" + (isOk ? " ok" : "");
    dot.className =
      "dot" +
      (bot.on && state && state.playing && !blockedBy(state)
        ? " on"
        : bot.on
        ? " armed"
        : "");

    if (blockedBy(state)) {
      els.toggleLabel.textContent = "NO INPUT";
      toggle.disabled = true;
      toggle.classList.remove("on");
      toggle.classList.add("blocked");
    } else {
      toggle.disabled = false;
      toggle.classList.remove("blocked");
      els.toggleLabel.textContent = bot.on ? "STOP" : "START";
      toggle.classList.toggle("on", bot.on);
    }

    if (els.speedVal) {
      const clampedNet = state && state.socket && settings.speedMs < 34;
      els.speedVal.textContent = clampedNet
        ? `${settings.speedMs} ms (34 net)`
        : `${settings.speedMs} ms`;
    }

    if (state) {
      els.pps.textContent = fmtPps();
      els.lpm.textContent = fmtLpm();
      els.pieces.textContent = String(state.pieces);
      els.lines.textContent = String(state.lines);
      els.time.textContent = fmtElapsed();
    } else {
      els.pps.textContent = "0.0";
      els.lpm.textContent = "0.0";
      els.pieces.textContent = "0";
      els.lines.textContent = "0";
      els.time.textContent = "0:00";
    }
  }

  function clampPosition(left, top) {
    const w = host ? host.offsetWidth || 268 : 268;
    const h = host ? host.offsetHeight || 38 : 38;
    const maxX = Math.max(4, window.innerWidth - w - 4);
    const maxY = Math.max(4, window.innerHeight - h - 4);
    return {
      x: Math.round(Math.max(4, Math.min(maxX, left))),
      y: Math.round(Math.max(4, Math.min(maxY, top)))
    };
  }

  function setHostPosition(left, top) {
    if (!host) return;
    const pos = clampPosition(left, top);
    host.style.left = pos.x + "px";
    host.style.top = pos.y + "px";
    host.style.right = "auto";
    host.style.bottom = "auto";
    settings.x = pos.x;
    settings.y = pos.y;
  }

  function setCollapsed(value) {
    settings.collapsed = !!value;
    els.panel.classList.toggle("collapsed", settings.collapsed);
    els.collapse.textContent = settings.collapsed ? "+" : "−";
    applyPosition();
    saveSettings();
  }

  function applyPosition() {
    if (!host) return;
    if (typeof settings.x === "number" && typeof settings.y === "number") {
      setHostPosition(settings.x, settings.y);
    } else {
      host.style.left = "auto";
      host.style.top = "auto";
      host.style.right = "16px";
      host.style.bottom = "16px";
    }
  }

  const SELECT_ARROW =
    "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath fill='none' stroke='%23a1a1aa' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round' d='M1 1l4 4 4-4'/%3E%3C/svg%3E\")";

  const PANEL_CSS = [
    ":host { all: initial; color-scheme: dark; }",
    "* { box-sizing: border-box; }",
    ".panel { width: 268px; background: rgba(18, 18, 20, .96); color: #f4f4f5;",
    "  border: 1px solid #27272b; border-radius: 10px;",
    "  box-shadow: 0 10px 28px rgba(0, 0, 0, .48);",
    "  font: 12px/1.4 'Inter', 'Segoe UI', system-ui, sans-serif;",
    "  overflow: hidden; }",
    ".head { display: flex; align-items: center; gap: 8px; padding: 9px 12px;",
    "  background: #161619; border-bottom: 1px solid #232328;",
    "  cursor: grab; touch-action: none; -webkit-user-select: none; user-select: none; }",
    ".head.dragging { cursor: grabbing; }",
    ".dot { width: 7px; height: 7px; border-radius: 50%; background: #52525b; flex: none; transition: background .15s; }",
    ".dot.armed { background: #eab308; }",
    ".dot.on { background: #22c55e; }",
    ".title { font-weight: 600; letter-spacing: .08em; font-size: 11px; color: #e4e4e7; flex: 1; }",
    ".collapse { all: unset; cursor: pointer; width: 20px; height: 20px; text-align: center;",
    "  line-height: 19px; border-radius: 5px; color: #a1a1aa; font-size: 14px; font-weight: 500;",
    "  transition: background .12s, color .12s; }",
    ".collapse:hover { background: #27272b; color: #f4f4f5; }",
    ".collapse:focus-visible, .toggle:focus-visible, .seg button:focus-visible,",
    "  select:focus-visible, .step:focus-visible, .speedSlider:focus-visible,",
    "  .check input:focus-visible { outline: 2px solid #e4e4e7; outline-offset: 2px; }",
    ".body { padding: 12px; display: grid; gap: 10px;",
    "  -webkit-user-select: none; user-select: none; }",
    ".panel.collapsed { width: auto; min-width: 164px; }",
    ".panel.collapsed .head { border-bottom-color: transparent; }",
    ".panel.collapsed .body { display: none; }",
    ".hero { display: grid; gap: 7px; }",
    ".status { font-size: 11px; color: #a1a1aa; min-height: 15px; white-space: nowrap;",
    "  overflow: hidden; text-overflow: ellipsis; }",
    ".status.ok { color: #4ade80; font-weight: 500; }",
    ".toggle { all: unset; display: flex; align-items: center; justify-content: space-between;",
    "  cursor: pointer; padding: 8px 12px; border-radius: 7px; font-weight: 600; font-size: 12px;",
    "  letter-spacing: .05em; color: #09090b; background: #f4f4f5;",
    "  border: 1px solid #f4f4f5; transition: background .12s, border-color .12s; }",
    ".toggle:hover { background: #ffffff; border-color: #ffffff; }",
    ".toggle:active { background: #e4e4e7; }",
    ".toggle.on { background: #b91c1c; border-color: #b91c1c; color: #ffffff; }",
    ".toggle.on:hover { background: #dc2626; border-color: #dc2626; }",
    ".toggle.blocked, .toggle:disabled { background: #1c1c20; color: #71717a;",
    "  cursor: not-allowed; border-color: #27272b; }",
    ".toggle kbd { font: 500 9.5px/1 'Inter', 'Segoe UI', system-ui, sans-serif; padding: 3px 5px;",
    "  border-radius: 4px; background: rgba(9, 9, 11, .1); color: #3f3f46; letter-spacing: .02em; }",
    ".toggle.on kbd { background: rgba(255, 255, 255, .16); color: #fef2f2; }",
    ".toggle.blocked kbd, .toggle:disabled kbd { background: rgba(255, 255, 255, .06); color: #71717a; }",
    ".divider { height: 1px; background: #232328; }",
    ".grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }",
    ".field { display: grid; gap: 4px; min-width: 0; }",
    ".field.full { grid-column: 1 / -1; }",
    ".lbl { color: #94949e; font-size: 10px; font-weight: 500; letter-spacing: .04em; text-transform: uppercase; }",
    ".seg { display: flex; gap: 2px; padding: 2px; border-radius: 6px;",
    "  background: #18181b; border: 1px solid #27272b; }",
    ".seg button { all: unset; flex: 1; text-align: center; cursor: pointer; padding: 4px 6px;",
    "  border-radius: 4px; color: #a1a1aa; font-size: 11px; font-weight: 500;",
    "  transition: background .12s, color .12s; }",
    ".seg button:hover { color: #f4f4f5; }",
    ".seg button.active { background: #2c2c32; color: #f4f4f5; font-weight: 600; }",
    ".hidden { display: none !important; }",
    "select { appearance: none; -webkit-appearance: none; width: 100%; cursor: pointer;",
    "  padding: 5px 24px 5px 8px; border-radius: 6px;",
    "  background: #1a1a1e " + SELECT_ARROW + " no-repeat right 8px center / 10px 6px;",
    "  border: 1px solid #27272b; color: #f4f4f5;",
    "  font: 11px/1.35 'Inter', 'Segoe UI', system-ui, sans-serif; min-width: 0;",
    "  transition: border-color .12s, background-color .12s; }",
    "select:hover { border-color: #3f3f46; background-color: #202025; }",
    "select option { background: #18181b; color: #f4f4f5; }",
    ".speedZone { display: grid; gap: 7px; }",
    ".speedTop { display: flex; align-items: center; gap: 8px; }",
    ".speedVal { color: #f4f4f5; font-size: 11.5px; font-weight: 600;",
    "  font-variant-numeric: tabular-nums; flex: 1; text-align: right; }",
    ".speedSliderRow { display: flex; align-items: center; gap: 7px; }",
    ".step { all: unset; width: 22px; height: 22px; text-align: center; line-height: 20px;",
    "  border-radius: 5px; cursor: pointer; background: #1a1a1e;",
    "  border: 1px solid #27272b; color: #e4e4e7; font-weight: 600; flex: none;",
    "  transition: background .12s, border-color .12s; }",
    ".step:hover { background: #27272b; border-color: #3f3f46; }",
    ".speedSlider { -webkit-appearance: none; appearance: none; flex: 1; height: 16px;",
    "  background: transparent; cursor: pointer; margin: 0; }",
    ".speedSlider::-webkit-slider-runnable-track { height: 3px; border-radius: 999px; background: #2c2c32; }",
    ".speedSlider::-webkit-slider-thumb { -webkit-appearance: none; appearance: none;",
    "  width: 12px; height: 12px; border-radius: 50%; margin-top: -4.5px;",
    "  background: #e4e4e7; border: 2px solid #121214; transition: transform .1s, background .1s; }",
    ".speedSlider:hover::-webkit-slider-thumb { transform: scale(1.12); background: #ffffff; }",
    ".checkGrid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }",
    ".check { display: flex; align-items: center; justify-content: center; gap: 5px;",
    "  padding: 5px 6px; border-radius: 6px; color: #a1a1aa; font-size: 11px; cursor: pointer;",
    "  background: #18181b; border: 1px solid #27272b;",
    "  transition: background .12s, border-color .12s, color .12s; }",
    ".check:hover { border-color: #3f3f46; color: #f4f4f5; }",
    ".check:has(:checked) { background: #27272c; border-color: #52525b; color: #f4f4f5; font-weight: 500; }",
    ".check input { accent-color: #f4f4f5; margin: 0; cursor: pointer; }",
    ".stats { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; padding-top: 9px;",
    "  border-top: 1px solid #232328; text-align: center; }",
    ".stat { display: grid; gap: 1px; font-variant-numeric: tabular-nums; }",
    ".stat b { color: #f4f4f5; font-weight: 600; font-size: 11.5px; line-height: 1.2; }",
    ".stat span { color: #94949e; font-size: 9px; text-transform: uppercase; letter-spacing: .05em; }",
    ".note { color: #94949e; font-size: 9.5px; line-height: 1.35; text-align: center; }",
    "@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition: none !important; } }"
  ].join("\n");

  const PANEL_HTML = [
    '<div class="head">',
    '  <span class="dot"></span>',
    '  <span class="title">TETR.IO AUTO</span>',
    '  <button type="button" class="collapse" title="Collapse / Expand" aria-label="Collapse panel">−</button>',
    "</div>",
    '<div class="body">',
    '  <div class="hero">',
    '    <div class="status">waiting for TETR.IO</div>',
    '    <button type="button" class="toggle"><span class="toggleLabel">START</span><kbd>Alt+B</kbd></button>',
    "  </div>",
    '  <div class="divider"></div>',
    '  <div class="grid2">',
    '    <div class="field">',
    '      <span class="lbl">Mode</span>',
    '      <div class="seg">',
    '        <button type="button" class="modeBtn" data-mode="bot">Bot</button>',
    '        <button type="button" class="modeBtn" data-mode="human">Human</button>',
    "      </div>",
    "    </div>",
    '    <div class="field">',
    '      <span class="lbl">Strategy</span>',
    '      <select class="strategy"></select>',
    "    </div>",
    '    <div class="field full humanRow">',
    '      <span class="lbl">Human Style</span>',
    '      <select class="humanStyle"></select>',
    "    </div>",
    "  </div>",
    '  <div class="divider"></div>',
    '  <div class="speedZone">',
    '    <div class="speedTop">',
    '      <span class="lbl">Speed</span>',
    '      <span class="speedVal">28 ms</span>',
    "    </div>",
    '    <div class="speedSliderRow">',
    '      <button type="button" class="step" data-delta="-1" title="Slower">−</button>',
    `      <input type="range" class="speedSlider" min="0" max="${SLIDER_MAX}" step="1" />`,
    '      <button type="button" class="step" data-delta="1" title="Faster">+</button>',
    "    </div>",
    "  </div>",
    '  <div class="checkGrid">',
    '    <label class="check"><input type="checkbox" class="lookahead" /> 2-ply</label>',
    '    <label class="check"><input type="checkbox" class="tucks" /> Tucks</label>',
    '    <label class="check"><input type="checkbox" class="retry" /> Retry</label>',
    "  </div>",
    '  <div class="stats">',
    '    <div class="stat"><b class="pps">0.0</b><span>pps</span></div>',
    '    <div class="stat"><b class="lpm">0.0</b><span>lpm</span></div>',
    '    <div class="stat"><b class="pieces">0</b><span>pcs</span></div>',
    '    <div class="stat"><b class="lines">0</b><span>lns</span></div>',
    '    <div class="stat"><b class="time">0:00</b><span>time</span></div>',
    "  </div>",
    '  <div class="note">Alt+M mode · Alt+[/] speed · Alt+L copy log</div>',
    "</div>"
  ].join("\n");

  function syncSpeedControls() {
    if (!els) return;
    settings.speedMs = clampActMs(settings.speedMs);
    els.speedSlider.value = String(msToSlider(settings.speedMs));
    updatePanel();
  }

  function syncAllControls() {
    if (!els) return;
    for (const btn of els.modeBtns) {
      btn.classList.toggle("active", btn.dataset.mode === settings.mode);
    }
    els.humanRow.classList.toggle("hidden", settings.mode !== "human");
    els.humanStyle.value = settings.humanStyle;
    els.strategy.value = settings.strategy;
    els.lookahead.checked = !!settings.lookahead;
    els.tucks.checked = !!settings.tucks;
    els.retry.checked = !!settings.autoRetry;
    syncSpeedControls();
  }

  function adjustSpeedStep(direction) {
    // direction: -1 = slower, +1 = faster
    settings.speedMs = clampActMs(settings.speedMs - direction);
    saveSettings();
    syncSpeedControls();
  }

  function buildPanel() {
    if (host) return;
    host = document.createElement("div");
    host.id = "tetrio-auto-host";
    host.style.cssText =
      "position:fixed;z-index:2147483000;right:16px;bottom:16px;left:auto;top:auto;";
    document.body.appendChild(host);
    shadow = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = PANEL_CSS;
    shadow.appendChild(style);

    const panel = document.createElement("div");
    panel.className = "panel";
    if (settings.collapsed) panel.classList.add("collapsed");
    panel.innerHTML = PANEL_HTML;
    shadow.appendChild(panel);

    els = {
      panel,
      dot: shadow.querySelector(".dot"),
      status: shadow.querySelector(".status"),
      toggle: shadow.querySelector(".toggle"),
      toggleLabel: shadow.querySelector(".toggleLabel"),
      modeBtns: Array.from(shadow.querySelectorAll(".modeBtn")),
      humanRow: shadow.querySelector(".humanRow"),
      humanStyle: shadow.querySelector(".humanStyle"),
      strategy: shadow.querySelector(".strategy"),
      speedVal: shadow.querySelector(".speedVal"),
      speedSlider: shadow.querySelector(".speedSlider"),
      stepBtns: Array.from(shadow.querySelectorAll(".step")),
      lookahead: shadow.querySelector(".lookahead"),
      tucks: shadow.querySelector(".tucks"),
      retry: shadow.querySelector(".retry"),
      collapse: shadow.querySelector(".collapse"),
      pps: shadow.querySelector(".pps"),
      lpm: shadow.querySelector(".lpm"),
      time: shadow.querySelector(".time"),
      pieces: shadow.querySelector(".pieces"),
      lines: shadow.querySelector(".lines")
    };

    for (const key of Object.keys(HUMAN_STYLES)) {
      const option = document.createElement("option");
      option.value = key;
      option.textContent = HUMAN_STYLES[key].label;
      els.humanStyle.appendChild(option);
    }

    for (const key of Object.keys(STRATEGIES)) {
      const option = document.createElement("option");
      option.value = key;
      option.textContent = STRATEGIES[key].label;
      els.strategy.appendChild(option);
    }

    syncAllControls();
    els.collapse.textContent = settings.collapsed ? "+" : "−";

    els.toggle.addEventListener("click", () => {
      if (bot.on) stopBot();
      else startBot();
      els.toggle.blur();
    });

    for (const btn of els.modeBtns) {
      btn.addEventListener("click", () => {
        settings.mode = btn.dataset.mode === "human" ? "human" : "bot";
        saveSettings();
        syncAllControls();
        btn.blur();
      });
    }

    els.humanStyle.addEventListener("change", () => {
      if (HUMAN_STYLES[els.humanStyle.value]) {
        settings.humanStyle = els.humanStyle.value;
        saveSettings();
      }
      els.humanStyle.blur();
    });

    els.strategy.addEventListener("change", () => {
      if (STRATEGIES[els.strategy.value]) {
        settings.strategy = els.strategy.value;
        saveSettings();
      }
      els.strategy.blur();
    });

    els.speedSlider.addEventListener("input", () => {
      settings.speedMs = sliderToMs(Number(els.speedSlider.value));
      updatePanel();
    });

    els.speedSlider.addEventListener("change", () => {
      saveSettings();
      els.speedSlider.blur();
    });

    for (const btn of els.stepBtns) {
      btn.addEventListener("click", () => {
        adjustSpeedStep(Number(btn.dataset.delta) || 0);
        btn.blur();
      });
    }

    els.lookahead.addEventListener("change", () => {
      settings.lookahead = els.lookahead.checked;
      saveSettings();
      els.lookahead.blur();
    });

    els.tucks.addEventListener("change", () => {
      settings.tucks = els.tucks.checked;
      saveSettings();
      els.tucks.blur();
    });

    els.retry.addEventListener("change", () => {
      settings.autoRetry = els.retry.checked;
      saveSettings();
      els.retry.blur();
    });

    els.collapse.addEventListener("click", (e) => {
      e.stopPropagation();
      setCollapsed(!settings.collapsed);
      els.collapse.blur();
    });

    // Stop the game's document-level key listener from seeing keys used
    // while interacting with the panel.
    ["keydown", "keyup", "keypress"].forEach((type) => {
      host.addEventListener(type, (e) => e.stopPropagation(), true);
    });

    const head = shadow.querySelector(".head");
    const DRAG_THRESHOLD = 3;

    function stopDrag(pointerId) {
      if (!dragging) return;
      const moved = dragging.moved;
      const id = pointerId !== undefined ? pointerId : dragging.pointerId;
      dragging = null;
      head.classList.remove("dragging");
      if (id !== undefined) {
        try {
          if (head.hasPointerCapture && head.hasPointerCapture(id)) {
            head.releasePointerCapture(id);
          }
        } catch (err) {
          /* ignore */
        }
      }
      if (moved) saveSettings();
    }

    head.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest("button, input, select, a")) return;
      const rect = host.getBoundingClientRect();
      dragging = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        dx: e.clientX - rect.left,
        dy: e.clientY - rect.top,
        moved: false
      };
      try {
        head.setPointerCapture(e.pointerId);
      } catch (err) {
        /* ignore */
      }
      e.preventDefault();
    });
    head.addEventListener("pointermove", (e) => {
      if (!dragging || e.pointerId !== dragging.pointerId) return;
      if (e.pointerType === "mouse" && (e.buttons & 1) === 0) {
        stopDrag(e.pointerId);
        return;
      }
      if (!dragging.moved) {
        const dist = Math.hypot(e.clientX - dragging.startX, e.clientY - dragging.startY);
        if (dist < DRAG_THRESHOLD) return;
        dragging.moved = true;
        head.classList.add("dragging");
      }
      setHostPosition(e.clientX - dragging.dx, e.clientY - dragging.dy);
    });
    head.addEventListener("pointerup", (e) => {
      if (dragging && e.pointerId === dragging.pointerId) stopDrag(e.pointerId);
    });
    head.addEventListener("pointercancel", (e) => {
      if (dragging && e.pointerId === dragging.pointerId) stopDrag(e.pointerId);
    });
    head.addEventListener("lostpointercapture", (e) => {
      if (dragging && e.pointerId === dragging.pointerId) stopDrag(e.pointerId);
    });
    window.addEventListener("blur", () => stopDrag());
    window.addEventListener(
      "pointerup",
      (e) => {
        if (dragging && e.pointerId === dragging.pointerId) stopDrag(e.pointerId);
      },
      true
    );

    // Hotkeys (Alt+B toggle, Alt+M mode, Alt+[/] speed) without leaking into the game.
    window.addEventListener(
      "keydown",
      (e) => {
        if (!e.altKey || e.repeat) return;
        if (e.code === "KeyB") {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (bot.on) stopBot();
          else startBot();
        } else if (e.code === "KeyM") {
          e.preventDefault();
          e.stopImmediatePropagation();
          settings.mode = settings.mode === "human" ? "bot" : "human";
          saveSettings();
          syncAllControls();
        } else if (e.code === "BracketLeft" || e.code === "BracketRight") {
          e.preventDefault();
          e.stopImmediatePropagation();
          const dir = e.code === "BracketRight" ? 1 : -1;
          adjustSpeedStep(dir * 2);
        } else if (e.code === "KeyL") {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (typeof core.executor.exportLogs === "function") {
            const txt = core.executor.exportLogs();
            if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
              navigator.clipboard.writeText(txt).catch(() => {});
            }
            bot.status = "log copied";
            updatePanel();
          }
        }
      },
      true
    );

    window.addEventListener("resize", applyPosition);
    applyPosition();
    updatePanel();
  }

  core.onUiTick = updatePanelThrottled;
  core.onUiUpdate = updatePanel;

  if (document.body) buildPanel();
  else document.addEventListener("DOMContentLoaded", buildPanel, { once: true });
})();
