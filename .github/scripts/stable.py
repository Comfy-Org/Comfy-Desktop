import http.client
import json
import os
import pathlib
import re
import subprocess
import sys

env = os.environ
version_pattern = r"\d+\.\d+\.\d+"


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def api(path):
    return json.loads(run("gh", "api", f"repos/{env['GITHUB_REPOSITORY']}/{path}"))


def prepared(version, sha):
    path = f".github/desktop-releases/{version}.json"
    if not run("git", "ls-tree", "--name-only", sha, "--", path):
        return False
    return bool(json.loads(run("git", "show", f"{sha}:{path}")).get("desktopRun"))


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


def release_pr():
    number = env.get("PR_NUMBER", "")
    if number and not re.fullmatch("[1-9][0-9]*", number):
        raise ValueError("Expected a positive PR number")
    match = re.fullmatch(f"v({version_pattern})-rc[.][1-9][0-9]*", env["GITHUB_REF_NAME"])
    sha = env["GITHUB_SHA"]
    if not match or not prepared(match[1], sha):
        return number, False

    base = f"release/{match[1]}"
    if number:
        pulls = [api(f"pulls/{number}")]
    else:
        path = f"repos/{env['GITHUB_REPOSITORY']}/commits/{sha}/pulls"
        pages = json.loads(run("gh", "api", "--paginate", "--slurp", path))
        pulls = [pr for page in pages for pr in page]
    matches = [pr["number"] for pr in pulls if pr["merged_at"] and pr["merge_commit_sha"] == sha
               and pr["base"]["ref"] == base]
    if len(matches) != 1:
        raise ValueError(f"Expected one PR merged into {base} at {sha}. Check the tag or specify pr_number.")
    return str(matches[0]), True


def route():
    tag = env["GITHUB_REF_NAME"]
    if "-rc." in tag:
        version, *_ = candidate(env["GITHUB_SHA"])
        return "propose" if prepared(version, env["GITHUB_SHA"]) else "skip"
    if not re.fullmatch(f"v{version_pattern}", tag) or not env["PR_NUMBER"].isdigit():
        return "skip"
    pr = api(f"pulls/{env['PR_NUMBER']}")
    return "distribute" if pr["head"]["ref"].startswith("automation/stable/") else "skip"


def failed_release_checks():
    failures = []
    if env.get("REAL_COMFY_RESULT") == "failure":
        failures.append("Windows Real ComfyUI")
    if env.get("LINUX_RESULT") == "failure":
        failures.append(env.get("LINUX_STAGE") or "Linux AppImage checks")
    if env.get("INSTALLERS_RESULT") == "failure":
        failures.append("macOS and Windows installer checks")
    return failures


def alert_release_failures():
    failures = failed_release_checks()
    tag = env["GITHUB_REF_NAME"]
    if not failures or not re.fullmatch(rf"v{version_pattern}(?:-rc\.\d+)?", tag):
        return
    attempt = env["GITHUB_RUN_ATTEMPT"]
    url = f"https://github.com/{env['GITHUB_REPOSITORY']}/actions/runs/{env['GITHUB_RUN_ID']}/attempts/{attempt}"
    action = "Review before promoting to Stable" if "-rc." in tag else "Check the Stable rollout"
    headline = f"Desktop `{tag}` · {', '.join(failures)} failed."
    with open(env["GITHUB_STEP_SUMMARY"], "a") as summary:
        print(f"{headline} [{action}]({url})", file=summary)
    post_release_alert(f":red_circle: {headline} <{url}|{action}>")


def post_release_alert(message):
    token = env.get("SLACK_BOT_TOKEN")
    if not token:
        raise ValueError("Cannot alert #epd-desktop without SLACK_BOT_TOKEN")
    connection = http.client.HTTPSConnection("slack.com", timeout=10)
    try:
        connection.request("POST", "/api/chat.postMessage",
                           json.dumps({"channel": env["SLACK_CHANNEL_ID"], "text": message, "unfurl_links": False}),
                           {"Authorization": f"Bearer {token}", "Content-Type": "application/json; charset=utf-8"})
        response = connection.getresponse()
        if response.status != 200:
            raise ValueError(f"Slack returned HTTP {response.status}")
        result = json.load(response)
        if result.get("error") == "not_in_channel":
            raise ValueError("Slack not_in_channel. Invite the bot behind SLACK_BOT_TOKEN to #epd-desktop.")
        if result.get("ok") is not True:
            raise ValueError("Slack rejected the Desktop release alert")
    finally:
        connection.close()


