import json
import os
import pathlib
import re
import subprocess
import sys
import time

env = os.environ
version_pattern = r"\d+\.\d+\.\d+"


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def api(path):
    return json.loads(run("gh", "api", f"repos/{env['GITHUB_REPOSITORY']}/{path}"))


def reviewers(version, parent):
    configured = env.get("QA_REVIEWERS", "").strip()
    if configured:
        return configured
    path = f".github/desktop-releases/{version}.json"
    if not run("git", "ls-tree", "--name-only", parent, "--", path):
        return ""
    record = json.loads(run("git", "show", f"{parent}:{path}"))
    if not record.get("desktopRun"):
        return ""
    return ",".join(json.loads(run("git", "show", f"{parent}:.github/desktop-qa.json")))


def approved(reviews, head, reviewers):
    allowed = {name.strip().lower() for name in reviewers.split(",") if name.strip()}
    latest = {}
    for review in reviews:
        if review["state"] in ("APPROVED", "DISMISSED", "CHANGES_REQUESTED"):
            latest[review["user"]["login"].lower()] = review
    return not any(r["state"] == "CHANGES_REQUESTED" for r in latest.values()) and any(
        login in allowed and r["state"] == "APPROVED" and r["commit_id"] == head
        for login, r in latest.items()
    )


def builds():
    for count in (100, 200, 400, 800, 1600):
        output = run("todesktop", "builds", "--count", str(count), "--format=json", "--exit")
        items = json.loads(output[output.index("["):output.rindex("]") + 1])
        if len(items) < count:
            return items
    raise ValueError("ToDesktop build history may be incomplete. Check release history manually.")


def publish(build_id, version):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]+", build_id) or build_id == "latest":
        raise ValueError("Expected a specific build ID")
    items = builds()
    target = next((b for b in items if b["id"] == build_id), None)
    if not target or target["appVersion"] != version or target["status"] != "succeeded":
        raise ValueError("Stable build missing or mismatched")
    if target.get("releasedAt"):
        return
    for item in items:
        if item.get("releasedAt"):
            previous, separator, _ = item["appVersion"].partition("-")
            if previous == version and separator:
                continue
            if tuple(map(int, previous.split("."))) >= tuple(map(int, version.split("."))):
                raise ValueError("Already released this version or newer")
    run("todesktop", "release", build_id, "--force")
    if not any(b["id"] == build_id and b.get("releasedAt") for b in builds()):
        raise ValueError("ToDesktop publication unconfirmed. Check app permissions and release history.")


def candidate(sha):
    package = json.loads(run("git", "show", f"{sha}:package.json"))
    rc = package["version"]
    match = re.fullmatch(f"({version_pattern})-rc[.][1-9][0-9]*", rc)
    if not match or run("git", "rev-parse", f"refs/tags/v{rc}^{{commit}}") != sha:
        raise ValueError("Expected a tagged RC")
    version = match[1]
    package["version"] = version
    return version, f"release/{version}", f"automation/stable/v{rc}", json.dumps(package, indent=2, ensure_ascii=False)


def route():
    tag = env["GITHUB_REF_NAME"]
    if "-rc." in tag:
        version, *_ = candidate(env["GITHUB_SHA"])
        return "propose" if reviewers(version, env["GITHUB_SHA"]) else "skip"
    if not re.fullmatch(f"v{version_pattern}", tag) or not env["PR_NUMBER"].isdigit():
        return "skip"
    pr = api(f"pulls/{env['PR_NUMBER']}")
    return "distribute" if pr["head"]["ref"].startswith("automation/stable/") else "skip"


