# Cloudflare construction

Terraform 1.13.5 / Cloudflare provider 5.28.1 own one D1 database, one private R2
bucket, one private short-lived verified-word KV cache, disabled managed public access, two owner-only Managed OAuth resources
and a more-specific Service Auth resource at Control `/internal/jobs/*`.
An existing internal-jobs and deployment-check Access service-token **ID** are inputs; its credentials are issued
separately and stay in protected runner secrets. No secret generation or Worker
resource is managed by this Terraform root. Its state must use the protected
provisioning path before any real plan/apply; never archive state with source.

Wrangler 4.158.0 alone owns Worker code, runtime flags, bindings, custom-domain
registration and disabled workers.dev/preview routes. `schemas/migrations/` is
the single SQL sequence, applied by the authorized deployment workflow.
Terraform does not apply SQL or duplicate Worker/domain/DNS settings.

## Instance inputs

`render.mjs` accepts a protected JSON file with exactly these fields:

| Fields | Meaning |
| --- | --- |
| `ACCOUNT_ID`, `ZONE_ID`, `ZONE_NAME`, `INSTANCE` | Destination account, zone and suffix |
| `STUDY_HOSTNAME`, `CONTROL_HOSTNAME` | Distinct custom hostnames inside the zone |
| `DATABASE_ID` | Terraform-created database |
| `ACCESS_ISSUER` | HTTPS Access team issuer |
| `STUDY_AUDIENCE`, `CONTROL_AUDIENCE`, `JOB_AUDIENCE` | Distinct Terraform-created application audiences |
| `DEPLOYMENT_CLIENT_ID` | Non-secret Access deployment-check Client ID, shared by both Workers; not the resource ID or secret |
| `ENHANCEMENTS` | Boolean; start false, test newer protocol separately |
| `MAX_PAGE_BYTES`, `REQUEST_BYTES`, `MAX_D1_CALLS`, `MAX_SUBREQUESTS`, `CPU_BUDGET_MS` | Positive bounded settings, measured before production retrieval |

The database/bucket names use the same `INSTANCE` suffix as Terraform. Terraform
additionally takes `owner_email`, `hostnames`, `oauth_redirect_uris`, the
existing `job_service_token_id` and `deployment_service_token_id`. Terraform
outputs the account, zone, hostnames, issuer, D1/R2 bindings and Access audiences
for the deployment workflow; nothing is copied into a deployment JSON by hand. Verify the intended ChatGPT/Claude callback URIs
when setting up those protected inputs; wildcard localhost registration is off.
Do not put account values, owner identity, credentials or rendered files in Git.
The checked-in `tests/platform/instance.fixture.json` is synthetic, not an instance.

From the repository root, build then render:

```sh
npm run build
node infrastructure/cloudflare/render.mjs /protected/instance.json
npx --no-install wrangler deploy --dry-run --config dist/config/study.json
npx --no-install wrangler deploy --dry-run --config dist/config/control.json
```

Rendering uses the committed `wrangler.jsonc` templates beside the entry points;
relative bundle/migration paths are based on the fixed ignored `dist/config/`
output location. Unresolved, missing, duplicated resource identities, unknown
inputs and inconsistent budgets fail before writing. Templates are not directly
deployable. No real deployment follows from the dry run or merging this code.
Regenerate binding declarations with `wrangler types --config dist/config/<role>.json
--env-interface StudyEnv|ControlEnv --include-runtime false --strict-vars false`.
Generate these into ignored `dist/types/` when consumers need binding types;
keep instance-derived declarations out of Git. Current Platform code types only
the authentication settings it consumes, without duplicating D1/R2 bindings.

## Authentication and protocol

Shared Platform code verifies RS256 signature, issuer, intended audience and
required expiration/issued-at claims using the trusted issuer's Access JWKS.
JWKS caching contains keys only, never request identities. The Worker checks
HTTPS/custom hostname, Host and Origin before accepting `/mcp`; only Control
accepts the job path, with its distinct job audience. The signed deployment-check `common_name`
is allowed only for `initialize`, `ping` and `tools/list` (never domain tools,
batch calls or internal jobs). Unknown service identities fail closed. Error responses reveal no
assertions, keys or validation details. Unconfigured Workers fail closed.
Managed OAuth metadata/login/registration are supplied by Access, not these
Worker routes. Direct calls to the origin cannot use a login redirect as proof
of authentication. No source/object locator is a public route.

