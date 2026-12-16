/**
 * src/services/electionService.js — Collix Student Elections (separate application).
 *
 * Data: election tables live in this app's own database (collix_elections). Collix users, students and departments
 * are read ONLY through the read-only views ev_users / ev_students / ev_departments (config/collix.js).
 *
 * Every rule is enforced HERE, on the server; the pages only reflect it.
 *   - who manages:  SUPER_USER and ADMIN (routes/elections.js), every change audited in election_audit_log
 *                   — never with vote choices
 *   - who votes:    an ACTIVE student whose CURRENT department (students.department_id, read from the database for
 *                   the signed-in account — never from the request) is eligible, while the election is published and
 *                   the server clock is inside [starts_at, ends_at)
 *   - one ballot per student per election: UNIQUE(election_id, student_id) on election_ballots
 *   - at most one choice per position:     UNIQUE(ballot_token, position_id) on election_votes, plus validation
 *   - all or nothing: ballot + choices in ONE transaction; a second submit (double click, refresh, retry, second tab)
 *     hits the unique key and is answered "already submitted" — nothing is duplicated
 *   - secret ballot: election_ballots says THAT a student voted; election_votes says WHAT was chosen, with a random
 *     token and no student / ballot id / time. Results are counts only.
 *
 * Times: the admin enters local wall-clock times (APP_TIMEZONE, default Asia/Kolkata); they are stored as UTC and every
 * comparison uses the server's clock (Date.now()), never the browser's.
 *
 * Policies chosen for the cases the requirement asks the institution to define (shown on the pages too):
 *   - a student's eligibility is decided by the department they are in WHEN they vote; a ballot already submitted is
 *     never changed or removed if the student later changes department
 *   - an election cancelled after voting began keeps every ballot and vote (nothing is discarded); its results are
 *     not shown to anyone
 *   - a closed or cancelled election cannot be reopened, and submitted votes cannot be edited or deleted from the app
 *   - configuration (details, dates, departments, positions, candidates) can be changed while DRAFT, and while
 *     PUBLISHED but not yet started (each change audited); once voting has started only "Close now" and "Cancel"
 */
const crypto = require("crypto");
const pool = require("../config/database");
const { T } = require("../config/collix");

class ElectionError extends Error {
  constructor(message, status = 400, fields) { super(message); this.name = "ElectionError"; this.status = status; this.fields = fields; }
}

const TZ = require("../config/env").timezone;
const MANAGERS = new Set(["SUPER_USER", "ADMIN"]);
const LIMITS = { title: 150, club: 150, description: 4000, instructions: 4000, position: 100, positionDesc: 500, candidate: 150, manifesto: 1000, reason: 500 };

/* ------------------------------------------------------------------ helpers */

const clean = (v, max) => String(v === undefined || v === null ? "" : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
const nameKey = v => clean(v, 200).toUpperCase().replace(/\s+/g, " ");
const int = v => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const bool = v => v === true || v === 1 || v === "1" || v === "true";

/** offset (ms) of a time zone at a UTC instant */
function tzOffset(utcMs, tz = TZ) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(utcMs)).filter(x => x.type !== "literal").map(x => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - utcMs;
}
/** "2026-12-16T09:30" (local, APP_TIMEZONE) -> Date (UTC); null when not a valid date-time */
function localToUtc(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(s || ""));
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const d = new Date(guess - tzOffset(guess));
  return Number.isNaN(d.getTime()) ? null : d;
}
/** DATETIME read with dateStrings ("2026-12-16 04:00:00", stored as UTC) -> Date */
const fromDb = v => (v ? new Date(String(v).replace(" ", "T") + "Z") : null);
const toDb = d => d.toISOString().slice(0, 19).replace("T", " ");
/** Date -> "2026-12-16T09:30" in APP_TIMEZONE (for the edit form) */
function utcToLocalInput(d) {
  if (!d) return "";
  const l = new Date(d.getTime() + tzOffset(d.getTime()));
  return l.toISOString().slice(0, 16);
}
const fmtLocal = d => (d ? new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }).format(d) : "");

/** The status everybody sees: Draft / Upcoming / Ongoing / Closed / Results Published / Cancelled (server clock). */
function phaseOf(e, now = Date.now()) {
  if (e.status === "DRAFT") return "DRAFT";
  if (e.status === "CANCELLED") return "CANCELLED";
  const ended = e.status === "CLOSED" || now >= fromDb(e.ends_at).getTime();
  if (ended) return e.results_published_at ? "RESULTS_PUBLISHED" : "CLOSED";
  return now < fromDb(e.starts_at).getTime() ? "UPCOMING" : "ONGOING";
}
const PHASE_LABEL = { DRAFT: "Draft", UPCOMING: "Upcoming", ONGOING: "Ongoing", CLOSED: "Closed", RESULTS_PUBLISHED: "Results Published", CANCELLED: "Cancelled" };
const editable = e => e.status === "DRAFT" || (e.status === "PUBLISHED" && Date.now() < fromDb(e.starts_at).getTime());

function assertManager(user) { if (!user || !MANAGERS.has(user.role)) throw new ElectionError("Only an Admin or the Super User can manage elections.", 403); }

async function tablesReady() {
  try { await pool.query("SELECT 1 FROM elections LIMIT 1"); await pool.query("SELECT 1 FROM election_votes LIMIT 1"); return true; }
  catch (e) { return false; }
}
async function requireTables() {
  if (!(await tablesReady())) throw new ElectionError("The election database is not set up yet: run sql/02_election_database.sql (see README).", 503);
}

