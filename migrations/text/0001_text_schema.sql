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

CREATE TABLE passage (
  source_no INTEGER NOT NULL,
  ch TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('b','n','r')),
  v TEXT NOT NULL,
  PRIMARY KEY (source_no, ch, kind)
) STRICT, WITHOUT ROWID;

CREATE TABLE literary_unit (
  unit TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  r TEXT NOT NULL,
  sub TEXT,
  links TEXT,
  by TEXT NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE search (
  source_no INTEGER NOT NULL,
  k TEXT NOT NULL,
  pg INTEGER NOT NULL,
  np INTEGER NOT NULL,
  c INTEGER NOT NULL,
  cw TEXT,
  p TEXT NOT NULL,
  PRIMARY KEY (source_no, k, pg)
) STRICT, WITHOUT ROWID;

-- data-contract 4789b4314a3dce3629e036fa9dae4565fc99188318e297cdf55483676ce204e0