Official `@modelcontextprotocol/server` 2.4.0 serves fetch-native Streamable HTTP.
Enhancements off uses its bounded stateless legacy adapter: 2025-03-26,
2025-06-18 and 2025-11-25 are locally tested candidate baselines, **not a confirmed
common-host baseline**. Enhancements on adds the SDK's 2026-07-28 entry while
retaining legacy handling. Tests use fixture tools for discovery, calls, readable
results and application cursor continuation. Both application Workers supply domain
tools through the shared transport. Study registers `study` for read-only evidence
retrieval and `get_guidance`. Maintenance Control registers `get_guidance`,
`get_recipe`, `request_task`, `get_task`, `control_task` and `tidy_releases`.
Control also implements the authenticated preparation-runner POST routes
`/internal/jobs/state` and `/internal/jobs/result`; the runner can read its own
dispatch and report its result, not create or control tasks. Actual sign-in and
host acceptance remain separate from construction checks. Node tests and
bundling alone do not establish workerd execution or either host's support.

## Permissions and setup readbacks

| Consumer | Inputs and actual scope to verify before use |
| --- | --- |
| Study | D1/R2 bindings and auth/budget settings only; no dispatch/deploy/admin token |
| Control | Same bindings, separate host/job audiences; optional `PREPARATION_DISPATCH_TOKEN` and `GITHUB_REPOSITORY` for fixed preparation workflow dispatch on `main` |
| Preparation | D1 API candidate writes, bucket-scoped R2 object credentials, internal-job Access token; no deploy/Terraform token |
| Provisioning | D1 Write, Workers R2 Storage Write, Access Apps and Policies Write for intended account; state protected separately |
| Deployment | Workers Admin/Editor and required route/custom-domain zone access; same owner-managed account API token may also serve provisioning, but environments keep credentials isolated from preparation |
| Export | Only required D1 read/export and bucket object reads; separate workflow authority |

D1 grants/bindings do not isolate individual tables and R2 object credentials do
not enforce candidate prefixes. Study read allowlists and Preparation candidate
writes are application obligations. No stronger provider isolation is claimed.
Before exposing usable routes, provision resources/Access, render their outputs,
then deploy independently and read back resource IDs, audiences, owner and job
policies, bindings, disabled workers.dev/previews, and R2 public/custom domains.
Reject missing/wrong audience/issuer/expiry, cross-role and direct/preview calls.
Do not attach public custom domains to the bucket. Verify provider permissions
with the actual separate tokens; the development connector's inventory access
does not establish runner token scope. Live setup/readbacks belong to authorized
provisioning/deployment and early-fit packages.

Configured budget ceilings are conservative guards, not capacity measurements or
an upgrade path: at most 10 ms CPU, 50 D1 calls and 50 total subrequests. Consumer
budgets include authentication work and leave headroom; page/result/query sizes
are measured on the complete authenticated path before production retrieval.
Logs/traces use Cloudflare's existing facilities; invocation logging is disabled.
Only redacted structured diagnostics may be added, without assertions or secrets.

