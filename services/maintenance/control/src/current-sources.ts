import type {D1Database} from './d1.ts';

/** What current data holds from each source revision, so a removal or a replacement can name it
 *  (Maintenance Technical §6). Read only; bounded pages. A scope is held only when it is the active
 *  generation of an eligible, published scope. */

const REVISIONS = 10;

interface HeldRow {
  revision: string;
  scope_id: string;
  generation: number;
  coverage_state: string;
  capabilities_json: string;
}

/** The scopes active for these revisions. */
async function heldScopes(db: D1Database, revisions: string[]) {
  if (!revisions.length) return [];
  const marks = revisions.map(() => '?').join(',');
  return (
    await db
      .prepare(
        `SELECT source_revision_id AS revision, scope_id, generation, coverage_state,
    capabilities_json FROM active_scope WHERE source_revision_id IN (${marks})
    ORDER BY scope_id`,
      )
      .bind(...revisions)
      .all<HeldRow>()
  ).results;
}

/** The source revisions in current data whose ID contains the word, after `after`. */
export async function currentSources(db: D1Database, find: string, after = '') {
  const found = (
    await db
      .prepare(
        `SELECT DISTINCT source_revision_id AS id FROM active_scope
    WHERE instr(lower(source_revision_id), ?) > 0 AND source_revision_id > ?
    ORDER BY source_revision_id LIMIT ?`,
      )
      .bind(find.toLowerCase(), after, REVISIONS + 1)
      .all<{id: string}>()
  ).results.map(row => row.id);
  const page = found.slice(0, REVISIONS);
  const rows = await heldScopes(db, page);
  return {
    current_sources: page.map(id => ({
      source_revision: id,
      holds: rows
        .filter(row => row.revision === id)
        .map(row => ({
          scope_id: row.scope_id,
          generation: row.generation,
          coverage_state: row.coverage_state,
          capabilities: JSON.parse(row.capabilities_json) as string[],
        })),
    })),
    ...(found.length > page.length
      ? {next_sources_after: page[page.length - 1]}
      : {}),
  };
}
