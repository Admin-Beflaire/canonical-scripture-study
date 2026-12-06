"""Generate private Terraform inputs from protected one-time settings and Cloudflare inventory.

No account-specific file is committed; resource and service-token IDs are
resolved on each authorized plan/apply. Provider responses are never logged.
"""

import json
import os
from pathlib import Path
import re
import sys
import urllib.request
from urllib.parse import urlencode


class InputError(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        raise InputError("Provider redirect not allowed")


def env(name):
    value = os.environ.get(name, "").strip()
    if not value:
        raise InputError("Missing protected setting")
    return value


def api_result(path, params=None):
    url = "https://api.cloudflare.com/client/v4/" + path
    if params:
        url += "?" + urlencode(params)
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": "Bearer " + env("CLOUDFLARE_API_TOKEN"),
            "Accept": "application/json",
            "User-Agent": "css-terraform-inputs",
        },
    )
    try:
        with urllib.request.build_opener(NoRedirect()).open(
            req, timeout=30
        ) as response:
            data = json.load(response)
        if data.get("success") is not True:
            raise InputError("Invalid Cloudflare inventory")
        return data
    except (OSError, ValueError, KeyError):
        raise InputError("Cloudflare inventory unavailable") from None


def api(path, params=None):
    data = api_result(path, params)
    records = data.get("result")
    if not isinstance(records, list):
        raise InputError("Invalid Cloudflare inventory")
    info = data.get("result_info")
    # Both supported Cloudflare inventory endpoints report result_info;
    # without it, a single page does not prove an identity is unique.
    if not isinstance(info, dict) or not all(
        isinstance(info.get(key), int) for key in ("page", "total_pages", "total_count")
    ):
        raise InputError("Cloudflare inventory pagination is unknown")
    if (
        info["page"] != 1
        or info["total_pages"] != 1
        or info["total_count"] != len(records)
    ):
        raise InputError("Cloudflare inventory has additional pages")
    return records


def build(zones, tokens):
    account = env("PLATFORM_CF_ACCOUNT_ID")
    zone = env("PLATFORM_CF_ZONE_NAME")
    if not re.fullmatch("[a-f0-9]{32}", account) or not re.fullmatch(
        r"(?:[a-z0-9-]+\.)+[a-z]{2,63}", zone
    ):
        raise InputError("Invalid account or zone")
    matched = [
        z
        for z in zones
        if z.get("name") == zone and z.get("account", {}).get("id") == account
    ]
    if len(matched) != 1 or not re.fullmatch("[a-f0-9]{32}", matched[0].get("id", "")):
        raise InputError("Zone identity not unique")
    slot = os.environ.get("INSTANCE_SLOT", "legacy")
    if slot not in ("legacy", "candidate"):
        raise InputError("Invalid instance slot")
    ids = {}
    for kind, name in (
        ("job", "CSS Internal Jobs"),
        ("deployment", "CSS Deployment Check"),
    ):
        if slot == "candidate":
            token_id = env("PLATFORM_CF_" + kind.upper() + "_TOKEN_ID")
            found = [
                t
                for t in tokens
                if t.get("id") == token_id
                and t.get("name") not in ("CSS Internal Jobs", "CSS Deployment Check")
            ]
        else:
            found = [t for t in tokens if t.get("name") == name]
        if len(found) != 1 or not re.fullmatch(
            r"[a-f0-9-]{36}", found[0].get("id", "")
        ):
            raise InputError("Access service-token identity not unique")
        ids[kind] = found[0]["id"]
    issuer = env("PLATFORM_CF_ACCESS_ISSUER")
    owner = env("PLATFORM_CF_OWNER_EMAIL")
    study_owner = env("PLATFORM_CF_STUDY_OWNER_EMAIL")
    if (
        not re.fullmatch(r"https://[a-z0-9-]+\.cloudflareaccess\.com", issuer)
        or not re.fullmatch(r"[^@ ]+@[^@ ]+\.[^@ ]+", owner)
        or not re.fullmatch(r"[^@ ]+@[^@ ]+\.[^@ ]+", study_owner)
    ):
        raise InputError("Invalid Access identity")
    callbacks = [
        s.strip()
        for s in env("PLATFORM_CF_OAUTH_REDIRECT_URIS").split(";")
        if s.strip()
    ]
    if not callbacks or any(
        not re.fullmatch(r"https://[^/ *]+/[^ ]*", s) for s in callbacks
    ):
        raise InputError("Verified HTTPS callback URIs required")
    instance = os.environ.get("PLATFORM_CF_INSTANCE", "").strip() or "main"
    if not re.fullmatch(r"[a-z0-9]([a-z0-9-]{0,23}[a-z0-9])?", instance):
        raise InputError("Invalid instance")
    if slot == "candidate" and instance == "main":
        raise InputError("Candidate must not use the legacy resource suffix")
    if slot == "legacy" and instance != "main":
        raise InputError("Legacy slot must use its existing main suffix")
    if ids["job"] == ids["deployment"]:
        raise InputError("Separate service identities required")
    suffix = "" if slot == "legacy" else "-" + instance
    result = {
        "account_id": account,
        "zone_id": matched[0]["id"],
        "zone_name": zone,
        "access_issuer": issuer,
        "instance": instance,
        "owner_email": owner,
        "study_owner_email": study_owner,
        "hostnames": {
            "study": "study" + suffix + "." + zone,
            "control": "control" + suffix + "." + zone,
        },
        "oauth_redirect_uris": callbacks,
        "job_service_token_id": ids["job"],
        "deployment_service_token_id": ids["deployment"],
    }
    if slot == "candidate":
        result.update(candidate_options(instance))
    return result


def candidate_options(instance):
    enabled = os.environ.get("PLATFORM_CF_AID_KV_CACHE_ENABLED", "") or "true"
    if enabled not in ("true", "false"):
        raise InputError("Invalid aid KV plan setting")
    result = {"aid_kv_cache_enabled": enabled == "true"}
    trial_id = os.environ.get("PLATFORM_CF_ADOPT_TRIAL_DATABASE_ID", "")
    if trial_id:
        if instance != "direct" or not re.fullmatch(r"[a-f0-9-]{36}", trial_id):
            raise InputError("Trial adoption requires the direct instance")
        result["adopt_trial_database_id"] = trial_id
    return result


def verify_trial(config):
    trial_id = config.get("adopt_trial_database_id")
    if not trial_id:
        return
    record = api_result(
        "accounts/" + config["account_id"] + "/d1/database/" + trial_id
    ).get("result")
    if (
        not isinstance(record, dict)
        or record.get("uuid") != trial_id
        or record.get("name") != "css-data-direct"
    ):
        raise InputError("Trial database identity mismatch")


def main(path):
    account = env("PLATFORM_CF_ACCOUNT_ID")
    zones = api("zones", {"name": env("PLATFORM_CF_ZONE_NAME"), "per_page": 50})
    tokens = api("accounts/" + account + "/access/service_tokens", {"per_page": 100})
    config = build(zones, tokens)
    verify_trial(config)
    target = Path(path)
    target.write_text(json.dumps(config), encoding="utf8")
    target.chmod(0o600)


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except (InputError, IndexError, KeyError, TypeError, ValueError, OSError):
        print("Protected Cloudflare configuration unavailable", file=sys.stderr)
        sys.exit(1)
