-- =====================================================================================================
-- ROLLBACK — deletes NO data. Run as the admin user only if you need to undo the setup. Replace <COLLIX_DB>.
-- =====================================================================================================

-- 1) remove the app's database login (its data stays)
DROP USER IF EXISTS 'election_app'@'%';

-- 2) remove the three views (views hold no data; the Collix tables are untouched)
DROP VIEW IF EXISTS <COLLIX_DB>.ev_users, <COLLIX_DB>.ev_students, <COLLIX_DB>.ev_departments;

-- 3) The election database is NOT dropped here. Keep it. If it must ever be removed, first take a dump:
--    mysqldump --single-transaction -h <HOST> -P <PORT> -u avnadmin -p --ssl-mode=REQUIRED collix_elections > collix_elections_backup.sql
