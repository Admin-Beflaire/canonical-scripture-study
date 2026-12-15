variable "config" {
  sensitive = true
  type = object({
    owner_login            = string
    application_repository = string
    design_repository      = string
    cloudflare_account_id  = string
    zone_name              = string
    access_team_domain     = string
    study_email            = string
    control_email          = string
    control_app = object({
      id              = number
      installation_id = number
      bot_login       = string
    })
    backup = object({
      s3_endpoint   = string
      bucket        = string
      age_recipient = string
    })
    instances = map(object({
      study_hostname   = string
      control_hostname = string
    }))
  })
  validation {
    condition = (
      can(regex("^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$", var.config.application_repository)) &&
      can(regex("^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$", var.config.design_repository)) &&
      split("/", var.config.application_repository)[0] == var.config.owner_login &&
      split("/", var.config.design_repository)[0] == var.config.owner_login &&
      var.config.application_repository != var.config.design_repository &&
      can(regex("^[a-f0-9]{32}$", var.config.cloudflare_account_id))
    )
    error_message = "Provide distinct, existing repository identities and the protected account configuration."
  }
}
