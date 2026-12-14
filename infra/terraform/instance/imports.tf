# The deploy environment and its main-only branch policy exist before provisioning
# because the instance's check credentials are stored there during bootstrap.
variable "deploy_main_policy_id" {
  type = number
}

import {
  to = github_repository_environment.instance["deploy"]
  id = "${local.repo}:${var.instance}-deploy"
}

import {
  to = github_repository_environment_deployment_policy.main["deploy"]
  id = "${local.repo}:${var.instance}-deploy:${var.deploy_main_policy_id}"
}
