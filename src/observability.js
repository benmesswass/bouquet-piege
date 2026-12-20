'use strict';

// Logs JSON structurés (une ligne par événement) + compteurs métier légers.
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

function createLogger({ level = 'info', out = process.stdout } = {}) {
  const min = LEVELS[level] ?? LEVELS.info;
  const write = (lvl, msg, ctx = {}) => {
    if (LEVELS[lvl] < min) return;
    const { err, ...rest } = ctx;
    const entry = { t: new Date().toISOString(), level: lvl, msg, ...rest };
    if (err) entry.err = { message: err.message, code: err.code, stack: err.stack };
    out.write(JSON.stringify(entry) + '\n');
  };
  return {
    debug: (msg, ctx) => write('debug', msg, ctx),
    info: (msg, ctx) => write('info', msg, ctx),
    warn: (msg, ctx) => write('warn', msg, ctx),
    error: (msg, ctx) => write('error', msg, ctx),
  };
}

function createMetrics() {
  const counters = {};
  return {
    inc: (name, by = 1) => { counters[name] = (counters[name] || 0) + by; },
    snapshot: () => ({ ...counters }),
  };
}

module.exports = { createLogger, createMetrics };
