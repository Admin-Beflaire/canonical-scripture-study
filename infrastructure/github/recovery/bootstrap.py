"""Standalone verification and repository bootstrap; needs only Python and Git."""

import argparse
from pathlib import Path
import sys

from common import load, run
from kit import verify


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("kit", type=Path)
    parser.add_argument("--restore-repositories", type=Path)
    args = parser.parse_args()
    verify(args.kit)
    if args.restore_repositories:
        destination = args.restore_repositories
        destination.mkdir(parents=True, exist_ok=False)
        for role in ("application", "design"):
            source = args.kit / "repositories" / role
            run(
                [
                    "git",
                    "clone",
                    "--mirror",
                    source / "history.bundle",
                    destination / (role + ".git"),
                ]
            )
        # The records stay in the private kit; never push private history to the public app.
        load(args.kit / "inventory.json")
    print("Local recovery kit integrity checked; no provider operations performed")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("Local recovery verification failed", file=sys.stderr)
        sys.exit(1)