async function loadElection(db, id, { lock = false } = {}) {
  const [r] = await db.query(`SELECT * FROM elections WHERE id = ? LIMIT 1${lock ? " FOR UPDATE" : ""}`, [int(id)]);
  if (!r.length) throw new ElectionError("Election not found.", 404);
  return r[0];
}
async function departmentsOf(db, e) {
  if (e.all_departments) { const [d] = await db.query(`SELECT id, code, name FROM ${T.departments} ORDER BY name`); return d; }
  const [d] = await db.query(`SELECT d.id, d.code, d.name FROM election_departments ed JOIN ${T.departments} d ON d.id = ed.department_id WHERE ed.election_id = ? ORDER BY d.name`, [e.id]);
  return d;
}

function publicElection(e, extra = {}) {
  const s = fromDb(e.starts_at), en = fromDb(e.ends_at);
  return {
    id: e.id, title: e.title, clubName: e.club_name, description: e.description || "", instructions: e.instructions || "",
    startsAt: s.toISOString(), endsAt: en.toISOString(), startsLocal: utcToLocalInput(s), endsLocal: utcToLocalInput(en),
    startsLabel: fmtLocal(s), endsLabel: fmtLocal(en), timezone: TZ,
    status: e.status, phase: phaseOf(e), phaseLabel: PHASE_LABEL[phaseOf(e)], allDepartments: !!e.all_departments,
    resultsVisible: !!e.results_visible, resultsPublished: !!e.results_published_at, cancelReason: e.cancel_reason || null,
    editable: editable(e), ...extra
  };
}

async function positionsWithCandidates(db, electionId, { forStudent = false } = {}) {
  const [ps] = await db.query("SELECT * FROM election_positions WHERE election_id = ? ORDER BY display_order, id", [electionId]);
  const [cs] = await db.query(`SELECT c.*, d.code AS department_code FROM election_candidates c LEFT JOIN ${T.departments} d ON d.id = c.department_id
     WHERE c.election_id = ? ORDER BY c.position_id, c.display_order, c.display_name`, [electionId]);
  return ps.map(p => ({
    id: p.id, name: p.name, description: p.description || "", displayOrder: p.display_order, required: !!p.is_required, maxSelections: p.max_selections,
    candidates: cs.filter(c => c.position_id === p.id).map(c => ({
      id: c.id, name: c.display_name, htno: forStudent ? (c.htno || "") : c.htno, department: c.department_code || "",
      section: c.section_name || "", yearSemester: c.year_semester || "", manifesto: c.manifesto || "", displayOrder: c.display_order,
      ...(forStudent ? {} : { studentId: c.student_id })
    }))
  }));
}

/** administrative actions only — never ballots or choices */
async function auditE(db, user, action, electionId, details, before) {
  await db.query("INSERT INTO election_audit_log (actor_user_id, action, election_id, before_data, after_data) VALUES (?, ?, ?, ?, ?)",
    [user && user.id ? user.id : null, action, electionId || null, before ? JSON.stringify(before) : null, details ? JSON.stringify(details) : null]);
}

/** runs fn inside a transaction on one connection */
async function tx(fn) {
  const conn = await pool.getConnection();
  try { await conn.beginTransaction(); const out = await fn(conn); await conn.commit(); return out; }
  catch (e) { try { await conn.rollback(); } catch (x) { /* ignore */ } throw e; }
  finally { conn.release(); }
}

/* ------------------------------------------------------------------ admin: elections */

async function options(user) {
  assertManager(user); await requireTables();
  const [d] = await pool.query(`SELECT id, code, name FROM ${T.departments} ORDER BY name`);
  return { departments: d, timezone: TZ };
}

async function list(user, q = {}) {
  assertManager(user); await requireTables();
  const where = [], args = [];
  if (q.search) { where.push("(e.title LIKE ? OR e.club_name LIKE ?)"); args.push(`%${clean(q.search, 80)}%`, `%${clean(q.search, 80)}%`); }
  const [rows] = await pool.query(`SELECT e.*,
      (SELECT COUNT(*) FROM election_positions p WHERE p.election_id = e.id) AS positions,
      (SELECT COUNT(*) FROM election_candidates c WHERE c.election_id = e.id) AS candidates,
      (SELECT COUNT(*) FROM election_ballots b WHERE b.election_id = e.id) AS ballots
    FROM elections e ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY e.starts_at DESC, e.id DESC LIMIT 200`, args);
  const out = [];
  for (const e of rows) {
    const deps = await departmentsOf(pool, e);
    out.push(publicElection(e, { positions: Number(e.positions), candidates: Number(e.candidates), ballots: Number(e.ballots), departments: e.all_departments ? [{ code: "ALL", name: "All departments" }] : deps.map(d => ({ id: d.id, code: d.code, name: d.name })) }));
  }
  if (q.phase) return out.filter(e => e.phase === q.phase);
  return out;
}

function validateDetails(input, { partialOk = false } = {}) {
  const f = {};
  const title = clean(input.title, LIMITS.title), club = clean(input.clubName, LIMITS.club);
  if (!title) f.title = "Enter the election title.";
  if (!club) f.clubName = "Enter the club name.";
  const s = localToUtc(input.startsLocal), e = localToUtc(input.endsLocal);
  if (!s) f.startsLocal = "Enter the start date and time.";
  if (!e) f.endsLocal = "Enter the end date and time.";
  if (s && e && e.getTime() <= s.getTime()) f.endsLocal = "The end must be after the start.";
  const all = bool(input.allDepartments);
  const deps = [...new Set((Array.isArray(input.departmentIds) ? input.departmentIds : []).map(int).filter(Boolean))];
  if (!all && !deps.length) f.departmentIds = "Select at least one department, or All departments.";
  if (Object.keys(f).length) throw new ElectionError("Please correct the highlighted fields.", 400, f);
  return {
    title, club, description: clean(input.description, LIMITS.description), instructions: clean(input.instructions, LIMITS.instructions),
    starts: s, ends: e, all, deps, resultsVisible: bool(input.resultsVisible)
  };
}

