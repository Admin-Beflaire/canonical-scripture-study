# Portable recovery kit (construction)

Recovery is manually dispatched from reviewed `main`, with its exact SHA,
instance (`legacy` or `candidate`) and `COPY` approval. There is no schedule,
automatic restore, cutover, restart, publishing or acquisition. Copy/restore
use separate protected environments, and an isolated restore requires
`RESTORE-ISOLATED` and the exact verified archive name. Neither is authorized
by merging the code.

## Before an authorized copy

1. Establish the Maintenance checkpoint, pause data-changing jobs and cleanup,
   and reconcile uncertain work. Confirm permissions for private off-provider
   retention, including the originals, receipts, notes and checkpoint material
   in the requested bucket roles. Record exact exclusions/omissions privately.
   Copy requires authority for the full contents of the configured roles;
   if any item cannot be retained, do not dispatch an all-bucket copy.
2. Restrict `recovery` and `recovery-candidate` to branch `main` only.
   Use distinct recovery data/history/external credentials. Configure separately
   the `recovery-restore` and
   `recovery-restore-candidate` environments for an authorized replacement
   with write credentials. Copy needs GitHub Contents, Issues and PR read
   on private design, app read via the automatic token, D1 export/read and R2
   object/list read. The external copy credential needs read/write and delete
   within the dedicated folder only; restore needs external read and target
   D1/R2 writes. For private receipts, reuse the existing deployment
   receipt destination and scoped release-write credential, supplied only
   to the receipt steps in each protected recovery environment. No new
   diagnostic credential is required and no credential belongs in the kit.
3. Owner creates or reissues scoped secrets; record actual permissions and
   verify the private folder's access policy. The external rclone config must
   name one `external` Google Drive remote rooted at the dedicated private
   folder (not GitHub/Cloudflare); the separate R2 config names one `r2` S3
   remote for the selected Cloudflare account. Configure the checked
   Linux-amd64 archive digest of rclone **v1.69.1** as
   `RECOVERY_RCLONE_SHA256` (non-secret variable). Wrangler comes from the
   application lockfile; Python/Node and Actions are pinned by the workflow.

| Protected input | Purpose |
| --- | --- |
| `RECOVERY_DESIGN_REPOSITORY`, `RECOVERY_HISTORY_TOKEN` | Private repository identity and read-only token; copy only. |
| `RECOVERY_CLOUDFLARE_TOKEN` | Selected account's D1 access, read/export for copy, import for separate restore. |
| `RECOVERY_R2_CONFIG` | Separate rclone config with the scoped account/bucket R2 credentials. |
| `RECOVERY_EXTERNAL_CONFIG` | Separate rclone config for the verified private Drive folder. |
| `DEPLOYMENT_DIAGNOSTICS_REPO`, `DEPLOYMENT_DIAGNOSTICS_TOKEN` | Reuse the existing private GitHub receipt destination and release-write credential; step-scoped, separate from history/data/external credentials. |
| `RECOVERY_DATA_CONFIGURATION` | Non-secret account/binding and checkpoint inventory JSON, stored masked to avoid public log disclosure. |

Configuration shape (replace synthetic values privately; the configuration is
not itself proof of pause, rights, or identity):

```json
{
  "family": "candidate",
  "checkpoint_ref": "checked-private-checkpoint",
  "writes_and_cleanup_paused": true,
  "rights_checked": true,
  "omissions": [],
  "account_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "database_id": "11111111-1111-4111-8111-111111111111",
  "buckets": {"serving": "example-serving", "inputs": "example-inputs"},
  "bindings": {
    "account_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "database_id": "11111111-1111-4111-8111-111111111111",
    "database_name": "example-data",
    "instance": "candidate",
    "buckets": {"serving": "example-serving", "inputs": "example-inputs"}
  }
}
```

