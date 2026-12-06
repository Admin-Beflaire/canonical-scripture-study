# Only an explicitly selected, owner-authorized direct trial adoption imports.
# Other candidate instances and legacy state do not import these resources.
import {
  for_each = var.adopt_trial_database_id == null ? {} : { direct = var.adopt_trial_database_id }
  to       = cloudflare_d1_database.data
  id       = "${var.account_id}/${each.value}"
}
import {
  for_each = var.adopt_trial_database_id == null ? {} : { direct = "css-private-direct" }
  to       = cloudflare_r2_bucket.private
  id       = "${var.account_id}/${each.value}/default"
}