async function checkDepartmentsExist(db, ids) {
  if (!ids.length) return [];
  const [r] = await db.query(`SELECT id, code, name FROM ${T.departments} WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY code`, ids);
  if (r.length !== ids.length) throw new ElectionError("One of the selected departments does not exist.", 400, { departmentIds: "Unknown department." });
  return r.map(d => d.code || d.name);
}

async function create(user, input) {
  assertManager(user); await requireTables();
  const v = validateDetails(input || {});
  return tx(async conn => {
    const depCodes = await checkDepartmentsExist(conn, v.deps);
    const [ins] = await conn.query(`INSERT INTO elections (title, club_name, description, instructions, starts_at, ends_at, status, all_departments, results_visible, created_by, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?)`, [v.title, v.club, v.description, v.instructions, toDb(v.starts), toDb(v.ends), v.all ? 1 : 0, v.resultsVisible ? 1 : 0, user.id, user.id]);
    if (!v.all) for (const d of v.deps) await conn.query("INSERT INTO election_departments (election_id, department_id) VALUES (?, ?)", [ins.insertId, d]);
    await auditE(conn, user, "ELECTION_CREATED", ins.insertId, { title: v.title, club: v.club, starts: fmtLocal(v.starts), ends: fmtLocal(v.ends), departments: v.all ? "ALL" : depCodes, resultsVisible: v.resultsVisible });
    return { id: ins.insertId };
  });
}

async function get(user, id) {
  assertManager(user); await requireTables();
  const e = await loadElection(pool, id);
  const deps = await departmentsOf(pool, e);
  const [[b]] = await pool.query("SELECT COUNT(*) AS n FROM election_ballots WHERE election_id = ?", [e.id]);
  return publicElection(e, {
    departmentIds: e.all_departments ? [] : deps.map(d => d.id), departments: deps.map(d => ({ id: d.id, code: d.code, name: d.name })),
    positions: await positionsWithCandidates(pool, e.id), ballots: Number(b.n), eligibleStudents: await eligibleCount(pool, e)
  });
}

async function update(user, id, input) {
  assertManager(user); await requireTables();
  return tx(async conn => {
    const e = await loadElection(conn, id, { lock: true });
    if (!editable(e)) throw new ElectionError("This election can no longer be changed: voting has started, or it is closed or cancelled.", 409);
    const v = validateDetails(input || {});
    const depCodes = await checkDepartmentsExist(conn, v.deps);
    const beforeDeps = (await departmentsOf(conn, e)).map(d => d.code || d.name);
    await conn.query(`UPDATE elections SET title = ?, club_name = ?, description = ?, instructions = ?, starts_at = ?, ends_at = ?, all_departments = ?, results_visible = ?, updated_by = ? WHERE id = ?`,
      [v.title, v.club, v.description, v.instructions, toDb(v.starts), toDb(v.ends), v.all ? 1 : 0, v.resultsVisible ? 1 : 0, user.id, e.id]);
    await conn.query("DELETE FROM election_departments WHERE election_id = ?", [e.id]);
    if (!v.all) for (const d of v.deps) await conn.query("INSERT INTO election_departments (election_id, department_id) VALUES (?, ?)", [e.id, d]);
    const before = { title: e.title, club: e.club_name, starts: fmtLocal(fromDb(e.starts_at)), ends: fmtLocal(fromDb(e.ends_at)), departments: e.all_departments ? "ALL" : beforeDeps, resultsVisible: !!e.results_visible, description: e.description, instructions: e.instructions };
    const after = { title: v.title, club: v.club, starts: fmtLocal(v.starts), ends: fmtLocal(v.ends), departments: v.all ? "ALL" : depCodes, resultsVisible: v.resultsVisible, description: v.description, instructions: v.instructions };
    const changed = Object.keys(after).filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    if (changed.length) {
      const pick = (o, ks) => Object.fromEntries(ks.map(k => [k, o[k]]));
      const dates = changed.filter(k => k === "starts" || k === "ends"), deps = changed.filter(k => k === "departments"), rest = changed.filter(k => !dates.includes(k) && !deps.includes(k));
      if (dates.length) await auditE(conn, user, "ELECTION_DATES_CHANGED", e.id, { ...pick(after, dates), status: e.status }, pick(before, dates));
      if (deps.length) await auditE(conn, user, "ELECTION_DEPARTMENTS_CHANGED", e.id, pick(after, deps), pick(before, deps));
      if (rest.length) await auditE(conn, user, "ELECTION_UPDATED", e.id, pick(after, rest), pick(before, rest));
    }
    return { ok: true };
  });
}

async function remove(user, id) {
  assertManager(user); await requireTables();
  return tx(async conn => {
    const e = await loadElection(conn, id, { lock: true });
    if (e.status !== "DRAFT") throw new ElectionError("Only a draft election can be deleted. A published election can be cancelled instead.", 409);
    await conn.query("DELETE FROM election_candidates WHERE election_id = ?", [e.id]);
    await conn.query("DELETE FROM election_positions WHERE election_id = ?", [e.id]);
    await conn.query("DELETE FROM election_departments WHERE election_id = ?", [e.id]);
    await conn.query("DELETE FROM elections WHERE id = ? AND status = 'DRAFT'", [e.id]);
    await auditE(conn, user, "ELECTION_DELETED", e.id, { title: e.title, status: "DRAFT" });
    return { ok: true };
  });
}

