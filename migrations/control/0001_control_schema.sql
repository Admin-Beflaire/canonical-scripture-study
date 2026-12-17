-- Control task records (Control MCP and Task Execution §2.2).
CREATE TABLE task (
  id       TEXT    PRIMARY KEY,
  instance TEXT    NOT NULL,
  note     TEXT    NOT NULL,
  steps    TEXT    NOT NULL,
  created  TEXT    NOT NULL,
  cutoff   TEXT    NOT NULL,
  dispatch TEXT,
  run_id   INTEGER,
  claimed  TEXT,
  result   TEXT,
  done     INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  void     INTEGER NOT NULL DEFAULT 0 CHECK (void IN (0, 1)),
  updated  TEXT    NOT NULL
) STRICT;
