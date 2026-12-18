# Application development

This public repository holds the Canonical Scripture Study application. For assigned work, call `get_csw_guidance` from the Canonical Scripture Workflows MCP first and follow the guidance it gives. Keep private designs, workflow detail and links out of its files, commits and pull-request text.

- Study is read-only and imports neither Maintenance nor preparation. Maintenance and preparation do not import Study. Shared imports no application.
- Keep shared Data contracts in `packages/contracts/src/data/` and forward migrations in their owning database directory under `migrations/`. Keep generated indexes outside Git.
- Fixtures may be short excerpts of real inputs whose source licence permits it, with the source's attribution and a note of changes; otherwise use synthetic fixtures. Commit no restricted source material or field; software licensing does not grant source redistribution rights.
