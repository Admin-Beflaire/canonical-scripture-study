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

/** The checked namespace of a shared aid scope names its actual source revisions. */
const HELD = `WITH held AS (
  SELECT source_revision_id AS revision, scope_id, generation, coverage_state, capabilities_json FROM active_scope
  UNION
  SELECT c.source_revision_id AS revision, g.scope_id, g.generation, g.coverage_state, g.capabilities_json
  FROM active_scope g, json_each(g.coverage_json,'$.exact_keys') n,
  json_each(n.value,'$.component_ids') k JOIN eligible_component c ON c.id=k.value
  WHERE g.format='aid-amalgam/1'
  AND NOT EXISTS (SELECT 1 FROM json_each(n.value,'$.component_ids') d
    WHERE NOT EXISTS (SELECT 1 FROM eligible_component e WHERE e.id=d.value))
)`;

/** The scopes active for these revisions. */
async function heldScopes(db: D1Database, revisions: string[]) {
  if (!revisions.length) return [];
  const marks = revisions.map(() => '?').join(',');
  return (
    await db
      .prepare(
        `${HELD} SELECT revision, scope_id, generation, coverage_state,
    capabilities_json FROM held WHERE revision IN (${marks})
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
        `${HELD} SELECT DISTINCT revision AS id FROM held
    WHERE instr(lower(revision), ?) > 0 AND revision > ?
    ORDER BY revision LIMIT ?`,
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
