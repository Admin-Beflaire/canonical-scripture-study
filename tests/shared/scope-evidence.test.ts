import test from 'node:test';
import assert from 'node:assert/strict';
import {Ajv} from 'ajv';
import {Ajv2020} from 'ajv/dist/2020.js';
import schema from '../../schemas/scope-evidence.v1.schema.json' with {type: 'json'};
import nativeSchema from '../../schemas/native-reference.v1.schema.json' with {type: 'json'};
import catalogueSchema from '../../schemas/reader-references/catalogue.v1.schema.json' with {type: 'json'};
import oldJobSchema from '../../schemas/maintenance/jobs.v1.schema.json' with {type: 'json'};
import jobSchema from '../../schemas/maintenance/jobs.v2.schema.json' with {type: 'json'};
import positions from '../conformance/direct-positions.v1.json' with {type: 'json'};
import fixture from '../conformance/scope-evidence.v1.json' with {type: 'json'};
import {
  assertReaderMappingBasis,
  dependencyId,
  decodePositions,
  extractUtf8Range,
  parseReference,
  serializeReference,
} from '../../packages/shared/src/index.ts';
import type {ReaderMappingBasis} from '../../packages/shared/src/index.ts';

const ajv = new Ajv({strict: true})
  .addSchema(nativeSchema)
  .addSchema(catalogueSchema)
  .addSchema(schema);
const jobs = new Ajv2020({strict: true})
  .addSchema(oldJobSchema)
  .addSchema(jobSchema);

test('scoped evidence and versioned jobs preserve the shared record formats', () => {
  assert.equal(fixture.fixture_version, 'scope-evidence-conformance/1');
  for (const [cases, validator, id] of [
    [fixture.records, ajv, schema.$id],
    [fixture.jobs, jobs, jobSchema.$id],
  ] as const) {
    for (const item of cases) {
      const validate = validator.compile({$ref: `${id}#/$defs/${item.name}`});
      const schemaValid =
        'schema_valid' in item ? item.schema_valid : item.valid;
      assert.equal(validate(item.value), schemaValid, JSON.stringify(item));
      if (item.valid)
        assert.deepEqual(JSON.parse(JSON.stringify(item.value)), item.value);
    }
  }
});

test('reader links preserve exact native identities and declared order', () => {
  for (const item of fixture.records) {
    if (item.name !== 'reader_mapping') continue;
    if (!item.valid && !('schema_valid' in item && item.schema_valid)) continue;
    const value = item.value as ReaderMappingBasis;
    if (!item.valid) {
      assert.throws(() => assertReaderMappingBasis(value));
      continue;
    }
    assertReaderMappingBasis(value);
    const roundTrip = value.targets.map(target =>
      parseReference(serializeReference(target)),
    );
    assert.deepEqual(roundTrip, value.targets);
  }
});

test('scalar text and UTF-8 byte ranges are not interchangeable', () => {
  for (const item of fixture.utf8) {
    const extract = () => extractUtf8Range(item.text, item.offset, item.length);
    if (item.expected !== undefined) assert.equal(extract(), item.expected);
    else assert.throws(extract);
  }
});

test('checked-record dependencies have stable cross-language identities', async () => {
  for (const item of fixture.dependencies)
    assert.equal(await dependencyId(item.basis), item.expected);
  const withGeneration = {...fixture.dependencies[0].basis, generation: 2};
  await assert.rejects(() => dependencyId(withGeneration));
});

test('direct position pages retain distinct words and exact reading identity', () => {
  const bytes = Buffer.from(positions.hex, 'hex');
  assert.deepEqual(decodePositions(bytes, 3), positions.positions);
  assert.throws(() => decodePositions(bytes, 2));
  assert.throws(() => decodePositions(Buffer.concat([bytes, bytes]), 6));
});
