# Protected installation and recovery

The two Terraform roots use separate state objects in the private R2
`css-tfstate` bucket: `github.tfstate` and `instance/<instance>.tfstate`.
The GitHub root adopts the existing repositories, guard variables and
bootstrapped environments; the instance root manages one isolated instance.
The previous infrastructure definitions and state records are not applied by
these roots. Never point either root at an old installation's state.

The administrator bootstraps the `provision` and `backup` environments with
a main-only branch policy and the two guard variables. Store the configuration
and credentials in their designated environments using secure administration.
The provisioning workflow resolves identities, initializes the selected R2
backend, and creates a reviewed plan. Do not apply a plan that would recreate
a repository or modify an unrelated instance. The owner separately authorizes
apply, deployment and operational verification.

Deployment builds the authorized commit on main, applies only the selected
application's migrations, verifies the applied heads and the active Worker
message, and tests the protected connection. Preparation and backup share the
instance data queue with deployment. Neither a merge nor a pull request
performs provider operations.

## Recovery

Obtain the newest verified encrypted archive and its checksum from the
independent backup destination. On the owner's computer, verify the archive
checksum, decrypt with the owner-held age identity, unpack and verify
`SHA256SUMS`. Follow the included `RESTORE.md`. Restore only lost repositories
into empty repositories; compare all branch and tag references to the bundles.
Provision a clean instance using the normal authorized workflow when stores
were lost, restore the backed-up objects under the same keys, verify their
digests, deploy and rebuild through the normal preparation route. Never write
a restore into populated stores. Reconnect and verify the hosts before
acceptance. Delete the decrypted local copy afterwards.

## Transition boundaries

The previous workflow definitions are retained at the `pre-w2` tag; the
current deployment and data are not changed by this branch. Existing protected
environments and state remain in place. After independent review, reconcile the existing required check name with
`checks` under the separately authorized settings change. Keep the existing
branch protection otherwise intact for the merge. At provisioning, verify the
replacement ruleset before removing superseded classic branch protection.
The authorized initial provisioning run bootstraps the state bucket before
planning, including in plan mode. Before Terraform init, read the managed
r2.dev status and custom-domain list; require disabled managed access and
no custom domains. On failed or uncertain readback stop for reconciliation.
No Terraform plan is applied in plan mode.

### Historical execution gate (before granting replacement Actions write)

Old workflow attempts retain their original workflow and ref; new actor guards
cannot protect them. Before granting the replacement automation Actions write,
with separate owner authority for the settings transition:

1. Inventory all rerunnable privileged workflow revisions (including deleted
   workflows), their refs, environments and secret scopes. Drain/cancel any
   nonterminal historical attempts and verify none remain; retain run logs,
   exact commit refs and state evidence. Do not rerun historical jobs to test.
2. Disable superseded workflow IDs that are not reused. Keep historical
   environments and their secrets, but set their custom deployment branch
   policies to allow only an unused, reserved branch name (no tag policy),
   never matching a historical privileged ref. Disable administrative bypass
   and verify the reserved branch does not exist. Reused workflow IDs still have historical runs, so disabling
   old IDs alone is insufficient. Verify all historical privileged paths are
   blocked before credentials reach jobs, including absence of accessible
   repository or organization credentials and independent privileged paths.
3. Read back the workflow states, environment policies and pending-run state;
   record the evidence and stop if any historical attempt could still obtain
   privileged execution. Verify the reviewed replacement workflow definitions
   are on main and keep the new environments separate. Only then may
   the replacement App receive Actions write under its authorized bootstrap.
   Keep Legacy serving unchanged; this gate affects delivery access only.

Use the existing provider settings and administration path; no extra runtime
mechanism. This is a future activation gate, not permission to change settings
or credentials during code review.

Private non-credential inputs are held in protected environment secrets so
runner logging cannot expose them. The administrator derives them from the
authoritative `PLATFORM_CONFIG`: `DESIGN_REPOSITORY`, `BACKUP_S3_ENDPOINT`
and `BACKUP_BUCKET` in `backup`; `ACCESS_TEAM_DOMAIN`, `STUDY_HOSTNAME`
and `CONTROL_HOSTNAME` in each instance's deployment environment. Store
these during authorized bootstrap using secure configuration storage and
verify the destination metadata. Reconcile them with the authoritative
configuration before an affected run if inputs change. Terraform manages
only non-private Actions variables (including the public age recipient);
it never writes secrets. A missing protected value stops the affected
workflow before provider operations.
