-- =====================================================================================================
-- OPTIONAL — only if the election tables were ALREADY created inside the Collix database and hold real
-- elections. Skip this file otherwise. If you deploy the separate app, do not create them in Collix.
-- Run as the admin user AFTER a backup and after steps 1–3. Replace <COLLIX_DB>.
-- Copies the data (same ids), then keeps the old tables under new names — nothing is deleted.
-- =====================================================================================================
START TRANSACTION;
INSERT INTO collix_elections.elections            SELECT * FROM <COLLIX_DB>.elections;
INSERT INTO collix_elections.election_departments SELECT * FROM <COLLIX_DB>.election_departments;
INSERT INTO collix_elections.election_positions   SELECT * FROM <COLLIX_DB>.election_positions;
INSERT INTO collix_elections.election_candidates  SELECT * FROM <COLLIX_DB>.election_candidates;
INSERT INTO collix_elections.election_ballots     SELECT * FROM <COLLIX_DB>.election_ballots;
INSERT INTO collix_elections.election_votes       SELECT * FROM <COLLIX_DB>.election_votes;
COMMIT;

-- Compare: each pair must be equal before you continue
SELECT 'elections' t, (SELECT COUNT(*) FROM <COLLIX_DB>.elections) collix, (SELECT COUNT(*) FROM collix_elections.elections) moved
UNION ALL SELECT 'positions', (SELECT COUNT(*) FROM <COLLIX_DB>.election_positions), (SELECT COUNT(*) FROM collix_elections.election_positions)
UNION ALL SELECT 'candidates', (SELECT COUNT(*) FROM <COLLIX_DB>.election_candidates), (SELECT COUNT(*) FROM collix_elections.election_candidates)
UNION ALL SELECT 'ballots', (SELECT COUNT(*) FROM <COLLIX_DB>.election_ballots), (SELECT COUNT(*) FROM collix_elections.election_ballots)
UNION ALL SELECT 'votes', (SELECT COUNT(*) FROM <COLLIX_DB>.election_votes), (SELECT COUNT(*) FROM collix_elections.election_votes);

-- Only when the counts match: keep the old copies under new names (still there, not used)
-- RENAME TABLE <COLLIX_DB>.election_votes TO <COLLIX_DB>.election_votes_moved,
--              <COLLIX_DB>.election_ballots TO <COLLIX_DB>.election_ballots_moved,
--              <COLLIX_DB>.election_candidates TO <COLLIX_DB>.election_candidates_moved,
--              <COLLIX_DB>.election_positions TO <COLLIX_DB>.election_positions_moved,
--              <COLLIX_DB>.election_departments TO <COLLIX_DB>.election_departments_moved,
--              <COLLIX_DB>.elections TO <COLLIX_DB>.elections_moved;
