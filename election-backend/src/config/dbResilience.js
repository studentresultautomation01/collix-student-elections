/**
 * backend/src/config/dbResilience.js — v27 MySQL connection recovery (ECONNRESET fix).
 *
 * WHAT WAS FOUND (code inspection, see docs/technical/mysql-econnreset-fix.md):
 *   - There is ONE mysql2 pool (config/database.js); every module, including the [mysqlReader] refresh, uses it.
 *     Nothing keeps its own connection, nothing has its own reconnect logic.
 *   - The pool was created with maxIdle = connectionLimit = 10. In mysql2 (3.24) the idle-connection cleanup only runs
 *     when maxIdle < connectionLimit, so idleTimeout: 60000 had NO effect: idle connections were kept forever.
 *   - mysql2's TCP keep-alive was on but with no initial delay, i.e. the OS default (2 hours on Windows and Linux).
 *   - [mysqlReader] re-reads six tables every 5 minutes (MYSQL_REFRESH_INTERVAL_MS). Between two refreshes the pooled
 *     connections sit idle; a home / office router, NAT or the cloud network silently drops idle TCP flows after a few
 *     minutes. The next refresh then writes into a dead socket and gets "read ECONNRESET" — exactly the reported log
 *     (start-up, login, bootstrap fine; later the reader fails).
 *
 * WHAT THIS MODULE DOES (used by config/database.js; no other code had to change):
 *   1. classify(err): transient connection failures (ECONNRESET, EPIPE, PROTOCOL_CONNECTION_LOST, ETIMEDOUT …) vs.
 *      everything else (SQL errors, access denied, bad certificate — never retried).
 *   2. isSafeRead(sql): only plain SELECT / SHOW / DESCRIBE / EXPLAIN (and WITH … SELECT) statements are retried.
 *      INSERT / UPDATE / DELETE / REPLACE, SELECT … FOR UPDATE, locks, multi-statements are NEVER retried, and
 *      anything run on a connection taken with getConnection() (all transactions: attendance submit / edit, imports,
 *      certificate saves, password reset …) is passed straight through — no retry can duplicate or half-apply a write.
 *   3. wrapPool(pool): pool.query / pool.execute of a safe read that fails with a transient error is retried at most
 *      DB_READ_RETRIES (default 2) times after a short, growing delay (default 250 ms, 1000 ms, with jitter). Each retry
 *      runs on a VALIDATED connection: getConnection() → ping(); a connection that fails the ping is destroyed (never
 *      returned to the pool) and another one is tried (bounded). The broken connection of the first failure has
 *      already been removed by mysql2 itself (PoolConnection drops itself on 'error' / 'end').
 *      Overlapping failures share one recovery wait ("gate"), so 30 requests failing together do not start 30
 *      reconnect attempts at once; the pool's connectionLimit still caps open connections.
 *   3b. getConnection() (transactions, imports, attendance …): BEFORE anything runs on it, a connection that has been
 *      idle in the pool longer than DB_VALIDATE_IDLE_MS (default 30 s) is pinged; a dead one is destroyed and another
 *      is taken (bounded). Nothing is retried after the caller starts using the connection — this only stops a stale
 *      connection from being handed out, so a transaction does not begin on a dead socket.
 *   4. When it still fails, the ORIGINAL error is thrown with err.dbTransient = true and err.dbAttempts — routes that
 *      already catch errors behave as before; the generic error handler answers 503 "database temporarily
 *      unavailable" instead of 500.
 *   5. Logging: one line for the first failure (code, operation, pooled / validated connection, attempt, request id),
 *      one line for the outcome (recovered on attempt n / gave up). Repeats of the same failure within
 *      DB_LOG_GROUP_MS (60 s) are counted and summarised instead of flooding the console. Never SQL parameters,
 *      passwords or connection strings — only the statement kind and the first table name.
 */
const requestContext = require("../utils/requestContext");

