# The Old Testament in the New — preparation specification

The pairs of three published lists, each once, with the Greek words that both passages share. Made by Canonical Scripture Study from the table of STEPBible (`step-ot-in-nt`, 991 pairs), the lists of bible-researcher.com and kalvesmaki.com in Luke Plant's _Bible Quotation Database_ (`bible-quotations`, 719 and 327 pairs), TAGNT and the Septuagint of Rahlfs. Kind `relation`, `refscheme` `nrsva`. The full inputs give 524 quotations and 715 leads.

The lists alone do not tell quotation and allusion apart: one leaves allusions out, but has only the first verse of many quotations, and pairs passages of one row that do not belong together. So the wording decides, and the reader sees it.

## Retention

Each quotation or lead is one relation: `id` `<a>~<b>`; `a` the New Testament passage and `b` the Old, each `{"s", "n"}` with its label or range; `t` `quotation` or `lead`; `ev`, per pair of verses `[verse of a, verse of b, words]`, the shared words in the dictionary form of TAGNT and in the order of `a`; `by` `CSS`. The direction is `a` uses `b`.

Parts are the book of `a`, records ordered by the first label of `a`, then quotations before leads.

## The rule

- **Words.** The words of a New Testament verse in the critical text by dictionary form; those only in other editions are left out. The words of the Septuagint by its lemmas under the reader verse of the correspondences of `rahlfs`; where Rahlfs prints two texts, the one that agrees best counts. Forms are compared without case, accents and breathings.
- **Shared wording** is the best alignment of two verses: each shared word in the same order counts the logarithm of all verses divided by the verses of the Septuagint that have it, each other word between costs 1.5. From a score of 10 on, two verses share wording.
- **Quotation.** Of each listed pair, the pairs of verses that share wording or stand in `QUOTED`. Where there are none, the same is sought one verse further on either side, which corrects wrong and incomplete numbers, such as Joel 2:31 for 2:32 at Romans 10:13. A pair of verses is left out when both verses have a better match, the quoting one anywhere and the quoted one within three verses. Pairs that follow each other on both sides are one quotation.
- **Lead.** Every other listed pair, with the pair of verses whose shared nouns, verbs, adjectives and adverbs are rarest together; only words with a rarity of at least 3 are named, and without one there is no `ev`. A lead is left out when a quotation meets it on both sides or another lead lies within it.
- An Old Testament passage of more than twelve verses is meant as a whole: it stays a lead without words.

The score of 10 was set by reading the pairs around it: above it nearly all take up the wording.

## By hand

- `QUOTED`: clear quotations that score less, because the writer follows the Hebrew or another Greek text, shortens or is free, such as Matthew 2:15 with Hosea 11:1. Each is in one of the lists.
- `WRONG`: six pairs that do not belong together, such as 1 Peter 2:6 with Isaiah 8:14, and Romans 3:13–18 with Psalm 14:3, whose Greek has these verses most likely from Romans itself.
- `READER`: the reader verse of ten Hebrew numbers in the STEPBible table.

## Omission

Which list has a pair: it is no measure of it. The English wording of the STEPBible table is not read. The kaige and Lagarde notes of `rahlfs` play no part.

## Check

The relations are made again from the inputs, and every id, endpoint, kind, word and label is compared with the stored records in their order.

## Attribution

`cite` names the lists and texts. Licences and attribution come from the records `stepbible`, `bible-quotation-database`, `centerblc`, `eliran-wong` and `ccat` of `collection/licences/`; the change note is in `notices`.
