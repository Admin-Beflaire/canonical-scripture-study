import {
  header,
  noteEntries,
  parseJson,
  streams,
  verses,
  AMALGAM,
  type Header,
  type Verse,
  type Word,
} from '../read/formats.ts';
import {locator, readText} from '../read/ranges.ts';
import type {Scope} from '../read/scopes.ts';
import type {ReadSession, Row} from '../read/session.ts';
import {limitation} from '../read/states.ts';
import type {BatchBuilder, Evidence, Part} from '../results/batch.ts';
import type {PassageWorkload, VerseRead} from './passage-plan.ts';

interface Span {
  unit_id: string;
  start: number;
  end: number;
}
interface Reference {
  segments: Span[];
}

/** What one verse's rows add up to: ordered display segments, words and notes. */
interface Building {
  session: ReadSession;
  w: PassageWorkload;
  builder: BatchBuilder;
  read: VerseRead;
  head: Evidence;
  parts: Part[];
  shard: Header;
}

/** Source identity; attribution goes with the first item of a source in a batch. */
export function sourceHead(
  builder: BatchBuilder,
  kind: string,
  scope: Scope,
): Evidence {
  const seen = builder.evidence.some(
    item => item.source_revision_id === scope.revision && item.attribution,
  );
  return {
    kind,
    source_revision_id: scope.revision,
    source: scope.sourceKey,
    source_kind: scope.kind,
    work: scope.work,
    edition: scope.edition,
    coordinate_version: scope.coordinate,
    ...(seen ? {} : {attribution: scope.attribution}),
    ...(scope.kind === 'translation'
      ? {textual_basis: scope.textualBasis ?? 'unknown'}
      : {}),
  };
}

const RANK: Record<string, number> = {superscription: 0, notes: 2};

/** Each witness's own wording and native reference from the per-word witness lists. */
function witnessTexts(verse: Verse) {
  const found = new Map<
    string,
    {
      stream_key: string;
      native_ref: string;
      evidence_class: unknown;
      words: {order: number; form: string; grade?: unknown}[];
    }
  >();
  for (const word of verse.words)
    for (const reading of (word.details.readings ?? []) as Record<
      string,
      unknown
    >[]) {
      const key = `${reading.stream_key}|${reading.native_ref}`;
      const entry = found.get(key) ?? {
        stream_key: String(reading.stream_key),
        native_ref: String(reading.native_ref),
        evidence_class: reading.evidence_class,
        words: [],
      };
      entry.words.push({
        order: Number(reading.native_order),
        form: String(reading.form),
        grade: reading.grade,
      });
      found.set(key, entry);
    }
  return [...found.values()].map(({words, ...witness}) => {
    const ordered = words.sort((a, b) => a.order - b.order);
    const grades = [
      ...new Set(ordered.flatMap(w => (w.grade ? [w.grade] : []))),
    ];
    return {
      ...witness,
      first_native_order: ordered[0].order,
      text: ordered.map(w => w.form).join(' '),
      ...(grades.length ? {grades} : {}),
    };
  });
}

function addWords(building: Building, verse: Verse, span: Span | null) {
  const {w, parts, head} = building;
  const inSpan = (word: Word) =>
    !span || (!!word.at && word.at[0] >= span.start && word.at[1] <= span.end);
  if (building.read.scope.format === AMALGAM) {
    head.witnesses = streams(
      building.shard,
      verse.words.flatMap(word =>
        ((word.details.readings ?? []) as {stream_key: string}[]).map(
          r => r.stream_key,
        ),
      ),
    );
    if (w.mode === 'comparison')
      for (const witness of witnessTexts(verse))
        parts.push({field: 'witness_texts', value: witness});
  }
  // Inspection shows every stored row, so a cited alternative or witness row reopens.
  if (w.mode === 'word_analysis' || w.mode === 'inspect_source')
    for (const word of verse.words.filter(inSpan))
      parts.push({
        field: 'words',
        value: {row: word.row, form: word.form, ...word.details},
      });
}

