# MACULA Hebrew — preparation specification

Syntax trees of the Westminster Leningrad Codex with the referents of pronouns and the participants of verbs: the 929 chapter files of `WLC/lowfat/` in the archive of `Clear-Bible/macula-hebrew` at the declared commit. One archive (227 MB) is one input; its other members are not read. Kind `aid`, `refscheme` `heb-mt`.

Retention, outline, check and attribution are those of [`macula-greek`](../macula-greek/spec.md). It adds to TAHOT and the lexicons what that source adds to TAGNT. The source has one sentence per verse.

## Transformation

The parts of one written word are joined with `/`, as in TAHOT, and have one word number. An article that Hebrew writes only in the vowels has no text and is not shown. A part number beyond the last part of its word counts that article and means the last part. `name` holds the words of a proper name.

## Omission

- Lemma, morphology, Strong's numbers, glosses and transliteration: in TAHOT and the lexicons.
- Greek equivalents: `catss` aligns the Hebrew with the Septuagint.
- Sense numbers: numbers without definitions, computed from translations; TAHOT and `bdb` distinguish the senses.
- `sources/` lists of similar words: distances computed from translations, which also bring opposites together.
- Figures of speech: in `uw-tn`.
- The fields `sdbh`, `lexdomain`, `coredomain` and `contextualdomain`: used in MACULA with permission only.

## References

The labels are those of the source; all exist in TAHOT.

## Enrichment and witnesses

None.
