/**
 * Reads and checks the settings once at start-up. Values are never printed.
 */
require("dotenv").config();

const missing = ["DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD", "DB_NAME", "COLLIX_DB_NAME", "TOKEN_SECRET"].filter(k => !process.env[k]);
if (missing.length) throw new Error(`Missing required setting(s): ${missing.join(", ")} (see .env.example)`);

const ident = /^[A-Za-z0-9_]{1,64}$/;
if (!ident.test(process.env.COLLIX_DB_NAME)) throw new Error("COLLIX_DB_NAME must be a plain database name (letters, digits, underscore).");
if (!ident.test(process.env.DB_NAME)) throw new Error("DB_NAME must be a plain database name (letters, digits, underscore).");
if (String(process.env.TOKEN_SECRET).length < 32) throw new Error("TOKEN_SECRET must be at least 32 characters long.");
if (/^(root|avnadmin|admin)$/i.test(process.env.DB_USER)) console.warn("[security] DB_USER is an admin account. Use the election_app user from sql/03_election_app_user.sql.");

const list = v => String(v || "").split(",").map(s => s.trim().replace(/\/+$/, "")).filter(Boolean);

module.exports = {
  port: Number(process.env.PORT) || 4900,
  collixDb: process.env.COLLIX_DB_NAME,
  tokenSecret: process.env.TOKEN_SECRET,
  sessionHours: Math.min(Math.max(Number(process.env.SESSION_HOURS) || 4, 1), 24),
  frontendUrls: list(process.env.FRONTEND_URL),
  collixUrl: String(process.env.COLLIX_URL || "").trim(),
  timezone: process.env.APP_TIMEZONE || "Asia/Kolkata",
  portalOpen: () => String(process.env.ELECTION_PORTAL_OPEN || "true").toLowerCase() !== "false",
  trustProxy: process.env.TRUST_PROXY
};
