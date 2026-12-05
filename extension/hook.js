/*
 * TETR.IO Auto - page hook
 *
 * Runs at document_start in the page's MAIN world.
 * TETR.IO keeps its live game object in a closure, so we patch
 * Function.prototype.bind and remember every object a function was
 * bound to. The game's input handler binds its key handlers to itself
 * (`this._RawKeyDown.bind(this)`), and the handler keeps a reference to
 * the game as `handler.self`. That gives us the game object (gsm / bm /
 * fm / esm) without touching the network or rewriting the game bundle.
 *
 * The esm `_type` tells us which source drives the game:
 *   "keyboard" -> solo / local
 *   "socket"   -> online (still controllable: _events are processed
 *                 identically and the input manager forwards them to
 *                 the server replay)
 *   "replay"   -> spectating / replay, not controllable
 */
(() => {
  "use strict";
  if (window.__TA_HOOK) return;

  const candidates = new Set();
  const nativeBind = Function.prototype.bind;

  Function.prototype.bind = function (thisArg, ...rest) {
    const bound = nativeBind.call(this, thisArg, ...rest);
    try {
      if (thisArg && (typeof thisArg === "object" || typeof thisArg === "function")) {
        candidates.add(thisArg);
        // Keep memory bounded on very long sessions.
        if (candidates.size > 6000) {
          const keep = Array.from(candidates).slice(-3000);
          candidates.clear();
          for (const value of keep) candidates.add(value);
        }
      }
    } catch (e) {
      /* never let bookkeeping break the page */
    }
    return bound;
  };

  const isGame = (o) =>
    !!(o && o.gsm && o.gsm.board && o.bm && o.fm && o.esm && Array.isArray(o.esm._events));

  const isLocal = (o) =>
    !!(o && o.iom && typeof o.iom.IsLocal === "function" && o.iom.IsLocal());

  let cached = null;
  let lastScan = 0;

  function scan() {
    let best = null;
    let bestLocal = null;
    for (const o of candidates) {
      const game = isGame(o) ? o : o && o.self && isGame(o.self) ? o.self : null;
      if (!game) continue;
      best = game;
      if (isLocal(game)) bestLocal = game;
    }
    // Prefer the local player's game when several are alive at once.
    return bestLocal || best;
  }

  /**
   * Returns the live game object. During a game the cached instance is
   * reused; once a game ends we rescan (at most 4x/s) so that a retry or
   * a new online match picks up the newly created game instance.
   */
  function findGame(force) {
    const now = performance.now();
    if (
      !force &&
      cached &&
      isGame(cached) &&
      !cached.gsm.destroyed &&
      (cached.gsm.playing || now - lastScan < 300)
    ) {
      return cached;
    }
    lastScan = now;
    const game = scan();
    if (game) cached = game;
    return cached;
  }

  function readPendingGarbageCount(S) {
    if (!S) return 0;
    const raw =
      S.impendingdamage != null
        ? S.impendingdamage
        : S.pendingGarbage != null
        ? S.pendingGarbage
        : S.incominggarbage != null
        ? S.incominggarbage
        : S.garbageQueue;
    if (typeof raw === "number") return Math.max(0, raw);
    if (Array.isArray(raw)) {
      let sum = 0;
      for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        if (typeof item === "number") sum += item;
        else if (item && typeof item.amt === "number") sum += item.amt;
        else if (item && typeof item.lines === "number") sum += item.lines;
      }
      return Math.max(0, sum);
    }
    return 0;
  }

  function getState() {
    const g = findGame();
    if (!g) return null;
    const S = g.gsm;
    const type = g.esm._type;
    return {
      found: true,
      type,
      online: !!(g.iom && g.iom.socket),
      solo: !(g.iom && g.iom.socket),
      local: isLocal(g),
      keyboard: type === "keyboard",
      socket: type === "socket",
      replay: type === "replay",
      controllable: type === "keyboard" || type === "socket",
      playing: !!S.playing,
      destroyed: !!S.destroyed,
      over: S.gameoverreason || null,
      started: !!S.started,
      paused: !!S.pause,
      sleeping: !!(g.fm && typeof g.fm.IsSleep === "function" && g.fm.IsSleep()),
      pieces: S.stats ? S.stats.piecesplaced : 0,
      lines: S.stats ? S.stats.lines : 0,
      pendingGarbage: readPendingGarbageCount(S),
      mission: S.setoptions && S.setoptions.mission ? S.setoptions.mission : "",
      boardWidth: S.setoptions ? S.setoptions.boardwidth : 10,
      boardHeight: S.setoptions ? S.setoptions.boardheight : 20,
      boardBuffer: S.setoptions ? S.setoptions.boardbuffer : 20,
      falling: S.falling ? { type: S.falling.type, x: S.falling.x, r: S.falling.r } : null
    };
  }

  window.__TA = {
    findGame,
    getState,
    candidates,
    version: 3
  };
  window.__TA_HOOK = true;
})();