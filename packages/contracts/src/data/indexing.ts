import {catalogueRow, storeKind, ROW_BYTES} from './index-rows.ts';
import type {
  CatalogueRow,
  IndexRows,
  LiteraryUnitRow,
  SqlValue,
} from './index-rows.ts';
import {PUBLISH, WITHDRAW} from './retrieval.ts';
import {validateManifest} from './manifest.ts';
import type {SourceManifest} from './manifest.ts';
import type {SchemeMaps} from './reference-intervals.ts';
import {schemeSections} from './scheme-sections.ts';
import type {SchemeSection} from './scheme-sections.ts';

type Row = Record<string, SqlValue>;
export interface IndexDatabase {
  read(sql: string, params: readonly SqlValue[]): Promise<Row[]>;
  /** Resolve only for a confirmed statement; reject failed or uncertain writes. */
  write(sql: string, params: readonly SqlValue[]): Promise<void>;
}
export interface DataStores {
  text: IndexDatabase;
  saids: IndexDatabase;
  writeManifest(manifest: SourceManifest): Promise<void>;
  /** Ensure these derived copies match, writing only changed bytes. */
  writeSections(sections: readonly SchemeSection[]): Promise<void>;
}

const TABLES = {
  passage: {keys: ['ch', 'kind'], columns: ['ch', 'kind', 'v']},
  search: {keys: ['k', 'pg'], columns: ['k', 'pg', 'np', 'c', 'cw', 'p']},
  entry: {keys: ['k', 'pg'], columns: ['k', 'pg', 'np', 'c', 'v']},
  passage_ref: {keys: ['ch', 'pg'], columns: ['ch', 'pg', 'np', 'dir', 'v']},
} as const;
type Table = keyof typeof TABLES;
const tablesFor = (manifest: SourceManifest): Table[] =>
  manifest.kind === 'text' ? ['passage', 'search'] : ['entry', 'passage_ref'];
const READ_PAGE = 500;
const WRITE_BYTES = 90 * 1024;
const encoder = new TextEncoder();

export function sourceDatabase(
  stores: DataStores,
  manifest: SourceManifest,
): IndexDatabase {
  return stores[storeKind(manifest.kind)];
}

function rowBytes(values: readonly SqlValue[]): number {
  return values.reduce<number>(
    (size, value) => size + encoder.encode(String(value ?? '')).length,
    0,
  );
}

function tuple(columns: readonly string[], row: Row): SqlValue[] {
  return columns.map(column => row[column]);
}
function key(columns: readonly string[], row: Row): string {
  return JSON.stringify(tuple(columns, row));
}
function ordered(
  rows: readonly Row[],
  columns: readonly string[],
): Map<string, Row> {
  const result = new Map<string, Row>();
  for (const row of rows) {
    const k = key(columns, row);
    if (result.has(k)) throw new Error('Duplicate index key');
    result.set(k, row);
  }
  return result;
}

async function currentRows(
  db: IndexDatabase,
  table: Table,
  source: number,
): Promise<Row[]> {
  const {keys, columns} = TABLES[table];
  const result: Row[] = [];
  let last: Row | undefined;
  while (true) {
    const after = last
      ? ` AND (${keys}) > (${keys.map((_, i) => '?' + (i + 3))})`
      : '';
    const page = await db.read(
      `SELECT source_no,${columns} FROM ${table} WHERE source_no=?1${after} ORDER BY ${keys} LIMIT ?2`,
      [source, READ_PAGE, ...(last ? tuple(keys, last) : [])],
    );
    result.push(...page);
    if (page.length < READ_PAGE) return result;
    last = page[page.length - 1];
  }
}

function differences(
  actual: readonly Row[],
  built: readonly Row[],
  keys: readonly string[],
  columns: readonly string[],
) {
  const old = ordered(actual, keys);
  const next = ordered(built, keys);
  return {
    upsert: [...next]
      .filter(
        ([k, row]) =>
          !old.has(k) ||
          JSON.stringify(tuple(columns, row)) !==
            JSON.stringify(tuple(columns, old.get(k)!)),
      )
      .map(([, row]) => row),
    remove: [...old].filter(([k]) => !next.has(k)).map(([, row]) => row),
  };
}

function* batches(values: readonly SqlValue[][]): Generator<string> {
  let batch: string[] = [];
  let size = 2;
  for (const value of values) {
    const json = JSON.stringify(value);
    const bytes = encoder.encode(json).length + 1;
    if (bytes + 2 > WRITE_BYTES)
      throw new Error('Index write exceeds the byte bound');
    if (size + bytes > WRITE_BYTES) {
      yield '[' + batch.join(',') + ']';
      batch = [];
      size = 2;
    }
    batch.push(json);
    size += bytes;
  }
  if (batch.length) yield '[' + batch.join(',') + ']';
}

