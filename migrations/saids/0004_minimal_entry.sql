-- Withdraw before clearing this database's generated retrieval rows.
DELETE FROM source;
DELETE FROM passage_ref;
DROP TABLE IF EXISTS entry;

CREATE TABLE IF NOT EXISTS entry (
  source_no INTEGER NOT NULL,
  k TEXT NOT NULL,
  pg INTEGER NOT NULL,
  np INTEGER NOT NULL,
  v TEXT NOT NULL,
  PRIMARY KEY (source_no, k, pg)
) STRICT, WITHOUT ROWID;

-- data-contract 1684de02f8776238e0bb4cb61ecd2d21f5e56120537243d3070708e39609ddac
