import json
import os
import re
import subprocess
from pathlib import Path


def api(repo, path, token):
    return json.loads(subprocess.check_output(
        ["gh", "api", f"repos/{repo}/{path}"], env=dict(os.environ, GH_TOKEN=token)
    ))


def stable(value):
    if not re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", value):
        raise ValueError(f"Expected a stable Desktop version, got {value!r}")
    return tuple(map(int, value.split(".")))


def select_version(bump, current, latest, occupied):
    index = ("major", "minor", "patch").index(bump)
    parts = list(max(stable(current), stable(latest)))
    parts[index + 1:] = [0] * (2 - index)
    while True:
        parts[index] += 1
        version = ".".join(map(str, parts))
        if version not in occupied:
            return version
        print(f"Skipping occupied Desktop version {version}")


def main():
    repo = os.environ["GITHUB_REPOSITORY"]
    token = os.environ["GH_TOKEN"]
    current = json.loads(Path("package.json").read_text())["version"]
    latest = api(repo, "releases/latest", token)["tag_name"].removeprefix("v")
    occupied = set()
    for owner, prefix, auth in [
        (repo, "heads/release/", token),
        (repo, "tags/v", token),
        ("Comfy-Org/platform", "tags/desktop-shell/cuts/release/", os.environ["PLATFORM_TOKEN"]),
    ]:
        for entry in api(owner, "git/matching-refs/" + prefix, auth):
            version = entry["ref"].removeprefix("refs/" + prefix)
            occupied.add(version.split("-rc.", 1)[0])
    version = select_version(os.environ["BUMP"], current, latest, occupied)
    print(f"Selected Desktop {version}")
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        print(f"version={version}", file=output)


if __name__ == "__main__":
    main()
