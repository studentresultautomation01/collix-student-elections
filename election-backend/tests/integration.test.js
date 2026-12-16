/**
 * Collix Elections — end-to-end test on a LOCAL throw-away MySQL / MariaDB (never on Aiven / production).
 *   1. as the admin user: creates a small Collix-like database (TEST_COLLIX_DB, default collix_test) and runs
 *      sql/01_collix_views.sql, sql/02_election_database.sql and sql/03_election_app_user.sql exactly as shipped
 *   2. runs the election rules AS election_app (the least-privilege user), then checks what election_app can NOT do
 *   3. starts the API and checks login, /api/me, roles, portal switch and a forged / Collix-style token
 *   TEST_ADMIN_USER=root TEST_ADMIN_PASSWORD= node tests/integration.test.js
 * WARNING: drops and recreates TEST_COLLIX_DB and collix_elections on that local server.
 */
const path = require("path"), fs = require("fs"), assert = require("assert"), crypto = require("crypto");
const mysql = require("mysql2/promise");
const HOST = process.env.TEST_DB_HOST || "127.0.0.1";
if (!/^(127\.0\.0\.1|localhost)$/.test(HOST)) { console.error("Refusing to run: this test drops databases and only runs on a local server."); process.exit(2); }
const CDB = process.env.TEST_COLLIX_DB || "collix_test";
if (!/test/i.test(CDB)) { console.error("Refusing to run: TEST_COLLIX_DB must contain 'test'."); process.exit(2); }
const APP_PW = "Local-" + crypto.randomBytes(9).toString("hex");
const ROOT = path.join(__dirname, "..", "..");
const sqlFile = f => fs.readFileSync(path.join(ROOT, "sql", f), "utf8").replace(/<COLLIX_DB>/g, CDB).replace(/<STRONG_PASSWORD>/g, APP_PW);
const statements = sql => sql.replace(/--.*$/gm, "").split(";").map(x => x.trim()).filter(Boolean);
const hash = pw => { const salt = crypto.randomBytes(16).toString("hex"); return `${salt}:${crypto.scryptSync(pw, salt, 64).toString("hex")}`; };
const step = async (name, fn) => { try { await fn(); console.log("  ok  " + name); } catch (e) { console.error("FAIL  " + name + "\n      " + (e.stack || e).toString().split("\n").slice(0, 6).join("\n      ")); process.exitCode = 1; } };
const local = mins => new Date(Date.now() + mins * 60000 + 330 * 60000).toISOString().slice(0, 16);

