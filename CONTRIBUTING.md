# Development

Use Node.js 24 and Python 3.12 (the checked patch version is recorded in
`.python-version`). Install the locked Node dependencies with `npm ci`.
Python code standard checks use Ruff,
installed with `python -m pip install --require-hashes --only-binary=:all: -r requirements-dev.txt`.

The pull request checks on GitHub are the test. For a targeted local check where CI
does not cover the changed surface, or to diagnose a failure, follow `AGENTS.md`. The required `checks` job
(`.github/workflows/checks.yml`) selects what the changed paths need with
`scripts/changed-scope.mjs`: type check and tests of a changed workspace and of
the workspaces that depend on it, a Wrangler dry run of a changed application,
`terraform fmt`, `validate` of a changed Terraform root, a local SQLite
application of changed migrations, and the data-contract digest. A
documentation-only change completes the check without running them.
`npm test` runs the same permanent tests locally.

The permanent suite is lean: core behaviour, material data-integrity, security
and rights risks, and essential integration contracts, with representative
synthetic fixtures. Extend an existing test before adding one. Provider, host
and acceptance verification is recorded at its work item, not kept in CI.

The target layout is `apps/study` and `apps/control` (separate Workers),
`preparation`, `packages/contracts` and `packages/platform`, `migrations/<database>`,
`infra/terraform/github` and `infra/terraform/instance`, and `scripts/`.
Study is read-only and imports neither Maintenance nor preparation; Maintenance
and preparation do not import Study; shared packages import no application.
The earlier implementation (`services/`, `schemas/`, `packages/shared*`,
`infrastructure/`) remains for reference and selective reuse until its
authorized retirement; its tests left the active suite, and the last complete
suite remains at the `pre-w2` tag. Install the
locked Node dependencies with `npm ci`, never anything outside the lockfile.

Tests use synthetic fixtures. Never commit credentials or generated indexes.
Commit source materials only where public redistribution is permitted and the
required notices are included. Provisioning, deployment, preparation, backup and
restoration are separate manual workflows on `main`; public pull-request checks
remain unprivileged.

`npm run check:boundaries` checks TypeScript and Python dependency directions of
the earlier implementation. `npm run check:python` imports its Python modules.
The Python runner selects `python3` on Unix or `python` on Windows. Set
`PYTHON` to an interpreter executable path when needed; no shell command is used.


## Errors and logs

Every component that logs gives enough safe evidence to diagnose a failure
without rerunning an uncertain operation. Log the component, stage and
operation, a safe reason, the provider's HTTP status and codes, process exit
codes and signals, resource use, and whether a change is partial or uncertain.
Redact credentials, assertions, personal data and identifying or
security-sensitive configuration; never print task content, restricted source
text or raw provider payloads, and bound any tool output you include.

- Delivery scripts report through `scripts/diagnostics.mjs`: `httpFailure` and
  `runProcess` turn provider responses and subprocess failures into recognised
  reasons and codes (never the tool's own text), and `reportFailure` prints one
  JSON record with the component, stage, outcome and those details.
- Supply private configuration through environment secrets so the runner masks
  it from the start; mask private values extracted from structured secrets with
  `::add-mask::` before use.
- Workers use their existing log line and error record
  (`css_shared.error_record`, `error-record.ts` in `packages/shared`) until their
  components are rebuilt; add no logging framework.
- Terraform and Wrangler output stays in the step and is summarised: resource
  address and action for a plan, never attribute values. Keep protected detail in
  the existing authorized private diagnostics.


## Code standards

`npm run check:standards` checks the named standards as far as tools can: DRY,
Single Responsibility, composition, KISS and YAGNI, the Google TypeScript Style
Guide and PEP 8. Each check also runs on its own:

- `lint:ts` (ESLint with typescript-eslint) and `lint:py` (Ruff) report unused
  code, unsafe types, common bug patterns and functions over 15 branches
  (complexity) or over 80 lines (TypeScript) or 50 statements (Python).
- `format:ts` (Prettier, Google style options) and `format:py` (Ruff format).
- `check:duplicates` (jscpd) reports copied code in both languages.
- `check:baselines` fails when a baseline keeps a file that is missing or
  already formatted, or a copy that is gone, and when any exception list grew
  since the base commit (see below).

Whether a function has one responsibility, is simple enough, or reuses the right
existing piece is still judged in writing and review. The reports are input for
that judgement.

Existing findings are recorded as a baseline, so only new problems fail. The
baseline only gets smaller, and the goal is that every list ends empty. No list
grows, whatever the size of the change: new code adds nothing to a list, and
`check:baselines` fails on a new list entry or ignore pattern (a folder or glob
in `.prettierignore`, `ruff.toml`, `.jscpd.json` or the ESLint ignores), a higher
suppression or copy count, and on a directive that switches a check off
(`eslint-disable`, `noqa`, `prettier-ignore`, `fmt: off`, `jscpd:ignore`) that
the file did not have at the base commit, counted per rule: adding a rule to a
`noqa`, a `noqa` without codes, or widening a next-line `eslint-disable` to the
whole file is growth. A list or config that is new compared with the base starts
from empty. A finding that formatting or a change reveals is fixed in that change,
never recorded. Code you touch leaves the lists smaller; a small fix (a few lines
in existing functions, no new function or file) need not empty its file, but
still adds nothing:

- ESLint findings are in `eslint-suppressions.json`. After fixing one, run
  `npx eslint --prune-suppressions`.
- Ruff findings are `# noqa` comments. Remove the comment with the fix; a `noqa`
  that no longer suppresses anything fails.
- Files not yet formatted are listed in `.prettierignore` and in the `[format]`
  `exclude` list of `ruff.toml`. A change that modifies a listed file must
  format it and remove it from the list; `check:baselines` fails otherwise, for
  committed and for uncommitted edits.
- Copied code is recorded in `.jscpd-baseline.json`. After removing a copy, run
  `npx jscpd --update-baseline`.