const TRANSIENT_CODES = new Set([
  "ECONNRESET", "EPIPE", "ETIMEDOUT", "ECONNREFUSED", "ECONNABORTED", "EHOSTUNREACH", "ENETUNREACH", "ENETDOWN",
  "EAI_AGAIN", "ENOTCONN", "ESOCKETTIMEDOUT",
  "PROTOCOL_CONNECTION_LOST", "PROTOCOL_SEQUENCE_TIMEOUT", "PROTOCOL_PACKETS_OUT_OF_ORDER",
  "ER_CLIENT_INTERACTION_TIMEOUT", "ER_SERVER_SHUTDOWN", "ER_CON_COUNT_ERROR", "ER_TOO_MANY_USER_CONNECTIONS",
  "ER_NET_READ_ERROR", "ER_NET_READ_INTERRUPTED", "ER_NET_WRITE_INTERRUPTED", "ER_NET_ERROR_ON_WRITE"
]);
// errors that look "fatal" to mysql2 but are configuration problems: retrying cannot help
const NEVER_RETRY = new Set([
  "ER_ACCESS_DENIED_ERROR", "ER_DBACCESS_DENIED_ERROR", "ER_BAD_DB_ERROR", "ER_NOT_SUPPORTED_AUTH_MODE",
  "HANDSHAKE_SSL_ERROR", "HANDSHAKE_NO_SSL_SUPPORT", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID", "ENOTFOUND"
]);

