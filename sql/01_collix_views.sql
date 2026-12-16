-- =====================================================================================================
-- STEP 1 — run in the COLLIX database, as the admin user (on Aiven: avnadmin).
-- Creates three READ-ONLY windows for the election app. Only these columns are exposed.
-- Safe to run again (CREATE OR REPLACE). Changes no Collix table and deletes nothing.
-- Before running: replace nothing here, but first run:   USE <your Collix database>;   (often defaultdb)
-- =====================================================================================================

CREATE OR REPLACE SQL SECURITY DEFINER VIEW ev_departments AS
  SELECT d.id, d.code, d.name
  FROM departments d;

-- student details: no mobile, email, date of birth, gender, results or marks
CREATE OR REPLACE SQL SECURITY DEFINER VIEW ev_students AS
  SELECT s.id, s.htno, s.name, s.department_id, sec.name AS section_name,
         r.code AS regulation_code, s.enrollment_status
  FROM students s
  LEFT JOIN sections sec   ON sec.id = s.section_id
  LEFT JOIN regulations r  ON r.id   = s.regulation_id;

-- login: only Student, Admin and Super User accounts (faculty accounts are not exposed)
CREATE OR REPLACE SQL SECURITY DEFINER VIEW ev_users AS
  SELECT u.id, u.user_id, u.name, u.password_hash, u.status, ro.code AS role_code, u.student_id
  FROM users u
  JOIN roles ro ON ro.id = u.role_id
  WHERE ro.code IN ('STUDENT', 'ADMIN', 'SUPER_USER');

-- Check: these two numbers must be equal
SELECT (SELECT COUNT(*) FROM ev_students) AS ev_students, (SELECT COUNT(*) FROM students) AS students;
