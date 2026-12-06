"""Build and check an external, portable milestone copy; no provider restore by copy."""

import argparse
import configparser
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import shutil
import sys
import tarfile
import tempfile

from common import ARCHIVE, descriptor, environment, load, phase, run, save
from history import capture_repo, verify_bundle

ROOT = (
    Path(__file__).resolve().parents[min(3, len(Path(__file__).resolve().parents) - 1)]
)
HERE = Path(__file__).resolve().parent


def files(directory):
    return {
        p.relative_to(directory).as_posix(): descriptor(p)
        for p in sorted(directory.rglob("*"))
        if p.is_file() and p != directory / "inventory.json"
    }


def verify(directory):
    inventory = load(directory / "inventory.json")
    if inventory["format"] != "css-recovery/1" or inventory["files"] != files(
        directory
    ):
        raise RuntimeError("Recovery kit inventory mismatch")
    for role in ("application", "design"):
        repo = directory / "repositories" / role
        verify_bundle(repo / "history.bundle", load(repo / "refs.json"))
    return inventory


def unpack(archive, destination):
    with tarfile.open(archive, "r:gz") as tar:
        # The standalone kit is data. Refuse links/devices/traversal in an archive.
        if any(not (member.isfile() or member.isdir()) for member in tar.getmembers()):
            raise RuntimeError("Unsupported archive member")
        tar.extractall(destination, filter="data")
    return verify(destination)


def external(*args):
    return run(
        [
            os.environ["RECOVERY_RCLONE"],
            "--config",
            os.environ["RECOVERY_EXTERNAL_CONFIG"],
            *args,
        ],
        env=environment(),
    )


def destination():
    # Owner configures a dedicated private destination folder outside GH/CF.
    # rclone's remote root is that folder; never accept arbitrary dispatch paths.
    config = configparser.ConfigParser(interpolation=None)
    config.read(os.environ["RECOVERY_EXTERNAL_CONFIG"])
    remote = config["external"]
    if (
        set(config.sections()) != {"external"}
        or remote.get("type") != "drive"
        or not re.fullmatch(r"[A-Za-z0-9_-]{5,200}", remote.get("root_folder_id", ""))
    ):
        raise RuntimeError("Dedicated private external Drive folder required")
    return "external:"


def checked_copy(archive, name, temp):
    remote = destination() + name
    phase("external_archive_write", archive=name)
    external("copyto", archive, remote, "--immutable")
    downloaded = temp / "downloaded.tar.gz"
    phase("external_archive_readback")
    external("copyto", remote, downloaded)
    if descriptor(downloaded) != descriptor(archive):
        raise RuntimeError("External copy digest mismatch")
    unpack(downloaded, temp / "checked")
    marker = temp / "checked-receipt.json"
    save(marker, {"archive": name, **descriptor(archive), "outcome": "verified"})
    phase("external_receipt_write")
    external("copyto", marker, remote + ".verified.json", "--immutable")
    readback = temp / "readback-receipt.json"
    phase("external_receipt_readback")
    external("copyto", remote + ".verified.json", readback)
    if descriptor(readback) != descriptor(marker):
        raise RuntimeError("External receipt verification failed")


def prune(temp):
    """Retain only the latest two checked copies, never delete unmarked data."""
    import json

    listing = json.loads(external("lsjson", destination(), "--files-only"))
    names = {item["Path"] for item in listing}
    if len(names) != len(listing):
        raise RuntimeError("Duplicate external copy identity")
    receipts = []
    for name in sorted(names):
        if not name.endswith(".verified.json") or not ARCHIVE.fullmatch(name[:-14]):
            continue
        archive = name[:-14]
        if archive not in names:
            raise RuntimeError("External recovery receipt has no archive")
        record_path = temp / "retention-receipt.json"
        record_path.unlink(missing_ok=True)
        external("copyto", destination() + name, record_path)
        record = load(record_path)
        if record["archive"] != archive or record["outcome"] != "verified":
            raise RuntimeError("Unrecognized retention receipt")
        receipts.append((archive, name))
    for archive, marker in receipts[:-2]:
        # Delete receipt first: interruption cannot misrepresent a missing archive as verified.
        phase("retention_receipt_delete", subject=archive)
        external("deletefile", destination() + marker)
        phase("retention_archive_delete", subject=archive)
        external("deletefile", destination() + archive)


