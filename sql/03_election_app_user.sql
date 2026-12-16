-- =====================================================================================================
-- STEP 3 — run as the admin user. Creates the database login used ONLY by the election backend.
-- Replace:  <COLLIX_DB>        your Collix database name (often defaultdb)
--           <STRONG_PASSWORD>  a long random password (put it only in the election backend's DB_PASSWORD
--                              secret setting — never in this file, in Git or in a chat)
-- On Aiven you may instead create the user in the console (Service -> Users) and run only the GRANT lines.
-- =====================================================================================================

CREATE USER IF NOT EXISTS 'election_app'@'%' IDENTIFIED BY '<STRONG_PASSWORD>';

-- Election configuration can be edited ...
GRANT SELECT, INSERT, UPDATE, DELETE ON collix_elections.elections            TO 'election_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON collix_elections.election_departments TO 'election_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON collix_elections.election_positions   TO 'election_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON collix_elections.election_candidates  TO 'election_app'@'%';
-- ... but ballots, votes and the audit log can only be ADDED: never changed or deleted, not even by the app.
GRANT SELECT, INSERT ON collix_elections.election_ballots   TO 'election_app'@'%';
GRANT SELECT, INSERT ON collix_elections.election_votes     TO 'election_app'@'%';
GRANT SELECT, INSERT ON collix_elections.election_audit_log TO 'election_app'@'%';

-- Collix: read-only, the three views only. No other Collix table can be read or changed.
GRANT SELECT ON <COLLIX_DB>.ev_users       TO 'election_app'@'%';
GRANT SELECT ON <COLLIX_DB>.ev_students    TO 'election_app'@'%';
GRANT SELECT ON <COLLIX_DB>.ev_departments TO 'election_app'@'%';

SHOW GRANTS FOR 'election_app'@'%';
