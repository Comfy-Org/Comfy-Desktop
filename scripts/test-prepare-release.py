import base64
import json
import os
import pathlib
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import patch

workflows = pathlib.Path(__file__).resolve().parents[1] / ".github/workflows"


def step(workflow, job, name):
    return subprocess.check_output([
        "ruby", "-ryaml", "-e",
        'puts YAML.load_file(ARGV[0], aliases: true)["jobs"][ARGV[1]]["steps"].find { |s| s["name"] == ARGV[2] }.fetch("run")',
        workflows / (workflow + ".yml"), job, name,
    ], text=True)


class PrepareTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = pathlib.Path(directory.name)
        self.version = "1.4.0"
        self.execute_git("init", "-q")
        self.execute_git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                         "commit", "-qm", "base", "--allow-empty")
        self.sha = self.execute_git("rev-parse", "HEAD")
        self.record = self.root / ".github/desktop-releases/1.4.0.json"
        self.record.parent.mkdir(parents=True)
        self.record.write_text("{}")
        self.env = dict(os.environ, GITHUB_OUTPUT=str(self.root / "output"),
                        GITHUB_SHA=self.sha, PIN_SHA=self.sha, BEFORE="HEAD^", GITHUB_REPOSITORY="org/desktop",
                        TARGET_BRANCH="release/" + self.version,
                        BUMP_TYPE="patch", CHANNEL="rc", PREPARED_SHA=self.sha)

    def execute_git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root, text=True).strip()

    def execute(self, script, success=True, **env):
        result = subprocess.run(["bash", "-eo", "pipefail", "-c", script], cwd=self.root,
                                capture_output=True, text=True, env=dict(self.env, **env))
        self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
        return result.stdout + result.stderr

    def test_candidate_inputs_and_report_names(self):
        validate = step("ci", "validate", "Validate candidate inputs")
        editor = step("real-comfy", "real-comfy", "Validate candidate inputs")
        valid = dict(CANDIDATE="42", DESKTOP_SHA=self.sha, COVERAGE="full")
        for candidate, sha in (("", ""), ("", self.sha), ("1,2", self.sha), ("42", "main"), ("42", "")):
            for script in (validate, editor):
                self.execute(script, False, **dict(valid, CANDIDATE=candidate, DESKTOP_SHA=sha))
        self.execute(editor, **valid)
        for change in ({}, {"COVERAGE": "linux"}, {"DESKTOP_SHA": "0" * 40}, {"CANDIDATE": "43"}):
            self.execute(validate, **dict(valid, **change))
        reports = (self.root / "output").read_text().splitlines()
        self.assertEqual(len(set(reports)), 4)

    def test_candidate_requires_the_full_suite_unless_linux_only(self):
        gate = step("ci", "e2e-result", "Require every E2E job to pass")
        passed = dict(CALLED="true", EXPECTED="success",
                      CHECKS="success", RESULT="success", DEV_SERVER_RESULT="success", EDITOR_RESULT="success")
        self.execute(gate, **passed)
        self.execute(gate, **dict(passed, CALLED="false", CHECKS="failure"))
        for job in ("CHECKS", "RESULT", "DEV_SERVER_RESULT", "EDITOR_RESULT"):
            for result in ("failure", "cancelled", "skipped"):
                with self.subTest(job=job, result=result):
                    self.execute(gate, False, **{**passed, job: result})
        linux = dict(passed, EXPECTED="skipped", DEV_SERVER_RESULT="skipped", EDITOR_RESULT="skipped")
        self.execute(gate, **linux)
        self.execute(gate, False, **dict(linux, RESULT="skipped"))

    def test_candidate_replaces_the_installed_package_only_at_the_selected_revision(self):
        install = step("ci", "checks", "Install candidate before running Desktop")
        self.assertEqual(install, step("real-comfy", "real-comfy", "Install candidate before running Desktop"))
        verify = step("ci", "checks", "Verify Desktop revision")
        self.assertEqual(verify, step("real-comfy", "real-comfy", "Verify Desktop revision"))
        self.execute(verify, False, DESKTOP_SHA="0" * 40)
        self.execute(verify, DESKTOP_SHA=self.sha)
        installed = self.root / "node_modules/@comfyorg/shell-ui"
        installed.mkdir(parents=True)
        (installed / "package.json").write_text("{}")
        (installed / "old").touch()
        package = self.root / "package"
        package.mkdir()
        (package / "package.json").write_text('{"version":"1.0.0"}')
        runner = "D:runner"
        (self.root / runner / "candidate").mkdir(parents=True)
        self.execute(f"tar -czf - package > {runner}/candidate/shell-ui.tgz")
        self.execute(install, RUNNER_TEMP=runner)
        self.assertFalse((installed / "old").exists())
        self.assertEqual(json.loads((installed / "package.json").read_text())["version"], "1.0.0")

    def test_manual_dispatch_pins_only_the_new_branch_and_never_replaces_it(self):
        request = step("prepare-release", "prepare", "Request renderer preparation")
        dispatch = 'gh() { echo "$@" >&2; echo "$RESULT"; }\n' + request
        self.env.update(GITHUB_STEP_SUMMARY=str(self.root / "summary"), GITHUB_RUN_ID="123")
        self.assertIn("inputs[desktop_run]=123", self.execute(dispatch, RESULT="456"))
        self.assertIn("run=456", (self.root / "output").read_text())
        self.execute(dispatch, False, RESULT="null")
        self.execute('gh() { return 1; }\n' + request, False)
        verify = step("desktop-shell-cut", "pin", "Verify manual release request")
        create = step("desktop-shell-cut", "pin", "Create the pinned release branch")
        rc = step("desktop-shell-cut", "pin", "Request the first RC")
        self.env.update(BRANCH="release/1.4.0", GITHUB_ACTOR="cloud-code-bot[bot]", DESKTOP_RUN="123",
                        PREPARE="true", CUT=self.sha, VERSION="0.3.0", INTEGRITY="sha512-fixture")
        run = dict(event="workflow_dispatch", path=".github/workflows/prepare-release.yml",
                   head_branch="main", head_sha=self.sha, display_title="Prepare Desktop 1.4.0",
                   conclusion="success", actor=dict(type="User"))
        api = 'gh() { echo "$RUN"; }\n'
        self.env.update(RUN=json.dumps(run))
        self.execute(api + verify)
        jobs = 'gh() { if [[ "$2" == */jobs ]]; then echo "$JOBS"; else echo "$RUN"; fi; }\n'
        auto = json.dumps(dict(run, display_title="Prepare Desktop minor"))
        job = dict(name="Prepare Desktop 1.4.0", conclusion="success")
        self.execute(jobs + verify, RUN=auto, JOBS=json.dumps(dict(jobs=[job])))
        active = json.dumps(dict(json.loads(auto), status="in_progress", conclusion=None))
        self.execute(jobs + verify, RUN=active, JOBS=json.dumps(dict(jobs=[job])))
        for conclusion in ["failure", "timed_out"]:
            expired = json.dumps(dict(json.loads(auto), status="completed", conclusion=conclusion))
            self.execute(jobs + verify, RUN=expired, JOBS=json.dumps(dict(jobs=[job])))
            self.execute(jobs + verify, False, RUN=expired, JOBS=json.dumps(dict(jobs=[dict(job, conclusion="failure")])))
            self.execute(api + verify, False, RUN=json.dumps(dict(run, status="completed", conclusion=conclusion)))
        for invalid_run in [dict(run, status="in_progress", conclusion=None),
                            dict(json.loads(auto), conclusion="cancelled"),
                            dict(json.loads(auto), status="completed", conclusion=None)]:
            self.execute(jobs + verify, False, RUN=json.dumps(invalid_run), JOBS=json.dumps(dict(jobs=[job])))
        for invalid in [[], [job, job], [dict(job, conclusion="failure")], [dict(job, name="Prepare Desktop 1.5.0")]]:
            self.execute(jobs + verify, False, RUN=active, JOBS=json.dumps(dict(jobs=invalid)))
            self.execute(jobs + verify, False, RUN=auto, JOBS=json.dumps(dict(jobs=invalid)))
        self.execute(api + verify, False, GITHUB_ACTOR="other")
        self.execute(api + verify, False, RUN=json.dumps(dict(run, conclusion="cancelled")))
        self.execute(api + verify, False, BRANCH="release/1.5.0")
        self.execute(api + verify, False, CUT="b"*40)
        self.execute('gh() { return 1; }\n' + verify, False)
        self.execute_git("init", "--bare", "remote.git")
        self.execute_git("remote", "add", "origin", "remote.git")
        self.execute_git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                         "commit", "-qm", "later merge", "--allow-empty")
        later = self.execute_git("rev-parse", "HEAD")
        self.execute_git("push", "origin", "HEAD:refs/heads/main")
        snapshot = step("desktop-shell-cut", "pin", "Select the prepared Desktop commit")
        self.execute(snapshot)
        self.assertEqual(self.execute_git("rev-parse", "HEAD"), self.sha)
        (self.root / "package.json").write_text("{}")
        (self.root / "pnpm-lock.yaml").write_text("lock")
        create = 'gh() { true; }\n' + create
        for tag in ("v1.4.0", "v1.4.0-rc.2"):
            self.execute_git("push", "origin", "HEAD:refs/tags/" + tag)
            self.assertIn("already tagged", self.execute(create, False))
            self.assertFalse(self.execute_git("ls-remote", "origin", "refs/heads/release/1.4.0"))
            self.execute_git("push", "origin", ":refs/tags/" + tag)
        self.execute(create)
        pin = self.execute_git("rev-parse", "HEAD")
        self.assertEqual(self.execute_git("rev-parse", "HEAD^"), self.sha)
        self.assertEqual(self.execute_git("ls-remote", "origin", "refs/heads/main").split()[0], later)
        ref = "refs/heads/release/1.4.0"
        self.assertEqual(self.execute_git("ls-remote", "origin", ref).split()[0], pin)
        commands = self.execute('gh() { echo "$@"; }\n' + rc, PIN_SHA=pin).splitlines()
        self.assertIn("desktop_run=123", commands[0])
        self.assertIn("prepared_sha=" + pin, commands[0])
        self.assertEqual(commands[1], "workflow run update-shell-ui.yml --repo org/desktop --ref main -f version=0.3.0")
        warning = self.execute('gh() { test "$3" = version-bump.yml; }\n' + rc, PIN_SHA=pin)
        self.assertIn("::warning::", warning)
        self.execute('gh() { return 1; }\n' + rc, False, PIN_SHA=pin)
        self.execute_git("checkout", "--detach", self.sha)
        self.record.parent.mkdir(parents=True, exist_ok=True)
        self.record.write_text("{}")
        (self.root / "package.json").write_text("different")
        (self.root / "pnpm-lock.yaml").write_text("lock")
        self.execute(create, False)
        self.assertEqual(self.execute_git("ls-remote", "origin", ref).split()[0], pin)

    def test_creation_records_the_returned_pr_without_a_second_lookup(self):
        create = step("version-bump", "bump", "Create or update version bump pull request")
        self.execute("""gh() {
          [[ "$1 $2" == "pr create" ]] || return 1
          echo 'https://github.com/org/desktop/pull/7'
        }
        """ + create, EXISTING_PR_NUMBER="", AUTOMATED_SHA=self.sha, PR_BRANCH="rc", BODY_FILE="body",
                     NEW_VERSION="1.4.0-rc.1", GITHUB_SERVER_URL="https://github.com")
        self.assertIn("pull_request_number=7", (self.root / "output").read_text().splitlines())

    def test_manual_edit_retains_the_existing_pr_number(self):
        edit = step("version-bump", "bump", "Create or update version bump pull request")
        self.execute("""gh() { [[ "$1 $2 $3" == "pr edit 9" ]]; }
        """ + edit, EXISTING_PR_NUMBER="9", AUTOMATED_SHA="", BODY_FILE="body",
                     NEW_VERSION="1.4.0", GITHUB_SERVER_URL="https://github.com")
        self.assertIn("pull_request_url=https://github.com/org/desktop/pull/9",
                      (self.root / "output").read_text().splitlines())

    def test_wait_for_first_rc(self):
        monitor = runpy.run_path(str(workflows.parent / "scripts/wait-for-rc.py"))
        summary = self.root / "summary"
        self.env.update(GITHUB_RUN_ID="123", VERSION=self.version, PLATFORM_RUN="456",
                        GH_TOKEN="desktop", PLATFORM_TOKEN="platform", GITHUB_STEP_SUMMARY=str(summary))
        self.enterContext(patch.dict(os.environ, self.env))
        self.enterContext(patch("time.sleep"))
        success = dict(status="completed", conclusion="success")
        running = dict(status="in_progress", conclusion=None)
        pin = dict(workflow_runs=[dict(id=1, display_title="Pin for Desktop run 124"),
                                  dict(id=2, display_title="Pin for Desktop run 123")])
        bump = dict(workflow_runs=[dict(id=3, display_title="RC for Desktop run 123")])
        pr = dict(number=7, base=dict(sha=self.sha, ref="release/1.4.0"),
                  head=dict(sha=self.sha, ref="automation/version-bump/release-1.4.0/v1.4.0-rc.1", repo=dict(full_name="org/desktop")),
                  user=dict(login="cloud-code-bot[bot]"), state="open", merged_at=None)

        def record(parent):
            data = json.dumps(dict(base=self.sha, desktopRun=parent)).encode()
            return dict(content=base64.b64encode(data).decode())

        def check(responses):
            summary.write_text("")
            replies = iter(responses)

            def api(command, env, timeout):
                path = command[-1]
                self.assertEqual(env["GH_TOKEN"], "platform" if "Comfy-Org/platform" in path else "desktop")
                self.assertFalse(path.endswith("runs/1"))
                if "/pulls/" in path:
                    self.assertEqual(path, "repos/org/desktop/pulls/7")
                response = next(replies)
                if callable(response):
                    response = response()
                if isinstance(response, Exception):
                    raise response
                return json.dumps(response)

            with patch("subprocess.check_output", side_effect=api):
                monitor["wait"]()
            self.assertIn("org/desktop/pull/7", summary.read_text())

        label = subprocess.check_output([
            "ruby", "-ryaml", "-e", 'puts YAML.load_file(ARGV[0], aliases: true)["jobs"]["report-rc"].fetch("name")',
            workflows / "version-bump.yml",
        ], text=True).strip().replace("${{ needs.bump.outputs.number }}", "7")
        label = label.replace("${{ needs.bump.outputs.head_sha }}", self.sha)
        created = dict(jobs=[dict(name=label.replace("${{ needs.bump.result }}", "success"))])
        interrupted = dict(jobs=[dict(name=label.replace("${{ needs.bump.result }}", "failure"))])
        with self.assertRaisesRegex(RuntimeError, "failed after creating"):
            check([success, pin, success, bump, running, interrupted, pr, record("123")])
        self.assertIn("org/desktop/pull/7", summary.read_text())
        with self.assertRaisesRegex(RuntimeError, "without a matching"):
            check([success, pin, success, bump, success, created, dict(pr, head=dict(pr["head"], sha="a" * 40)), record("123")])
        pending = dict(jobs=[])
        chain = [running, success, dict(workflow_runs=[]), pin, success, bump]
        with self.assertRaisesRegex(RuntimeError, "without a matching"):
            check(chain + [success, created, dict(pr, number=8)])
        check([subprocess.CalledProcessError(1, "gh")] + chain + [running, pending, running, created, pr, record("123")])
        with self.assertRaisesRegex(RuntimeError, "without a matching"):
            check(chain + [success, created, pr, record("124")])
        check(chain + [success, created, dict(pr, state="closed", merged_at="now"), record("123")])
        failed = dict(status="completed", conclusion="failure")
        missing = dict(workflow_runs=[])
        check([failed, missing, pin, failed, missing, bump, running, created, pr, record("123")])
        for prefix in [[failed], [success, pin, failed]]:
            with patch("time.monotonic", return_value=0) as clock, patch("time.sleep") as sleep:
                def advance_poll(seconds):
                    clock.return_value += seconds

                sleep.side_effect = advance_poll
                with self.assertRaises(TimeoutError):
                    check(prefix + [missing] * 120)
                self.assertEqual(clock.return_value, 1800)
                self.assertIn("ended with failure", summary.read_text())
        invalid = [dict(pr, state="closed"), dict(pr, head=dict(pr["head"], repo=None)),
                   dict(pr, user=dict(login="other")), dict(pr, base=dict(ref="main")), dict(pr, head=dict(ref="other"))]
        for responses in [chain + [failed, pending],
                          chain + [failed, created, pr, record("124")],
                          *(chain + [failed, created, item] for item in invalid)]:
            with self.assertRaisesRegex(RuntimeError, "failure"):
                check(responses)
            self.assertIn("actions/runs/", summary.read_text())
        with patch("time.monotonic", return_value=0) as clock:
            def finish_late():
                clock.return_value = 1800
                return record("123")

            with self.assertRaises(TimeoutError):
                check([success, pin, success, bump, success, created, pr, finish_late])
            self.assertNotIn("pull/7", summary.read_text())

        for outcome in [running, subprocess.CalledProcessError(1, "gh")]:
            with patch("time.monotonic", return_value=0) as clock, patch("time.sleep") as sleep:
                def advance(seconds):
                    clock.return_value += seconds

                def near_deadline():
                    advance(1799)
                    return outcome

                sleep.side_effect = advance
                with self.assertRaises(TimeoutError):
                    check([near_deadline])
                sleep.assert_called_once_with(1)
        with patch("time.monotonic", side_effect=[0, 1799, 1800]), patch(
            "subprocess.check_output", return_value=json.dumps(success)
        ) as request, self.assertRaises(TimeoutError):
            monitor["wait"]()
        self.assertEqual(request.call_args.kwargs["timeout"], 1)
        with patch("time.monotonic", side_effect=[0, 1800]), self.assertRaisesRegex(TimeoutError, "30 minutes"):
            check([running])
        with patch("subprocess.check_output", side_effect=subprocess.CalledProcessError(1, "gh")):
            with self.assertRaises(subprocess.CalledProcessError):
                monitor["wait"]()

    def test_select_first_free_version(self):
        select = runpy.run_path(str(workflows.parent / "scripts/next-desktop-version.py"))["select_version"]
        for bump, expected in [("patch", "1.3.4"), ("minor", "1.4.0"), ("major", "2.0.0")]:
            self.assertEqual(select(bump, "1.3.3", "1.2.9", set()), expected)
        occupied = {"1.3.4", "1.3.5", "1.3.7", "1.4.0", "2.0.0"}
        for bump, expected in [("patch", "1.3.6"), ("minor", "1.5.0"), ("major", "3.0.0")]:
            self.assertEqual(select(bump, "1.2.5", "1.3.3", occupied), expected)
        self.assertEqual(select("patch", "1.3.10", "1.3.9", set()), "1.3.11")
        for bad in ["1.2.6-rc.1", "v1.2.3", "1.4", "01.4.0"]:
            with self.assertRaises(ValueError):
                select("minor", bad, "1.2.3", set())

    def test_select_uses_live_refs_and_stops_on_api_errors(self):
        script = step("prepare-release", "select", "Select release target")
        (self.root / ".github/scripts").symlink_to(workflows.parent / "scripts")
        (self.root / "package.json").write_text('{"version":"1.2.5"}')
        api = """
        gh() {
          case "$2" in
            */releases/latest) echo '{"tag_name":"v1.3.3"}' ;;
            */heads/release/) echo '[{"ref":"refs/heads/release/1.3.4"}]' ;;
            */tags/v) echo '[{"ref":"refs/tags/v1.3.5-rc.2"},{"ref":"refs/tags/v1.3.6"}]' ;;
            */tags/desktop-shell/cuts/release/)
              test "$GH_TOKEN" = platform || return 1
              echo '[{"ref":"refs/tags/desktop-shell/cuts/release/1.3.7"}]' ;;
            *) return 1 ;;
          esac
        }
        gh "$@"
        """
        stub = self.root / "gh"
        stub.write_text("#!/bin/bash\n" + api)
        stub.chmod(0o755)
        self.env["PATH"] = str(self.root) + os.pathsep + self.env["PATH"]
        self.env.update(BUMP="patch", GH_TOKEN="desktop", PLATFORM_TOKEN="platform")
        self.execute(script)
        self.assertEqual((self.root / "output").read_text().strip(), "version=1.3.8")
        self.execute(script, False, PLATFORM_TOKEN="invalid")

    def test_blank_input_selects_highest_release_pin_and_fails_on_missing_access(self):
        discover = step("update-shell-ui", "bump", "Resolve the requested or highest release branch pin")
        api = """
        gh() {
          case "$2" in
            */heads/release/) printf '%s\\n' a b c ;;
            *ref=a) echo 0.10.1 ;;
            *ref=b) echo 0.9.9 ;;
            *ref=c) test "$GH_TOKEN" = read || return 1 ;;
            *) return 1 ;;
          esac
        }
        """
        self.env["REQUESTED_VERSION"] = ""
        self.execute(api + discover, GH_TOKEN="read")
        self.assertEqual((self.root / "output").read_text().strip(), "version=0.10.1")
        self.execute(api + discover, False, GH_TOKEN="denied")
        self.execute('gh() { exit 1; }\n' + discover, REQUESTED_VERSION="0.8.1")
        self.assertEqual((self.root / "output").read_text().splitlines()[-1], "version=0.8.1")
        self.execute(api + discover, False, REQUESTED_VERSION="0.7.0\nextra=pin")
        (self.root / "output").unlink()
        self.execute('gh() { :; }\n' + discover)
        self.assertEqual((self.root / "output").read_text().strip(), "version=")

    def test_pending_main_updates_skip_duplicates_and_ignore_forks(self):
        check = step("update-shell-ui", "bump", "Wait for open shell-ui updates and release preparations")
        for branch, repo, count in [("bot/update-shell-ui", 1, 1), ("bot/prepare/release/1.4.0", 1, 1),
                                    ("bot/update-shell-ui", 2, 0), ("feature", 1, 0)]:
            pr = dict(head=dict(ref=branch, repo=dict(id=repo)), base=dict(repo=dict(id=1)))
            self.execute('gh() { echo "$PULLS"; }\n' + check, PULLS=json.dumps([[pr]]))
            self.assertEqual((self.root / "output").read_text().splitlines()[-1], f"count={count}")
        self.execute('gh() { return 1; }\n' + check, False)

    def test_explicit_pin_checks_tarball_and_never_downgrades(self):
        script = workflows.parent / "scripts/shell-ui-public.mjs"
        (self.root / "package.json").write_text('{"devDependencies":{"@comfyorg/shell-ui":"0.6.0"}}')
        (self.root / "registry.mjs").write_text("""
            import {createHash} from 'node:crypto'
            const bytes = 'fixture'
            const tarball = 'https://registry.npmjs.org/@comfyorg/shell-ui/-/shell-ui-0.6.1.tgz'
            const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64')
            globalThis.fetch = async url => {
              if (url === tarball) return new Response(process.env.BYTES)
              if (url.endsWith('/0.6.1'))
                return Response.json({name:'@comfyorg/shell-ui',version:'0.6.1',dist:{tarball,integrity}})
              throw Error(url)
            }
        """)
        run = f'node --import ./registry.mjs "{script}" next "$VERSION"'
        self.assertEqual(self.execute(run, VERSION="0.6.1", BYTES="fixture").strip(), "0.6.1 --save-dev")
        self.execute(run, False, VERSION="", BYTES="fixture")
        for version in ["0.6.0", "0.5.9"]:
            self.assertEqual(self.execute(run, VERSION=version), "")
        for version in ["0.6.1", "0.7.0-rc.1", "latest", "0.7.0\nextra=pin"]:
            self.execute(run, False, VERSION=version, BYTES="corrupt")

    def test_open_bump_blocks_legacy_main_pin(self):
        workflow, job = "desktop-shell-cut", "pin"
        guard = step(workflow, job, "Check for a pending shell-ui update")
        api = """
        gh() {
          [[ "$2" == "repos/org/desktop/pulls?state=open&base=main&head=org:bot/update-shell-ui" ]] || exit 2
          echo "$PULLS"
        }
        """
        self.execute(api + guard, PULLS="[]")
        blocked = self.execute(api + guard, False, PULLS='[{"html_url":"https://example.org/pull/42"}]')
        self.assertIn("https://example.org/pull/42", blocked)
        self.execute("gh() { return 1; }\n" + guard, False)

    def test_record_maintenance_skips_branch_creation(self):
        verify = step("prepare-release", "cut", "Verify merged release pin")
        for content in ["{}", '{"updated":true}', None]:
            if content is None:
                self.record.unlink()
            else:
                self.record.write_text(content)
            self.execute_git("add", "-A")
            self.execute_git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                             "commit", "-qm", "record")
            if content != "{}":
                self.execute(verify)
                self.assertFalse((self.root / "output").exists())

    def test_branch_retry_refuses_other_commits_and_never_overwrites(self):
        cut = step("prepare-release", "cut", "Create branch and request first RC")
        api = """
        gh() {
          echo "$@" >> calls
          if [[ "$2" == --method ]]; then return "$CREATE"; fi
          if [[ "$1" == api ]]; then echo "$REFS"; fi
        }
        """
        self.env.update(BRANCH="release/1.4.0", GITHUB_SHA="d" * 40, REFS="[]", CREATE="0")
        calls = self.root / "calls"
        self.execute(api + cut)
        self.assertIn("ref=refs/heads/release/1.4.0 -f sha=" + self.sha, calls.read_text())
        self.assertIn("prepared_sha=" + self.sha + " -f channel=rc", calls.read_text())
        calls.write_text("")
        self.execute(api + cut, False, CREATE="1")
        self.assertNotIn("workflow run", calls.read_text())
        for commit in ("b" * 40, self.sha):
            calls.write_text("")
            refs = [{"ref":"refs/heads/release/1.4.0", "object":{"sha":commit}}]
            self.execute(api + cut, commit == self.sha, REFS=json.dumps(refs))
            self.assertNotIn("POST", calls.read_text())
            self.assertEqual("workflow run" in calls.read_text(), commit == self.sha)

    def test_hotfix_requests_rc_only_for_a_matching_release_candidate(self):
        request = step("prepare-release", "hotfix", "Request next RC")
        api = """
        gh() {
          if [[ "$1" == api ]]; then
            [[ "$2" == "repos/org/desktop/contents/package.json?ref=$MERGE_SHA" ]] || exit 2
            echo "$MANIFEST"
          else
            echo "$@" >> calls
          fi
        }
        """
        calls = self.root / "calls"
        for version, pin in [("1.4.0", "0.2.1"), ("1.3.0-rc.1", "0.2.1"),
                             ("1.4.0-rc.1", "0.2.0"), ("1.4.0-rc.1", "0.2.1")]:
            manifest = json.dumps({"version": version, "devDependencies": {"@comfyorg/shell-ui": pin}})
            self.execute(api + request, MERGE_SHA=self.sha, MANIFEST=manifest)
        self.assertEqual(calls.read_text().splitlines(), [
            "workflow run version-bump.yml --repo org/desktop --ref main "
            f"-f target_branch=release/1.4.0 -f hotfix_sha={self.sha} -f channel=rc",
            "workflow run update-shell-ui.yml --repo org/desktop --ref main -f version=0.2.1"
        ])

    def test_hotfix_bump_requires_current_merge_and_next_patch(self):
        bump = step("version-bump", "bump", "Bump package.json version")
        manifest = self.root / "package.json"
        self.env.update(PREPARED_SHA="")
        for version in ["0.2.0", "0.2.2", "0.2.3"]:
            manifest.write_text(json.dumps({"version": "1.4.0-rc.1", "dependencies": {"@comfyorg/shell-ui": version}}))
            self.execute_git("add", "package.json")
            self.execute_git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                             "commit", "-qm", version)
            self.env.update(HOTFIX_SHA=self.execute_git("rev-parse", "HEAD"))
            if version == "0.2.2":
                self.execute(bump, False)
        self.execute(bump, False, HOTFIX_SHA=self.sha)
        self.execute(bump, False, CHANNEL="stable")
        self.execute(bump, False, TARGET_BRANCH="release/1.5.0")
        self.execute(bump, False, PREPARED_SHA=self.sha)
        self.execute_git("tag", "v1.4.0")
        self.execute(bump, False)
        self.execute_git("tag", "-d", "v1.4.0")
        self.execute_git("tag", "v1.4.0-rc.2")
        self.execute(bump, False)
        self.execute_git("tag", "-d", "v1.4.0-rc.2")
        self.execute(bump)
        self.assertEqual(json.loads(manifest.read_text())["version"], "1.4.0-rc.2")

    def test_queued_pin_requires_the_compatibility_or_reviewed_parent(self):
        check = step("ci", "bridge-types-version", "Verify queued Desktop release bases")
        self.execute_git("config", "user.name", "Test")
        self.execute_git("config", "user.email", "test@example.invalid")
        self.env.update(BASE_SHA=self.sha)
        self.execute_git("commit", "--allow-empty", "-qm", "intervening change")
        parent = self.execute_git("rev-parse", "HEAD")
        self.execute(check)
        self.record.write_text(json.dumps({"base": self.sha}))
        self.execute_git("add", ".")
        self.execute_git("commit", "-qm", "pin")
        self.execute(check, False)
        for record in [{"base": parent}, {"base": self.sha, "reviewed_base": parent}]:
            self.record.write_text(json.dumps(record))
            self.execute_git("commit", "--amend", "-qam", "pin")
            self.execute_git("commit", "--allow-empty", "-qm", "later change")
            self.execute(check)
            self.execute_git("checkout", "--detach", "HEAD^")

    def test_rc_publishes_squash_snapshot_even_after_pr_edits(self):
        publish = step("build-release", "release", "Create GitHub Release (gh CLI)")
        script = """
        gh() {
          case "$1 $2" in
            "release view") return 1 ;;
            "api "*) echo "$MESSAGE" ;;
            "pr view") echo "Edited later" ;;
            "release create") cat "${@: -1}" > published ;;
            *) exit 2 ;;
          esac
        }
        """ + publish
        self.env.update(PR_NUMBER="42", GITHUB_REF_NAME="v1.4.0-rc.2", GITHUB_SHA=self.sha)
        self.execute(script, MESSAGE="title\n\nDesktop-RC-Notes-v1\n\nVerified text")
        self.assertEqual((self.root / "published").read_text().strip(), "Verified text")
        self.execute(script, False, MESSAGE="title\n\nDesktop-RC-Notes-v1")
        self.execute(script, MESSAGE="manual")
        self.assertEqual((self.root / "published").read_text().strip(), "Edited later")
        self.execute(script, GITHUB_REF_NAME="v1.4.0", MESSAGE="manual")
        self.assertEqual((self.root / "published").read_text().strip(), "Edited later")

    def test_replaying_rc_tag_does_not_dispatch_another_build(self):
        tag = 'gh() { test "$*" = "auth setup-git"; }\n' + step(
            "release-from-pr-label", "tag", "Create and push tag for merged commit")
        dispatch = step("release-from-pr-label", "tag", "Trigger build-release workflow")
        self.execute_git("init", "--bare", "remote.git")
        self.execute_git("remote", "add", "origin", "remote.git")
        self.env.update(TAG="v1.4.0-rc.2", MERGE_SHA=self.sha, PR_NUMBER="123", SKIP_REAL_COMFY="false")
        output = self.root / "output"
        for _ in range(2):
            output.write_text("")
            self.execute(tag)
            self.execute("gh() { echo \"$@\" >> calls; }\n" + dispatch,
                         EXISTING_RC=str("existing_rc=true" in output.read_text()).lower())
        self.assertEqual(len((self.root / "calls").read_text().splitlines()), 1)
        self.execute(tag, False, MERGE_SHA="a"*40)

    def test_pin_creation_never_replaces_an_existing_bot_branch(self):
        opened = step("desktop-shell-cut", "pin", "Open a new pin PR")
        self.execute_git("init", "--bare", "remote.git")
        self.execute_git("remote", "add", "origin", "remote.git")
        self.execute_git("push", "origin", "HEAD:refs/heads/main")
        self.env.update(TARGET="main", PREPARE="true", CUT=self.sha, VERSION="0.2.0",
                        BRANCH="release/1.4.0", HEAD_BRANCH="bot/prepare/release/1.4.0", INTEGRITY="sha512-fixture")
        script = """
        gh() {
          if [[ "$1" == auth ]]; then return 0; fi
          [[ "$1 $2" == "pr create" ]] || exit 2
          echo "https://example.org/org/desktop/pull/123"
        }
        """ + opened
        for name in ("package.json", "pnpm-lock.yaml"):
            (self.root / name).write_text("{}")
        self.execute(script)
        self.assertIn("number=123", (self.root / "output").read_text())
        self.execute_git("checkout", "--detach", self.sha)
        self.record.parent.mkdir(exist_ok=True, parents=True)
        self.record.write_text("{}")
        (self.root / "package.json").write_text('{"other":true}')
        (self.root / "pnpm-lock.yaml").write_text("{}")
        failure = self.execute(script, False)
        self.assertIn("bot/prepare/release/1.4.0 already exists", failure)
        self.assertIn("closed without merging", failure)
        self.assertEqual((self.root / "output").read_text().count("number=123"), 1)

    def test_only_manual_rc_runs_suggest_the_automerge_label(self):
        results = step("version-bump", "bump", "Print results")
        self.env.update(PR_URL="https://example.org/pull/123", NEW_VERSION="1.4.0-rc.2")
        self.assertNotIn("automerge", self.execute(results, AUTOMATED_SHA=self.sha))
        self.assertIn("automerge", self.execute(results, AUTOMATED_SHA=""))

    def test_rc_public_body_is_deterministic_and_excludes_internal_notes(self):
        body = step("version-bump", "bump", "Build pull request body")
        (self.root / "package.json").write_text('{"devDependencies":{"@comfyorg/shell-ui":"0.2.1"}}')
        self.execute(body, AUTOMATED_SHA=self.sha, NEW_VERSION="1.4.0-rc.2", RUNNER_TEMP=str(self.root))
        notes = (self.root / "version-bump-pr-body.md").read_text()
        self.assertIn("Comfy Desktop 1.4.0-rc.2", notes)
        self.assertIn("shell-ui 0.2.1", notes)
        self.assertNotIn("Polish", notes)
        self.assertNotIn(self.sha, notes)
        self.execute(body, False, AUTOMATED_SHA=self.sha, NEW_VERSION="1.4.0", RUNNER_TEMP=str(self.root))

    def prepare_version_branch(self):
        push = step("version-bump", "bump", "Commit and push version bump branch")
        self.execute_git("config", "user.name", "Test")
        self.execute_git("config", "user.email", "test@example.invalid")
        self.execute_git("init", "--bare", "remote.git")
        self.execute_git("remote", "add", "origin", "remote.git")
        self.execute_git("push", "origin", "HEAD:refs/heads/release/1.4.0")
        branch = "automation/version-bump/release-1.4.0/v1.4.0-rc.2"
        self.env.update(PREPARED_SHA="", PR_BRANCH=branch, NEW_VERSION="1.4.0-rc.2", HOTFIX_SHA=self.sha)
        manifest = self.root / "package.json"
        manifest.write_text("{}")
        self.execute_git("add", "package.json")
        self.execute_git("commit", "-qm", "manifest")
        return push, branch, manifest

    def test_manual_bump_reports_the_pushed_commit(self):
        push, branch, manifest = self.prepare_version_branch()
        manifest.write_text('{"version":"1.4.0-rc.2"}')
        (self.root / "output").touch()
        self.execute(push, HOTFIX_SHA="")
        pushed = self.execute_git("ls-remote", "origin", branch).split()[0]
        self.assertEqual((self.root / "output").read_text().strip(), f"head_sha={pushed}")

    def test_hotfix_preserves_existing_version_branch(self):
        push, branch, manifest = self.prepare_version_branch()
        self.env.update(HOTFIX_SHA=self.execute_git("rev-parse", "HEAD"))
        manifest.write_text('{"version":"1.4.0-rc.2"}')
        self.execute(push, False)
        self.execute_git("push", "origin", self.env["HOTFIX_SHA"] + ":refs/heads/release/1.4.0")
        self.execute_git("checkout", "--detach", self.env["HOTFIX_SHA"])
        manifest.write_text('{"version":"1.4.0-rc.2"}')
        self.execute(push)
        original = self.execute_git("ls-remote", "origin", branch)
        self.assertTrue(original)
        self.execute_git("checkout", "--detach", self.env["HOTFIX_SHA"])
        manifest.write_text('{"version":"1.4.0-rc.2","reviewed":true}')
        self.execute(push, False)
        self.assertEqual(self.execute_git("ls-remote", "origin", branch), original)

    def test_bump_from_stale_main(self):
        bump = step("version-bump", "bump", "Bump package.json version")
        manifest = self.root / "package.json"
        manifest.write_text('{"version":"1.2.5"}')
        self.execute(bump, False, PREPARED_SHA="f" * 40)
        self.execute(bump, False, CHANNEL="stable")
        self.execute(bump)
        self.assertEqual(json.loads(manifest.read_text())["version"], "1.4.0-rc.1")
        self.execute(bump, PREPARED_SHA="")
        self.assertEqual(json.loads(manifest.read_text())["version"], "1.4.0-rc.2")
        self.execute(bump, PREPARED_SHA="", CHANNEL="stable")
        self.assertEqual(json.loads(manifest.read_text())["version"], "1.4.0")
        self.execute(bump, False)
        self.execute(bump, False, TARGET_BRANCH="main")


if __name__ == "__main__":
    unittest.main()
