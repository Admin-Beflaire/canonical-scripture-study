/**
 * Study's bounds (Study MCP §2.11). Initial values follow the D1 capacity
 * estimates; the connected fit measurement may change them by a reviewed change.
 */
import {KEY_BYTES} from '@css/contracts/src/data/index.ts';

export const BOUNDS = {
  /** UTF-8 bytes of one response, the host-facing cap. */
  MAX_RESULT_BYTES: 49_152,
  /** Bytes fetched from R2 per call. */
  MAX_READ_BYTES: 262_144,
  /** R2 fetches per call. */
  MAX_R2_READS: 50,
  MAX_REFS: 20,
  MAX_CHAPTERS: 12,
  MAX_VERSES: 250,
  MAX_KEYS: 50,
  KEY_BATCH_BYTES: 3_072,
  MIN_SLICE_BYTES: 8_192,
  MAX_SOURCES: 20,
  MAX_DIR_PAGES: 10,
  MAX_REF_BYTES: 64,
  MAX_KEY_BYTES: KEY_BYTES,
  MAX_ARGS_BYTES: 4_096,
  /** One study step: its passage, words, answers and reads (Study MCP §2.13). */
  MAX_STEP_REFS: 4,
  MAX_STEP_VERSES: 60,
  /** Verses of one step of a guided study: one, or a sentence that runs on. */
  MAX_GUIDED_VERSES: 12,
  MAX_STEP_WORDS: 10,
  /** Verses of one word in one book that `meaning` gives in wording. */
  MAX_WORD_VERSES: 25,
  /** The answers to one step; those of a translation hold it whole, in any script. */
  MAX_ANSWERS_BYTES: 40_960,
  MAX_STEP_READ_BYTES: 524_288,
  MAX_STEP_READS: 150,
  /** Lookup batches after which a step opens no further group. */
  MAX_STEP_LOOKUPS: 20,
  RANGE_GAP: 4_096,
  MAX_CURSOR: 8_192,
};

export type Bounds = typeof BOUNDS;

/** Raised by any change to windows, order, resume points or the cursor's form. */
export const CURSOR_VERSION = 10;
