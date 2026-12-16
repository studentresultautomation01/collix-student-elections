/**
 * utils/requestContext.js — v27: the current request id, available to code that has no `req`
 * (e.g. the database layer's recovery log lines). Set by middleware/security.js requestId().
 */
const { AsyncLocalStorage } = require("async_hooks");
const als = new AsyncLocalStorage();
module.exports = {
  run: (id, fn) => als.run({ id, q: 0, dbMs: 0 }, fn),
  id: () => { const s = als.getStore(); return s ? s.id : null; },
  /** v28: per-request database counters, shown on the [slow] log line */
  addQuery: ms => { const s = als.getStore(); if (s) { s.q += 1; s.dbMs += ms; } },
  stats: () => { const s = als.getStore(); return s ? { q: s.q, dbMs: s.dbMs } : null; },
  /** v28: per-REQUEST memo (e.g. one user's feature access): computed once per request, never shared across requests. */
  forget: key => { const s = als.getStore(); if (s && s.memo) s.memo.delete(key); },
  memo: (key, fn) => {
    const s = als.getStore();
    if (!s) return fn();
    s.memo = s.memo || new Map();
    if (!s.memo.has(key)) { const p = Promise.resolve().then(fn); p.catch(() => s.memo.delete(key)); s.memo.set(key, p); }
    return s.memo.get(key);
  }
};
