variable "instance" {
  type = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9]{1,11}$", var.instance))
    error_message = "Provide a valid instance identifier."
  }
}

# The provisioning step resolves the existing one-time-PIN provider without
# placing the account's identity-provider configuration in Terraform state.
variable "otp_id" {
  type = string
}

locals {
  prefix     = "css-${var.instance}"
  account_id = var.config.cloudflare_account_id
  repo       = nonsensitive(split("/", var.config.application_repository)[1])
  hostnames = {
    study   = var.config.instances[var.instance].study_hostname
    control = var.config.instances[var.instance].control_hostname
  }
  logins = {
    study   = var.config.study_email
    control = var.config.control_email
  }
  environments = toset(["deploy", "prepare"])
  common_variables = {
    CLOUDFLARE_ACCOUNT_ID = local.account_id
    TEXT_DB_ID            = cloudflare_d1_database.db["text"].id
    SAIDS_DB_ID           = cloudflare_d1_database.db["saids"].id
    CONTROL_DB_ID         = cloudflare_d1_database.db["control"].id
  }
  deploy_variables = merge(local.common_variables, {
    STUDY_ACCESS_AUD            = cloudflare_zero_trust_access_application.app["study"].aud
    CONTROL_ACCESS_AUD          = cloudflare_zero_trust_access_application.app["control"].aud
    CONTROL_APP_ID              = tostring(var.config.control_app.id)
    CONTROL_APP_INSTALLATION_ID = tostring(var.config.control_app.installation_id)
  })
}

resource "cloudflare_d1_database" "db" {
  for_each   = toset(["text", "saids", "control"])
  account_id = local.account_id
  name       = "${local.prefix}-${each.key}"
  read_replication = {
    mode = "disabled"
  }
  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_r2_bucket" "bucket" {
  for_each      = toset(["evidence", "maintenance"])
  account_id    = local.account_id
  name          = "${local.prefix}-${each.key}"
  storage_class = "Standard"
  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_r2_managed_domain" "private" {
  for_each    = cloudflare_r2_bucket.bucket
  account_id  = local.account_id
  bucket_name = each.value.name
  enabled     = false
}

data "cloudflare_zero_trust_access_service_tokens" "check" {
  account_id = local.account_id
  name       = "${local.prefix}-check"
}

# Each application admits only its own login: Study the owner's user account,
# Control the owner's administrator account.
resource "cloudflare_zero_trust_access_policy" "login" {
  for_each         = toset(["study", "control"])
  account_id       = local.account_id
  name             = "${local.prefix}-${each.key}-login"
  decision         = "allow"
  session_duration = "24h"
  include          = [{ email = { email = local.logins[each.key] } }]
}

resource "cloudflare_zero_trust_access_policy" "check" {
  account_id = local.account_id
  name       = "${local.prefix}-check"
  decision   = "non_identity"
  include = [{
    service_token = {
      token_id = one([for token in data.cloudflare_zero_trust_access_service_tokens.check.result : token.id if token.name == "${local.prefix}-check" && token.enabled])
    }
  }]
}

resource "cloudflare_zero_trust_access_application" "app" {
  for_each         = toset(["study", "control"])
  account_id       = local.account_id
  name             = "${local.prefix}-${each.key}"
  type             = "mcp"
  destinations     = [{ type = "public", uri = local.hostnames[each.key] }]
  allowed_idps     = [var.otp_id]
  session_duration = "24h"
  policies = [
    { id = cloudflare_zero_trust_access_policy.login[each.key].id, precedence = 1 },
    { id = cloudflare_zero_trust_access_policy.check.id, precedence = 2 }
  ]
  oauth_configuration = {
    enabled = true
    # A login stays valid for 14 days; clients refresh short-lived access tokens (Cloudflare §2.7).
    grant = {
      session_duration      = "336h"
      access_token_lifetime = "15m"
    }
    # Clients may register only the ChatGPT and Claude callbacks (Cloudflare §2.7).
    dynamic_client_registration = {
      enabled = true
      allowed_uris = [
        "https://chatgpt.com/connector_platform_oauth_redirect",
        "https://chatgpt.com/connector/oauth/*",
        "https://claude.ai/api/mcp/auth_callback",
      ]
      allow_any_on_localhost = false
      allow_any_on_loopback  = false
    }
  }
  lifecycle {
    precondition {
      condition = (
        local.hostnames.study != local.hostnames.control &&
        alltrue([for h in values(local.hostnames) : endswith(h, ".${var.config.zone_name}")])
      )
      error_message = "Provide distinct approved custom hostnames within the configured zone."
    }
  }
}

resource "github_repository_environment" "instance" {
  for_each          = local.environments
  repository        = local.repo
  environment       = "${var.instance}-${each.key}"
  can_admins_bypass = false
  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }
}

resource "github_repository_environment_deployment_policy" "main" {
  for_each       = local.environments
  repository     = local.repo
  environment    = github_repository_environment.instance[each.key].environment
  branch_pattern = "main"
}

resource "github_actions_environment_variable" "deploy" {
  for_each      = toset(nonsensitive(keys(local.deploy_variables)))
  repository    = local.repo
  environment   = github_repository_environment.instance["deploy"].environment
  variable_name = each.key
  value         = local.deploy_variables[each.key]
}

resource "github_actions_environment_variable" "prepare" {
  for_each      = toset(nonsensitive(keys(local.common_variables)))
  repository    = local.repo
  environment   = github_repository_environment.instance["prepare"].environment
  variable_name = each.key
  value         = local.common_variables[each.key]
}
