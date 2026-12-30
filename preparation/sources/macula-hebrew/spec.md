# MACULA Hebrew — preparation specification

Syntax trees of the Westminster Leningrad Codex with the referents of pronouns and the participants of verbs: the 929 chapter files of `WLC/lowfat/` in the archive of `Clear-Bible/macula-hebrew` at the declared commit. One archive (227 MB) is one input; its other members are not read. Kind `aid`, `refscheme` `heb-mt`.

Retention, outline, check and attribution are those of [`macula-greek`](../macula-greek/spec.md). It adds to TAHOT and the lexicons what that source adds to TAGNT. The source has one sentence per verse.

## Transformation

The parts of one written word are joined with `/`, as in TAHOT, and have one word number. An article that Hebrew writes only in the vowels has no text and is not shown. `name` is a compound name, which the text writes as several words. Apposition is marked where the rule of the group is `Np-Appos`; the source marks no verbless or elided clauses.

Where someone causes an action, the source calls him `AA` and gives `A0` to the one who is caused to act or is affected. These 6,754 verbs have the common labels here: `AA` becomes `A0`, `A0` becomes `A1`, and `A1` becomes `A2`, so that `A0` is the one who acts. With three participants `A2` is then what is shown, given to drink or the like. In Deuteronomy 33:10 the source names two causers, and both are `A0`.

The identifiers in the annotations follow an earlier numbering (`src/readers/macula-references.ts`): a compound name counts as one word, and an unwritten article counts as a part. They are converted, and a reference to such a name gives the whole name. After this 89 verses still have references that cannot be right: to a part that does not exist, or to a preposition, conjunction, article, particle or object marker. In these verses the numbering differs in a way that the source does not state, so every reference to them is `?` (1,237 references, 0.6%). A wrong number that meets a noun, pronoun or verb cannot be found this way.

## Omission

- Lemma, morphology, Strong's numbers, glosses and transliteration: in TAHOT and the lexicons.
- Greek equivalents: `catss` aligns the Hebrew with the Septuagint.
- Sense numbers: numbers without definitions, computed from translations; TAHOT and `bdb` distinguish the senses.
- Lists of similar words (`Proximity.tsv`): distances computed from translations, which also bring opposites together.
- Figures of speech: in `uw-tn`.
- The fields `sdbh`, `lexdomain`, `coredomain` and `contextualdomain`: used in MACULA with permission only.

## References

The labels are those of the source; all exist in TAHOT.

## Enrichment and witnesses

None.
