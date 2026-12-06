"""Private GitHub release-backed Terraform state protocol for trusted Actions.

Attempt-qualified begin/state/receipt assets are append-only under client checks.
An unfinished or failed attempt blocks future runs pending independent repair.
State bytes remain in the private release, never logs; failures are reported as safe records.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from css_shared.error_record import OwnMessage, annotation, error_record

REPOSITORY = os.environ.get("PLATFORM_STATE_REPO", "")
TAG = "platform-state-v1"
DIAGNOSTICS_TAG = "deployment-diagnostics"
ROOT = "https://api.github.com"
KEYS = {"github", "cloudflare", "cloudflare-candidate"}
COMMANDS = ("restore", "begin", "finish")
SAFE_ID = re.compile(r"^[0-9]{1,20}-[0-9]{1,5}$")


class StateError(OwnMessage, Exception):
    pass


class SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Do not forward the private state token to signed asset destinations."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urlsplit(newurl).scheme != "https":
            raise StateError("Private state redirect must use HTTPS")
        redirected = super().redirect_request(req, fp, code, msg, headers, newurl)
        if (
            redirected
            and urlsplit(req.full_url).netloc.lower() != urlsplit(newurl).netloc.lower()
        ):
            redirected.remove_header("Authorization")
        return redirected


def digest(data):
    return hashlib.sha256(data).hexdigest()


def request(method, path, data=None, binary=False, upload=False):
    if not re.fullmatch(
        r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", REPOSITORY
    ) or REPOSITORY == os.environ.get("GITHUB_REPOSITORY"):
        raise StateError("Invalid private state repository boundary")
    token = os.environ["PLATFORM_STATE_TOKEN"]
    host = "https://uploads.github.com" if upload else ROOT
    headers = {
        "Authorization": "Bearer " + token,
        "Accept": "application/octet-stream"
        if binary
        else "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "css-provisioning",
    }
    if data is not None:
        headers["Content-Type"] = (
            "application/octet-stream" if upload else "application/json"
        )
    req = urllib.request.Request(host + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.build_opener(SafeRedirectHandler()).open(
            req, timeout=30
        ) as response:
            body = response.read()
            if binary:
                return body
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        # Provider response bodies may contain private values; never disclose them.
        raise StateError(
            "Private state API request failed (HTTP " + str(exc.code) + ")"
        ) from None
    except (OSError, ValueError) as exc:  # noqa: F841
        raise StateError("Private state API request failed") from None


def require_private():
    metadata = request("GET", "/repos/" + REPOSITORY)
    if (
        not isinstance(metadata, dict)
        or metadata.get("private") is not True
        or metadata.get("visibility") != "private"
    ):
        raise StateError("Protected state destination is not verified private")


def release(create=False):
    require_private()
    path = "/repos/" + REPOSITORY + "/releases/tags/" + TAG
    obj = request("GET", path)
    if obj is None and create:
        payload = json.dumps(
            {
                "tag_name": TAG,
                "name": "Operational Terraform state"
                if TAG != DIAGNOSTICS_TAG
                else "Operational workflow diagnostics",
                "draft": False,
                "prerelease": True,
            }
        ).encode()
        obj = request("POST", "/repos/" + REPOSITORY + "/releases", payload)
    return obj


def assets(rel):
    result = []
    page = 1
    while True:
        chunk = request(
            "GET",
            "/repos/"
            + REPOSITORY
            + "/releases/"
            + str(rel["id"])
            + "/assets?per_page=100&page="
            + str(page),
        )
        if chunk is None:
            raise StateError("Protected release assets unavailable")
        result.extend(chunk)
        if len(chunk) < 100:
            return result
        page += 1


def names(key, run):
    return (
        key + "--" + run + "--begin.json",
        key + "--" + run + "--state.tfstate",
        key + "--" + run + "--receipt.json",
    )


def upload(rel, name, data):
    require_private()
    # Never overwrite an asset. Concurrent runs are serialized by Actions;
    # the duplicate check also prevents stale or accidental replay.
    existing = {x["name"] for x in assets(rel)}
    if name in existing:
        raise StateError("Duplicate private state asset; reconcile before retry")
    path = (
        "/repos/" + REPOSITORY + "/releases/" + str(rel["id"]) + "/assets?name=" + name
    )
    result = request("POST", path, data, upload=True)
    if not isinstance(result, dict) or result.get("name") != name:
        raise StateError("State asset upload not confirmed")
    return result


def download(asset):
    data = request(
        "GET",
        "/repos/" + REPOSITORY + "/releases/assets/" + str(asset["id"]),
        binary=True,
    )
    if not isinstance(data, bytes):
        raise StateError("State asset unavailable")
    return data


def receipt_release():
    """Existing checked private release for both deployment and recovery receipts."""
    rel = release(create=True)
    if rel is None or len(assets(rel)) >= 1000:
        raise StateError("Private receipt release is full or unavailable")
    return rel


def retain_receipt(name, data):
    rel = receipt_release()
    saved = upload(rel, name, data)
    if download(saved) != data:
        raise StateError("Private receipt integrity failed")


def inventory(key, allow_missing=False):  # noqa: C901
    if key not in KEYS:
        raise StateError("Unknown state key")
    rel = release()
    if rel is None:
        if allow_missing:
            return None, None
        raise StateError(
            "Protected state release absent; adopt or initialize explicitly"
        )
    found = {asset["name"]: asset for asset in assets(rel)}
    prefix = key + "--"
    # Never silently reuse historical/unrecognized state in the same release.
    unknown = [
        name
        for name in found
        if name.startswith(prefix)
        and not re.fullmatch(
            re.escape(prefix)
            + r"[0-9]{1,20}-[0-9]{1,5}--(begin\.json|state\.tfstate|receipt\.json)",
            name,
        )
    ]
    if unknown:
        raise StateError("Unrecognized state assets require explicit migration")
    attempts = {}
    for name, asset in found.items():
        if not name.startswith(prefix):
            continue
        match = re.fullmatch(
            re.escape(prefix)
            + r"([0-9]{1,20}-[0-9]{1,5})--(begin\.json|state\.tfstate|receipt\.json)",
            name,
        )
        if match:
            attempts.setdefault(match[1], {})[match[2]] = asset
    # Every begin MUST have a successful terminal receipt to start any new run.
    completed = []
    uncertain = []
    for run, parts in attempts.items():
        if (
            "begin.json" not in parts
            or "receipt.json" not in parts
            or "state.tfstate" not in parts
        ):
            raise StateError("Interrupted state attempt; reconcile before another run")
        receipt = json.loads(download(parts["receipt.json"]))
        if (
            not isinstance(receipt, dict)
            or receipt.get("run") != run
            or receipt.get("key") != key
        ):
            raise StateError("State receipt identity mismatch")
        if receipt.get("outcome") == "uncertain":
            uncertain.append((run, parts, receipt))
            continue
        if receipt.get("outcome") != "success":
            raise StateError("Unknown state outcome")
        completed.append(
            (int(run.split("-")[0]), int(run.split("-")[1]), parts, receipt)
        )
    for run, parts, receipt in uncertain:
        marker = found.get("reconciled--" + key + "--" + run + ".json")
        if marker is None:
            raise StateError(
                "Failed/uncertain apply requires independent reconciliation"
            )
        record = json.loads(download(marker))
        if not isinstance(record, dict):
            raise StateError("Invalid reconciliation record")
        candidates = [
            x
            for x in completed
            if str(x[0]) + "-" + str(x[1]) == record.get("baseline_run")
        ]
        if (
            record.get("key") != key
            or record.get("failed_run") != run
            or record.get("failed_sha256") != receipt.get("sha256")
            or digest(download(parts["state.tfstate"])) != receipt.get("sha256")
            or len(candidates) != 1
            or tuple(map(int, record["baseline_run"].split("-")))
            <= tuple(map(int, run.split("-")))
            or record.get("baseline_sha256") != candidates[0][3].get("sha256")
            or digest(download(candidates[0][2]["state.tfstate"]))
            != record.get("baseline_sha256")
        ):
            raise StateError("Reconciliation evidence mismatch")
    completed.sort()
    if len(completed) + len(uncertain) != len(attempts):
        raise StateError("Inconsistent state inventory")
    return rel, (completed[-1] if completed else None)


def restore(key, output, allow_empty=False):
    rel, latest = inventory(key, allow_missing=allow_empty)
    if latest is None:
        if not allow_empty:
            raise StateError(
                "Missing verified state; explicitly approve an empty start"
            )
        # The owner must approve empty state and import existing resources first.
        return "empty"
    _, _, parts, receipt = latest
    data = download(parts["state.tfstate"])
    if digest(data) != receipt.get("sha256") or len(data) != receipt.get("bytes"):
        raise StateError("Protected state digest/size mismatch")
    path = Path(output)
    path.write_bytes(data)
    path.chmod(0o600)
    return "verified"


def begin(key, run):
    if key not in KEYS or not SAFE_ID.fullmatch(run):
        raise StateError("Invalid state identity")
    rel, latest = inventory(key, allow_missing=True)
    for other in sorted(KEYS - {key}):
        inventory(other, allow_missing=True)
    # An old workflow rerun must never overwrite the effective latest state.
    if latest is not None and tuple(map(int, run.split("-"))) <= latest[:2]:
        raise StateError("Stale run attempt; use a new workflow dispatch")
    if rel is None:
        rel = release(create=True)
    # Reserve begin, state and receipt, with a little spare room.
    if len(assets(rel)) > 996:
        raise StateError("State release capacity exhausted; migrate before apply")
    marker = json.dumps(
        {"key": key, "run": run, "stage": "begin"}, sort_keys=True
    ).encode()
    saved = upload(rel, names(key, run)[0], marker)
    if download(saved) != marker:
        raise StateError("Begin marker not verified; apply blocked")


def finish(key, run, state_path, success):
    if key not in KEYS or not SAFE_ID.fullmatch(run):
        raise StateError("Invalid state identity")
    rel = release()
    if rel is None:
        raise StateError("Protected state release absent")
    found = {x["name"]: x for x in assets(rel)}
    start, state_name, done = names(key, run)
    if start not in found or done in found or state_name in found:
        raise StateError("Invalid state-finalization attempt")
    data = Path(state_path).read_bytes()
    if not data:
        raise StateError("No state to preserve; manual reconciliation required")
    saved = upload(rel, state_name, data)
    if digest(download(saved)) != digest(data):
        raise StateError("State upload integrity failed; reconciliation required")
    record = {
        "key": key,
        "run": run,
        "sha256": digest(data),
        "bytes": len(data),
        "outcome": "success" if success else "uncertain",
    }
    receipt_data = json.dumps(record, sort_keys=True).encode()
    saved_receipt = upload(rel, done, receipt_data)
    if download(saved_receipt) != receipt_data:
        raise StateError("State receipt verification failed")
    if not success:
        raise StateError("Apply failed: state saved but reconciliation is required")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("command", choices=COMMANDS)
    p.add_argument("--key", required=True, choices=sorted(KEYS))
    p.add_argument("--run")
    p.add_argument("--path")
    p.add_argument("--allow-empty", action="store_true")
    p.add_argument("--success", action="store_true")
    a = p.parse_args()
    if a.command in ("begin", "finish") and (not a.run or not SAFE_ID.fullmatch(a.run)):
        raise StateError("Run must be the fixed GitHub run-id/attempt")
    if a.command in ("restore", "finish") and not a.path:
        raise StateError("Missing state path")
    if a.command == "restore":
        restore(a.key, a.path, a.allow_empty)
    elif a.command == "begin":
        begin(a.key, a.run)
    elif a.command == "finish":
        finish(a.key, a.run, a.path, a.success)
    print("Protected state " + a.command + " verified")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Our own messages are fixed words; anything else is reported by class only.
        command = (
            sys.argv[1] if sys.argv[1:2] and sys.argv[1] in COMMANDS else "startup"
        )
        print(
            annotation(
                error_record(
                    error,
                    tool="platform_state",
                    stage=command,
                    code="state_blocked",
                    outcome="blocked",
                )
            )
        )
        sys.exit(1)
