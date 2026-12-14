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
