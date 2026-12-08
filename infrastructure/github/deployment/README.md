# Authorized application deployment

`deploy.yml` is manual only. A merge never deploys. An authorized assistant records
owner permission for the target and exact reviewed commit, then dispatches on
`main` with `target=study|control`, the 40-character `commit`, and `approval=DEPLOY`.
The confirmation word is an operator guard, not independent proof of review or
owner permission. Main protection, recorded review and restricted dispatch access
remain the authority boundary, as with provisioning.

Dispatch only after the preceding deployment is terminal. The shared concurrency
group serializes Study and Control, but GitHub retains only one pending run: a
third dispatch can cancel the older pending run even with `cancel-in-progress:
false`. Inspect cancelled/pending runs and their private receipts; do not assume an
authorized dispatch executed. Redispatch only under its still-applicable authority.

The selected commit must be reachable from the trusted dispatch revision. The
workflow installs locked dependencies without lifecycle scripts or provider
credentials, builds only the selected Worker and renders the existing templates.
It does not download another run's artifacts or use dependency caches. A commit
predating `compatibility.json` is rejected. A reviewed code revert can use the same
path; do not restore an old data snapshot to revert code.

The trusted dispatch revision supplies the single forward `schemas/migrations/`
sequence, including for older selected application code. Wrangler applies it once
using D1's migration ledger before deploying routes. Already-applied migration
names absent from that sequence block deployment. Domain migration changes must
remain compatible with the serving application; this workflow cannot infer SQL
compatibility. `compatibility.json` at the selected application commit lists its
supported selected-release schema versions. Unknown/incompatible versions block
before migration/deployment. The current selection is read again after migration
and smoke checks; a concurrent change requires another compatibility check. The
runner issues no selection writes, data promotion or automatic data rollback.

## Protected environment setup

Restrict the `deployment` environment to trusted `main`. These are owner-entered
inputs, not public repository files. Do not place secrets at repository scope if
unrelated workflows could reach them.

| Input | Purpose |
| --- | --- |
| Verified Cloudflare state (automatic) | The runner reads the checked `cloudflare` snapshot from the private state release using the existing diagnostics repository credential, then renders the temporary instance; no manually maintained deployment JSON. |
| `DEPLOYMENT_CLOUDFLARE_TOKEN` secret | Worker deployment/settings readback, custom domains, D1 migration/query and required binding access for the intended account/resources. No GitHub/provider administration or preparation dispatch credential. |
| `DEPLOYMENT_ACCESS_CLIENT_ID` variable | Shared deployment-check Access service token Client ID, also rendered into Worker config. |
| `DEPLOYMENT_ACCESS_CLIENT_SECRET` secret | Shared deployment-check service token Client Secret, supplied only for authenticated HTTP checks. |
| `DEPLOYMENT_DIAGNOSTICS_REPO` variable | Actual private design repository in `owner/name` form. |
| `DEPLOYMENT_DIAGNOSTICS_TOKEN` secret | Dedicated private-repository Contents read/write token for receipt release uploads/readback (the name is unchanged). |

Actual token scope/resource restrictions, environment enforcement and
verified Access service-token policies must be recorded at authorized setup.
The private diagnostics token already has Contents read/write and can also
read the protected Terraform state. The checked state is validated before
any D1 migration, Worker deployment or protected HTTP check. Missing,
inconsistent or unreconciled state blocks, rather than guessing resource IDs.
No copied browser JWT is needed for recurring deployments. D1 API access is not table-scoped.
Private-repository Contents write also permits other Contents/release changes,
including operational state assets; GitHub does not provide tag-scoped tokens.
This dedicated diagnostic token is supplied only to the trusted final upload step,
never build, Wrangler, smoke or preparation. It does not invoke state operations.
Preparation receives no deployment credentials. No secret is supplied to fork/PR
checks. Runtime secrets (for example Control's preparation dispatch token) remain
owner-managed Worker secrets and are not copied into rendered configuration.

## Results and failure handling

Tool output is captured in a private file on the runner and removed at the end; it
is never stored or uploaded. A failed step prints `::error` annotations with the
fixed message for the kind of failure (never the tool's own text), the exit code and any provider error code
(`python3 -m css_shared.tool_log`). Only the private success receipt is uploaded, with digest verification,
to the private `deployment-diagnostics` release using run/attempt-qualified names;
it separates exact
commit/run, selected data and HTTP checks from actual host observations. A failure
has no success receipt; read the run's error annotations. Migration/deployment
can have partial effects even if the workflow fails. A smoke failure does not
undo a deployment or change data selection. Repair or redeploy an authorized
compatible reviewed commit; never assume a failed deployment changed nothing.
If the receipt upload fails, the run fails; local temporary files are removed in all
ordinary completion paths.

Readbacks compare D1/R2 identities and runtime variables, and check that workers.dev
and preview access are disabled. Protected HTTP probes require unauthenticated
access to be denied and authenticated RPC responses rather than login redirects.
They negotiate every configured legacy baseline candidate with enhancements either
enabled or disabled, ping the server and check that the tools list is an array
where advertised. Study and Maintenance Control register their own domain tools;
the deployment-check identity is restricted to protocol checks and discovery,
and the probe requires a `tools/call` request to be rejected. These checks do not
exercise domain tool behaviour or continuation. Core calls/continuation and real
ChatGPT/Claude observations remain application/CF-02 acceptance work; HTTP
success never establishes that a shared host baseline has been observed.
CF-02 can deploy a representative fixture in the
selected Study or Control Worker through this same path, with intended resources
and migrations, rather than introduce a third application.

No workflow dispatch, provider mutation or live acceptance is performed by local
checks or by opening this PR.

The deployment/diagnostics repository must be **identical** to the private
Terraform state repository configured as `PLATFORM_STATE_REPO` in the
provisioning environment; both are the existing private design repository.
Deployment uses that checked state and does not maintain resource-ID JSON.
A selected older Worker that lacks the deployment client ID is rejected
before the first database query or migration.

The deployment release has a 1,000-asset limit. Before writing a run's receipt,
the runner reserves the slot; exhaustion blocks instead of starting an incomplete upload.

## Explicit migration family and candidate readiness

All dispatches now specify `instance=legacy|candidate`. The trusted workflow
stages only the selected migration family from the single source directory:
legacy 0001–0024, candidate 0025 onward. A mismatched ledger, unknown or
untracked nonempty schema, or incompatible selected commit blocks before any
migration. Existing legacy migration files are unchanged. Candidate ordinary
deployment requires the selected commit's `compatibility.json` to declare
`candidate.<role>` with supported `scope_evidence`, `native_reference` and
applicable reader-scheme versions; each Worker opts in independently when
its consumer is finished. Active scope format, identity and basis are checked
before/after deployment. The old legacy FIT mode is legacy-only.

The next platform package may use `instance=candidate, target=control,
migration_only=true, approval=MIGRATE` on a reviewed SHA to initialize an
unloaded isolated target without building/deploying a Worker. This still uses
the protected deployment environment, checked state/config and required
credentials. It verifies the complete migration ledger and writes a separate
private receipt without claiming deployment. The candidate renderer/resource
shape is completed in its owning platform work; no provider operation occurs
in this work alone.
