import {PACKAGE_ENTRIES, STATEMENT} from '../read/queries.ts';
import {isIdentifier} from '../read/bytes.ts';
import {parseJson} from '../read/formats.ts';
import {locator, readText} from '../read/ranges.ts';
import type {ReadSession, Row} from '../read/session.ts';
import {ReadError, limitation, type Limitation} from '../read/states.ts';
import {BatchBuilder, type Batch} from '../results/batch.ts';
import {
  continueAt,
  positionCheck,
  resumedPosition,
} from '../results/continuation.ts';

/** The selected approved statement and its scriptural basis, or its explicit absence. The host
 *  works out its own explanation in its light and tests it, and others, against it; it is
 *  never a premise. */
export async function statementBatch(
  session: ReadSession,
  base: {mode: string; depth: string; language: string},
  guidance: string,
) {
  const [row] = await session.select(STATEMENT, {});
  let statement = null;
  if (row) {
    session.note(row.scope_id, row.generation, row.basis_digest);
    const stored = parseJson(await readText(session, locator(row)!)) as Record<
      string,
      unknown
    >;
    statement = {
      name: String(row.name),
      version: String(row.version),
      wording: String(stored.wording),
      scripture_basis: parseJson(String(row.scriptural_basis_json)),
    };
  }
  return {
    scope_bases: session.scopeBases(),
    ...base,
    evidence: [],
    statement,
    limitations: statement
      ? []
      : [
          limitation(
            'missing_evidence',
            'statement',
            'No approved character-of-God statement is selected. Ordinary sources remain usable.',
          ),
        ],
    continuation: null,
    guidance_version: guidance,
  };
}

type Cursor = {s: string; o: number};

const check = positionCheck({
  s: isIdentifier,
  o: v => Number.isSafeInteger(v) && (v as number) >= -1,
});

/** True when the entry fitted this batch. */
function addEntry(builder: BatchBuilder, row: Row) {
  const reference = row.native_ref_json
    ? parseJson(String(row.native_ref_json))
    : null;
  const fits =
    builder.add(
      {
        kind: 'package_entry',
        subject: row.subject,
        entry_kind: row.kind,
        attribution: row.attribution,
        ...(reference
          ? {native_reference: reference}
          : {external_locator: row.external_locator}),
      },
      [],
    ) === null;
  if (fits && reference) builder.cite(reference);
  return fits;
}

/** A subject's current source references. A package accelerates retrieval; it holds no
 *  answer and never closes an investigation. */
export async function packageBatch(
  session: ReadSession,
  w: {mode: string; depth: string; language: string; key: string},
  token: string | null,
  guidance: string,
  notes: Limitation[] = [],
): Promise<Batch> {
  if (!isIdentifier(w.key, 256))
    throw new ReadError('invalid_request', 'A package lead names a subject');
  const resumed = await resumedPosition<Cursor>(token, w, 'package', check);
  const after = resumed ?? {s: '', o: -1};
  const builder = new BatchBuilder(session, notes);
  const limit = session.budget.limits.rowsPerQuery;
  const rows = await session.select(PACKAGE_ENTRIES, {
    subject: w.key.trim(),
    after_scope: after.s,
    after_ordinal: after.o,
    limit,
  });
  let last = after;
  let more = rows.length >= limit;
  for (const row of rows) {
    session.note(row.scope_id, row.generation, row.basis_digest);
    // A held entry is current only on the basis of the scope that holds its evidence.
    if (row.target_basis)
      session.note(
        row.target_scope_id,
        row.target_generation,
        row.target_basis,
      );
    if (Number(row.listed) > Number(row.current))
      builder.limit(
        limitation(
          'missing_evidence',
          String(row.subject),
          `${Number(row.listed) - Number(row.current)} package entries are no longer current and were left out`,
        ),
      );
    if (row.kind !== null && !addEntry(builder, row)) {
      more = true;
      break;
    }
    last = {s: String(row.scope_id), o: Number(row.ordinal ?? -1)};
  }
  if (!rows.length && !resumed)
    builder.limit(
      limitation(
        'missing_evidence',
        w.key,
        'No current package covers this subject; search the sources directly',
      ),
    );
  return builder.finish(w, {
    delivered: {lookup: 'package', key: w.key},
    continuation: await continueAt(w, 'package', more ? last : null),
    guidance,
  });
}