def propose():
    sha = env["GITHUB_SHA"]
    version, base, branch, package = candidate(sha)
    if not reviewers(version, sha):
        print("No packaged QA policy for this release")
        return
    if env["GITHUB_REF_NAME"] != branch.split("/")[-1]:
        raise ValueError("Expected matching RC tag")
    number = env["PR_NUMBER"]
    if not number.isdigit() or api(f"pulls/{number}")["merge_commit_sha"] != sha:
        raise ValueError("Expected the PR for this candidate")
    if api(f"git/ref/heads/{base}")["object"]["sha"] != sha:
        raise ValueError("Release branch moved")
    refs = api(f"git/matching-refs/heads/{branch}")
    head = next((ref["object"]["sha"] for ref in refs if ref["ref"] == f"refs/heads/{branch}"), None)
    title = f"chore: bump version to {version}"
    if head:
        verify_change(sha, head, package)
        owner = env["GITHUB_REPOSITORY"].split("/")[0]
        pulls = api(f"pulls?state=all&head={owner}:{branch}&base={base}")
        if pulls:
            pr = pulls[0]
            if len(pulls) != 1 or pr["state"] != "open" or pr["head"]["sha"] != head:
                raise ValueError("Inspect the previous Stable PR before retrying")
            verify_proposal(pr, base, branch)
            print(f"Stable PR #{pr['number']} already exists")
            return
    else:
        pathlib.Path("package.json").write_text(package + "\n")
        run("git", "-c", "user.name=cloud-code-bot[bot]", "-c", "user.email=cloud-code-bot[bot]@users.noreply.github.com",
            "commit", "-m", title, "--", "package.json")
        run("git", "push", f"--force-with-lease=refs/heads/{branch}:", "origin", f"HEAD:refs/heads/{branch}")
    rc = branch.split("/")[-1]
    url = f"https://github.com/{env['GITHUB_REPOSITORY']}/pull/{number}"
    body = f"## Comfy Desktop {version}\n\n[Download Desktop](https://comfy.org/download)\n\n[Packaged candidate and test downloads for {rc}]({url})"
    print(run("gh", "pr", "create", "--base", base, "--head", branch, "--title", title,
              "--label", "Release", "--body", body))


def verify_proposal(pr, base, branch):
    labels = {label["name"].lower() for label in pr["labels"]}
    if (pr["user"]["login"] != "cloud-code-bot[bot]" or pr["head"]["repo"]["full_name"] != env["GITHUB_REPOSITORY"]
            or pr["head"]["ref"] != branch or pr["base"]["ref"] != base or pr["draft"]
            or "release" not in labels or "skip-real-comfy" in labels):
        raise ValueError("Unexpected promotion PR")


def verify_change(parent, commit, package):
    if (run("git", "show", "-s", "--format=%P", commit) != parent
            or run("git", "diff", "--name-only", parent, commit) != "package.json"
            or run("git", "show", f"{commit}:package.json") != package):
        raise ValueError("Only the RC suffix may change")


def validate(pr, parent, commit):
    version, base, branch, package = candidate(parent)
    head = pr["head"]["sha"]
    verify_proposal(pr, base, branch)
    verify_change(parent, commit, package)
    reviews = api(f"pulls/{pr['number']}/reviews?per_page=100")
    if len(reviews) >= 100 or not approved(reviews, head, reviewers(version, parent)):
        raise ValueError("Current QA approval required")
    return version


def merge():
    number = env["PR_NUMBER"]
    if not re.fullmatch("[1-9][0-9]*", number):
        raise ValueError("Expected a Stable PR number")
    reviewed = None
    for _ in range(80):
        pr = api(f"pulls/{number}")
        if pr["state"] != "open":
            return
        branch = env["RELEASE_BRANCH"]
        if pr["base"]["ref"] != branch:
            raise ValueError("Stable PR was retargeted")
        head = pr["head"]["sha"]
        if reviewed is None:
            reviewed = head
        if head != reviewed:
            raise ValueError("Reviewed head changed")
        validate(pr, pr["base"]["sha"], head)
        runs = api(f"actions/workflows/ci.yml/runs?event=pull_request&head_sha={head}&per_page=1")["workflow_runs"]
        if runs and runs[0]["status"] == "completed":
            if runs[0]["conclusion"] != "success":
                raise ValueError("Stable CI failed")
            if pr["mergeable_state"] == "clean":
                if api(f"git/ref/heads/{branch}")["object"]["sha"] != pr["base"]["sha"]:
                    raise ValueError("Release branch moved")
                run("gh", "pr", "merge", number, "--squash", "--match-head-commit", head)
                return
        time.sleep(30)
    raise TimeoutError("Check CI and required reviews")


def verified_version():
    if not env["PR_NUMBER"].isdigit():
        raise ValueError("Expected a PR number")
    pr = api(f"pulls/{env['PR_NUMBER']}")
    sha = env.get("MERGE_SHA", env["GITHUB_SHA"])
    if not pr["merged"] or pr["merge_commit_sha"] != sha:
        raise ValueError("Expected the merged Stable commit")
    parent = run("git", "rev-parse", sha + "^")
    return validate(pr, parent, sha)


def distribute():
    version = verified_version()
    tag = f"v{version}"
    if env["GITHUB_REF_NAME"] != tag or api("releases/latest")["tag_name"] != tag:
        raise ValueError("Expected GitHub Latest")
    publish(env["BUILD_ID"], version)


if __name__ == "__main__":
    if sys.argv[1] == "route":
        print(route())
        sys.exit()
    {"verify": verified_version, "propose": propose, "merge": merge, "distribute": distribute}[sys.argv[1]]()
