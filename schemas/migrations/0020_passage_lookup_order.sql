-- Study finds the selected passage lookup rows of a reader verse by its reader order
-- (P13): one index seek per verse, checked against release membership, instead of
-- reading the list of every selected lookup output first. It changes no table or row.
CREATE INDEX passage_lookup_order ON passage_lookup(reader_order, source_revision_id);
