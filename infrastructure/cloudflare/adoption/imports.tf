# Staged only by the protected candidate workflow after trial identity verification.
import {
  to = cloudflare_d1_database.data
  id = "${var.account_id}/${var.adopt_trial_database_id}"
}
import {
  to = cloudflare_r2_bucket.private
  id = "${var.account_id}/css-private-direct/default"
}
