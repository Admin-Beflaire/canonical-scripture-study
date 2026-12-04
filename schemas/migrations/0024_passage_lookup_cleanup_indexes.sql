-- Index the child keys used by foreign-key checks when unused outputs and spans
-- are deleted (P15-0c, R161-3). NULL keys do not reference a parent.
CREATE INDEX passage_lookup_span ON passage_lookup(span_id)
WHERE span_id IS NOT NULL;
CREATE INDEX passage_lookup_mapped_span ON passage_lookup(mapped_span_id)
WHERE mapped_span_id IS NOT NULL;
CREATE INDEX passage_lookup_notes_output ON passage_lookup(notes_output_id)
WHERE notes_output_id IS NOT NULL;
CREATE INDEX passage_lookup_payload ON passage_lookup(text_content_id)
WHERE text_content_id IS NOT NULL;
