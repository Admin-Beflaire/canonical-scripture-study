-- Catalogue keeps unbuilt/withdrawn scopes distinguishable without advertising staged routes.
SELECT src.id AS source_id, src.source_key, s.id AS scope_id, s.native_scope,
       s.availability, s.current_revision, s.capabilities_json,
       src.languages_json, src.kind, src.attribution_json, src.format
FROM source src JOIN scope s ON s.source_id = src.id
WHERE s.availability <> 'withdrawn'
ORDER BY src.id, s.native_scope;
