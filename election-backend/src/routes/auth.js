/** POST /api/login, POST /api/logout, GET /api/config (public settings for the login page). */
const express = require("express");
const auth = require("../services/authService");
const guard = require("../services/loginGuard");
const env = require("../config/env");
const { bearer } = require("../middleware/auth");

const router = express.Router();
const GENERIC = "Invalid User ID or password, or this account cannot use the election portal.";

router.get("/config", (req, res) => res.json({ portalOpen: env.portalOpen(), collixUrl: env.collixUrl || null, timezone: env.timezone }));

router.post("/login", async (req, res) => {
  const userId = String((req.body && req.body.userId) || "").trim().slice(0, 64);
  const password = String((req.body && req.body.password) || "");
  if (!userId || !password) return res.status(400).json({ error: "Enter your User ID and password." });
  const ip = req.ip || "-";
  const g = guard.check(ip, userId);
  if (g.blocked) { res.set("Retry-After", String(g.retryAfterSec)); return res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(g.retryAfterSec / 60)} minute(s).` }); }
  if (g.delayMs) await guard.sleep(g.delayMs);
  try {
    const user = await auth.verifyLogin(userId, password);
    if (!user) { guard.recordFailure(ip, userId); console.log("[auth] login outcome=FAILED"); return res.status(401).json({ error: GENERIC }); }
    if (user.role === "STUDENT" && !env.portalOpen()) return res.status(503).json({ error: "The election portal is closed right now. Please check back during the election.", portalClosed: true });
    guard.recordSuccess(ip, userId);
    const t = auth.issueToken(user);
    console.log(`[auth] login outcome=OK role=${user.role}`);
    res.json({ token: t.token, expiresAt: t.expiresAt, user: { name: user.name, role: user.role } });
  } catch (err) {
    console.error("[auth] login error:", err.code || "ERROR");
    res.status(503).json({ error: "The sign-in service is not available. Please try again shortly." });
  }
});

router.post("/logout", (req, res) => { auth.revokeToken(bearer(req)); res.json({ ok: true }); });

module.exports = router;