def report_rc_failure(pr):
    failures = failed_release_checks()
    if failures:
        url = f"https://github.com/{env['GITHUB_REPOSITORY']}/actions/runs/{env['GITHUB_RUN_ID']}"
        message = f"{' and '.join(failures)} failed on the RC. Review the [test results]({url}) before merging this Stable PR."
        try:
            run("gh", "pr", "comment", str(pr), "--body", message)
        except subprocess.CalledProcessError:
            warning = f"Could not comment on Stable PR {pr}. {message}"
            print(f"::warning::{warning}")
            with open(env["GITHUB_STEP_SUMMARY"], "a") as summary:
                print(warning, file=summary)


def propose():
    sha = env["GITHUB_SHA"]
    version, base, branch, package = candidate(sha)
    if not prepared(version, sha):
        print("Skipping legacy release")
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
            report_rc_failure(pr["number"])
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
    proposal = run("gh", "pr", "create", "--base", base, "--head", branch, "--title", title,
                   "--label", "Release", "--body", body)
    print(proposal)
    report_rc_failure(proposal)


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


def verify_ci(number, head, branch):
    runs = api(f"actions/workflows/ci.yml/runs?event=pull_request&head_sha={head}&per_page=1")["workflow_runs"]
    if not runs:
        raise ValueError("Missing Stable PR CI")
    latest = runs[0]
    if (latest["head_sha"] != head or latest["status"] != "completed" or latest["conclusion"] != "success"
            or latest["head_branch"] != branch or latest["head_repository"]["full_name"] != env["GITHUB_REPOSITORY"]
            or (latest["pull_requests"] and not any(pr["number"] == number for pr in latest["pull_requests"]))):
        raise ValueError("CI must pass on this Stable PR head")


def verified_version():
    number = env["PR_NUMBER"]
    if not re.fullmatch("[1-9][0-9]*", number):
        raise ValueError("Expected a Stable PR number")
    pr = api(f"pulls/{number}")
    sha = env.get("MERGE_SHA", env["GITHUB_SHA"])
    if not pr["merged"] or pr["merge_commit_sha"] != sha:
        raise ValueError("Expected the merged Stable commit")
    parent = run("git", "rev-parse", sha + "^")
    version, base, branch, package = candidate(parent)
    verify_proposal(pr, base, branch)
    verify_change(parent, sha, package)
    head = pr["head"]["sha"]
    commit = api(f"git/commits/{head}")
    if ([item["sha"] for item in commit["parents"]] != [parent]
            or commit["tree"]["sha"] != run("git", "rev-parse", sha + "^{tree}")):
        raise ValueError("The squash must match the tested Stable PR")
    verify_ci(pr["number"], head, branch)
    if api(f"git/ref/heads/{base}")["object"]["sha"] != sha:
        raise ValueError("Release branch moved")
    return version


def prepared_stable(version, sha):
    return re.fullmatch(version_pattern, version) and (prepared(version, sha) or prepared(version, sha + "^"))


def verify_tag():
    sha = env["MERGE_SHA"]
    version = json.loads(run("git", "show", f"{sha}:package.json"))["version"]
    target = env["BASE_REF"].removeprefix("release/")
    if (env["HEAD_REF"].startswith("automation/stable/") or prepared_stable(version, sha)
            or (re.fullmatch(version_pattern, version) and prepared_stable(target, sha))):
        if verified_version() != version:
            raise ValueError("Unexpected Stable version")


def verify_release():
    tag = env["GITHUB_REF_NAME"]
    if prepared_stable(tag.removeprefix("v"), env["GITHUB_SHA"]):
        if env.get("SKIP_REAL_COMFY") == "true" or tag != f"v{verified_version()}":
            raise ValueError("Expected the verified Stable tag and full release checks")


def distribute():
    version = verified_version()
    tag = f"v{version}"
    if env["GITHUB_REF_NAME"] != tag or api("releases/latest")["tag_name"] != tag:
        raise ValueError("Expected GitHub Latest")
    publish(env["BUILD_ID"], version)


if __name__ == "__main__":
    if sys.argv[1] == "release-pr":
        number, prepared_rc = release_pr()
        print(f"number={number}")
        print(f"prepared_rc={str(prepared_rc).lower()}")
        sys.exit()
    if sys.argv[1] == "route":
        print(route())
        sys.exit()
    {"verify": verify_tag, "release": verify_release, "propose": propose, "distribute": distribute,
     "alert": alert_release_failures}[sys.argv[1]]()