async function applyDiff(
  db: IndexDatabase,
  table: Table,
  change: ReturnType<typeof differences>,
): Promise<void> {
  const {keys, columns} = TABLES[table];
  const primary = ['source_no', ...keys];
  const fields = ['source_no', ...columns];
  const update = columns.filter(c => !(keys as readonly string[]).includes(c));
  const select = (n: number) =>
    Array.from({length: n}, (_, i) => 'value ->> ' + i).join(',');
  for (const json of batches(change.upsert.map(row => tuple(fields, row))))
    await db.write(
      `INSERT INTO ${table} (${fields}) SELECT ${select(fields.length)} FROM json_each(?1) WHERE true ON CONFLICT (${primary}) DO UPDATE SET ${update.map(c => c + '=excluded.' + c)}`,
      [json],
    );
  for (const json of batches(change.remove.map(row => tuple(primary, row))))
    await db.write(
      `DELETE FROM ${table} WHERE (${primary}) IN (SELECT ${select(primary.length)} FROM json_each(?1))`,
      [json],
    );
}

/** Withdrawal precedes all evidence or index mutations. Keep the last accepted set. */
export async function withdraw(
  stores: DataStores,
  manifest: SourceManifest,
  clearAcceptance = false,
): Promise<SourceManifest> {
  await sourceDatabase(stores, manifest).write(WITHDRAW, [manifest.no]);
  const next = {
    ...manifest,
    indexed: null,
    ...(clearAcceptance ? {acceptance: null} : {}),
  };
  if (
    manifest.indexed !== null ||
    (clearAcceptance && manifest.acceptance !== null)
  )
    await stores.writeManifest(next);
  return next;
}

function canPublish(manifest: SourceManifest): boolean {
  return !manifest.removed && manifest.acceptance?.result === 'passed';
}

/** Check the target's division rows, never a restored or persisted completion flag. */
export async function readDivisionRows(
  db: IndexDatabase,
  division: string,
): Promise<Row[]> {
  return db.read(
    'SELECT unit,name,r,sub,links,by FROM literary_unit WHERE unit>=?1 AND unit<?2 ORDER BY unit',
    [division + ':', division + ';'],
  );
}
const UNIT_FIELDS = ['unit', 'name', 'r', 'sub', 'links', 'by'];
function unitDifferences(actual: Row[], built: readonly LiteraryUnitRow[]) {
  return differences(
    actual,
    built.map(row => ({...row})),
    ['unit'],
    UNIT_FIELDS,
  );
}

export async function applyUnitRows(
  db: IndexDatabase,
  division: string,
  built: readonly LiteraryUnitRow[],
): Promise<void> {
  if (
    built.some(
      row =>
        !row.unit.startsWith(division + ':') ||
        rowBytes(tuple(UNIT_FIELDS, {...row})) > ROW_BYTES,
    )
  )
    throw new Error('Invalid division or packed unit row bound');
  const change = unitDifferences(await readDivisionRows(db, division), built);
  for (const row of change.upsert)
    await db.write(
      `INSERT INTO literary_unit (${UNIT_FIELDS}) VALUES (?1,?2,?3,?4,?5,?6)
ON CONFLICT (unit) DO UPDATE SET name=excluded.name,r=excluded.r,sub=excluded.sub,links=excluded.links,by=excluded.by`,
      tuple(UNIT_FIELDS, row),
    );
  for (const row of change.remove)
    await db.write('DELETE FROM literary_unit WHERE unit=?1', [row.unit]);
}

export interface CheckedBuild {
  rows: IndexRows;
  /** Exactly the rows derived from the stored division and scheme, if named. */
  units?: readonly LiteraryUnitRow[];
  /** The maps used in this build, for the derived per-book copies. */
  maps: SchemeMaps;
}

function validateRows(manifest: SourceManifest, rows: IndexRows): void {
  const allowed = tablesFor(manifest);
  for (const table of Object.keys(TABLES) as Table[]) {
    const {keys, columns} = TABLES[table];
    const built = rows[table].map(row => ({...row}));
    if (built.length && !allowed.includes(table))
      throw new Error('Index row in wrong database');
    if (
      built.some(
        row =>
          row.source_no !== manifest.no ||
          rowBytes(tuple(columns, row)) > ROW_BYTES,
      )
    )
      throw new Error('Invalid source or packed row bound');
    ordered(built, keys);
  }
  for (const exclude of ['n', 'r']) {
    const chapters = rows.passage
      .filter(row => row.kind !== exclude)
      .map(row => row.ch);
    if (new Set(chapters).size !== chapters.length)
      throw new Error('Passage chapter served twice');
  }
}

async function verifyUnits(
  db: IndexDatabase,
  manifest: SourceManifest,
  built: CheckedBuild,
): Promise<void> {
  if (!manifest.division) return;
  if (!built.units) throw new Error('Division build is required');
  const change = unitDifferences(
    await readDivisionRows(db, manifest.division),
    built.units,
  );
  if (change.upsert.length || change.remove.length)
    throw new Error('Division rows are not loaded');
}

