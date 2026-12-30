# UBS Dictionary of Biblical Hebrew — preparation specification

The English JSON of the dictionary, version 0.9.4, from `ubs-open-license` at the declared commit. Kind `aid`, `refscheme` `heb-mt`.

## Retention

Each entry becomes one article.

- `id`: `note:ubs-hebrew/<first six digits of MainId>`; `h`: `Lemma`; `by`: `UBS`.
- `k`: `strong:H####` for each `StrongCodes` value that is one number, Aramaic ones (`A####`) included, and `lemma:` for `Lemma` and `AlternateLemmas`.
- `forms`: one object per `BaseForms` item, in order, with `pos` (`PartsOfSpeech`), `rel` (`RelatedLemmas`), `names` (`RelatedNames`) and `sn`, one object per `LEXMeanings` item: `g` (`Glosses`), `d` (`DefinitionShort`), `dom` (`LEXDomains`, as `<domain> < <domain it is carried over from>`), `f` (`LEXForms`), `w` (`LEXCollocations`), `syn`, `ant`, `see` (links to the UBS handbooks, as identifiers of `ubs-realia`) and `r`.
- `r`: the verses of `LEXReferences` in order, a string for each run of one book: `Gen.1.1,3;2.4`. Empty fields are left out.

Parts are 400 entries each, `01` onward, in file order.

## Transformation

- A reference code is book, chapter, verse and word. The verse is kept, in the Hebrew numbering of the file; the word is not, and a verse named for several of its words stands once.
- In definitions a link keeps its words, a code becomes its verse, words in italics (`|i…|i*`) stay as plain words and a mark of a note is removed. Invisible marks of writing direction are removed everywhere.
- The letter after a Strong's number divides homonyms in the provider's own way and is not kept. A code of several numbers, and two written without a language letter, give no key: those articles are found by their lemma.

## Omission

The provider's `Notes` and `Comments`, its links from word to word (`CrossReferences`, `MainLinks`, `BaseFormLinks`); map coordinates, valencies, indentation, contributors, dates and links to websites.

## Enrichment, references and witnesses

None. No verse reference is added or inferred, and none is projected into `p`.

## Check

An entry, reference or definition of another layout fails as `spec`. Compare ordered article IDs, every field and the complete object set with the verified file; the verses of every meaning are read back from `r` and compared one by one with the digits of the supplied codes, and the words of every definition and short translation are read a second time in another way.

## Attribution

Licence, attribution and conditions come from the `ubs` record of `collection/licences/`; the change note is in `notices`.
