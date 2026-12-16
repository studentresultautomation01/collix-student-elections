/**
 * backend/src/services/loginGuard.js — v24 brute-force / credential-stuffing protection for POST /api/auth/login.
 *
 * In-memory (per server process) failure counters over a sliding window (LOGIN_WINDOW_MINUTES, default 15):
 *   - per client IP + User ID : after 3 failures each further failure waits 1 s, 2 s, 4 s … (max 8 s) before the answer;
 *                               at LOGIN_MAX_FAILURES (default 8) that User ID is locked for that IP until the window ends
 *   - per User ID, any IP     : at 4 x LOGIN_MAX_FAILURES failures the User ID is locked everywhere (stuffing from many IPs)
 *   - per client IP           : at LOGIN_MAX_FAILURES_PER_IP (default 50) failures, every login from that IP is refused
 * The same rules apply whether or not the User ID exists, so the answers never reveal which accounts exist.
 * A successful login clears the IP + User ID counter. Behind a proxy set TRUST_PROXY so the real client IP is seen.
 */

const WINDOW_MS = Math.max(Number(process.env.LOGIN_WINDOW_MINUTES) || 15, 1) * 60 * 1000;
const MAX_PER_PAIR = Math.max(Number(process.env.LOGIN_MAX_FAILURES) || 8, 3);
const MAX_PER_ID = MAX_PER_PAIR * 4;
const MAX_PER_IP = Math.max(Number(process.env.LOGIN_MAX_FAILURES_PER_IP) || 50, 10);

const fails = new Map();   // key -> [timestamps]
const recent = (key, now) => (fails.get(key) || []).filter(t => now - t < WINDOW_MS);
const keys = (ip, userId) => { const id = String(userId || "").trim().toLowerCase().slice(0, 100); return { pair: `p:${ip}|${id}`, id: `u:${id}`, ip: `i:${ip}` }; };

/** Before checking the password: { blocked, retryAfterSec, delayMs } */
function check(ip, userId, now = Date.now()) {
  const k = keys(ip, userId);
  const pair = recent(k.pair, now), byId = recent(k.id, now), byIp = recent(k.ip, now);
  const oldest = list => (list.length ? list[0] : now);
  if (pair.length >= MAX_PER_PAIR) return { blocked: true, scope: "ACCOUNT_IP", retryAfterSec: Math.ceil((oldest(pair) + WINDOW_MS - now) / 1000) };
  if (byId.length >= MAX_PER_ID) return { blocked: true, scope: "ACCOUNT", retryAfterSec: Math.ceil((oldest(byId) + WINDOW_MS - now) / 1000) };
  if (byIp.length >= MAX_PER_IP) return { blocked: true, scope: "IP", retryAfterSec: Math.ceil((oldest(byIp) + WINDOW_MS - now) / 1000) };
  return { blocked: false, delayMs: pair.length >= 3 ? Math.min(1000 * 2 ** (pair.length - 3), 8000) : 0 };
}

function recordFailure(ip, userId, now = Date.now()) {
  const k = keys(ip, userId);
  for (const key of [k.pair, k.id, k.ip]) { const l = recent(key, now); l.push(now); fails.set(key, l); }
  if (fails.size > 50000) for (const [key, l] of fails) if (!recent(key, now).length) fails.delete(key);
}

function recordSuccess(ip, userId) { fails.delete(keys(ip, userId).pair); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
function _reset() { fails.clear(); }

module.exports = { check, recordFailure, recordSuccess, sleep, _reset, WINDOW_MS, MAX_PER_PAIR, MAX_PER_ID, MAX_PER_IP };
