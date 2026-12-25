import base64
import json
import os
import re
import subprocess
import time
from urllib.parse import urlencode


def remaining(deadline):
    seconds = deadline - time.monotonic()
    if seconds <= 0:
        raise TimeoutError("Timed out after 30 minutes. Check linked runs before retrying.")
    return seconds


def api(repo, path, token, deadline):
    for attempt in range(3):
        try:
            result = json.loads(subprocess.check_output(
                ["gh", "api", f"repos/{repo}/{path}"], env=dict(os.environ, GH_TOKEN=token),
                timeout=min(30, remaining(deadline))
            ))
            remaining(deadline)
            return result
        except subprocess.SubprocessError:
            seconds = remaining(deadline)
            if attempt == 2:
                raise
            time.sleep(min(5 * (attempt + 1), seconds))


def report(message):
    print(message, flush=True)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
        print(message, end="\n\n", file=summary)


def wait():
    repo = os.environ["GITHUB_REPOSITORY"]
    token = os.environ["GH_TOKEN"]
    version = os.environ["VERSION"]
    parent = os.environ["GITHUB_RUN_ID"]
    deadline = time.monotonic() + 1800

    def child(workflow, title, actor):
        report(f"Waiting for [{title}](https://github.com/{repo}/actions/workflows/{workflow}.yml)")
        filters = urlencode(dict(event="workflow_dispatch", branch="main", actor=actor))
        path = f"actions/workflows/{workflow}.yml/runs?{filters}"
        while True:
            runs = api(repo, path, token, deadline)["workflow_runs"]
            for run in runs:
                if run["display_title"] == title:
                    return run["id"]
            time.sleep(min(15, remaining(deadline)))

    def created_pr(number):
        jobs = api(repo, f"actions/runs/{number}/jobs", token, deadline)["jobs"]
        for job in jobs:
            match = re.fullmatch(r"RC PR #([1-9][0-9]*) at ([0-9a-f]{40}) \((success|failure)\)", job["name"])
            if match:
                pr = int(match[1])
                if matches_pr(repo, token, version, parent, deadline, pr, match[2]):
                    return pr, match[3]

    def track(stage, owner, number, auth, check_pr=False):
        report(f"[{stage}](https://github.com/{owner}/actions/runs/{number})")
        while True:
            run = api(owner, f"actions/runs/{number}", auth, deadline)
            if check_pr:
                created = created_pr(number)
                if created:
                    pr, result = created
                    remaining(deadline)
                    report(f"### [Desktop {version}-rc.1 PR #{pr}](https://github.com/{repo}/pull/{pr})")
                    if result == "failure":
                        raise RuntimeError("Version bump failed after creating the RC PR")
                    return
            if run["status"] == "completed":
                if run["conclusion"] != "success":
                    error = f"{stage} ended with {run['conclusion']}"
                    if check_pr:
                        raise RuntimeError(error)
                    report(f"{error}. Checking whether the next run was dispatched.")
                    return
                if check_pr:
                    raise RuntimeError(f"Version bump completed without a matching Desktop {version}-rc.1 PR")
                return
            time.sleep(min(15, remaining(deadline)))

    report(f"## Desktop {version} release preparation")
    track(
        "Shell UI publication", "Comfy-Org/platform", os.environ["PLATFORM_RUN"], os.environ["PLATFORM_TOKEN"]
    )
    pin = child("desktop-shell-cut", f"Pin for Desktop run {parent}", "cloud-code-bot[bot]")
    track("Release branch", repo, pin, token)
    bump = child("version-bump", f"RC for Desktop run {parent}", "github-actions[bot]")
    track("First RC PR", repo, bump, token, check_pr=True)


def matches_pr(repo, token, version, parent, deadline, number, head_sha):
    head = f"automation/version-bump/release-{version}/v{version}-rc.1"
    pr = api(repo, f"pulls/{number}", token, deadline)
    if (pr["number"] != number or pr["head"].get("sha") != head_sha or pr["user"]["login"] != "cloud-code-bot[bot]" or
            pr["base"]["ref"] != f"release/{version}" or pr["head"]["ref"] != head or
            (pr["head"]["repo"] or {}).get("full_name") != repo or
            not (pr["state"] == "open" or pr["merged_at"])):
        return False
    record = api(repo, f"contents/.github/desktop-releases/{version}.json?ref={pr['base']['sha']}", token, deadline)
    pin = json.loads(base64.b64decode(record["content"]))
    return pin["desktopRun"] == parent and pin["base"] == os.environ["GITHUB_SHA"]


if __name__ == "__main__":
    try:
        wait()
    except (RuntimeError, TimeoutError, subprocess.SubprocessError, ValueError, KeyError) as error:
        report(f"**Preparation failed** — {error}")
        raise SystemExit(1)
