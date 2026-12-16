-- =====================================================================================================
-- STEP 4 — log in AS election_app (not as admin) and run each line one by one. Replace <COLLIX_DB>.
-- Lines marked "must FAIL" must give an error (access denied / unknown column). Do not go live otherwise.
-- =====================================================================================================
SELECT COUNT(*) FROM <defaultdb>.ev_students;                              -- works
SELECT COUNT(*) FROM <defaultdb>.ev_users;                                 -- works
SELECT COUNT(*) FROM collix_elections.elections;                           -- works
SELECT COUNT(*) FROM <defaultdb>.students;                                 -- must FAIL (access denied)
SELECT COUNT(*) FROM <defaultdb>.users;                                    -- must FAIL (access denied)
SELECT mobile FROM <defaultdb>.ev_students LIMIT 1;                        -- must FAIL (unknown column)
UPDATE <defaultdb>.ev_students SET name = name WHERE id = 0;               -- must FAIL (access denied)
DELETE FROM collix_elections.election_votes WHERE 1 = 0;                   -- must FAIL (access denied)
UPDATE collix_elections.election_ballots SET status = status WHERE 1 = 0;  -- must FAIL (access denied)
