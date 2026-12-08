import type {D1Database} from './d1.ts';

/** Dependent source-only packages after a source change (Maintenance Control To-Be §4).
 *
 *  A held package entry names the exact dependency identity of the record it refers to
 *  (`active_dependency`). A change that gives a record a new identity, or removes it, leaves
 *  the entries that named the old one stale, and the `active_package_entry` view never serves
 *  them. Control therefore needs no per-package rewrite: it lists the packages that now
 *  withhold entries, so the same task can publish a refreshed candidate of each (the entry is
 *  then current again) and report the rest as withheld. A package with no stale entry is
 *  never listed, so unrelated packages are neither touched nor reported. */

export interface StalePackage {
  scope_id: string;
  generation: number;
  stale_entries: number;
}

const PAGE = 50;

/** Active packages that hold entries which no longer resolve, optionally only those that refer
 *  to one source scope. Bounded; `more` says whether the page was full. */
export async function stalePackages(
  db: D1Database,
  target?: string,
): Promise<{packages: StalePackage[]; more: boolean}> {
  const rows = await db
    .prepare(
      `SELECT e.scope_id, e.generation, COUNT(*) AS stale_entries FROM package_entry e
    JOIN active_scope_package p ON p.scope_id = e.scope_id AND p.generation = e.generation
    WHERE e.kind = 'held' AND (? IS NULL OR e.target_scope_id = ?)
      AND NOT EXISTS (SELECT 1 FROM active_dependency d
        WHERE d.scope_id = e.target_scope_id AND d.dependency_id = e.target_dependency_id)
    GROUP BY e.scope_id, e.generation ORDER BY e.scope_id LIMIT ?`,
    )
    .bind(target ?? null, target ?? null, PAGE + 1)
    .all<StalePackage>();
  return {
    packages: rows.results.slice(0, PAGE),
    more: rows.results.length > PAGE,
  };
}