/** "transient" = the connection / network failed and the same read may well succeed on a fresh connection. */
function classify(err) {
  if (!err) return "other";
  const code = String(err.code || "");
  if (NEVER_RETRY.has(code)) return "config";
  if (TRANSIENT_CODES.has(code)) return "transient";
  if (err.fatal === true && !err.sqlState) return "transient";          // socket-level fatal error without SQL state
  if (/Connection lost|server closed the connection|socket hang up|read ECONNRESET|Can't add new command when connection is in closed state/i.test(String(err.message || ""))) return "transient";
  return "other";
}

const sqlOf = args => (typeof args[0] === "string" ? args[0] : (args[0] && args[0].sql) || "");

/** True only for statements that read and can be repeated without any effect. */
function isSafeRead(sql) {
  const s = String(sql || "").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*|#[^\n]*/g, " ").trim();
  if (!s || /;\s*\S/.test(s)) return false;                                            // multi-statement
  if (!/^(\(\s*)*(SELECT|SHOW|DESCRIBE|DESC|EXPLAIN|WITH)\b/i.test(s)) return false;
  if (/\bFOR\s+UPDATE\b|\bFOR\s+SHARE\b|\bLOCK\s+IN\s+SHARE\s+MODE\b|\bGET_LOCK\s*\(|\bRELEASE_LOCK\s*\(|\bSLEEP\s*\(|\bINTO\s+(@|OUTFILE|DUMPFILE)|\bNEXTVAL\s*\(/i.test(s)) return false;
  if (/^WITH\b/i.test(s) && /\b(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(s)) return false;
  return true;
}

/** "SELECT students" — what the log may show about a statement (never values). */
function describe(sql) {
  const s = String(sql || "").replace(/\s+/g, " ").trim();
  const kind = (/^\(?\s*(\w+)/.exec(s) || [])[1] || "SQL";
  const table = (/\b(?:FROM|INTO|UPDATE|TABLE)\s+`?([A-Za-z0-9_]+)`?/i.exec(s) || [])[1] || "";
  return `${kind.toUpperCase()}${table ? " " + table : ""}`;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function createLogger(groupMs) {
  const seen = new Map();     // key -> { first, count }
  return {
    failure(key, line) {
      const now = Date.now(), g = seen.get(key);
      if (g && now - g.first < groupMs) { g.count += 1; return; }
      if (g && g.count) console.warn(`[db] (${g.count} more "${key}" failure(s) in the last ${Math.round(groupMs / 1000)} s were grouped)`);
      seen.set(key, { first: now, count: 0 });
      console.warn(line);
    },
    info: line => console.log(line),
    error: line => console.error(line),
    _seen: seen
  };
}

/**
 * Wraps a mysql2/promise pool: query / execute of safe reads get bounded retries on transient connection errors.
 * Everything else (getConnection, end, on, escape, format, pool …) is the original pool, unchanged.
 */
function wrapPool(pool, opts = {}) {
  const retries = Math.min(Math.max(Number(opts.retries ?? process.env.DB_READ_RETRIES ?? 2), 0), 5);
  const delays = opts.delays || [250, 1000, 2000, 3000, 4000];
  const groupMs = Number(opts.groupMs ?? process.env.DB_LOG_GROUP_MS ?? 60000);
  const log = opts.logger || createLogger(groupMs);
  const maxValidate = Number(opts.maxValidate || 5);   // > maxIdle, so even a pool full of dropped idle connections is cleared in one round
  const stats = { transientFailures: 0, recovered: 0, gaveUp: 0, destroyedOnValidate: 0, retries: 0 };
  let gate = null;            // shared recovery wait for overlapping failures

  async function waitGate(attempt) {
    if (!gate) {
      const base = delays[Math.min(attempt - 1, delays.length - 1)];
      const ms = Math.round(base * (0.8 + Math.random() * 0.4));
      gate = sleep(ms).then(() => { gate = null; });
    }
    return gate;
  }

  /** A connection that answered a ping just now; broken ones are destroyed, never released back. */
  async function validatedConnection(ctx) {
    let lastErr;
    for (let i = 0; i < maxValidate; i++) {
      let conn;
      try {
        conn = await pool.getConnection();
        await conn.ping();
        return conn;
      } catch (e) {
        lastErr = e;
        if (conn) { try { conn.destroy(); } catch (x) { /* already gone */ } stats.destroyedOnValidate += 1; }
        if (classify(e) !== "transient") throw e;
        log.failure(`validate:${e.code}`, `[db] a pooled connection failed its check (${e.code || e.message}) — discarded, trying another${ctx.rid ? ` rid=${ctx.rid}` : ""}`);
      }
    }
    throw lastErr;
  }

  /*
   * v28: execute() -> query(). mysql2's execute() is a server-side PREPARED statement: the first time a statement runs
   * on a connection it costs an extra round trip (PREPARE, then EXECUTE) — with ~300 ms to Aiven, every such query
   * took ~600 ms. query() with ? placeholders sends the statement once, with the values escaped by the driver
   * (still fully parameterised — no string concatenation of user input), in ONE round trip. Results are the same
   * for this app (dateStrings, no special type options). DB_PREPARED=true switches back to real prepared statements.
   */
  const viaPrepared = opts.prepared ?? process.env.DB_PREPARED === "true";
  const execName = viaPrepared ? "execute" : "query";

  // v28: count every statement (pool or transaction connection) for the per-request [slow] line
  const trace = process.env.DB_TRACE === "true";   // v28: one log line per statement (kind + table + ms), for diagnosis only
  const timed = (fn) => async (...args) => {
    const t = Date.now();
    try { return await fn(...args); } finally {
      const ms = Date.now() - t;
      requestContext.addQuery(ms);
      if (trace) console.log(`[dbtrace] rid=${requestContext.id() || "-"} ${describe(sqlOf(args))} ${ms}ms`);
    }
  };

  /*
   * v28: answers about the database STRUCTURE (information_schema: "does table X / column Y exist yet?") are asked by
   * many modules on every request, and each costs a round trip. They only change when a migration is run, so they
   * are remembered for DB_SCHEMA_CACHE_MS (default 5 min; a restart applies a migration at once). Rows are copied,
   * so a caller cannot change the cached answer.
   */
  const schemaTtl = Number(opts.schemaCacheMs ?? process.env.DB_SCHEMA_CACHE_MS ?? 300000);
  const schemaCache = new Map();
  const isSchemaRead = sql => /information_schema\./i.test(sql) && isSafeRead(sql);
  const copyResult = r => (Array.isArray(r) && Array.isArray(r[0]) ? [r[0].map(x => ({ ...x })), r[1]] : r);

  function wrap(method) {
    const run = method === "execute" ? execName : method;
    const original0 = timed(pool[run].bind(pool));
    const original = schemaTtl > 0 ? async (...args) => {
      const sql = sqlOf(args);
      if (!isSchemaRead(sql)) return original0(...args);
      const key = sql + "\u0000" + JSON.stringify(args[1] || (args[0] && args[0].values) || []);
      const hit = schemaCache.get(key);
      if (hit && Date.now() - hit.at < schemaTtl) return copyResult(await hit.p);
      const p = original0(...args);
      schemaCache.set(key, { p, at: Date.now() });
      p.catch(() => schemaCache.delete(key));
      return copyResult(await p);
    } : original0;
    return async function (...args) {
      try {
        return await original(...args);
      } catch (err) {
        const sql = sqlOf(args);
        if (classify(err) !== "transient" || !isSafeRead(sql) || retries === 0) {
          if (classify(err) === "transient") err.dbTransient = true;
          throw err;
        }
        stats.transientFailures += 1;
        const what = describe(sql);
        const rid = requestContext.id();
        const at = new Date().toISOString();
        log.failure(`${err.code}:${what}`, `[db] ${at} ${err.code || "ERROR"} on ${what} (pooled connection, attempt 1/${retries + 1})${rid ? ` rid=${rid}` : ""} — retrying on a fresh, checked connection`);
        let lastErr = err;
        for (let attempt = 1; attempt <= retries; attempt++) {
          await waitGate(attempt);
          stats.retries += 1;
          let conn;
          try {
            conn = await validatedConnection({ rid });
            const out = await conn[run](...args);
            conn.release();
            stats.recovered += 1;
            log.info(`[db] recovered: ${what} succeeded on attempt ${attempt + 1}/${retries + 1} (fresh connection)${rid ? ` rid=${rid}` : ""}`);
            return out;
          } catch (e) {
            lastErr = e;
            if (conn) { try { conn.destroy(); } catch (x) { /* gone */ } }
            if (classify(e) !== "transient") break;
          }
        }
        stats.gaveUp += 1;
        lastErr.dbTransient = classify(lastErr) === "transient";
        lastErr.dbAttempts = retries + 1;
        log.error(`[db] gave up: ${what} failed ${retries + 1} time(s), last error ${lastErr.code || lastErr.message}${rid ? ` rid=${rid}` : ""} — the caller gets a controlled error; the pool keeps serving other requests`);
        throw lastErr;
      }
    };
  }

  const validateIdleMs = Number(opts.validateIdleMs ?? process.env.DB_VALIDATE_IDLE_MS ?? 30000);
  /** getConnection() that never hands out a connection which died while idle (checked before first use only). */
  const counted = conn => {
    if (!conn.__counted) { const q = conn.query.bind(conn), x = conn[execName].bind(conn); conn.query = timed(q); conn.execute = timed(x); conn.__counted = true; }
    return conn;
  };
  async function getConnection() {
    let lastErr;
    for (let i = 0; i < maxValidate; i++) {
      const conn = await pool.getConnection();
      const core = conn.connection || {};
      if (!(Date.now() - (core.lastActiveTime || 0) > validateIdleMs)) return counted(conn);
      try { await conn.ping(); return counted(conn); }
      catch (e) {
        lastErr = e;
        try { conn.destroy(); } catch (x) { /* gone */ }
        stats.destroyedOnValidate += 1;
        if (classify(e) !== "transient") throw e;
        log.failure(`checkout:${e.code}`, `[db] an idle pooled connection was dead when taken (${e.code || e.message}) — discarded before use, taking another${requestContext.id() ? ` rid=${requestContext.id()}` : ""}`);
      }
    }
    lastErr.dbTransient = true;
    throw lastErr;
  }

  /**
   * v28 warm pool. Opening a connection to a distant database costs several round trips (TCP + TLS + MySQL
   * handshake: ~0.5-1.5 s to Aiven from India), and a statement prepared for the first time on a connection one more.
   * warm(n) makes sure n connections are open, answer a ping, and goes back to the pool (refreshing their idle clock);
   * a connection that fails the ping is destroyed here — by the warmer, not by a user's request.
   * Run at start-up and then every DB_POOL_WARM_INTERVAL_MS (default 4 min, below typical NAT idle limits).
   */
  let warming = null;
  async function warm(n) {
    if (warming) return warming;
    warming = (async () => {
      const got = await Promise.allSettled(Array.from({ length: n }, async () => {
        const conn = await pool.getConnection();
        try { await conn.ping(); return conn; } catch (e) { try { conn.destroy(); } catch (x) { /* gone */ } stats.destroyedOnValidate += 1; throw e; }
      }));
      got.forEach(r => { if (r.status === "fulfilled") r.value.release(); });
      const ok = got.filter(r => r.status === "fulfilled").length;
      const bad = got.find(r => r.status === "rejected");
      if (bad) log.failure(`warm:${bad.reason && bad.reason.code}`, `[db] keep-warm: ${ok}/${n} connections ready (${bad.reason && (bad.reason.code || bad.reason.message)}) — broken ones discarded`);
      return ok;
    })().finally(() => { warming = null; });
    return warming;
  }

  const query = wrap("query"), execute = wrap("execute");
  return new Proxy(pool, {
    get(target, prop) {
      if (prop === "query") return query;
      if (prop === "execute") return execute;
      if (prop === "getConnection") return getConnection;
      if (prop === "warm") return warm;
      if (prop === "clearSchemaCache") return () => schemaCache.clear();
      if (prop === "_resilience") return { stats, retries, isSafeRead, classify };
      const v = target[prop];
      return typeof v === "function" ? v.bind(target) : v;
    }
  });
}

module.exports = { wrapPool, classify, isSafeRead, describe, createLogger, TRANSIENT_CODES };
