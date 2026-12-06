"""Export both Git histories, exact refs and readable review/decision records."""

import base64
import json
import re
import tempfile
from urllib.request import Request, build_opener, HTTPRedirectHandler

from common import environment, run, save


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise RuntimeError("Unexpected recovery API redirect")


def api(repo, token, endpoint):
    request = Request(
        "https://api.github.com/repos/" + repo + endpoint,
        headers={
            "Authorization": "Bearer " + token,
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "css-recovery",
        },
    )
    with build_opener(NoRedirect()).open(request, timeout=60) as result:
        return json.load(result)


def pages(repo, token, endpoint):
    page = 1
    records = []
    while True:
        batch = api(
            repo,
            token,
            endpoint + ("&" if "?" in endpoint else "?") + f"per_page=100&page={page}",
        )
        if not isinstance(batch, list):
            raise RuntimeError("Invalid history page")
        records.extend(batch)
        if len(batch) < 100:
            return records
        page += 1


def refs(directory):
    output = run(
        ["git", "-C", directory, "for-each-ref", "--format=%(objectname) %(refname)"]
    )
    return dict(line.split(" ", 1)[::-1] for line in output.decode().splitlines())


def verify_bundle(path, expected):
    """Actually clone the independent bundle and check its ref map and object graph."""
    with tempfile.TemporaryDirectory() as tmp:
        run(["git", "clone", "--mirror", path, tmp])
        run(["git", "-C", tmp, "fsck", "--full", "--no-reflogs"])
        if refs(tmp) != expected:
            raise RuntimeError("Restorable refs differ from captured history")


REVIEW_HEADER = re.compile(
    r"^\*{0,2}(?:ChatGPT|Claude)\s*(?:—|–|-)\s*(?:Final\s+)?(?:Re-review|Review)\b",
    re.IGNORECASE,
)
REVIEW_SHA = re.compile(r"`([0-9a-f]{7,40})`|\b([0-9a-f]{40})\b")


def comment_heads(comments, owner, pr_heads):
    """Keep the latest named review head for each PR; retain all comment text."""
    latest = {}
    for comment in sorted(comments, key=lambda item: item["id"]):
        number = comment["issue_url"].rsplit("/", 1)[-1]
        if number not in pr_heads or (comment.get("user") or {}).get("login") != owner:
            continue
        header = comment["body"].split("\n", 1)[0]
        if REVIEW_HEADER.match(header):
            matches = REVIEW_SHA.findall(header)
            if matches:
                short, full = matches[-1]
                latest[number] = short or full
    return latest


def retain_commit(directory, sha, ref, git_env):
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise RuntimeError("Invalid review commit")
    try:
        run(
            ["git", "-C", directory, "cat-file", "-e", sha + "^{commit}"],
            record_failure=False,
        )
    except RuntimeError:
        run(
            ["git", "-C", directory, "fetch", "--no-tags", "origin", sha],
            env=git_env,
        )
    run(["git", "-C", directory, "update-ref", ref, sha])


def retain_comment_heads(repo, token, directory, comments, owner, pr_heads, git_env):
    for number, prefix in comment_heads(comments, owner, pr_heads).items():
        # The final PR head is already retained, so no duplicate ref is needed.
        sha = prefix
        if len(prefix) != 40:
            sha = api(repo, token, "/commits/" + prefix)["sha"]
            if not sha.startswith(prefix):
                raise RuntimeError("Review commit prefix mismatch")
        if sha != pr_heads[number]:
            retain_commit(directory, sha, f"refs/recovery/comment/{number}", git_env)


def capture_repo(repo, token, destination, private):
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        raise RuntimeError("Invalid repository identity")
    metadata = api(repo, token, "")
    if metadata["private"] is not private:
        raise RuntimeError("Repository visibility boundary mismatch")
    destination.mkdir()
    # Store readable issue/PR records (including closed items), review bodies and comments.
    issues = pages(repo, token, "/issues?state=all")
    pulls = pages(repo, token, "/pulls?state=all")
    save(destination / "issues.json", issues)
    save(destination / "pulls.json", pulls)
    comments = pages(repo, token, "/issues/comments")
    save(destination / "issue-comments.json", comments)
    save(destination / "review-comments.json", pages(repo, token, "/pulls/comments"))
    reviews = {
        str(p["number"]): pages(repo, token, f"/pulls/{p['number']}/reviews")
        for p in pulls
    }
    save(destination / "reviews.json", reviews)
    auth = base64.b64encode(("x-access-token:" + token).encode()).decode()
    git_env = {
        **environment(),
        "GIT_CONFIG_COUNT": "2",
        "GIT_CONFIG_KEY_0": "http.https://github.com/.extraheader",
        "GIT_CONFIG_VALUE_0": "Authorization: Basic " + auth,
        "GIT_CONFIG_KEY_1": "http.followRedirects",
        "GIT_CONFIG_VALUE_1": "false",
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_CONFIG_NOSYSTEM": "1",
    }
    with tempfile.TemporaryDirectory() as tmp:
        run(
            ["git", "clone", "--mirror", "https://github.com/" + repo + ".git", tmp],
            env=git_env,
        )
        # PR heads can be required reviewed commits that are no longer branch tips.
        for pull in pulls:
            sha = pull["head"]["sha"]
            if not re.fullmatch("[0-9a-f]{40}", sha):
                raise RuntimeError("Invalid recorded review head")
            number = int(pull["number"])
            run(
                [
                    "git",
                    "-C",
                    tmp,
                    "fetch",
                    "--no-tags",
                    "origin",
                    f"+refs/pull/{number}/head:refs/recovery/pull/{number}",
                ],
                env=git_env,
            )
            run(["git", "-C", tmp, "cat-file", "-e", sha + "^{commit}"])
            run(
                [
                    "git",
                    "-C",
                    tmp,
                    "update-ref",
                    f"refs/recovery/reviewed/{number}",
                    sha,
                ]
            )
            for review in reviews[str(number)]:
                reviewed = review.get("commit_id")
                if reviewed is not None:
                    retain_commit(
                        tmp, reviewed, f"refs/recovery/review/{review['id']}", git_env
                    )
        retain_comment_heads(
            repo,
            token,
            tmp,
            comments,
            metadata["owner"]["login"],
            {str(pull["number"]): pull["head"]["sha"] for pull in pulls},
            git_env,
        )
        expected = refs(tmp)
        if "refs/heads/main" not in expected:
            raise RuntimeError("Main history missing")
        bundle = destination / "history.bundle"
        run(["git", "-C", tmp, "bundle", "create", bundle, "--all"])
        run(["git", "-C", tmp, "bundle", "verify", bundle])
    verify_bundle(bundle, expected)
    save(destination / "refs.json", expected)
    return {
        "repository": repo,
        "main": expected["refs/heads/main"],
        "ref_count": len(expected),
    }
