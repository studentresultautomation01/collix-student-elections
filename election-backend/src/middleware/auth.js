const auth = require("../services/authService");
const env = require("../config/env");

const bearer = req => { const h = req.headers.authorization || ""; return h.startsWith("Bearer ") ? h.slice(7) : ""; };

/** Reads "Authorization: Bearer <token>", re-checks the account in Collix, attaches req.user. */
async function requireAuth(req, res, next) {
  const p = auth.readToken(bearer(req));
  if (!p) return res.status(401).json({ error: "Not signed in. Please log in again." });
  try {
    const user = await auth.userById(p.sub);
    if (!user) return res.status(401).json({ error: "Your account is not active. Please log in again." });
    if (user.role === "STUDENT" && !env.portalOpen()) return res.status(503).json({ error: "The election portal is closed right now.", portalClosed: true });
    req.user = user;
    next();
  } catch (err) {
    res.status(503).json({ error: "The sign-in service is not available. Please try again shortly." });
  }
}

function requireRole(...roles) {
  return (req, res, next) => (req.user && roles.includes(req.user.role) ? next() : res.status(403).json({ error: "You do not have permission to do this." }));
}

module.exports = { requireAuth, requireRole, bearer };
