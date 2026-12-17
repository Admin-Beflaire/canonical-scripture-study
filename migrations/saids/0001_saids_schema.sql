CREATE TABLE source (
  source_no INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('text','aid','support','relation')),
  scheme TEXT,
  division TEXT,
  cite TEXT NOT NULL,
  ident TEXT NOT NULL,
  rights TEXT NOT NULL,
  since TEXT NOT NULL
) STRICT;

CREATE TABLE entry (
  source_no INTEGER NOT NULL,
  k TEXT NOT NULL,
  pg INTEGER NOT NULL,
  np INTEGER NOT NULL,
  c INTEGER NOT NULL,
  v TEXT NOT NULL,
  PRIMARY KEY (source_no, k, pg)
) STRICT, WITHOUT ROWID;

CREATE TABLE passage_ref (
  source_no INTEGER NOT NULL,
  ch TEXT NOT NULL,
  pg INTEGER NOT NULL,
  np INTEGER NOT NULL,
  dir TEXT,
  v TEXT NOT NULL,
  PRIMARY KEY (source_no, ch, pg)
) STRICT, WITHOUT ROWID;

-- data-contract 4789b4314a3dce3629e036fa9dae4565fc99188318e297cdf55483676ce204e0
