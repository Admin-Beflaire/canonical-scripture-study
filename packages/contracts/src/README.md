Shared reference, versification and Data contracts belong here. The Data contract digest is introduced together with its first migrations.

`data/` holds the sole definitions of the source-record contracts of Source Records and R2 §§2.1–2.2 and 2.5–2.10: books, labels, evidence record serialization, R2 keys, address verification, the source manifest and map resolution. `scripts/nrsva.mjs` generates the NRSVA verse list from the pinned TVTMS file and runs its coverage gate; `data/nrsva.json` is written only when that gate passes.