/* ------------------------------------------------------------------ admin: positions & candidates */

function validatePosition(input) {
  const name = clean(input.name, LIMITS.position);
  if (!name) throw new ElectionError("Enter the position name.", 400, { name: "Enter the position name." });
  const order = Number.isInteger(Number(input.displayOrder)) ? Math.max(1, Math.min(999, Number(input.displayOrder))) : 1;
  return { name, key: nameKey(name), description: clean(input.description, LIMITS.positionDesc), order, required: input.required === undefined ? true : bool(input.required) };
}

async function addPosition(user, electionId, input) {
  assertManager(user); await requireTables();
  return tx(async conn => {
    const e = await loadElection(conn, electionId, { lock: true });
    if (!editable(e)) throw new ElectionError("Positions cannot be changed after voting has started.", 409);
    const v = validatePosition(input || {});
    try {
      const [ins] = await conn.query("INSERT INTO election_positions (election_id, name, name_key, description, display_order, is_required, max_selections) VALUES (?, ?, ?, ?, ?, ?, 1)", [e.id, v.name, v.key, v.description, v.order, v.required ? 1 : 0]);
      await auditE(conn, user, "POSITION_ADDED", e.id, { positionId: ins.insertId, name: v.name, order: v.order, required: v.required });
      return { id: ins.insertId };
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") throw new ElectionError(`A position named "${v.name}" already exists in this election.`, 409, { name: "Already exists." });
      throw err;
    }
  });
}

async function updatePosition(user, electionId, positionId, input) {
  assertManager(user); await requireTables();
  return tx(async conn => {
    const e = await loadElection(conn, electionId, { lock: true });
    if (!editable(e)) throw new ElectionError("Positions cannot be changed after voting has started.", 409);
    const [[p]] = await conn.query("SELECT * FROM election_positions WHERE id = ? AND election_id = ?", [int(positionId), e.id]);
    if (!p) throw new ElectionError("Position not found.", 404);
    const v = validatePosition(input || {});
    try { await conn.query("UPDATE election_positions SET name = ?, name_key = ?, description = ?, display_order = ?, is_required = ? WHERE id = ?", [v.name, v.key, v.description, v.order, v.required ? 1 : 0, p.id]); }
    catch (err) { if (err.code === "ER_DUP_ENTRY") throw new ElectionError(`A position named "${v.name}" already exists in this election.`, 409); throw err; }
    await auditE(conn, user, "POSITION_UPDATED", e.id, { positionId: p.id, name: v.name, description: v.description, order: v.order, required: v.required }, { name: p.name, description: p.description, order: p.display_order, required: !!p.is_required });
    return { ok: true };
  });
}

async function removePosition(user, electionId, positionId) {
  assertManager(user); await requireTables();
  return tx(async conn => {
    const e = await loadElection(conn, electionId, { lock: true });
    if (!editable(e)) throw new ElectionError("Positions cannot be changed after voting has started.", 409);
    const [[p]] = await conn.query("SELECT * FROM election_positions WHERE id = ? AND election_id = ?", [int(positionId), e.id]);
    if (!p) throw new ElectionError("Position not found.", 404);
    const [cs] = await conn.query("SELECT display_name FROM election_candidates WHERE position_id = ?", [p.id]);
    await conn.query("DELETE FROM election_candidates WHERE position_id = ?", [p.id]);
    await conn.query("DELETE FROM election_positions WHERE id = ?", [p.id]);
    await auditE(conn, user, "POSITION_REMOVED", e.id, { positionId: p.id, name: p.name, candidatesRemoved: cs.map(c => c.display_name) });
    return { ok: true };
  });
}

/** Finds a student by Hall Ticket No. for the candidate form (validated against the student master). */
async function lookupStudent(user, htno) {
  assertManager(user); await requireTables();
  const h = clean(htno, 30).toUpperCase();
  if (!h) throw new ElectionError("Enter the student's Hall Ticket No. / Roll No.", 400);
  const [r] = await pool.query(`SELECT s.id, s.htno, s.name, s.enrollment_status, s.department_id, d.code AS department, s.section_name AS section
      FROM ${T.students} s LEFT JOIN ${T.departments} d ON d.id = s.department_id WHERE UPPER(s.htno) = ? LIMIT 1`, [h]);
  if (!r.length) throw new ElectionError(`No student with Hall Ticket No. ${h} was found.`, 404);
  const s = r[0];
  return { studentId: s.id, htno: s.htno, name: s.name, departmentId: s.department_id, department: s.department || "", section: s.section || "", active: /^active$/i.test(String(s.enrollment_status || "active")) };
}

