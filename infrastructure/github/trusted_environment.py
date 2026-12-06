"""Fail closed on an absent/unrestricted privileged GitHub environment.

A workflow naming an environment alone is not sufficient: GitHub can create
it without protection. No provider credential is consumed by this check.
"""

import json
import os
import re
import sys
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise RuntimeError("Unexpected GitHub redirect")


def api(path):
    request = urllib.request.Request(
        "https://api.github.com" + path,
        headers={
            "Authorization": "Bearer " + os.environ["GITHUB_TOKEN"],
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        },
    )
    with urllib.request.build_opener(NoRedirect()).open(
        request, timeout=30
    ) as response:
        return json.load(response)


def verify(metadata, policies):
    branch = metadata.get("deployment_branch_policy")
    if (
        not branch
        or branch.get("custom_branch_policies") is not True
        or branch.get("protected_branches") is not False
    ):
        raise RuntimeError("Main-only custom environment policy required")
    rules = policies["branch_policies"]
    if (
        policies["total_count"] != 1
        or len(rules) != 1
        or rules[0]["name"] != "main"
        or rules[0].get("type") != "branch"
    ):
        raise RuntimeError("Only main branch may deploy to this environment")


def main():
    repo, name = os.environ["GITHUB_REPOSITORY"], os.environ["TRUSTED_ENVIRONMENT"]
    if (
        not re.fullmatch(r"[\w.-]+/[\w.-]+", repo)
        or name
        not in {
            "preparation-candidate",
            "deployment",
            "deployment-candidate",
            "provisioning",
            "provisioning-candidate",
            "recovery",
            "recovery-candidate",
            "recovery-restore",
            "recovery-restore-candidate",
        }
        or os.environ.get("GITHUB_REF") != "refs/heads/main"
    ):
        raise RuntimeError("Invalid trusted environment")
    path = f"/repos/{repo}/environments/{name}"
    verify(api(path), api(path + "/deployment-branch-policies?per_page=100"))


if __name__ == "__main__":
    try:
        main()
        print("Main-only credential environment verified")
    except Exception:
        print("Trusted environment setup missing or not verifiable", file=sys.stderr)
        sys.exit(1)