/** An explicit gap row: no wording, with the reason it is missing. */
function gap(building: Building, row: Row, role: string) {
  building.parts.push({
    field: 'segments',
    value: {
      role,
      gap: row.coverage_state,
      mapping_status: row.mapping_state,
      reason: row.gap_reason,
    },
  });
  building.builder.limit(
    limitation(
      row.coverage_state === 'unresolved'
        ? 'unresolved_mapping'
        : 'missing_evidence',
      `${building.read.scope.sourceKey} ${row.reference_key}`,
      String(row.gap_reason),
    ),
  );
}

/** The mapped part of a native verse when it is less than the whole, and its citation. */
function mappedPart(row: Row, chars: string[]) {
  const mapped = row.mapped_ref_json
    ? (parseJson(String(row.mapped_ref_json)) as Reference)
    : null;
  const span = mapped?.segments[0] ?? null;
  return {
    part:
      span && chars.length && (span.start > 0 || span.end < chars.length)
        ? span
        : null,
    citation: mapped ?? parseJson(String(row.native_ref_json)),
  };
}

function displayRole(row: Row, read: VerseRead) {
  if (row.role === 'superscription') return 'superscription';
  return read.requested ? 'numbered_text' : 'native';
}

/** One display segment: the exact mapped part, with its whole native verse as context. */
async function segment(building: Building, row: Row) {
  const {session, read, parts} = building;
  const role = displayRole(row, read);
  const range = locator(row);
  if (!range) return gap(building, row, role);
  building.shard = await header(session, range);
  const [verse] = verses(
    read.scope.format,
    await readText(session, range),
    building.shard,
    String(row.reference_key),
  );
  const chars = Array.from(verse.text);
  const {part, citation} = mappedPart(row, chars);
  // The digest of the stored verse: a search citation with the same one cites these rows.
  const digest = range.sha256.slice(0, 16);
  parts.push({
    field: 'segments',
    value: {
      role,
      native_reference: citation,
      verse_digest: digest,
      text: part ? chars.slice(part.start, part.end).join('') : verse.text,
      ...(part ? {native_verse: verse.text} : {}),
      ...(read.requested
        ? {mapping_status: row.mapping_state, mapping_basis: row.mapping_basis}
        : {}),
      ...(row.coverage_state === 'available'
        ? {}
        : {coverage: row.coverage_state, reason: row.gap_reason}),
    },
    citation,
  });
  addWords(building, verse, part);
}

async function notes(building: Building, row: Row, seen: Set<string>) {
  const range = locator(row);
  if (!range) {
    if (row.coverage_state !== 'known_empty')
      building.builder.limit(
        limitation(
          'missing_evidence',
          'notes',
          `Notes are unavailable for ${building.read.scope.sourceKey} ${row.reference_key}`,
        ),
      );
    return;
  }
  const text = await readText(building.session, range);
  for (const entry of noteEntries(row.object_format, text, building.shard)) {
    const key = JSON.stringify(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    building.parts.push({field: 'notes', value: entry});
  }
}

/** One verse of one source from its index rows: superscription, wording, then notes. */
export async function verseItem(
  session: ReadSession,
  w: PassageWorkload,
  builder: BatchBuilder,
  read: VerseRead,
  rows: Row[],
): Promise<{head: Evidence; parts: Part[]}> {
  const key = String(rows[0].reference_key);
  const head = sourceHead(builder, 'source_text', read.scope);
  if (read.requested) {
    head.reader_reference = key;
    head.role = read.requested.has(key) ? 'requested' : 'context';
  } else head.role = 'requested';
  const building: Building = {
    session,
    w,
    builder,
    read,
    head,
    parts: [],
    shard: {},
  };
  const ordered = [...rows].sort(
    (a, b) =>
      (RANK[String(a.role)] ?? 1) - (RANK[String(b.role)] ?? 1) ||
      Number(a.piece) - Number(b.piece),
  );
  const seen = new Set<string>();
  for (const row of ordered)
    if (row.role === 'notes') await notes(building, row, seen);
    else await segment(building, row);
  return {head, parts: building.parts};
}