async function addCandidate(user, electionId, positionId, input) {
  assertManager(user); await requireTables();
  return tx(async conn => {
    const e = await loadElection(conn, electionId, { lock: true });
    if (!editable(e)) throw new ElectionError("Candidates cannot be changed after voting has started.", 409);
    const [[p]] = await conn.query("SELECT * FROM election_positions WHERE id = ? AND election_id = ?", [int(positionId), e.id]);
    if (!p) throw new ElectionError("Position not found.", 404);
    const v = await candidateValues(conn, input || {});
    try {
      const [ins] = await conn.query(`INSERT INTO election_candidates (election_id, position_id, student_id, htno, display_name, department_id, section_name, year_semester, manifesto, display_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [e.id, p.id, v.studentId, v.htno, v.name, v.departmentId, v.section, v.yearSemester, v.manifesto, v.order]);
      await auditE(conn, user, "CANDIDATE_ADDED", e.id, { candidateId: ins.insertId, position: p.name, name: v.name, htno: v.htno });
      return { id: ins.insertId, warning: v.warning };
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") throw new ElectionError(`${v.name} is already a candidate for ${p.name}.`, 409);
      throw err;
    }
  });
}

async function candidateValues(db, input) {
  const order = Number.isInteger(Number(input.displayOrder)) ? Math.max(1, Math.min(999, Number(input.displayOrder))) : 1;
  const manifesto = clean(input.manifesto, LIMITS.manifesto), yearSemester = clean(input.yearSemester, 20);
  const htno = clean(input.htno, 30).toUpperCase();
  if (htno) {
    const [r] = await db.query(`SELECT s.id, s.htno, s.name, s.enrollment_status, s.department_id, s.section_name AS section FROM ${T.students} s WHERE UPPER(s.htno) = ? LIMIT 1`, [htno]);
    if (!r.length) throw new ElectionError(`No student with Hall Ticket No. ${htno} was found. Check the number, or leave it empty for a candidate who is not in the student list.`, 404, { htno: "Not found." });
    const s = r[0];
    if (!/^active$/i.test(String(s.enrollment_status || "active"))) throw new ElectionError(`${s.name} (${s.htno}) is not an active student.`, 409, { htno: "Not active." });
    return { studentId: s.id, htno: s.htno, name: clean(input.name, LIMITS.candidate) || s.name, departmentId: s.department_id, section: s.section || null, yearSemester, manifesto, order };
  }
  const name = clean(input.name, LIMITS.candidate);
  if (!name) throw new ElectionError("Enter the candidate's Hall Ticket No. (recommended) or name.", 400, { htno: "Required." });
  const dep = int(input.departmentId);
  return { studentId: null, htno: null, name, departmentId: dep, section: clean(input.section, 20) || null, yearSemester, manifesto, order, warning: "Not linked to a student record." };
}

async function updateCandidate(user, electionId, candidateId, input) {
  assertManager(user); await requireTables();
  return tx(async conn => {
    const e = await loadElection(conn, electionId, { lock: true });
    if (!editable(e)) throw new ElectionError("Candidates cannot be changed after voting has started.", 409);
    const [[c]] = await conn.query("SELECT c.*, p.name AS position FROM election_candidates c JOIN election_positions p ON p.id = c.position_id WHERE c.id = ? AND c.election_id = ?", [int(candidateId), e.id]);
    if (!c) throw new ElectionError("Candidate not found.", 404);
    const v = await candidateValues(conn, { htno: c.htno || "", departmentId: c.department_id, section: c.section_name, ...input });
    try {
      await conn.query("UPDATE election_candidates SET student_id = ?, htno = ?, display_name = ?, department_id = ?, section_name = ?, year_semester = ?, manifesto = ?, display_order = ? WHERE id = ?",
        [v.studentId, v.htno, v.name, v.departmentId, v.section, v.yearSemester, v.manifesto, v.order, c.id]);
    } catch (err) { if (err.code === "ER_DUP_ENTRY") throw new ElectionError(`${v.name} is already a candidate for ${c.position}.`, 409); throw err; }
    await auditE(conn, user, "CANDIDATE_UPDATED", e.id, { candidateId: c.id, position: c.position, name: v.name, htno: v.htno, manifesto: v.manifesto ? "(changed)" : "", order: v.order }, { name: c.display_name, htno: c.htno, order: c.display_order });
    return { ok: true };
  });
}

async function removeCandidate(user, electionId, candidateId) {
  assertManager(user); await requireTables();
  return tx(async conn => {
    const e = await loadElection(conn, electionId, { lock: true });
    if (!editable(e)) throw new ElectionError("Candidates cannot be changed after voting has started.", 409);
    const [[c]] = await conn.query("SELECT c.*, p.name AS position FROM election_candidates c JOIN election_positions p ON p.id = c.position_id WHERE c.id = ? AND c.election_id = ?", [int(candidateId), e.id]);
    if (!c) throw new ElectionError("Candidate not found.", 404);
    await conn.query("DELETE FROM election_candidates WHERE id = ?", [c.id]);
    await auditE(conn, user, "CANDIDATE_REMOVED", e.id, { candidateId: c.id, position: c.position, name: c.display_name, htno: c.htno });
    return { ok: true };
  });
}

/* ------------------------------------------------------------------ admin: lifecycle */

async function publish(user, id) {
  assertManager(user); await requireTables();
  return tx(async conn => {
    const e = await loadElection(conn, id, { lock: true });
    if (e.status !== "DRAFT") throw new ElectionError("Only a draft election can be published.", 409);
    const problems = [];
    if (fromDb(e.ends_at).getTime() <= Date.now()) problems.push("The end date/time is already in the past.");
    const ps = await positionsWithCandidates(conn, e.id);
    if (!ps.length) problems.push("Add at least one position.");
    ps.filter(p => !p.candidates.length).forEach(p => problems.push(`Position "${p.name}" has no candidates.`));
    if (!e.all_departments && !(await departmentsOf(conn, e)).length) problems.push("Select the eligible departments.");
    if (problems.length) throw new ElectionError("The election cannot be published yet: " + problems.join(" "), 409, { problems });
    await conn.query("UPDATE elections SET status = 'PUBLISHED', published_at = UTC_TIMESTAMP(), updated_by = ? WHERE id = ?", [user.id, e.id]);
    await auditE(conn, user, "ELECTION_PUBLISHED", e.id, { title: e.title, starts: fmtLocal(fromDb(e.starts_at)), ends: fmtLocal(fromDb(e.ends_at)), positions: ps.length, candidates: ps.reduce((n, p) => n + p.candidates.length, 0) });
    return { ok: true };
  });
}

async function close(user, id) {
  assertManager(user); await requireTables();
  return tx(async conn => {
    const e = await loadElection(conn, id, { lock: true });
    if (e.status !== "PUBLISHED") throw new ElectionError("Only a published election can be closed.", 409);
    const early = Date.now() < fromDb(e.ends_at).getTime();
    await conn.query("UPDATE elections SET status = 'CLOSED', closed_at = UTC_TIMESTAMP(), updated_by = ? WHERE id = ?", [user.id, e.id]);
    await auditE(conn, user, "ELECTION_CLOSED", e.id, { title: e.title, closedEarly: early, scheduledEnd: fmtLocal(fromDb(e.ends_at)) });
    return { ok: true };
  });
}

async function cancel(user, id, input) {
  assertManager(user); await requireTables();
  const reason = clean(input && input.reason, LIMITS.reason);
  if (reason.length < 5) throw new ElectionError("Enter the reason for cancelling (at least 5 characters).", 400, { reason: "Required." });
  return tx(async conn => {
    const e = await loadElection(conn, id, { lock: true });
    if (e.status === "CANCELLED") throw new ElectionError("This election is already cancelled.", 409);
    if (e.status === "CLOSED" || (e.status === "PUBLISHED" && Date.now() >= fromDb(e.ends_at).getTime())) throw new ElectionError("A closed election cannot be cancelled.", 409);
    const [[b]] = await conn.query("SELECT COUNT(*) AS n FROM election_ballots WHERE election_id = ?", [e.id]);
    await conn.query("UPDATE elections SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP(), cancel_reason = ?, updated_by = ? WHERE id = ?", [reason, user.id, e.id]);
    await auditE(conn, user, "ELECTION_CANCELLED", e.id, { title: e.title, reason, previousStatus: e.status, ballotsKept: Number(b.n) });
    return { ok: true };
  });
}

async function publishResults(user, id) {
  assertManager(user); await requireTables();
  return tx(async conn => {
    const e = await loadElection(conn, id, { lock: true });
    if (!["CLOSED", "RESULTS_PUBLISHED"].includes(phaseOf(e))) throw new ElectionError("Results can be published only after the election has closed.", 409);
    if (e.results_published_at) throw new ElectionError("Results are already published.", 409);
    if (e.status === "PUBLISHED") await conn.query("UPDATE elections SET status = 'CLOSED', closed_at = COALESCE(closed_at, ends_at) WHERE id = ?", [e.id]);
    await conn.query("UPDATE elections SET results_published_at = UTC_TIMESTAMP(), updated_by = ? WHERE id = ?", [user.id, e.id]);
    await auditE(conn, user, "ELECTION_RESULTS_PUBLISHED", e.id, { title: e.title, visibleToStudents: !!e.results_visible });
    return { ok: true };
  });
}

/* ------------------------------------------------------------------ results */

async function eligibleCount(db, e) {
  const [[r]] = e.all_departments
    ? await db.query(`SELECT COUNT(*) AS n FROM ${T.students} WHERE LOWER(COALESCE(enrollment_status, 'active')) = 'active'`)
    : await db.query(`SELECT COUNT(*) AS n FROM ${T.students} s JOIN election_departments ed ON ed.department_id = s.department_id AND ed.election_id = ?
        WHERE LOWER(COALESCE(s.enrollment_status, 'active')) = 'active'`, [e.id]);
  return Number(r.n);
}

async function tally(db, e) {
  const ps = await positionsWithCandidates(db, e.id);
  const [votes] = await db.query("SELECT position_id, candidate_id, COUNT(*) AS n FROM election_votes WHERE election_id = ? GROUP BY position_id, candidate_id", [e.id]);
  const [[b]] = await db.query("SELECT COUNT(*) AS n FROM election_ballots WHERE election_id = ?", [e.id]);
  const ballots = Number(b.n), eligible = await eligibleCount(db, e);
  const positions = ps.map(p => {
    const rows = p.candidates.map(c => ({ candidateId: c.id, name: c.name, htno: c.htno, department: c.department, votes: Number((votes.find(v => v.position_id === p.id && v.candidate_id === c.id) || {}).n || 0) }));
    const valid = rows.reduce((n, r) => n + r.votes, 0);
    rows.forEach(r => { r.share = valid ? Math.round(r.votes / valid * 1000) / 10 : 0; });
    rows.sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
    const top = rows.length ? rows[0].votes : 0, leaders = rows.filter(r => r.votes === top && top > 0);
    rows.forEach(r => { r.leading = top > 0 && r.votes === top && leaders.length === 1; r.tie = top > 0 && r.votes === top && leaders.length > 1; });
    return { positionId: p.id, name: p.name, required: p.required, validVotes: valid, abstained: Math.max(0, ballots - valid), candidates: rows,
      outcome: !top ? "NO_VOTES" : leaders.length > 1 ? "TIE" : "LEADING", leader: leaders.length === 1 ? leaders[0].name : null, tiedCandidates: leaders.length > 1 ? leaders.map(l => l.name) : [] };
  });
  return { eligible, voted: ballots, notVoted: Math.max(0, eligible - ballots), participation: eligible ? Math.round(ballots / eligible * 1000) / 10 : 0, rejectedSubmissions: Number(e.rejected_submissions || 0), positions };
}

async function participationByDepartment(db, e) {
  const deps = await departmentsOf(db, e);
  const [el] = await db.query(`SELECT department_id, COUNT(*) AS n FROM ${T.students} WHERE LOWER(COALESCE(enrollment_status, 'active')) = 'active' GROUP BY department_id`);
  const [vb] = await db.query("SELECT department_id, COUNT(*) AS n FROM election_ballots WHERE election_id = ? GROUP BY department_id", [e.id]);
  return deps.map(d => {
    const eligible = Number((el.find(x => x.department_id === d.id) || {}).n || 0), voted = Number((vb.find(x => x.department_id === d.id) || {}).n || 0);
    return { department: d.code || d.name, eligible, voted, participation: eligible ? Math.round(voted / eligible * 1000) / 10 : 0 };
  });
}

/** Admin: participation is available at any time; candidate counts only once voting has closed (no running tally). */
async function results(user, id) {
  assertManager(user); await requireTables();
  const e = await loadElection(pool, id);
  const phase = phaseOf(e);
  const t = await tally(pool, e);
  const base = { election: publicElection(e), eligible: t.eligible, voted: t.voted, notVoted: t.notVoted, participation: t.participation, rejectedSubmissions: t.rejectedSubmissions, byDepartment: await participationByDepartment(pool, e) };
  if (!["CLOSED", "RESULTS_PUBLISHED"].includes(phase)) return { ...base, available: false, reason: phase === "CANCELLED" ? "This election was cancelled. Its ballots are kept, but results are not shown." : "Candidate results are shown after voting closes." };
  return { ...base, available: true, positions: t.positions };
}

async function auditLog(user, id) {
  assertManager(user); await requireTables();
  const e = await loadElection(pool, id);
  // Super User privacy: an Admin viewer never sees the Super User's entries
  const hide = user.role === "SUPER_USER" ? "" : ` AND NOT EXISTS (SELECT 1 FROM ${T.users} su WHERE su.id = h.actor_user_id AND su.role_code = 'SUPER_USER')`;
  const [rows] = await pool.query(`SELECT h.id, h.action, h.before_data, h.after_data, h.created_at, u.name AS actor_name, u.user_id AS actor_login
      FROM election_audit_log h LEFT JOIN ${T.users} u ON u.id = h.actor_user_id
      WHERE h.election_id = ?${hide} ORDER BY h.id DESC LIMIT 500`, [e.id]);
  const parse = v => { if (v && typeof v === "object") return v; try { return v ? JSON.parse(v) : null; } catch (x) { return null; } };
  return rows.map(r => ({ id: r.id, action: r.action, actorName: r.actor_name, actorLogin: r.actor_login, at: r.created_at ? String(r.created_at).replace(" ", "T") + "Z" : null, before: parse(r.before_data), after: parse(r.after_data) }));
}

/* ------------------------------------------------------------------ student side */

/** The signed-in student's own record, read from the database (never from the request). */
async function studentOf(user) {
  if (!user || user.role !== "STUDENT" || !user.studentId) throw new ElectionError("Only students can open student elections.", 403);
  const [r] = await pool.query(`SELECT s.id, s.htno, s.name, s.department_id, s.enrollment_status, s.section_name, s.regulation_code, d.code AS department, d.name AS department_name
      FROM ${T.students} s LEFT JOIN ${T.departments} d ON d.id = s.department_id WHERE s.id = ? LIMIT 1`, [user.studentId]);
  if (!r.length) throw new ElectionError("Your student record could not be found. Please contact the administrator.", 403);
  const s = r[0];
  return { ...s, active: /^active$/i.test(String(s.enrollment_status || "active")) };
}

/** "My details" for the signed-in student (own record only, from the token — never from the request). */
async function myDetails(user) {
  if (user && user.role !== "STUDENT") return { name: user.name, userId: user.userId, role: user.role };
  const s = await studentOf(user);
  return { name: s.name, htno: s.htno, department: s.department || "", departmentName: s.department_name || "", section: s.section_name || "", regulation: s.regulation_code || "", active: s.active, role: "STUDENT" };
}

async function eligibleFor(db, e, s) {
  if (!s.active || !s.department_id) return false;
  if (e.all_departments) return true;
  const [r] = await db.query("SELECT 1 FROM election_departments WHERE election_id = ? AND department_id = ? LIMIT 1", [e.id, s.department_id]);
  return r.length > 0;
}
async function hasVoted(db, e, s) {
  const [r] = await db.query("SELECT submitted_at FROM election_ballots WHERE election_id = ? AND student_id = ? LIMIT 1", [e.id, s.id]);
  return r.length ? fromDb(r[0].submitted_at) : null;
}

async function studentList(user) {
  await requireTables();
  const s = await studentOf(user);
  if (!s.active || !s.department_id) return { elections: [], note: !s.active ? "Your student account is not active, so no elections are shown." : "Your student record has no department, so no elections are shown." };
  const [rows] = await pool.query(`SELECT e.* FROM elections e WHERE e.status <> 'DRAFT'
      AND (e.all_departments = 1 OR EXISTS (SELECT 1 FROM election_departments ed WHERE ed.election_id = e.id AND ed.department_id = ?))
      ORDER BY e.starts_at DESC LIMIT 100`, [s.department_id]);
  const out = [];
  for (const e of rows) {
    const voted = await hasVoted(pool, e, s);
    out.push(publicElection(e, { voted: !!voted, votedAt: voted ? fmtLocal(voted) : null, canVote: phaseOf(e) === "ONGOING" && !voted, resultsAvailable: !!(e.results_published_at && e.results_visible), editable: undefined }));
  }
  return { elections: out, student: { name: s.name, htno: s.htno, department: s.department } };
}

/** One election for the student (404 when not eligible or a draft — the URL alone never gives access). */
async function studentGet(user, id) {
  await requireTables();
  const s = await studentOf(user);
  const e = await loadElection(pool, id).catch(() => null);
  if (!e || e.status === "DRAFT" || !(await eligibleFor(pool, e, s))) throw new ElectionError("Election not found.", 404);
  const voted = await hasVoted(pool, e, s);
  const phase = phaseOf(e);
  return publicElection(e, {
    editable: undefined, voted: !!voted, votedAt: voted ? fmtLocal(voted) : null, canVote: phase === "ONGOING" && !voted,
    resultsAvailable: !!(e.results_published_at && e.results_visible),
    positions: phase === "CANCELLED" ? [] : await positionsWithCandidates(pool, e.id, { forStudent: true }),
    serverNow: new Date().toISOString()
  });
}

async function noteRejected(e) { try { await pool.query("UPDATE elections SET rejected_submissions = rejected_submissions + 1 WHERE id = ?", [e.id]); } catch (x) { /* counter only */ } }

/**
 * Submit the whole ballot: { selections: { "<positionId>": <candidateId> | null } }.
 * Atomic; one per student per election; the server decides everything (eligibility, window, positions, candidates).
 */
async function submitBallot(user, id, input) {
  await requireTables();
  const s = await studentOf(user);
  const e0 = await loadElection(pool, id).catch(() => null);
  if (!e0 || e0.status === "DRAFT" || !(await eligibleFor(pool, e0, s))) throw new ElectionError("Election not found.", 404);
  const sel = input && typeof input.selections === "object" && input.selections !== null && !Array.isArray(input.selections) ? input.selections : null;
  const reject = async (msg, status = 400, fields) => { await noteRejected(e0); throw new ElectionError(msg, status, fields); };
  if (!sel) return reject("Your selections were not received. Please try again.");
  try {
    return await tx(async conn => {
      const e = await loadElection(conn, e0.id, { lock: true });            // serialises with Close / Cancel
      const phase = phaseOf(e);
      if (phase === "UPCOMING") throw new ElectionError(`Voting has not started yet. It opens on ${fmtLocal(fromDb(e.starts_at))}.`, 409);
      if (phase !== "ONGOING") throw new ElectionError(phase === "CANCELLED" ? "This election was cancelled." : `Voting closed on ${fmtLocal(e.closed_at ? fromDb(e.closed_at) : fromDb(e.ends_at))}. Your vote was not recorded.`, 409);
      if (!(await eligibleFor(conn, e, s))) throw new ElectionError("Election not found.", 404);
      const ps = await positionsWithCandidates(conn, e.id);
      const keys = Object.keys(sel);
      const known = new Set(ps.map(p => String(p.id)));
      if (keys.some(k => !known.has(String(k)))) throw new ElectionError("Your ballot contains a position that is not part of this election.", 400);
      const choices = [], missing = [];
      for (const p of ps) {
        const raw = sel[String(p.id)];
        if (raw === null || raw === undefined || raw === "") { if (p.required) missing.push(p.name); continue; }
        if (Array.isArray(raw)) throw new ElectionError(`Only one candidate can be selected for ${p.name}.`, 400);
        const cid = int(raw);
        if (!cid || !p.candidates.some(c => c.id === cid)) throw new ElectionError(`The candidate selected for ${p.name} is not contesting that position.`, 400);
        choices.push({ positionId: p.id, candidateId: cid });
      }
      if (missing.length) throw new ElectionError(`Please select a candidate for: ${missing.join(", ")}.`, 400, { missing });
      // 1) participation row — the unique key makes a second ballot impossible
      await conn.query("INSERT INTO election_ballots (election_id, student_id, department_id, submitted_at, status) VALUES (?, ?, ?, UTC_TIMESTAMP(), 'SUBMITTED')", [e.id, s.id, s.department_id]);
      // 2) the secret choices — random ids, no student, no ballot id, no time
      const token = crypto.randomBytes(16).toString("hex");
      for (const c of choices) await conn.query("INSERT INTO election_votes (vote_id, ballot_token, election_id, position_id, candidate_id) VALUES (?, ?, ?, ?, ?)", [crypto.randomBytes(16).toString("hex"), token, e.id, c.positionId, c.candidateId]);
      return { ok: true, message: "Your vote has been submitted successfully. Thank you for participating." };
    });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") { await noteRejected(e0); throw new ElectionError("You have already submitted your vote.", 409, { alreadyVoted: true }); }
    if (err instanceof ElectionError) { if (err.status !== 404) await noteRejected(e0); throw err; }
    throw err;
  }
}

async function studentResults(user, id) {
  await requireTables();
  const s = await studentOf(user);
  const e = await loadElection(pool, id).catch(() => null);
  if (!e || e.status === "DRAFT" || !(await eligibleFor(pool, e, s))) throw new ElectionError("Election not found.", 404);
  if (!(e.results_published_at && e.results_visible) || e.status === "CANCELLED") throw new ElectionError("Results for this election have not been published.", 404);
  const t = await tally(pool, e);
  return { election: publicElection(e, { editable: undefined }), voted: t.voted, eligible: t.eligible, participation: t.participation,
    positions: t.positions.map(p => ({ name: p.name, validVotes: p.validVotes, outcome: p.outcome, leader: p.leader, tiedCandidates: p.tiedCandidates, candidates: p.candidates.map(c => ({ name: c.name, department: c.department, votes: c.votes, share: c.share, leading: c.leading, tie: c.tie })) })) };
}

module.exports = {
  ElectionError, options, list, create, get, update, remove, addPosition, updatePosition, removePosition,
  lookupStudent, addCandidate, updateCandidate, removeCandidate, publish, close, cancel, publishResults, results, auditLog,
  studentList, studentGet, submitBallot, studentResults, tablesReady, myDetails,
  _internals: { localToUtc, utcToLocalInput, phaseOf, tzOffset }
};