async function compareTable(
  db: IndexDatabase,
  table: Table,
  source: number,
  rows: IndexRows,
) {
  const {keys, columns} = TABLES[table];
  return differences(
    await currentRows(db, table, source),
    rows[table].map(row => ({...row})),
    keys,
    columns,
  );
}
const hasChanges = (change: ReturnType<typeof differences>) =>
  change.upsert.length > 0 || change.remove.length > 0;

async function reconcileRows(
  stores: DataStores,
  manifest: SourceManifest,
  row: CatalogueRow,
  built: IndexRows,
): Promise<SourceManifest> {
  const db = sourceDatabase(stores, manifest);
  const tables = tablesFor(manifest);
  const changes = await Promise.all(
    tables.map(table => compareTable(db, table, manifest.no, built)),
  );
  const [present] = await db.read(
    'SELECT id,kind,scheme,division FROM source WHERE source_no=?1',
    [manifest.no],
  );
  if (present && (present.id !== row.id || present.kind !== row.kind))
    throw new Error(
      'Source identity does not match the existing source number',
    );
  const changedReference =
    present &&
    (present.scheme !== row.scheme || present.division !== row.division);
  if (!present || changedReference || changes.some(hasChanges)) {
    manifest = await withdraw(stores, manifest);
    for (const [i, table] of tables.entries()) {
      if (!hasChanges(changes[i])) continue;
      // A rejected chunk leaves the source absent. Replay compares the actual
      // rows again; confirmed statements need no second full-source scan.
      await applyDiff(db, table, changes[i]);
    }
  }
  return manifest;
}

async function publishRow(db: IndexDatabase, row: CatalogueRow): Promise<void> {
  await db.write(PUBLISH, [
    row.source_no,
    row.id,
    row.kind,
    row.scheme,
    row.division,
    row.cite,
    row.ident,
    row.rights,
    row.since,
  ]);
}

/**
 * Data-layer indexing contract for the preparation runner. The caller builds
 * from checked final evidence and supplies the durable manifest/section adapters.
 * No provider-specific task execution or source check is performed here.
 */
export async function indexSource(
  stores: DataStores,
  manifest: SourceManifest,
  date: string,
  build: () => Promise<CheckedBuild>,
): Promise<SourceManifest> {
  const db = sourceDatabase(stores, manifest);
  if (!canPublish(manifest)) return withdraw(stores, manifest);
  let desired: CheckedBuild;
  let sections: SchemeSection[];
  try {
    validateManifest(manifest);
    const scheme =
      manifest.kind === 'text' ? manifest.identity.scheme : manifest.refscheme;
    if (!manifest.schemes.includes(scheme))
      throw new Error('Manifest omits its reference scheme');
    desired = await build();
    validateRows(manifest, desired.rows);
    sections = schemeSections(manifest.schemes, desired.maps);
    await verifyUnits(db, manifest, desired);
  } catch (error) {
    await withdraw(stores, manifest);
    throw error;
  }
  const row = catalogueRow(manifest, date);
  manifest = await reconcileRows(stores, manifest, row, desired.rows);
  try {
    await stores.writeSections(sections);
  } catch (error) {
    await withdraw(stores, manifest);
    throw error;
  }
  await publishRow(db, row);
  const next = {...manifest, indexed: manifest.indexed ?? date};
  if (next.indexed !== manifest.indexed) await stores.writeManifest(next);
  return next;
}

/** Metadata-only path, permitted only when the caller established unchanged evidence. */
export async function refreshCatalogue(
  stores: DataStores,
  manifest: SourceManifest,
  date: string,
): Promise<boolean> {
  if (!canPublish(manifest)) {
    await withdraw(stores, manifest);
    return false;
  }
  const db = sourceDatabase(stores, manifest);
  const row = catalogueRow(manifest, date);
  const [present] = await db.read(
    'SELECT id,kind,scheme,division FROM source WHERE source_no=?1',
    [manifest.no],
  );
  if (
    !present ||
    present.id !== row.id ||
    present.kind !== row.kind ||
    present.scheme !== row.scheme ||
    present.division !== row.division
  )
    return false;
  await publishRow(db, row);
  if (!manifest.indexed)
    await stores.writeManifest({...manifest, indexed: date});
  return true;
}

/** Removal deletes only this source's rows, never division-owned units. */
export async function removeSourceRows(
  stores: DataStores,
  manifest: SourceManifest,
): Promise<void> {
  if (!manifest.removed)
    throw new Error('Source removal has not been recorded');
  await withdraw(stores, manifest, true);
  const db = sourceDatabase(stores, manifest);
  for (const table of tablesFor(manifest))
    await db.write(`DELETE FROM ${table} WHERE source_no=?1`, [manifest.no]);
}
