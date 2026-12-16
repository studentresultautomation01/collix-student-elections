/**
 * Collix Student Elections — API server (separate from Collix).
 *   /api/config, /api/login, /api/logout       public
 *   /api/me                                    signed in (own details only)
 *   /api/elections/...                         Admin / Super User
 *   /api/student/elections/...                 Student
 */
const env = require("./config/env");
const express = require("express");
const cors = require("cors");
const pool = require("./config/database");

const app = express();
app.disable("x-powered-by");
if (env.trustProxy) app.set("trust proxy", /^\d+$/.test(env.trustProxy) ? Number(env.trustProxy) : env.trustProxy);

app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
    "Cross-Origin-Resource-Policy": "same-site",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'"
  });
  next();
});

// Only the election frontend may call this API from a browser.
app.use(cors({
  origin: (origin, cb) => cb(null, !origin || env.frontendUrls.includes(origin.replace(/\/+$/, ""))),
  methods: ["GET", "POST", "PUT", "DELETE"],
  allowedHeaders: ["Content-Type", "Authorization"],
  maxAge: 600
}));
app.use(express.json({ limit: "100kb" }));

app.get("/api/health", async (req, res) => {
  try { await pool.query("SELECT 1"); res.json({ ok: true }); } catch (e) { res.status(503).json({ ok: false }); }
});
app.use("/api", require("./routes/auth"));
app.use("/api", require("./routes/elections"));

app.use("/api", (req, res) => res.status(404).json({ error: "Not found." }));
// bad JSON body and any unexpected error: a short answer, nothing about the request content in the log
app.use((err, req, res, next) => {
  if (err && err.type === "entity.parse.failed") return res.status(400).json({ error: "The request could not be read." });
  if (err && err.type === "entity.too.large") return res.status(413).json({ error: "The request is too large." });
  console.error("[server] error:", (err && err.code) || "ERROR");
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

if (require.main === module) {
  app.listen(env.port, () => console.log(`[server] Collix Elections API listening on port ${env.port}`));
}
module.exports = app;
