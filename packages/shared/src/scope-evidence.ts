import schema from '../../../schemas/scope-evidence.v1.schema.json' with {type: 'json'};
import {canonicalJson, sha256Hex} from './digest.ts';
import {assertReference} from './references.ts';
import type {NativeReference} from './references.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const surrogate = /[\uD800-\uDFFF]/u;

function isBoundary(bytes: Uint8Array, offset: number): boolean {
  return offset === bytes.length || ((bytes[offset] ?? 0) & 0xc0) !== 0x80;
}

/** Extract an exact UTF-8 byte range from valid scalar text, without normalization. */
export function extractUtf8Range(
  text: string,
  byteOffset: number,
  byteLength: number,
): string {
  if (typeof text !== 'string' || surrogate.test(text))
    throw new Error('Invalid Unicode scalar text');
  const bytes = encoder.encode(text);
  if (
    !Number.isSafeInteger(byteOffset) ||
    !Number.isSafeInteger(byteLength) ||
    byteOffset < 0 ||
    byteLength < 0 ||
    byteOffset > bytes.length ||
    byteLength > bytes.length - byteOffset
  )
    throw new Error('UTF-8 range out of bounds');
  const end = byteOffset + byteLength;
  if (!isBoundary(bytes, byteOffset) || !isBoundary(bytes, end))
    throw new Error('UTF-8 range splits a scalar');
  return decoder.decode(bytes.subarray(byteOffset, end));
}

export interface DependencyBasis {
  source_revision_id: string;
  coordinate_version: string;
  format: string;
  input_method_digest: string;
  record_digest: string;
}

/** The record digest covers the checked domain fields, not scope generation or this ID. */
export async function dependencyId(basis: DependencyBasis): Promise<string> {
  const keys = schema.$defs.dependency_basis.required;
  const digest = new RegExp(schema.$defs.digest.pattern, 'u');
  const validId = (value: string) =>
    typeof value === 'string' && value.length > 0 && !surrogate.test(value);
  if (
    Object.keys(basis).length !== keys.length ||
    !keys.every(key => Object.hasOwn(basis, key)) ||
    ![basis.source_revision_id, basis.coordinate_version, basis.format].every(
      validId,
    ) ||
    ![basis.input_method_digest, basis.record_digest].every(
      value => typeof value === 'string' && digest.test(value),
    )
  )
    throw new Error('Invalid dependency basis');
  return sha256Hex(canonicalJson(basis));
}

export interface ReaderMappingBasis {
  source_revision_id: string;
  coordinate_version: string;
  targets: NativeReference[];
}

/** A schema-valid navigation link cannot silently change its exact source basis. */
export function assertReaderMappingBasis(mapping: ReaderMappingBasis): void {
  for (const target of mapping.targets) {
    assertReference(target);
    if (
      target.source_revision_id !== mapping.source_revision_id ||
      target.coordinate_version !== mapping.coordinate_version
    )
      throw new Error('Reader mapping basis mismatch');
  }
}
