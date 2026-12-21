-- Withdraw sources that require an entry rebuild. Relations keep their catalogue rows.
DELETE FROM source
WHERE EXISTS (SELECT 1 FROM entry WHERE entry.source_no = source.source_no);

DROP TABLE entry;

CREATE TABLE entry (
  source_no INTEGER NOT NULL,
  k TEXT NOT NULL,
  pg INTEGER NOT NULL,
  np INTEGER NOT NULL,
  v TEXT NOT NULL,
  PRIMARY KEY (source_no, k, pg)
) STRICT, WITHOUT ROWID;

-- data-contract 71c6eb36b21e5d264c1cceae869fc21432e5a0f6208285835a89307be275d9df
