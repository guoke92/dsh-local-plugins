-- One knowledge base per file. Deliberately small publication slice.
PRAGMA foreign_keys = ON;
CREATE TABLE observation (
  id TEXT PRIMARY KEY,
  asset TEXT NOT NULL,
  revision TEXT NOT NULL,
  body TEXT NOT NULL CHECK(json_valid(body))
) STRICT;
CREATE TRIGGER obs_no_change BEFORE UPDATE ON observation BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER obs_no_delete BEFORE DELETE ON observation BEGIN SELECT RAISE(ABORT,'immutable'); END;

CREATE TABLE release (
  id TEXT PRIMARY KEY,
  parent TEXT REFERENCES release(id),
  manifest TEXT NOT NULL CHECK(json_valid(manifest))
) STRICT;
CREATE TABLE active (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  release_id TEXT REFERENCES release(id)
) STRICT;
INSERT INTO active VALUES(1,NULL);
CREATE TABLE claim (
  release_id TEXT REFERENCES release(id),
  id TEXT,
  decision TEXT NOT NULL CHECK(decision IN ('supported','unknown','refuted','disputed')),
  body TEXT NOT NULL CHECK(json_valid(body)),
  PRIMARY KEY(release_id,id)
) STRICT;
CREATE TABLE proof (
  release_id TEXT,
  claim_id TEXT,
  obs_id TEXT REFERENCES observation(id),
  PRIMARY KEY(release_id,claim_id,obs_id),
  FOREIGN KEY(release_id,claim_id) REFERENCES claim(release_id,id)
) STRICT;
CREATE TABLE block (
  release_id TEXT,
  page TEXT,
  position INTEGER,
  claim_id TEXT NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY(release_id,page,position),
  FOREIGN KEY(release_id,claim_id) REFERENCES claim(release_id,id)
) STRICT;
CREATE INDEX block_by_claim ON block(release_id,claim_id);
