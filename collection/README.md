# Collection configuration

Source manifests live in `manifests/`; preparation recipes live in `recipes/`.

The optional character-of-God statement is supplied at `character-of-god-statement.json`, only
with a name and version the owner has separately approved. It records the format
(`character-statement/1`), name, version, status, an approval reference, the Scripture basis as
reader references and the wording as a list of paragraphs. The statement checks conclusions;
it is not an interpretive premise. Merging the file does not select it: a Maintenance task
fetches and builds it with the owner's admission and statement decisions.

A new version changes the file and adds a manifest (with the file's SHA-256 and size), a fetch
recipe and a build recipe under new revision names; the earlier manifest and recipes are removed
because their pinned file no longer exists on `main`.

The direct target recipes in `recipes/target/` for TAHOT Genesis, TAGNT Matthew,
LXX 2 Samuel and the lexicon/morphology amalgams use existing pinned inputs.
Two aid recipes combine TBESH with TBESG, and TEHMC with TEGMC. Each binds all
admitted retained originals. Independent source preparation receipts can be reused;
merge/stage builds one scope, and quality checks it from the pinned originals.
Other retained aids stay in legacy until their compatible amalgam is prepared. The isolated directory keeps
legacy Control recipe families unchanged until target Control is implemented.
Text recipes
chain shard, reference, selective index, stage and quality through the fixed
runner. The correction recipes require the exact active generation/basis,
prior checked operation references and a private receipt reference to the
replacement retained word-line body (chapter, prior shard digest, body_ref in
constraints.correction). Preparation returns a bounded proposal and changed
local analysis; the quality unit checks it independently, without publication.
Control must supply only verified committed checkpoints after a prior correction.
No target execution or source admission follows from adding these recipes.

The retained LXX recipes declare the admitted TBESG revision; Control supplies
its recorded original pin in `constraints.lexicon_originals` (keyed by source
revision). No digest is inferred from a Git blob SHA, and no new acquisition is
performed. The approved character statement also has a direct retained recipe.

All direct tagged-text preparation and correction recipes are generated from the
same reviewed book variables as the legacy recipes. Regenerate with the existing
recipe generator; target files are isolated under `recipes/target/`. Each
recipe binds its original revision and the applicable lexicon declaration.
Chapter shards preserve consecutive native runs, including reordered LXX chapters.

The retained phase-one LXX map supplies checked Rahlfs verse spans. Other
edition wording, printed references, alignment placement and source coverage
remain in the same attributed rows and headers; they do not imply an
independently checked reader map for that edition. Do not synthesize missing
word boundaries or a witness-specific mapping. Exact checked part-word spans
are exercised with the existing explicit word-ID amalgam fixture. The Odes
and Psalms of Solomon titles retain their own display role at the first verse.
