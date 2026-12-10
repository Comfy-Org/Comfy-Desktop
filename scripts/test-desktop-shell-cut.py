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


def shell_step(name):
    return subprocess.check_output(
        [
            "ruby",
            "-ryaml",
            "-e",
            'puts YAML.load_file(ARGV[0])["jobs"]["pin"]["steps"].find { |s| s["name"] == ARGV[1] }.fetch("run")',
            workflow,
            name,
        ],
        text=True,
    )


with tempfile.TemporaryDirectory() as tmp:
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
    version = "0.2.0"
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
                                    + "/@comfyorg/shell-ui/-/shell-ui-0.2.0.tgz",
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
                "private": True,
                "packageManager": package_manager,
                "devDependencies": {name: "0.1.9"},
            }
        )
    )
    env = dict(
        os.environ,
        BRANCH=branch,
        CUT=cut,
        VERSION=version,
        INTEGRITY=integrity,
        RUNNER_TEMP=tmp,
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

    run(verify)
    run(pin)
    first = (root / "pnpm-lock.yaml").read_bytes()
    run(pin)
    assert first == (root / "pnpm-lock.yaml").read_bytes()
    run(verify, False, BRANCH="release/9.9.1")
    run(verify, False, INTEGRITY="wrong")
    run(verify, False, CUT="a" * 40)
    run(pin, False, INTEGRITY="wrong")
    print(
        "PASS exact dependency + pnpm lock, byte-identical rerun, wrong branch, cut, tarball and lock integrity"
    )
    server.shutdown()
