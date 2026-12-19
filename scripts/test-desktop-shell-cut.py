import base64
import hashlib
import io
import json
import os
import pathlib
import subprocess
import tarfile
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import unquote

repository = pathlib.Path(__file__).resolve().parents[1]
workflow = repository / ".github/workflows/desktop-shell-cut.yml"
package_manager = json.loads((repository / "package.json").read_text())[
    "packageManager"
]


def shell_step(name, job="pin", path=workflow):
    return subprocess.check_output(
        [
            "ruby",
            "-ryaml",
            "-e",
            'puts YAML.load_file(ARGV[0])["jobs"][ARGV[2]]["steps"].find { |s| s["name"] == ARGV[1] }.fetch("run")',
            path,
            name,
            job,
        ],
        text=True,
    )


def exercise(tmp, version):
    root = pathlib.Path(tmp)
    os.chdir(root)
    subprocess.run(["git", "init", "-q"], check=True)
    subprocess.run(
        [
            "git",
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@localhost",
            "commit",
            "-qm",
            "cut",
            "--allow-empty",
        ],
        check=True,
    )
    cut = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    branch = "release/9.9.0"
    name = "@comfyorg/shell-ui"
    manifest = dict(
        name=name, version=version, desktopRelease=dict(branch=branch, cut=cut)
    )
    packed = io.BytesIO()
    with tarfile.open(fileobj=packed, mode="w:gz") as archive:
        data = json.dumps(manifest).encode()
        entry = tarfile.TarInfo("package/package.json")
        entry.size = len(data)
        archive.addfile(entry, io.BytesIO(data))
    blob = packed.getvalue()
    integrity = "sha512-" + base64.b64encode(hashlib.sha512(blob).digest()).decode()

    class Registry(BaseHTTPRequestHandler):
        def do_GET(self):
            if unquote(self.path).lower() == "/@comfyorg/shell-ui":
                body = json.dumps(
                    {
                        "name": name,
                        "versions": {
                            version: {
                                **manifest,
                                "dist": {
                                    "tarball": url
                                    + f"/@comfyorg/shell-ui/-/shell-ui-{version}.tgz",
                                    "integrity": integrity,
                                },
                            }
                        },
                        "dist-tags": {"latest": version},
                    }
                ).encode()
            elif self.path.endswith(".tgz"):
                body = blob
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Registry)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = "http://127.0.0.1:" + str(server.server_port)
    (root / "package.json").write_text(
        json.dumps(
            {
                "name": "desktop-fixture",
                "version": "9.9.0-rc.1",
                "private": True,
                "packageManager": package_manager,
                "devDependencies": {name: "0.1.9"},
            }
        )
    )
    (root / "pnpm-workspace.yaml").write_text("packages: [packages/*]\n")
    env = dict(
        os.environ,
        BRANCH=branch,
        CUT=cut,
        VERSION=version,
        INTEGRITY=integrity,
        RUNNER_TEMP=tmp,
        GITHUB_OUTPUT=str(root / "outputs"),
        PREPARE="false",
    )
    verify = shell_step("Verify release lineage and public artifact").replace(
        "https://registry.npmjs.org", url
    )
    pin = shell_step("Pin the release dependency and verify the lockfile").replace(
        "https://registry.npmjs.org", url
    )

    def run(step, expected=True, **changes):
        result = subprocess.run(
            ["bash", "-euo", "pipefail", "-c", step],
            env=dict(env, **changes),
            capture_output=True,
            text=True,
        )
        if (result.returncode == 0) != expected:
            raise AssertionError(result.stderr + result.stdout)

    validate = shell_step("Validate release coordinates")
    run(validate)
    run(validate, False, VERSION="0.2.01")
    run(validate, False, VERSION="0.2.1-beta")
    run(verify)
    if version == "0.2.1":
        run(pin, False)
        package = root / "package.json"
        package.write_text(package.read_text().replace("0.1.9", "0.2.0"))
        run(pin, False, VERSION="0.2.2")
        candidate = package.read_text()
        for invalid in ("9.9.0", "9.9.1-rc.1", "9.9.0-rc.0"):
            package.write_text(candidate.replace("9.9.0-rc.1", invalid))
            run(pin, False)
            assert not (root / "pnpm-lock.yaml").exists()
        package.write_text(candidate)
    run(pin)
    outputs = root / "outputs"
    assert outputs.read_text().strip() == "changed=true"
    outputs.write_text("")
    first = (root / "pnpm-lock.yaml").read_bytes()
    run(pin)
    assert not outputs.read_text()
    assert first == (root / "pnpm-lock.yaml").read_bytes()
    if version == "0.2.1":
        run(pin, False, VERSION="0.2.0")
    run(pin, False, VERSION="0.1.0")
    record = root / ".github/desktop-releases/9.9.0.json"
    assert not record.exists()
    if version == "0.2.1":
        run(validate, False, PREPARE="true")
    else:
        run(validate, PREPARE="true")
        run(verify, PREPARE="true")
        run(pin, PREPARE="true")
        assert outputs.read_text().strip() == "changed=true"
        assert json.loads(record.read_text()) == dict(base=cut, shell=version, integrity=integrity)
        run(verify, False, PREPARE="true")
        subprocess.run(["git", "add", "."], check=True)
        subprocess.run(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@localhost",
                        "commit", "-qm", "pin"], check=True)
        check = shell_step("Verify merged release pin", "cut", repository / ".github/workflows/prepare-release.yml")
        output = root / "cut-outputs"
        pin_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
        subprocess.run(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@localhost",
                        "commit", "--allow-empty", "-qm", "unrelated"], check=True)
        run(check, BEFORE=cut, GITHUB_OUTPUT=str(output))
        assert output.read_text().splitlines() == ["sha=" + pin_sha, "branch=" + branch]
        assert subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() == pin_sha
        original = record.read_text()
        for changes in [dict(integrity="wrong"), dict(shell="0.3.0"), dict(base="a" * 40)]:
            record.write_text(json.dumps(dict(json.loads(original), **changes)))
            run(check, False, BEFORE=cut, GITHUB_OUTPUT=str(output))
        record.write_text(original)
    run(verify, False, BRANCH="release/9.9.1")
    run(verify, False, INTEGRITY="wrong")
    run(verify, False, CUT="a" * 40)
    run(pin, False, INTEGRITY="wrong")
    print(
        f"PASS {version} exact dependency + pnpm lock, byte-identical rerun, wrong branch, cut, tarball and lock integrity"
    )
    server.shutdown()
    os.chdir(repository)


for target in ("0.2.0", "0.2.1"):
    with tempfile.TemporaryDirectory() as directory:
        exercise(directory, target)