(async () => {
  const admin0 = await mysql.createConnection({ host: HOST, port: Number(process.env.TEST_DB_PORT) || 3306, user: process.env.TEST_ADMIN_USER || "root", password: process.env.TEST_ADMIN_PASSWORD || "", multipleStatements: false });
  for (const st of [`DROP DATABASE IF EXISTS \`${CDB}\``, "DROP DATABASE IF EXISTS collix_elections", "DROP USER IF EXISTS 'election_app'@'%'", `CREATE DATABASE \`${CDB}\``]) await admin0.query(st);
  await admin0.query(`USE \`${CDB}\``);
  for (const st of [
    "CREATE TABLE roles (id INT AUTO_INCREMENT PRIMARY KEY, code VARCHAR(32) UNIQUE)",
    "CREATE TABLE departments (id INT AUTO_INCREMENT PRIMARY KEY, code VARCHAR(20), name VARCHAR(100))",
    "CREATE TABLE regulations (id INT AUTO_INCREMENT PRIMARY KEY, code VARCHAR(20))",
    "CREATE TABLE sections (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(50), department_id INT)",
    "CREATE TABLE students (id INT AUTO_INCREMENT PRIMARY KEY, htno VARCHAR(30) UNIQUE, name VARCHAR(150), regulation_id INT, department_id INT, section_id INT, enrollment_status VARCHAR(20), mobile VARCHAR(20), email VARCHAR(100), dob VARCHAR(20))",
    "CREATE TABLE users (id INT AUTO_INCREMENT PRIMARY KEY, user_id VARCHAR(64), name VARCHAR(150), email VARCHAR(150), password_hash VARCHAR(255), status VARCHAR(10) DEFAULT 'ACTIVE', role_id INT, department_id INT, student_id INT, faculty_id INT)",
    "CREATE TABLE marks (id INT AUTO_INCREMENT PRIMARY KEY, student_id INT, grade VARCHAR(5))"]) await admin0.query(st);
  for (const f of ["01_collix_views.sql", "02_election_database.sql", "03_election_app_user.sql"]) {
    if (f === "01_collix_views.sql") await admin0.query(`USE \`${CDB}\``);
    for (const st of statements(sqlFile(f))) await admin0.query(st);
  }
  // the SQL files run a second time without error (idempotent)
  await admin0.query(`USE \`${CDB}\``); for (const st of statements(sqlFile("01_collix_views.sql"))) await admin0.query(st);
  for (const st of statements(sqlFile("02_election_database.sql"))) await admin0.query(st);
  const qc = async (s, p = []) => { await admin0.query(`USE \`${CDB}\``); return (await admin0.query(s, p))[0]; };
  const qe = async (s, p = []) => { await admin0.query("USE collix_elections"); return (await admin0.query(s, p))[0]; };

  // the app runs as election_app
  Object.assign(process.env, { DB_HOST: HOST, DB_PORT: String(Number(process.env.TEST_DB_PORT) || 3306), DB_USER: "election_app", DB_PASSWORD: APP_PW, DB_NAME: "collix_elections",
    DB_SSL: "false", COLLIX_DB_NAME: CDB, TOKEN_SECRET: crypto.randomBytes(32).toString("hex"), APP_TIMEZONE: "Asia/Kolkata", FRONTEND_URL: "http://localhost:5500", ELECTION_PORTAL_OPEN: "true" });
  const B = path.join(__dirname, "..") + "/";
  const pool = require(B + "src/config/database");
  const el = require(B + "src/services/electionService");
  await qc("INSERT INTO marks (student_id, grade) VALUES (1, 'A')");
  await qc("INSERT INTO regulations (code) VALUES ('R22')");

  const roleId = async c => { let r = await qc("SELECT id FROM roles WHERE code = ?", [c]); if (!r.length) { await qc("INSERT INTO roles (code) VALUES (?)", [c]); r = await qc("SELECT id FROM roles WHERE code = ?", [c]); } return r[0].id; };
  const dep = async code => { const r = await qc("SELECT id FROM departments WHERE code = ?", [code]); if (r.length) return r[0].id; const i = await qc("INSERT INTO departments (code, name) VALUES (?, ?)", [code, code]); return i.insertId; };
  const cse = await dep("CSE"), ece = await dep("ECE"), aiml = await dep("CSM");
  const mkUser = async (login, role, extra = {}) => {
    const r = await qc("INSERT INTO users (user_id, name, password_hash, status, role_id, department_id, student_id) VALUES (?, ?, ?, ?, ?, ?, ?)", [login, extra.name || login, hash(extra.password || "Pass#" + login), extra.status || "ACTIVE", await roleId(role), extra.departmentId || null, extra.studentId || null]);
    return { id: r.insertId, userId: login, name: extra.name || login, role, studentId: extra.studentId || null, featureAccess: {} };
  };
  const mkStudent = async (htno, name, depId, status = "Active") => (await qc("INSERT INTO students (htno, name, department_id, enrollment_status, mobile) VALUES (?, ?, ?, ?, '9999999999')", [htno, name, depId, status])).insertId;
  const admin = await mkUser("eladmin", "ADMIN", { name: "Election Admin" });
  const su = await mkUser("elsuper", "SUPER_USER", { name: "Hidden Super" });
  const S = {};
  for (const [h, n, d] of [["ELCSE01", "Asha", cse], ["ELCSE02", "Bharath", cse], ["ELCSE03", "Chandu", cse], ["ELCSM01", "Deepa", aiml], ["ELECE01", "Eswar", ece]]) {
    const sid = await mkStudent(h, n, d); S[h] = await mkUser(h, "STUDENT", { studentId: sid, name: n }); S[h].sid = sid;
  }
  const inactiveSid = await mkStudent("ELCSE09", "Old Student", cse, "Detained"); const inactive = await mkUser("ELCSE09", "STUDENT", { studentId: inactiveSid });
  await mkUser("ELCSE09x", "STUDENT", { studentId: S.ELCSE01.sid, status: "INACTIVE" });
  let E, pres, vp, cm, cand = {};
  const activeIn = async ids => Number((await qc(`SELECT COUNT(*) n FROM students WHERE department_id IN (${ids.join(",")}) AND LOWER(COALESCE(enrollment_status,'active')) = 'active'`))[0].n);
  const ELIG = await activeIn([cse, aiml]), ELIG_CSE = await activeIn([cse]);

  await step("admin creates a draft election for CSE + CSE-AIML (departments from the master)", async () => {
    E = (await el.create(admin, { title: "Student Club Election 2026", clubName: "Tech Club", description: "Annual", instructions: "Pick one per position", startsLocal: local(60), endsLocal: local(180), departmentIds: [cse, aiml], resultsVisible: true })).id;
    const g = await el.get(admin, E);
    assert.deepStrictEqual([g.status, g.phase, g.departments.map(d => d.code).sort().join(","), g.eligibleStudents], ["DRAFT", "DRAFT", "CSE,CSM", ELIG]);
  });
  await step("validation: missing title / end before start / no department", async () => {
    await assert.rejects(el.create(admin, { clubName: "x", startsLocal: local(10), endsLocal: local(5), departmentIds: [] }), e => !!(e.fields && e.fields.title && e.fields.endsLocal && e.fields.departmentIds));
  });
  await step("positions (one name per election) and candidates validated against the student master", async () => {
    pres = (await el.addPosition(admin, E, { name: "President", displayOrder: 1, required: true })).id;
    vp = (await el.addPosition(admin, E, { name: "Vice President", displayOrder: 2, required: true })).id;
    cm = (await el.addPosition(admin, E, { name: "Committee Member", displayOrder: 3, required: false })).id;
    await assert.rejects(el.addPosition(admin, E, { name: "president " }), /already exists/);
    cand.a = (await el.addCandidate(admin, E, pres, { htno: "ELCSE01", manifesto: "Hackathons" })).id;
    cand.b = (await el.addCandidate(admin, E, pres, { htno: "elcse02" })).id;
    await assert.rejects(el.addCandidate(admin, E, pres, { htno: "ELCSE01" }), /already a candidate/);
    await assert.rejects(el.addCandidate(admin, E, pres, { htno: "NOPE99" }), /No student/);
    await assert.rejects(el.addCandidate(admin, E, pres, { htno: "ELCSE09" }), /not an active student/);
    cand.c = (await el.addCandidate(admin, E, vp, { htno: "ELCSM01" })).id;
    cand.d = (await el.addCandidate(admin, E, vp, { htno: "ELCSE03" })).id;
    const g = await el.get(admin, E);
    assert.deepStrictEqual(g.positions.map(p => `${p.name}:${p.candidates.length}`), ["President:2", "Vice President:2", "Committee Member:0"]);
    assert.strictEqual(g.positions[0].candidates.find(c => c.htno === "ELCSE01").department, "CSE");
  });
  await step("publish is refused while a position has no candidates; students cannot see drafts", async () => {
    await assert.rejects(el.publish(admin, E), /Committee Member" has no candidates/);
    assert.strictEqual((await el.studentList(S.ELCSE01)).elections.length, 0);
    await assert.rejects(el.studentGet(S.ELCSE01, E), e => e.status === 404);
    cand.e = (await el.addCandidate(admin, E, cm, { htno: "ELCSE02" })).id;
    cand.f = (await el.addCandidate(admin, E, cm, { name: "Guest Nominee", yearSemester: "III-I" })).id;
    await el.publish(admin, E);
  });
  await step("published but upcoming: visible to CSE / CSE-AIML only; voting refused before the start (server time)", async () => {
    const l = await el.studentList(S.ELCSE01);
    assert.deepStrictEqual(l.elections.map(x => [x.id, x.phase, x.canVote]), [[E, "UPCOMING", false]]);
    assert.strictEqual((await el.studentList(S.ELECE01)).elections.length, 0, "ECE not eligible");
    await assert.rejects(el.studentGet(S.ELECE01, E), e => e.status === 404, "ECE cannot open it by URL");
    assert.strictEqual((await el.studentList(inactive)).elections.length, 0, "inactive student sees nothing");
    await assert.rejects(el.submitBallot(S.ELCSE01, E, { selections: { [pres]: cand.a, [vp]: cand.c } }), /not started yet/);
  });
  await step("dates can still be changed before the start (audited) -> voting opens", async () => {
    const g = await el.get(admin, E);
    await el.update(admin, E, { ...g, startsLocal: local(-5), endsLocal: local(120), departmentIds: g.departmentIds });
    assert.strictEqual((await el.studentGet(S.ELCSE01, E)).phase, "ONGOING");
  });
  await step("after the start the configuration is locked", async () => {
    await assert.rejects(el.addCandidate(admin, E, pres, { htno: "ELCSE03" }), /after voting has started/);
    await assert.rejects(el.update(admin, E, { title: "x", clubName: "y", startsLocal: local(-5), endsLocal: local(200), departmentIds: [cse] }), /can no longer be changed/);
  });
  await step("ballot rules: required positions, one candidate per position, candidate must belong to the position", async () => {
    await assert.rejects(el.submitBallot(S.ELCSE01, E, { selections: { [pres]: cand.a } }), /Vice President/);
    await assert.rejects(el.submitBallot(S.ELCSE01, E, { selections: { [pres]: cand.c, [vp]: cand.c } }), /not contesting that position/);
    await assert.rejects(el.submitBallot(S.ELCSE01, E, { selections: { [pres]: [cand.a, cand.b], [vp]: cand.c } }), /Only one candidate/);
    await assert.rejects(el.submitBallot(S.ELCSE01, E, { selections: { [pres]: cand.a, [vp]: cand.c, 999999: cand.a } }), /not part of this election/);
    await assert.rejects(el.submitBallot(S.ELECE01, E, { selections: { [pres]: cand.a, [vp]: cand.c } }), e => e.status === 404, "ineligible department");
    assert.strictEqual((await qe("SELECT COUNT(*) n FROM election_ballots"))[0].n, 0, "nothing saved by refused ballots");
  });
  await step("a valid ballot is saved; optional position may be left empty", async () => {
    const r = await el.submitBallot(S.ELCSE01, E, { selections: { [pres]: cand.a, [vp]: cand.c, [cm]: null } });
    assert.match(r.message, /submitted successfully/);
    const g = await el.studentGet(S.ELCSE01, E);
    assert.deepStrictEqual([g.voted, g.canVote], [true, false]);
    assert.ok(!JSON.stringify(g).includes("selection"), "the student's choices are not echoed back");
  });
  await step("second ballot (refresh / retry) is refused: 'already submitted'", async () => {
    await assert.rejects(el.submitBallot(S.ELCSE01, E, { selections: { [pres]: cand.b, [vp]: cand.d } }), e => e.status === 409 && /already submitted/.test(e.message));
  });
  await step("two tabs submitting at the same instant: exactly one ballot is stored", async () => {
    const both = await Promise.allSettled([
      el.submitBallot(S.ELCSE02, E, { selections: { [pres]: cand.b, [vp]: cand.d, [cm]: cand.e } }),
      el.submitBallot(S.ELCSE02, E, { selections: { [pres]: cand.b, [vp]: cand.d, [cm]: cand.e } })]);
    assert.deepStrictEqual(both.map(x => x.status).sort(), ["fulfilled", "rejected"]);
    assert.strictEqual((await qe("SELECT COUNT(*) n FROM election_ballots WHERE student_id = ?", [S.ELCSE02.sid]))[0].n, 1);
    assert.strictEqual((await qe("SELECT COUNT(DISTINCT ballot_token) n FROM election_votes WHERE election_id = ?", [E]))[0].n, 2);
  });
  await step("secret ballot: the votes table has no student, ballot id or time column; audit log holds no choices", async () => {
    const cols = (await qe("SHOW COLUMNS FROM election_votes")).map(c => c.Field);
    assert.deepStrictEqual(cols.sort(), ["ballot_token", "candidate_id", "election_id", "position_id", "vote_id"]);
    const audit = JSON.stringify(await qe("SELECT * FROM election_audit_log"));
    assert.ok(!/ballot|candidate_id|selections/i.test(audit.replace(/"candidateId":\d+/g, "")), "no ballot content in audit");
    const r = await el.results(admin, E);
    assert.deepStrictEqual([r.available, r.voted, r.eligible], [false, 2, ELIG], "no running tally while voting is open");
    assert.ok(!r.positions);
  });
  await step("ending: voting refused after Close; no reopen", async () => {
    await el.submitBallot(S.ELCSM01, E, { selections: { [pres]: cand.b, [vp]: cand.c } });
    await el.close(admin, E);
    await assert.rejects(el.submitBallot(S.ELCSE03, E, { selections: { [pres]: cand.a, [vp]: cand.d } }), /Voting closed/);
    await assert.rejects(el.publish(admin, E), /Only a draft/);
    await assert.rejects(el.cancel(admin, E, { reason: "too late now" }), /closed election cannot be cancelled/);
  });
  await step("results: counts, shares, participation, tie shown as Tie (no invented tie-break)", async () => {
    const r = await el.results(admin, E);
    assert.deepStrictEqual([r.available, r.eligible, r.voted, r.notVoted, r.participation], [true, ELIG, 3, ELIG - 3, Math.round(3 / ELIG * 1000) / 10]);
    const P = n => r.positions.find(p => p.name === n);
    assert.deepStrictEqual(P("President").candidates.map(c => [c.name, c.votes, c.share]), [["Bharath", 2, 66.7], ["Asha", 1, 33.3]]);
    assert.deepStrictEqual([P("President").outcome, P("President").leader], ["LEADING", "Bharath"]);
    assert.deepStrictEqual(P("Vice President").candidates.map(c => [c.name, c.votes]).sort(), [["Chandu", 1], ["Deepa", 2]].sort());
    assert.deepStrictEqual([P("Committee Member").validVotes, P("Committee Member").abstained, P("Committee Member").outcome], [1, 2, "LEADING"]);
    assert.ok(r.rejectedSubmissions >= 6, "refused submissions counted");
    assert.deepStrictEqual(r.byDepartment.map(d => `${d.department}:${d.voted}/${d.eligible}`).sort(), [`CSE:2/${ELIG_CSE}`, "CSM:1/1"]);
  });
  await step("students see results only after the admin publishes them", async () => {
    await assert.rejects(el.studentResults(S.ELCSE01, E), /not been published/);
    await el.publishResults(admin, E);
    const r = await el.studentResults(S.ELCSE01, E);
    assert.strictEqual(r.positions.find(p => p.name === "President").leader, "Bharath");
    assert.strictEqual((await el.studentGet(S.ELCSE03, E)).phaseLabel, "Results Published");
  });
  await step("tie detection", async () => {
    const T = (await el.create(admin, { title: "Tie test", clubName: "Club", startsLocal: local(-10), endsLocal: local(60), allDepartments: true })).id;
    const p = (await el.addPosition(admin, T, { name: "Secretary" })).id;
    const x = (await el.addCandidate(admin, T, p, { htno: "ELCSE01" })).id, y = (await el.addCandidate(admin, T, p, { htno: "ELCSE02" })).id;
    await el.publish(admin, T);
    await el.submitBallot(S.ELCSE01, T, { selections: { [p]: x } }); await el.submitBallot(S.ELECE01, T, { selections: { [p]: y } });
    await el.close(admin, T);
    const r = await el.results(admin, T);
    assert.deepStrictEqual([r.positions[0].outcome, r.positions[0].tiedCandidates.sort().join(",")], ["TIE", "Asha,Bharath"]);
  });
  await step("cancel after voting began keeps every ballot; results never shown", async () => {
    const C = (await el.create(admin, { title: "Cancel test", clubName: "Club", startsLocal: local(-10), endsLocal: local(60), departmentIds: [cse] })).id;
    const p = (await el.addPosition(admin, C, { name: "Treasurer" })).id;
    const x = (await el.addCandidate(admin, C, p, { htno: "ELCSE03" })).id;
    await el.publish(admin, C);
    await el.submitBallot(S.ELCSE01, C, { selections: { [p]: x } });
    await assert.rejects(el.cancel(admin, C, { reason: "x" }), /reason/);
    await el.cancel(admin, C, { reason: "Nomination dispute" });
    assert.strictEqual((await qe("SELECT COUNT(*) n FROM election_ballots WHERE election_id = ?", [C]))[0].n, 1);
    assert.strictEqual((await qe("SELECT COUNT(*) n FROM election_votes WHERE election_id = ?", [C]))[0].n, 1);
    assert.strictEqual((await el.results(admin, C)).available, false);
    await assert.rejects(el.submitBallot(S.ELCSE02, C, { selections: { [p]: x } }), /cancelled/);
  });
  await step("audit log lists every admin action; a Super User's actions are hidden from an Admin viewer", async () => {
    const D = (await el.create(su, { title: "SU election", clubName: "Club", startsLocal: local(30), endsLocal: local(90), allDepartments: true })).id;
    await el.addPosition(admin, D, { name: "President" });
    const asAdmin = await el.auditLog(admin, D), asSu = await el.auditLog(su, D);
    assert.deepStrictEqual(asAdmin.map(a => a.action), ["POSITION_ADDED"]);
    assert.deepStrictEqual(asSu.map(a => a.action).sort(), ["ELECTION_CREATED", "POSITION_ADDED"]);
    const acts = (await el.auditLog(admin, E)).map(a => a.action);
    for (const a of ["ELECTION_CREATED", "POSITION_ADDED", "CANDIDATE_ADDED", "ELECTION_PUBLISHED", "ELECTION_DATES_CHANGED", "ELECTION_CLOSED", "ELECTION_RESULTS_PUBLISHED"]) assert.ok(acts.includes(a), a);
  });
  await step("only Admin / Super User may manage; students cannot call admin functions", async () => {
    await assert.rejects(el.list(S.ELCSE01), e => e.status === 403);
    await assert.rejects(el.results(S.ELCSE01, E), e => e.status === 403);
    await assert.rejects(el.studentList(admin), e => e.status === 403);
  });
  await step("a draft can be deleted; a published election cannot", async () => {
    const X = (await el.create(admin, { title: "Draft to delete", clubName: "Club", startsLocal: local(30), endsLocal: local(90), allDepartments: true })).id;
    await el.remove(admin, X);
    await assert.rejects(el.get(admin, X), e => e.status === 404);
    await assert.rejects(el.remove(admin, E), /Only a draft/);
  });
  await step("time zone: local 09:30 (Asia/Kolkata) is stored as 04:00 UTC and shown back as 09:30", async () => {
    const d = el._internals.localToUtc("2026-12-20T09:30");
    assert.strictEqual(d.toISOString(), "2026-12-20T04:00:00.000Z");
    assert.strictEqual(el._internals.utcToLocalInput(d), "2026-12-20T09:30");
  });
  await step("election_app can read the three views only — not Collix tables, not hidden columns, not marks", async () => {
    await pool.query(`SELECT COUNT(*) FROM \`${CDB}\`.ev_students`);
    for (const sql of [`SELECT * FROM \`${CDB}\`.students`, `SELECT * FROM \`${CDB}\`.users`, `SELECT * FROM \`${CDB}\`.marks`, `SELECT mobile FROM \`${CDB}\`.ev_students`, `SELECT email FROM \`${CDB}\`.ev_users`])
      await assert.rejects(pool.query(sql), e => ["ER_TABLEACCESS_DENIED_ERROR", "ER_BAD_FIELD_ERROR", "ER_COLUMNACCESS_DENIED_ERROR"].includes(e.code), sql);
    await assert.rejects(pool.query(`UPDATE \`${CDB}\`.ev_students SET name = name WHERE id = 0`), e => /DENIED/.test(e.code));
    const fac = await qc("INSERT INTO roles (code) VALUES ('FACULTY')");
    await qc("INSERT INTO users (user_id, name, password_hash, role_id) VALUES ('fac1', 'A Faculty', 'x:y', ?)", [fac.insertId]);
    const [r] = await pool.query(`SELECT COUNT(*) n FROM \`${CDB}\`.ev_users WHERE user_id = 'fac1'`);
    assert.strictEqual(Number(r[0].n), 0, "faculty accounts are not exposed");
  });
  await step("submitted ballots, votes and audit entries cannot be changed or deleted, even by the app", async () => {
    for (const sql of ["DELETE FROM election_votes WHERE 1 = 0", "UPDATE election_votes SET candidate_id = candidate_id WHERE 1 = 0", "DELETE FROM election_ballots WHERE 1 = 0",
      "UPDATE election_ballots SET status = status WHERE 1 = 0", "DELETE FROM election_audit_log WHERE 1 = 0", "UPDATE election_audit_log SET action = action WHERE 1 = 0", "DROP TABLE election_votes"])
      await assert.rejects(pool.query(sql), e => /DENIED/.test(e.code), sql);
  });
  await step("API: login with the Collix password, own details only, roles, logout, forged tokens, portal switch", async () => {
    const app = require(B + "src/server");
    const srv = await new Promise(r => { const s = app.listen(0, () => r(s)); });
    const base = `http://127.0.0.1:${srv.address().port}/api`;
    const call = async (m, p, body, tok) => { const r = await fetch(base + p, { method: m, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: "Bearer " + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
    assert.strictEqual((await call("POST", "/login", { userId: "ELCSE01", password: "wrong" })).status, 401);
    const li = await call("POST", "/login", { userId: "ELCSE01", password: "Pass#ELCSE01" });
    assert.strictEqual(li.status, 200); const tok = li.body.token;
    const me = await call("GET", "/me", null, tok);
    assert.deepStrictEqual([me.body.htno, me.body.name, me.body.department], ["ELCSE01", "Asha", "CSE"]);
    assert.ok(!("mobile" in me.body) && !JSON.stringify(me.body).includes("9999999999"), "no mobile number");
    assert.strictEqual((await call("GET", "/student/elections", null, tok)).status, 200);
    assert.strictEqual((await call("GET", "/elections", null, tok)).status, 403, "student cannot use admin endpoints");
    assert.strictEqual((await call("POST", "/student/elections/1/ballot", { selections: {}, htno: "ELCSE02", studentId: 999 }, tok)).status !== 200, true);
    const ad = await call("POST", "/login", { userId: "eladmin", password: "Pass#eladmin" });
    assert.strictEqual((await call("GET", "/elections", null, ad.body.token)).status, 200);
    assert.strictEqual((await call("GET", "/student/elections", null, ad.body.token)).status, 403);
    assert.strictEqual((await call("POST", "/login", { userId: "ELCSE09x", password: "Pass#ELCSE09x" })).status, 401, "inactive account");
    assert.strictEqual((await call("POST", "/login", { userId: "fac1", password: "x" })).status, 401, "faculty cannot log in");
    const [p0, s0] = tok.split("."); const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p0, "base64url")), sub: ad.body.user ? 2 : 2 })).toString("base64url") + "." + s0;
    assert.strictEqual((await call("GET", "/me", null, forged)).status, 401, "changed token refused");
    assert.strictEqual((await call("GET", "/me", null, crypto.randomBytes(24).toString("hex"))).status, 401, "Collix-style random token refused");
    process.env.ELECTION_PORTAL_OPEN = "false";
    assert.strictEqual((await call("GET", "/student/elections", null, tok)).status, 503, "portal closed for students");
    assert.strictEqual((await call("POST", "/login", { userId: "ELCSE02", password: "Pass#ELCSE02" })).status, 503);
    assert.strictEqual((await call("GET", "/elections", null, ad.body.token)).status, 200, "admins can still prepare elections");
    process.env.ELECTION_PORTAL_OPEN = "true";
    await qc("UPDATE users SET status = 'INACTIVE' WHERE user_id = 'ELCSE03'");
    const li3 = await call("POST", "/login", { userId: "ELCSE03", password: "Pass#ELCSE03" });
    assert.strictEqual(li3.status, 401, "account made inactive in Collix cannot log in");
    assert.strictEqual((await call("POST", "/logout", null, tok)).status, 200);
    assert.strictEqual((await call("GET", "/me", null, tok)).status, 401, "token dead after logout");
    const cors = await fetch(base + "/config", { headers: { Origin: "https://evil.example" } });
    assert.ok(!cors.headers.get("access-control-allow-origin"), "other sites are not allowed by CORS");
    srv.close();
  });
  await pool.end(); await admin0.end();
  console.log(process.exitCode ? "INTEGRATION elections: FAILED" : "INTEGRATION elections: all steps passed");
})().catch(e => { console.error(e); process.exit(1); });
