import hashlib
import json
import os
import re
import subprocess
import time

env = os.environ
release = r"release/(\d+\.\d+\.\d+)"


def digest(body):
    return hashlib.sha256(body.replace("\r\n", "\n").strip().encode()).hexdigest()


def ready(pr):
    base, head, version = env["BASE"], env["HEAD"], env["VERSION"]
    if (pr["author"]["login"] != "app/cloud-code-bot" or pr["isCrossRepository"]
            or pr["isDraft"] or pr["state"] != "OPEN"
            or (pr["baseRefName"], pr["baseRefOid"]) != (base, env["BASE_SHA"])
            or (pr["headRefName"], pr["headRefOid"]) != (head, env["HEAD_SHA"])):
        raise ValueError("Expected the original bot PR and unchanged base and head")
    labels = {item["name"].lower() for item in pr["labels"]}
    if "skip-real-comfy" in labels:
        raise ValueError("Emergency releases require manual review")
    files = {"package.json"}
    if env["NOTES"]:
        match = re.fullmatch(release, base)
        if (not match or not re.fullmatch(re.escape(match[1]) + r"-rc\.[1-9]\d*", version)
                or head != f"automation/version-bump/{base.replace('/', '-')}/v{version}"
                or "release" not in labels or digest(pr["body"]) != env["NOTES"]):
            raise ValueError("Unexpected RC target, release label or public notes")
    else:
        files.add("pnpm-lock.yaml")
        if "release" in labels or not re.fullmatch(r"\d+\.\d+\.\d+", version):
            raise ValueError("Invalid dependency pin")
        if base == "main":
            match = re.fullmatch("bot/prepare/" + release, head)
            if not match or not version.endswith(".0"):
                raise ValueError("Expected a prepared minor release")
            files.add(f".github/desktop-releases/{match[1]}.json")
        elif not re.fullmatch(release, base) or head != f"bot/shell-ui/{base}" or version.endswith(".0"):
            raise ValueError("Expected a release patch")
    if {item["path"] for item in pr["files"]} != files:
        raise ValueError("The PR includes unexpected files")
    if any(review["state"] == "CHANGES_REQUESTED" for review in pr["latestReviews"]):
        return False
    if base == "main" and pr["reviewDecision"] != "APPROVED":
        return False
    return pr["mergeStateStatus"] == "CLEAN" and pr["reviewDecision"] in ("", None, "APPROVED")


def gh(*args):
    return json.loads(subprocess.check_output(["gh", *args]))


def merge():
    repo, number, sha = env["GITHUB_REPOSITORY"], env["PR"], env["HEAD_SHA"]
    fields = "author,baseRefName,baseRefOid,headRefName,headRefOid,isCrossRepository,isDraft,state,mergeStateStatus,reviewDecision,latestReviews,labels,body,files"
    endpoint = f"repos/{repo}/actions/workflows/ci.yml/runs?event=pull_request&head_sha={sha}&per_page=1"
    submitted = False
    for _ in range(80):
        runs = gh("api", endpoint)["workflow_runs"]
        if runs and runs[0]["status"] == "completed":
            if runs[0]["conclusion"] != "success":
                raise ValueError("CI did not pass on the generated commit")
            pr = gh("pr", "view", number, "--repo", repo, "--json", fields)
            can_merge = ready(pr)
            if (env["BASE"] == "main" and env.get("REVIEW_TOKEN") and not submitted
                    and pr["reviewDecision"] == "REVIEW_REQUIRED"
                    and not any(review["state"] == "CHANGES_REQUESTED" for review in pr["latestReviews"])):
                subprocess.run([
                    "gh", "api", "--method", "POST", f"repos/{repo}/pulls/{number}/reviews",
                    "-f", "event=APPROVE", "-f", f"commit_id={sha}",
                    "-f", "body=Verified the generated shell-ui pin, release record and Desktop CI.",
                ], check=True, env=dict(env, GH_TOKEN=env["REVIEW_TOKEN"]))
                submitted = True
            if can_merge:
                args = ["gh", "pr", "merge", number, "--repo", repo, "--match-head-commit", sha]
                if env["BASE"] != "main":
                    args.append("--squash")
                if env["NOTES"]:
                    publisher = subprocess.check_output([
                        "gh", "api", f"repos/{repo}/contents/.github/workflows/build-release.yml?ref={sha}",
                        "-H", "Accept: application/vnd.github.raw+json",
                    ], text=True)
                    if "Desktop-RC-Notes-v1" not in publisher:
                        raise ValueError("This release branch requires manual RC review and publication")
                    args.extend(["--subject", "chore: bump version to " + env["VERSION"],
                                 "--body", "Desktop-RC-Notes-v1\n\n" + pr["body"].strip()])
                subprocess.run(args, check=True, env=dict(env, GH_TOKEN=env["MERGE_TOKEN"]))
                return
        time.sleep(30)
    raise TimeoutError("Waiting for CI, required reviews or branch protection. Inspect the PR before retrying.")


if __name__ == "__main__":
    merge()
