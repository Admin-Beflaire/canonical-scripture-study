import type {Limitation} from '../read/states.ts';

/** The passage part of a Study workload: references in each source's own numbering, the
 *  sources to read (all selected sources when null) and whether to add the surrounding chapter. */
export interface PassageWorkload {
  mode: string;
  depth: string;
  language: string;
  references: string[];
  sources: string[] | null;
  context: boolean;
}

/** What a batch says it delivered: the requested references, the sources it consulted for
 *  them (P14), and any numbering notes. */
export function deliveredScope(
  w: PassageWorkload,
  numberingNotes: string[],
  sources: readonly string[],
) {
  return {
    references: w.references,
    sources: [...new Set(sources)].sort(),
    ...(numberingNotes.length ? {numbering_notes: numberingNotes} : {}),
  };
}

/** The closing fields every passage batch shares; a caller may override `remaining`. */
export function batchEnd(
  limitations: Limitation[],
  guidanceVersion: string,
  rules: readonly string[] | null,
) {
  return {
    citations: [],
    searched_scope: [],
    coverage: [],
    limitations,
    remaining: null,
    continuation: null,
    guidance_version: guidanceVersion,
    ...(rules ? {translation_rules: rules} : {}),
  };
}