def build(kit, configuration, commit):
    phase("history")
    repos = kit / "repositories"
    repos.mkdir(parents=True)
    app = os.environ["GITHUB_REPOSITORY"]
    design = os.environ["RECOVERY_DESIGN_REPOSITORY"]
    if app == design:
        raise RuntimeError("Distinct repository histories required")
    inventories = {
        "application": capture_repo(
            app, os.environ["GH_TOKEN"], repos / "application", False
        ),
        "design": capture_repo(
            design, os.environ["RECOVERY_HISTORY_TOKEN"], repos / "design", True
        ),
    }
    # Reuse the approved Cloudflare interface. Do not forward either GitHub token.
    data_env = environment(
        "CLOUDFLARE_API_TOKEN",
        "RECOVERY_RCLONE",
        "RECOVERY_R2_CONFIG",
        "RECOVERY_JOURNAL",
    )
    run(
        [
            sys.executable,
            ROOT / "infrastructure/cloudflare/recovery.py",
            "export-data",
            configuration,
            kit / "cloudflare",
        ],
        env=data_env,
    )
    shutil.copyfile(HERE / "README.md", kit / "README.md")
    for name in ("common.py", "history.py", "kit.py", "bootstrap.py"):
        shutil.copyfile(HERE / name, kit / name)
    # Non-secret bindings are projected explicitly from the private instructed inventory.
    cfg = load(configuration)
    allowed = {
        "account_id",
        "zone_id",
        "zone_name",
        "instance",
        "hostnames",
        "access_issuer",
        "database_id",
        "database_name",
        "buckets",
        "audiences",
        "deployment_service_token_id",
        "deployment_client_id",
        "job_service_token_id",
        "verified_word_cache_namespace_id",
        "aid_kv_cache_enabled",
    }
    bindings = cfg["bindings"]
    if not isinstance(bindings, dict) or set(bindings) - allowed:
        raise RuntimeError("Unrecognized bootstrap binding")
    save(kit / "bindings.json", bindings)
    save(
        kit / "inventory.json",
        {
            "format": "css-recovery/1",
            "cutoff": datetime.now(timezone.utc).isoformat(),
            "workflow_commit": commit,
            "repositories": inventories,
            "files": files(kit),
            "outcomes": {
                "saved": True,
                "restored": False,
                "deployed": False,
                "live_verified": False,
            },
            "tools": {
                "python": sys.version.split()[0],
                "git": run(["git", "--version"]).decode().strip(),
                "rclone": external("version").decode().splitlines()[0],
                "wrangler": load(ROOT / "package.json")["devDependencies"]["wrangler"],
            },
        },
    )


def copy(configuration, temp):
    commit, attempt = os.environ["GITHUB_SHA"], os.environ["ATTEMPT_ID"]
    if not re.fullmatch(r"[0-9a-f]{40}", commit) or not re.fullmatch(
        r"[0-9]+-[0-9]+", attempt
    ):
        raise RuntimeError("Trusted recovery identity required")
    destination()
    kit = temp / "kit"
    build(kit, configuration, commit)
    label = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    name = f"css-recovery-{label}-{attempt}.tar.gz"
    archive = temp / name
    phase("archive_create", archive=name)
    with tarfile.open(archive, "w:gz") as tar:
        for p in sorted(kit.iterdir()):
            tar.add(p, arcname=p.name)
    # Copy is not a restore rehearsal. The redownload is verified independently.
    checked_copy(archive, name, temp)
    prune(temp)


def restore(configuration, name, temp):
    if not ARCHIVE.fullmatch(name):
        raise RuntimeError("Invalid recovery archive identity")
    phase("external_archive_readback", archive=name)
    marker = temp / "receipt.json"
    archive = temp / name
    external("copyto", destination() + name + ".verified.json", marker)
    external("copyto", destination() + name, archive)
    if load(marker) != {"archive": name, **descriptor(archive), "outcome": "verified"}:
        raise RuntimeError("External verified receipt does not match archive")
    directory = temp / "kit"
    unpack(archive, directory)
    run(
        [
            sys.executable,
            ROOT / "infrastructure/cloudflare/recovery.py",
            "import-data",
            configuration,
            directory / "cloudflare",
        ],
        env=environment(
            "CLOUDFLARE_API_TOKEN",
            "RECOVERY_RCLONE",
            "RECOVERY_R2_CONFIG",
            "RECOVERY_RESTORE_APPROVAL",
            "RECOVERY_JOURNAL",
        ),
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=("copy", "restore"))
    parser.add_argument("configuration", type=Path)
    parser.add_argument("--archive")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(dir=os.environ.get("RUNNER_TEMP")) as directory:
        temp = Path(directory)
        if args.operation == "copy":
            copy(args.configuration, temp)
        elif os.environ.get("RECOVERY_RESTORE_APPROVAL") == "RESTORE-ISOLATED":
            restore(args.configuration, args.archive or "", temp)
        else:
            raise RuntimeError("Restore requires separate authorization")
        phase("complete")


if __name__ == "__main__":
    try:
        main()
        print(
            "Recovery operation completed; no deployment or live acceptance performed"
        )
    except Exception:
        print(
            "Recovery operation blocked or incomplete; reconcile privately",
            file=sys.stderr,
        )
        sys.exit(1)
