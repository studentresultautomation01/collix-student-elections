-- =====================================================================================================
-- STEP 2 — run as the admin user. Creates the separate election database and its tables.
-- Safe to run again (IF NOT EXISTS). Additive only.
--
-- Secret ballot:
--   election_ballots  says THAT a student voted (one row per student per election, unique key)
--   election_votes    says WHAT was chosen — a random vote id and a random ballot token,
--                     with NO student id, NO ballot id and NO time. The two tables cannot be joined.
-- Departments are checked by the app against Collix (ev_departments); a foreign key cannot point to a
-- view in another database, so election_departments has no key to departments.
-- =====================================================================================================

CREATE DATABASE IF NOT EXISTS collix_elections CHARACTER SET utf8mb4;
USE collix_elections;

CREATE TABLE IF NOT EXISTS elections (
  id                     INT AUTO_INCREMENT PRIMARY KEY,
  title                  VARCHAR(150) NOT NULL,
  club_name              VARCHAR(150) NOT NULL,
  description            TEXT NULL,
  instructions           TEXT NULL,
  starts_at              DATETIME     NOT NULL COMMENT 'UTC',
  ends_at                DATETIME     NOT NULL COMMENT 'UTC',
  status                 VARCHAR(12)  NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT | PUBLISHED | CLOSED | CANCELLED (Upcoming / Ongoing are derived from the dates)',
  all_departments        TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = every department of the department master',
  results_visible        TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = students may see results once published',
  results_published_at   DATETIME     NULL,
  published_at           DATETIME     NULL,
  closed_at              DATETIME     NULL,
  cancelled_at           DATETIME     NULL,
  cancel_reason          VARCHAR(500) NULL,
  rejected_submissions   INT          NOT NULL DEFAULT 0 COMMENT 'ballot attempts refused by the server (not stored)',
  created_by             INT          NULL,
  updated_by             INT          NULL,
  created_at             TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at             TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_elections_status (status, starts_at, ends_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS election_departments (
  election_id    INT NOT NULL,
  department_id  INT NOT NULL,
  PRIMARY KEY (election_id, department_id),
  KEY idx_eldep_department (department_id),
  CONSTRAINT fk_eldep_election FOREIGN KEY (election_id) REFERENCES elections(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS election_positions (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  election_id     INT          NOT NULL,
  name            VARCHAR(100) NOT NULL,
  name_key        VARCHAR(100) NOT NULL COMMENT 'upper case, single spaces — one position name per election',
  description     VARCHAR(500) NULL,
  display_order   INT          NOT NULL DEFAULT 1,
  is_required     TINYINT(1)   NOT NULL DEFAULT 1,
  max_selections  TINYINT      NOT NULL DEFAULT 1 COMMENT 'always 1 in this release',
  created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_position_name (election_id, name_key),
  CONSTRAINT fk_elpos_election FOREIGN KEY (election_id) REFERENCES elections(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS election_candidates (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  election_id     INT          NOT NULL,
  position_id     INT          NOT NULL,
  student_id      INT          NULL COMMENT 'the candidate''s student record (validated against students)',
  htno            VARCHAR(30)  NULL,
  display_name    VARCHAR(150) NOT NULL,
  department_id   INT          NULL,
  section_name    VARCHAR(20)  NULL,
  year_semester   VARCHAR(20)  NULL,
  manifesto       VARCHAR(1000) NULL,
  display_order   INT          NOT NULL DEFAULT 1,
  created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_candidate_student (position_id, student_id),
  KEY idx_elcand_election (election_id, position_id),
  CONSTRAINT fk_elcand_election FOREIGN KEY (election_id) REFERENCES elections(id),
  CONSTRAINT fk_elcand_position FOREIGN KEY (position_id) REFERENCES election_positions(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS election_ballots (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  election_id     INT          NOT NULL,
  student_id      INT          NOT NULL,
  department_id   INT          NULL COMMENT 'department at the time of voting (participation by department)',
  submitted_at    DATETIME     NOT NULL COMMENT 'UTC',
  status          VARCHAR(12)  NOT NULL DEFAULT 'SUBMITTED',
  UNIQUE KEY uq_one_ballot (election_id, student_id),
  CONSTRAINT fk_elbal_election FOREIGN KEY (election_id) REFERENCES elections(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS election_votes (
  vote_id         CHAR(32)     NOT NULL PRIMARY KEY COMMENT 'random',
  ballot_token    CHAR(32)     NOT NULL COMMENT 'random, shared by the positions of one ballot only',
  election_id     INT          NOT NULL,
  position_id     INT          NOT NULL,
  candidate_id    INT          NOT NULL,
  UNIQUE KEY uq_one_choice_per_position (ballot_token, position_id),
  KEY idx_elvote_count (election_id, position_id, candidate_id),
  CONSTRAINT fk_elvote_election FOREIGN KEY (election_id) REFERENCES elections(id),
  CONSTRAINT fk_elvote_position FOREIGN KEY (position_id) REFERENCES election_positions(id),
  CONSTRAINT fk_elvote_candidate FOREIGN KEY (candidate_id) REFERENCES election_candidates(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Audit trail of administrative actions (never vote choices).
CREATE TABLE IF NOT EXISTS election_audit_log (
  id              BIGINT AUTO_INCREMENT PRIMARY KEY,
  actor_user_id   INT          NULL COMMENT 'Collix users.id',
  action          VARCHAR(60)  NOT NULL,
  election_id     INT          NULL,
  before_data     JSON         NULL,
  after_data      JSON         NULL,
  created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_elaudit_election (election_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

SHOW TABLES;
