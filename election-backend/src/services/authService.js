/**
 * Sign-in for the election app with the SAME user ID and password as Collix.
 *   - reads ev_users (a read-only view of Collix users: Student / Admin / Super User accounts only)
 *   - checks the password against Collix's stored scrypt hash ("salt:hash"); passwords are never stored,
 *     changed or logged here (password changes and Forgot Password stay in Collix)
 *   - issues the election app's OWN signed session token (TOKEN_SECRET). A Collix token is not accepted here,
 *     and an election token is not accepted by Collix.
 *   - every request re-reads the account, so an account set Inactive in Collix is refused at once.
 */
const crypto = require("crypto");
const pool = require("../config/database");
const env = require("../config/env");
const { T } = require("../config/collix");

const ROLES = new Set(["STUDENT", "ADMIN", "SUPER_USER"]);
const INACTIVE_WORDS = new Set(["INACTIVE", "NOTACTIVE", "NOT_ACTIVE", "DISABLED", "BLOCKED", "SUSPENDED", "0", "FALSE"]);

/** same rule as Collix: case and spaces ignored, empty = active */
function isActive(status) {
  if (status === 0 || status === false) return false;
  if (Buffer.isBuffer(status)) return !(status.length && status[0] === 0);
  const v = String(status === null || status === undefined ? "" : status).trim().toUpperCase().replace(/\s+/g, "");
  return !INACTIVE_WORDS.has(v);
}

const scryptAsync = (password, salt) => new Promise((resolve, reject) =>
  crypto.scrypt(String(password), salt, 64, (err, key) => (err ? reject(err) : resolve(key))));

/** Collix's scrypt scheme (N=16384, r=8, p=1, 64-byte key, "salt:hash"). Same work for unknown accounts (no timing hint). */
async function verifyPassword(password, stored) {
  if (!stored || typeof stored !== "string" || !stored.includes(":")) {
    await scryptAsync(String(password || ""), "0000000000000000");
    return false;
  }
  const [salt, hash] = stored.split(":");
  const check = await scryptAsync(String(password || ""), salt);
  const a = Buffer.from(hash, "hex");
  return a.length === check.length && crypto.timingSafeEqual(a, check);
}

const toUser = r => ({ id: r.id, userId: r.user_id, name: r.name || r.user_id, role: r.role_code, studentId: r.student_id || null });

/** null on any failure (unknown, inactive, wrong password, role not allowed) — the caller gives one generic message */
async function verifyLogin(userId, password) {
  const id = String(userId || "").trim().slice(0, 64);
  const [rows] = await pool.query(`SELECT id, user_id, name, password_hash, status, role_code, student_id FROM ${T.users} WHERE user_id = ? LIMIT 1`, [id]);
  const row = rows[0];
  const ok = await verifyPassword(password, row ? row.password_hash : null);
  if (!row || !ok || !isActive(row.status) || !ROLES.has(row.role_code)) return null;
  if (row.role_code === "STUDENT" && !row.student_id) return null;
  return toUser(row);
}

async function userById(id) {
  const [rows] = await pool.query(`SELECT id, user_id, name, status, role_code, student_id FROM ${T.users} WHERE id = ? LIMIT 1`, [id]);
  const row = rows[0];
  if (!row || !isActive(row.status) || !ROLES.has(row.role_code)) return null;
  if (row.role_code === "STUDENT" && !row.student_id) return null;
  return toUser(row);
}

/* ---------------- signed session tokens (HMAC-SHA256) ---------------- */
const b64 = b => Buffer.from(b).toString("base64url");
const sign = data => crypto.createHmac("sha256", env.tokenSecret).update(data).digest("base64url");
const revoked = new Map();   // token id -> expiry (ms); filled by logout, swept every 10 minutes
setInterval(() => { const now = Date.now(); for (const [k, exp] of revoked) if (exp < now) revoked.delete(k); }, 10 * 60 * 1000).unref();

function issueToken(user) {
  const now = Date.now();
  const payload = { sub: user.id, jti: crypto.randomBytes(12).toString("hex"), iat: now, exp: now + env.sessionHours * 3600 * 1000, aud: "collix-elections" };
  const body = b64(JSON.stringify(payload));
  return { token: `${body}.${sign(body)}`, expiresAt: new Date(payload.exp).toISOString() };
}

function readToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = Buffer.from(sign(parts[0])), got = Buffer.from(parts[1]);
  if (expected.length !== got.length || !crypto.timingSafeEqual(expected, got)) return null;
  let p; try { p = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")); } catch (e) { return null; }
  if (!p || p.aud !== "collix-elections" || !Number.isInteger(p.sub) || typeof p.exp !== "number" || p.exp <= Date.now() || revoked.has(p.jti)) return null;
  return p;
}

function revokeToken(token) { const p = readToken(token); if (p) revoked.set(p.jti, p.exp); }

module.exports = { verifyLogin, userById, issueToken, readToken, revokeToken, isActive, _verifyPassword: verifyPassword };