References checked 6 November 2026:
[Access Managed OAuth](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/),
[Worker JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/),
[SDK runtime adapter](https://ts.sdk.modelcontextprotocol.io/v2/serving/web-standard),
[SDK versions](https://ts.sdk.modelcontextprotocol.io/v2/protocol-versions),
[provider 5.28.1 application schema](https://github.com/cloudflare/terraform-provider-cloudflare/blob/v5.28.1/docs/resources/zero_trust_access_application.md).

## Instance naming and initial limits

For this MVP, the Cloudflare Terraform input helper intentionally derives the
hostnames as `study.<zone>` and `control.<zone>` rather than adding another
variable. Changing this convention later requires a reviewed implementation
change, not a manual edit to the rendered deployment JSON.

The deploy-state reader fixes `ENHANCEMENTS=false` and conservative budget
defaults (`MAX_PAGE_BYTES=65536`, `REQUEST_BYTES=262144`,
`MAX_D1_CALLS=25`, `MAX_SUBREQUESTS=40`, `CPU_BUDGET_MS=10`).
They are reviewed construction choices, not owner-maintained settings. Adjust
them in code only after measured Worker/host fit requires it.

## Verified language-aid KV plan switch

Study reads continued language-aid wording from R2 and verifies it against the selected D1 row. The current Worker has no KV binding. The older namespace remains provisioned for rollback to a version that used it.

## Isolated candidate resources

The candidate uses its own protected Terraform state (`cloudflare-candidate`),
D1 `css-data-<instance>`, private serving R2 `css-private-<instance>`, retained
input/archive R2 `css-inputs-<instance>`, and a separate verified-word KV
namespace. Study receives only serving R2 and D1; Control also receives
`INPUT_OBJECTS`. The renderer supplies the aid KV binding only when enabled
and the namespace is available. The optional shared passage cache has no
binding and is off. Candidate cleanup is disabled until authorized cutover.
Legacy configuration and state addresses are unchanged.

For adoption, use the protected `provisioning-candidate` environment and
`PLATFORM_CF_INSTANCE=direct` with the separately verified trial D1 UUID in
`PLATFORM_CF_ADOPT_TRIAL_DATABASE_ID`. The protected plan stages the reviewed Terraform import declarations only for
this explicit candidate adoption. They adopt only that D1 and the matching existing serving bucket. The protected input
helper reads the exact D1 identity and rejects a database not named
`css-data-direct` before planning. Do not initialize
empty state over existing resources without the authorized imports. Set
`PLATFORM_CF_AID_KV_CACHE_ENABLED=false` to omit the cache binding (default true).
For a fresh replacement instance omit the adoption ID. No IDs are committed.

Before approval, inspect the trial D1 tables/ledger and serving bucket inventory,
verify no retained rows/objects or live bindings, and capture the schema and
private recovery evidence. The trial schema has no candidate migration ledger:
its removal/reset is a separate authorized operation, never an implicit migration
or import. Recheck empty rows immediately before any reset; stop if data, new
bindings or unexpected tables exist. Use the existing migration-only workflow
with `instance=candidate, target=control, migration_only=true, approval=MIGRATE`
on the exact reviewed SHA after provision/readback. It must see an empty
application schema and records the complete candidate-only migration ledger.
No Worker is deployed by that operation.

Create protected main-only candidate environments and distinct credentials only
with owner approval. Provisioning needs account D1/R2/KV and Access configuration
rights, not Worker deployment; deployment needs Worker/custom-domain and D1
migration rights, separate deployment-check Access token. Preparation receives
a D1 API token and a separate R2 object token scoped to the two candidate buckets
(`PREPARATION_R2_TOKEN`, its `R2_ACCESS_KEY_ID`, `R2_BUCKET` serving and
`R2_INPUT_BUCKET` retained inputs) plus a separate internal-job Access identity.
The candidate preparation implementation consumes these inputs before enabling
its compatibility marker. Control's repository-scoped Actions credential may
only be held by Control and its application dispatches the fixed prepare workflow
on trusted main; GitHub Actions permission itself is repository-wide, not
workflow-specific. No GitHub dispatch token belongs to Study or Preparation.
Recovery uses separate scoped credentials. Record actual provider permission
groups, bucket scopes, protected branch settings and credential identities
privately before using them; account-level D1/Worker grants do not guarantee
instance-level provider isolation. Never share legacy credentials or widen them.

After an authorized candidate plan/apply, inspect both buckets' managed-domain
settings and custom domains (none), D1/serving/input/KV identity, distinct Access
applications/audiences and owner/service policies, and confirm no alternate
Worker scripts/routes are exposed. A Terraform plan is not a readback. Later
candidate deployment verifies exact binding sets; live identity checks and
production switch remain separate acceptance steps.
