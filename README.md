# Collix Student Elections (separate application)

This is a stand-alone election portal. It runs **separately from Collix**, with its own backend, frontend and database.

- **Sign-in:** users log in with their **Collix User ID and password**.
- **Students** see only **My Details** (name, HTNO, department, section, regulation) and **Student Elections**.
- **Admin / Super User** see only **Student Election Management**.
- **Access to Collix:** the app can read only three read-only views in the Collix database. It has no access to results, marks, attendance, faculty, mobile numbers, e-mails or anything else.

```
election-frontend (static site)  ──►  election-backend (API)  ──►  collix_elections database (election data)
                                                               └─► Collix database: 3 read-only views
```

| Folder | Contents |
|---|---|
| `sql/` | Database setup, in order: `01` → `02` → `03` → `04` (check). `05` is optional; `99` is the rollback |
| `election-backend/` | Node.js / Express API (`npm start`) |
| `election-frontend/` | Static website (HTML / CSS / JS, no build step) |

---

## 1. Database setup (Aiven MySQL)

Run the files as the admin user (`avnadmin`) in MySQL Workbench, DBeaver or the `mysql` command line with SSL. Every file can be run twice safely. Nothing in Collix is changed or deleted.

**0. Back up first.** Take an Aiven backup, or run:

```bash
mysqldump --single-transaction --routines --set-gtid-purged=OFF -h <HOST> -P <PORT> -u avnadmin -p --ssl-mode=REQUIRED <COLLIX_DB> > collix_backup.sql
```

Keep the dump private and out of Git. `<COLLIX_DB>` is your Collix database name (often `defaultdb`).

| Step | File | What it does | Run as |
|---|---|---|---|
| 1 | `sql/01_collix_views.sql` | Creates the views `ev_users`, `ev_students`, `ev_departments` in **Collix** (first run `USE <COLLIX_DB>;`) | admin |
| 2 | `sql/02_election_database.sql` | Creates the database `collix_elections` and its 7 tables | admin |
| 3 | `sql/03_election_app_user.sql` | Creates the user `election_app` with minimum rights. First replace `<COLLIX_DB>` and `<STRONG_PASSWORD>` | admin |
| 4 | `sql/04_verify_as_election_app.sql` | Checks the limits. Every "must FAIL" line must fail | **election_app** |
| (5) | `sql/05_optional_move_existing_elections.sql` | Only if election tables were already created **inside** Collix | admin |
| — | `sql/99_rollback.sql` | Undo: removes the user and the views, keeps all data | admin |

What `election_app` may do:

| Data | Access |
|---|---|
| Collix `ev_users`, `ev_students`, `ev_departments` | read only |
| Any other Collix table | **none** |
| elections, positions, candidates, departments of an election | read and edit (until voting starts; the app enforces this) |
| ballots, votes, audit log | **add only**: never change or delete, not even by the app |

**Secret ballot.** `election_ballots` records *who voted*. `election_votes` records *what was chosen*, using a random token, with no student, no ballot id and no time. The two tables cannot be joined.

---

## 2. Backend (`election-backend/`)

1. Install Node.js 18 or newer.
2. In the folder, run `npm install`.
3. Download the Aiven CA certificate from the Aiven console. Put it next to `package.json` as `aiven-ca.pem`, or set `DB_CA_PATH`. Never commit it.
4. Enter the settings from `.env.example` in your host's **secret / environment settings**. For local runs, copy `.env.example` to `.env`. **Never commit `.env`.**

| Setting | Value |
|---|---|
| `DB_HOST`, `DB_PORT`, `DB_SSL=true` | your Aiven service |
| `DB_USER=election_app`, `DB_PASSWORD` | from step 3 (not `avnadmin`) |
| `DB_NAME=collix_elections` | election database |
| `COLLIX_DB_NAME` | your Collix database name |
| `TOKEN_SECRET` | a **new** random value of 32+ characters: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `FRONTEND_URL` | the election website address (CORS); several can be listed, separated by commas |
| `COLLIX_URL` | Collix address (for the "Forgot Password?" link) |
| `APP_TIMEZONE` | `Asia/Kolkata` |
| `ELECTION_PORTAL_OPEN` | `true`, or `false` between elections (students then cannot log in; admins still can) |
| `TRUST_PROXY` | `1` behind Render, Railway, nginx … |

5. Start it with `npm start`. Check that `https://<api-address>/api/health` answers `{"ok":true}`.

Deploy it as a **separate service** from Collix, on any Node host, with HTTPS.

**Endpoints:**

| Endpoint | Who |
|---|---|
| `POST /api/login`, `POST /api/logout`, `GET /api/config`, `GET /api/health` | public |
| `GET /api/me` | signed in (own details only) |
| `/api/student/elections/...` | Student |
| `/api/elections/...` | Admin / Super User |

## 3. Frontend (`election-frontend/`)

1. Edit **`config.js`** and set `apiBase` to the backend address, e.g. `https://collix-elections-api.onrender.com`, with no trailing slash. That is the only setting, and it contains no secrets.
2. Upload the folder to any static host: Netlify, Vercel, Cloudflare Pages, GitHub Pages, Render static site, or the college web server. Use HTTPS.
3. Put that site's address into the backend's `FRONTEND_URL`.

## 4. Changes in Collix

- Hide or remove the **Student Election Management** / **Student Elections** menu items, so that elections are managed in one place only.
- Optionally add a link to the election website.
- Nothing else changes. Passwords, Forgot Password and student records stay in Collix.

## 5. Tests

| Command | Checks |
|---|---|
| `npm test` | Session tokens, Collix password format, account status rule, time zone (no database) |
| `TEST_ADMIN_USER=… TEST_ADMIN_PASSWORD=… npm run test:integration` | Full end-to-end run on a **local** MySQL / MariaDB only (it refuses any other host, and drops and recreates its own test databases) |

The integration test runs the shipped SQL files and then works **as `election_app`**. It covers:
- elections, positions and candidates;
- eligibility and the voting window;
- one ballot per student, including two tabs submitting at once;
- secret ballot, results, ties, cancel and the audit log;
- Super User privacy;
- that `election_app` cannot read Collix tables, marks or hidden columns, nor change votes;
- login with the Collix password, `/api/me`, roles, logout, a forged token, the portal switch, an account made inactive in Collix, and CORS.

All 24 steps passed on MariaDB 10.11. Run it again against a test copy matching your Aiven MySQL version before going live.

## 6. Go-live checklist

- ☐ Backup taken
- ☐ SQL steps 1–3 tried on a test copy, then run on production
- ☐ Step 4: every "must FAIL" line fails
- ☐ Backend deployed with its own secrets; `.env` and `aiven-ca.pem` are not in Git
- ☐ `config.js` points to the backend, and `FRONTEND_URL` points to the website
- ☐ Logins work for one student, one admin and one Super User
- ☐ A student sees only their own details; a student from another department cannot see the election
- ☐ A test election works end to end: vote, try to vote again (refused), close, results, publish
- ☐ Collix election menu hidden
- ☐ Database and mail passwords changed if they were ever shared

**Rules the server enforces:**
- Student identity comes only from the login token, never from the browser.
- The voting window, eligibility, required positions and one choice per position are checked on the server.
- Ballots are saved atomically.
- Results per candidate appear only after close. A tie is shown as a Tie, with no automatic tie-break.
- Students see results only when they are published.
- Votes never appear in logs or the audit log.

Passing tests and these limits reduce risk; they do not make the system unbreakable. Keep secrets private, keep packages updated (`npm audit`), and review the audit log after each election.