Use the actual **complete non-secret** binding map: zone ID/name, instance,
hostnames, D1 name/ID, bucket roles, issuer and audiences, service-token resource
and client IDs, supported cache binding/settings. The legacy family captures
its single serving/private bucket. Candidate has separate serving and retained
inputs. Never include Terraform state, tokens or login secrets. The copied
archives contain repository bundles, readable issue/PR/review records, D1
SQL with indexes, data inventory and portable original object keys/digests.
Each retained legacy artifact and available candidate object is checked against
D1 for exact key, byte count and digest. A missing or corrupt reference blocks
copy verification, rather than claiming it was included. Both Git bundles retain
the latest named review head per PR from attributed issue-comment review
headings when it differs from the captured final PR head, as well as native
review commits. All readable review records are retained; superseded comment
heads need no independent ref. The stable
checkpoint assertion and before/after inventory are required together; a
successful export alone is not proof of coherent live data.

D1 export may interrupt requests. Keep writes/cleanup paused until external
verification secures the referenced bytes. The copy downloads the completed
archive from Drive, checks its digest, unpacks it, checks its file inventory and
clones/verifies both Git bundles against captured refs. It publishes a small
checked receipt only after this succeeds, then retains the latest two verified
copies; interrupted/unverified material is not automatically removed. Record
actual copy outcome and any interruption/omission privately. No artifacts are
uploaded to public Actions. GitHub Actions records run/step status natively.
Before either operation, check the existing private `deployment-diagnostics`
release and receipt capacity. Retain one verified recovery outcome receipt
there, with the last phase, archive/retention subject where known and
numerical subprocess exit code if available. No raw command output, private
resource identifiers or credential values are retained. A failed/cancelled
run or missing receipt after the operation started is uncertain; reconcile
the actual external archive/receipt and/or replacement D1/R2 state before
retrying. Failure to save the receipt fails the workflow.

## Standalone bootstrap (before Actions exists)

1. Download the private verified archive and its receipt using the approved
   external credentials. Compare archive SHA-256 and bytes to the receipt.
   Extract into a new owner-controlled private directory, using only regular
   files and folders (no links or path escapes).
2. From that directory run
   `python3 bootstrap.py . --restore-repositories /private/new-repositories`.
   Python and Git are sufficient for this step. It checks all file digests and
   both bundles, clones bare mirrors, and retains the readable issue/PR/decision
   records beside them. Select the reviewed refs from the inventory, never
   combine the private history with the public app. Recreate the two distinct
   repositories with the same visibility and push the required branches/tags
   only after owner authorization; archive other refs locally (GitHub manages
   its own PR refs). Do not recreate issues silently or publish private records.
3. Use the restored reviewed application's `infrastructure/github` and
   `infrastructure/cloudflare` configuration and the captured binding map.
   Supply replacement-account non-secret names/IDs separately, owner sign-in
   and new scoped secrets. Install the declared locked tools. Recreate or
   import resources against observed identities using Terraform and the
   protected state procedure; no normal backup contains state.
4. For a separately approved **empty isolated** replacement only, use the
   application helper `infrastructure/cloudflare/recovery.py import-data
   <protected-destination.json> <kit/cloudflare>`, with
   `RECOVERY_RESTORE_APPROVAL=RESTORE-ISOLATED`, configured
   `RECOVERY_RCLONE`, `RECOVERY_R2_CONFIG` and `CLOUDFLARE_API_TOKEN`.
   It refuses a nonempty destination, writes the original portable keys and
   SQL, then checks object bytes and captured D1 basis. The workflow can perform
   the same isolated import from an external verified archive.
5. This is not an in-place rewind. Keep any newer input/receipt/withdrawal
   storage independently protected, reconcile later committed corrections,
   unresolved outcomes and deletion claims against recovered data, validate
   coverage/identities/compatibility with Maintenance, and rebuild cheap
   indexes if needed. Withhold affected scopes until checked. Do not restart
   tasks, cleanup or schedules from restored flags. Only separately authorized,
   exact reviewed compatible deployment may enable serving and reconnect both
   hosts; report saved, copy-verified, restored, deployed and live-verified
   states separately.

No real data export, external copy, restore, provider setup or live recovery
rehearsal is demonstrated by construction tests. The practical exercise is
separately authorized.
