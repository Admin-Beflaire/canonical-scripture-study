locals {
  repositories = {
    application = {
      name       = nonsensitive(split("/", var.config.application_repository)[1])
      visibility = "public"
    }
    design = {
      name       = nonsensitive(split("/", var.config.design_repository)[1])
      visibility = "private"
    }
  }
  environments = toset(["provision", "backup"])
  repository_variables = {
    OWNER_LOGIN           = var.config.owner_login
    CONTROL_APP_BOT_LOGIN = var.config.control_app.bot_login
  }
  backup_variables = {
    CLOUDFLARE_ACCOUNT_ID = var.config.cloudflare_account_id
    DESIGN_REPOSITORY     = var.config.design_repository
    BACKUP_S3_ENDPOINT    = var.config.backup.s3_endpoint
    BACKUP_BUCKET         = var.config.backup.bucket
    BACKUP_AGE_RECIPIENT  = var.config.backup.age_recipient
  }
}

resource "github_repository" "project" {
  for_each               = local.repositories
  name                   = each.value.name
  visibility             = each.value.visibility
  has_issues             = true
  has_wiki               = false
  has_projects           = false
  has_discussions        = false
  allow_merge_commit     = false
  allow_squash_merge     = true
  allow_rebase_merge     = false
  allow_auto_merge       = false
  delete_branch_on_merge = true
  archive_on_destroy     = true

  dynamic "security_and_analysis" {
    for_each = each.key == "application" ? [1] : []
    content {
      secret_scanning {
        status = "enabled"
      }
      secret_scanning_push_protection {
        status = "enabled"
      }
    }
  }

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [description, homepage_url, topics]
  }
}

resource "github_repository_vulnerability_alerts" "project" {
  for_each   = local.repositories
  repository = github_repository.project[each.key].name
  enabled    = true
}

resource "github_actions_repository_permissions" "project" {
  for_each             = local.repositories
  repository           = github_repository.project[each.key].name
  enabled              = true
  allowed_actions      = "selected"
  sha_pinning_required = true
  allowed_actions_config {
    github_owned_allowed = true
    verified_allowed     = false
    patterns_allowed     = each.key == "application" ? ["hashicorp/setup-terraform@b9cd54a3c349d3f38e8881555d616ced269862dd"] : []
  }
}

resource "github_workflow_repository_permissions" "project" {
  for_each                         = local.repositories
  repository                       = github_repository.project[each.key].name
  default_workflow_permissions     = "read"
  can_approve_pull_request_reviews = false
}

resource "github_repository_ruleset" "main" {
  repository  = github_repository.project["application"].name
  name        = "main"
  target      = "branch"
  enforcement = "active"
  conditions {
    ref_name {
      include = ["refs/heads/main"]
      exclude = []
    }
  }
  rules {
    deletion                = true
    non_fast_forward        = true
    required_linear_history = true
    pull_request {
      required_approving_review_count = 0
    }
    required_status_checks {
      strict_required_status_checks_policy = true
      required_check {
        context        = "checks"
        integration_id = 15368
      }
    }
  }
}

resource "github_repository_environment" "protected" {
  for_each          = local.environments
  repository        = github_repository.project["application"].name
  environment       = each.key
  can_admins_bypass = false
  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }
}

resource "github_repository_environment_deployment_policy" "main" {
  for_each       = local.environments
  repository     = github_repository.project["application"].name
  environment    = github_repository_environment.protected[each.key].environment
  branch_pattern = "main"
}

resource "github_actions_variable" "repository" {
  for_each      = toset(nonsensitive(keys(local.repository_variables)))
  repository    = github_repository.project["application"].name
  variable_name = each.key
  value         = local.repository_variables[each.key]
}

resource "github_actions_environment_variable" "backup" {
  for_each      = toset(nonsensitive(keys(local.backup_variables)))
  repository    = github_repository.project["application"].name
  environment   = github_repository_environment.protected["backup"].environment
  variable_name = each.key
  value         = local.backup_variables[each.key]
}
