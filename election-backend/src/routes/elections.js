/** Election endpoints: Admin / Super User management and the student ballot. Every rule is checked in the service. */
const express = require("express");
const { requireAuth, requireRole } = require("../middleware/auth");
const svc = require("../services/electionService");

const router = express.Router();
const admin = [requireAuth, requireRole("SUPER_USER", "ADMIN")];
const student = [requireAuth, requireRole("STUDENT")];

const wrap = fn => async (req, res) => {
  try { res.json(await fn(req)); }
  catch (err) {
    if (err instanceof svc.ElectionError) return res.status(err.status).json({ error: err.message, fields: err.fields || undefined });
    console.error(`[elections] ${req.method} ${req.route ? req.route.path : ""} failed:`, err.code || "ERROR");
    res.status(500).json({ error: "Something went wrong. Please try again." });
  }
};

/* ---------- admin ---------- */
router.get("/elections/options", admin, wrap(req => svc.options(req.user)));
router.get("/elections", admin, wrap(req => svc.list(req.user, req.query)));
router.post("/elections", admin, wrap(req => svc.create(req.user, req.body)));
router.get("/elections/lookup-student", admin, wrap(req => svc.lookupStudent(req.user, req.query.htno)));
router.get("/elections/:id", admin, wrap(req => svc.get(req.user, req.params.id)));
router.put("/elections/:id", admin, wrap(req => svc.update(req.user, req.params.id, req.body)));
router.delete("/elections/:id", admin, wrap(req => svc.remove(req.user, req.params.id)));
router.post("/elections/:id/positions", admin, wrap(req => svc.addPosition(req.user, req.params.id, req.body)));
router.put("/elections/:id/positions/:pid", admin, wrap(req => svc.updatePosition(req.user, req.params.id, req.params.pid, req.body)));
router.delete("/elections/:id/positions/:pid", admin, wrap(req => svc.removePosition(req.user, req.params.id, req.params.pid)));
router.post("/elections/:id/positions/:pid/candidates", admin, wrap(req => svc.addCandidate(req.user, req.params.id, req.params.pid, req.body)));
router.put("/elections/:id/candidates/:cid", admin, wrap(req => svc.updateCandidate(req.user, req.params.id, req.params.cid, req.body)));
router.delete("/elections/:id/candidates/:cid", admin, wrap(req => svc.removeCandidate(req.user, req.params.id, req.params.cid)));
router.post("/elections/:id/publish", admin, wrap(req => svc.publish(req.user, req.params.id)));
router.post("/elections/:id/close", admin, wrap(req => svc.close(req.user, req.params.id)));
router.post("/elections/:id/cancel", admin, wrap(req => svc.cancel(req.user, req.params.id, req.body)));
router.post("/elections/:id/publish-results", admin, wrap(req => svc.publishResults(req.user, req.params.id)));
router.get("/elections/:id/results", admin, wrap(req => svc.results(req.user, req.params.id)));
router.get("/elections/:id/audit", admin, wrap(req => svc.auditLog(req.user, req.params.id)));

/* ---------- student ---------- */
router.get("/student/elections", student, wrap(req => svc.studentList(req.user)));
router.get("/student/elections/:id", student, wrap(req => svc.studentGet(req.user, req.params.id)));
router.post("/student/elections/:id/ballot", student, wrap(req => svc.submitBallot(req.user, req.params.id, req.body)));
router.get("/student/elections/:id/results", student, wrap(req => svc.studentResults(req.user, req.params.id)));


/* ---------- my details (own record only) ---------- */
router.get("/me", requireAuth, wrap(req => svc.myDetails(req.user)));

module.exports = router;
