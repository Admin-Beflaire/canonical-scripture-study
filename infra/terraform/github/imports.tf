# Adopt existing repositories and bootstrapped environments; never recreate them.
variable "main_policy_ids" {
  type = map(number)
}

import {
  for_each = local.repositories
  to       = github_repository.project[each.key]
  id       = each.value.name
}

import {
  for_each = local.repositories
  to       = github_actions_repository_permissions.project[each.key]
  id       = each.value.name
}

import {
  for_each = local.repositories
  to       = github_workflow_repository_permissions.project[each.key]
  id       = each.value.name
}

import {
  for_each = local.environments
  to       = github_repository_environment.protected[each.key]
  id       = "${local.repositories.application.name}:${each.key}"
}

import {
  for_each = local.environments
  to       = github_repository_environment_deployment_policy.main[each.key]
  id       = "${local.repositories.application.name}:${each.key}:${var.main_policy_ids[each.key]}"
}

import {
  for_each = toset(nonsensitive(keys(local.repository_variables)))
  to       = github_actions_variable.repository[each.key]
  id       = "${local.repositories.application.name}:${each.key}"
}
