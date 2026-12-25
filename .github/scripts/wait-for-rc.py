import base64
import json
import os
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

    def child(workflow, title, actor, upstream_error):
        report(f"Waiting for [{title}](https://github.com/{repo}/actions/workflows/{workflow}.yml)")
        filters = urlencode(dict(event="workflow_dispatch", branch="main", actor=actor))
        path = f"actions/workflows/{workflow}.yml/runs?{filters}"
        while True:
            runs = api(repo, path, token, deadline)["workflow_runs"]
            for run in runs:
                if run["display_title"] == title:
                    return run["id"]
            if upstream_error:
                raise RuntimeError(upstream_error)
            time.sleep(min(15, remaining(deadline)))

    def created_pr(number):
        jobs = api(repo, f"actions/runs/{number}/jobs", token, deadline)["jobs"]
        return any(
            step["name"] == "Create or update version bump pull request" and step["conclusion"] == "success"
            for job in jobs for step in job.get("steps", [])
        )

    def track(stage, owner, number, auth, check_pr=False):
        report(f"[{stage}](https://github.com/{owner}/actions/runs/{number})")
        while True:
            run = api(owner, f"actions/runs/{number}", auth, deadline)
            if check_pr:
                pr = find_pr(repo, token, version, parent, deadline)
                if pr and created_pr(number):
                    remaining(deadline)
                    report(f"### [Desktop {version}-rc.1 PR #{pr}](https://github.com/{repo}/pull/{pr})")
                    return
            if run["status"] == "completed":
                if run["conclusion"] != "success":
                    error = f"{stage} ended with {run['conclusion']}"
                    if check_pr:
                        raise RuntimeError(error)
                    report(f"{error}. Checking whether the next run was dispatched.")
                    return error
                if check_pr:
                    raise RuntimeError(f"Version bump completed without a matching Desktop {version}-rc.1 PR")
                return
            time.sleep(min(15, remaining(deadline)))

    report(f"## Desktop {version} release preparation")
    publication_error = track(
        "Shell UI publication", "Comfy-Org/platform", os.environ["PLATFORM_RUN"], os.environ["PLATFORM_TOKEN"]
    )
    pin = child("desktop-shell-cut", f"Pin for Desktop run {parent}", "cloud-code-bot[bot]", publication_error)
    pin_error = track("Release branch", repo, pin, token)
    bump = child("version-bump", f"RC for Desktop run {parent}", "github-actions[bot]", pin_error)
    track("First RC PR", repo, bump, token, check_pr=True)


def find_pr(repo, token, version, parent, deadline):
    head = f"automation/version-bump/release-{version}/v{version}-rc.1"
    query = urlencode(dict(state="all", base=f"release/{version}", head=f"{repo.split('/')[0]}:{head}"))
    for pr in api(repo, f"pulls?{query}", token, deadline):
        if (pr["user"]["login"] != "cloud-code-bot[bot]" or
                (pr["head"]["repo"] or {}).get("full_name") != repo or
                not (pr["state"] == "open" or pr["merged_at"])):
            continue
        record = api(repo, f"contents/.github/desktop-releases/{version}.json?ref={pr['base']['sha']}", token, deadline)
        pin = json.loads(base64.b64decode(record["content"]))
        if pin["desktopRun"] == parent and pin["base"] == os.environ["GITHUB_SHA"]:
            return pr["number"]


if __name__ == "__main__":
    try:
        wait()
    except (RuntimeError, TimeoutError, subprocess.SubprocessError, ValueError, KeyError) as error:
        report(f"**Preparation failed** — {error}")
        raise SystemExit(1)
