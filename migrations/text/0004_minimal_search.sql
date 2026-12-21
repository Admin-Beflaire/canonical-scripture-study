-- Withdraw sources that require a search rebuild or the revised text preparation.
DELETE FROM source
WHERE id IN ('tahot', 'tagnt')
   OR EXISTS (SELECT 1 FROM search WHERE search.source_no = source.source_no);

DROP TABLE search;

CREATE TABLE search (
  source_no INTEGER NOT NULL,
  k TEXT NOT NULL,
  pg INTEGER NOT NULL,
  np INTEGER NOT NULL,
  p TEXT NOT NULL,
  PRIMARY KEY (source_no, k, pg)
) STRICT, WITHOUT ROWID;

-- data-contract 71c6eb36b21e5d264c1cceae869fc21432e5a0f6208285835a89307be275d9df
