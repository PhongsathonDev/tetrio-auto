#!/usr/bin/env node
/*
 * TETR.IO Auto - 60 FPS faithful TETR.IO + extension simulator entrypoint
 *
 * Delegates to sim/cli.js so `node sim.js ...` keeps working cleanly.
 */
"use strict";

require("./sim/cli").main();
