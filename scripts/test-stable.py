import importlib.util
import json
import pathlib
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("stable", pathlib.Path(__file__).resolve().parents[1] / ".github/scripts/stable.py")
stable = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stable)


class ReleaseAlert(unittest.TestCase):
    def setUp(self):
        root = pathlib.Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.summary = root / "summary"
        self.enterContext(patch.dict(stable.env, clear=True, GITHUB_REPOSITORY="org/desktop",
                                     GITHUB_RUN_ID="123", GITHUB_RUN_ATTEMPT="2", GITHUB_REF_NAME="v1.4.0-rc.1",
                                     GITHUB_STEP_SUMMARY=str(self.summary), SLACK_CHANNEL_ID="desktop",
                                     SLACK_BOT_TOKEN="test-token", INSTALLERS_RESULT="failure"))
        self.https = self.enterContext(patch.object(stable.http.client, "HTTPSConnection"))
        self.connection = self.https.return_value
        self.response = self.connection.getresponse.return_value
        self.response.status = 200
        self.response.read.return_value = b'{"ok": true}'

    def test_rc_reports_all_failed_checks_once_and_links_to_the_attempt(self):
        stable.env.update(REAL_COMFY_RESULT="failure", LINUX_RESULT="failure", LINUX_STAGE="RC telemetry")
        stable.alert_release_failures()
        self.https.assert_called_once_with("slack.com", timeout=10)
        self.connection.request.assert_called_once()
        method, path, body, headers = self.connection.request.call_args.args
        self.assertEqual((method, path), ("POST", "/api/chat.postMessage"))
        self.assertEqual(headers["Authorization"], "Bearer test-token")
        self.assertEqual(json.loads(body), {
            "channel": "desktop", "unfurl_links": False,
            "text": ":red_circle: Desktop `v1.4.0-rc.1` · Windows Real ComfyUI, RC telemetry, "
                    "macOS and Windows installer checks failed. "
                    "<https://github.com/org/desktop/actions/runs/123/attempts/2|Review before promoting to Stable>",
        })
        self.connection.close.assert_called_once()

    def test_stable_failure_points_to_the_rollout_without_claiming_publication_was_blocked(self):
        stable.env.update(GITHUB_REF_NAME="v1.4.0", LINUX_RESULT="success", REAL_COMFY_RESULT="skipped")
        stable.alert_release_failures()
        message = json.loads(self.connection.request.call_args.args[2])["text"]
        self.assertIn("v1.4.0", message)
        self.assertIn("Check the Stable rollout", message)
        self.assertNotIn("Real ComfyUI", message)
        self.assertNotIn("Linux", message)

    def test_success_skips_and_unrelated_tags_are_quiet(self):
        for result in ["success", "skipped", "cancelled"]:
            with patch.dict(stable.env, INSTALLERS_RESULT=result):
                stable.alert_release_failures()
        for tag in ["main", "v1.4.0-beta.2", "v1.4.0-rc.1<!channel>"]:
            with patch.dict(stable.env, GITHUB_REF_NAME=tag):
                stable.alert_release_failures()
        self.https.assert_not_called()

    def test_slack_rejections_keep_the_summary_and_do_not_print_response_bodies(self):
        for status, error, expected in [(200, "not_in_channel", "Invite the bot"), (200, "invalid_auth", "rejected"),
                                        (429, "ratelimited", "HTTP 429")]:
            with self.subTest(error=error):
                self.response.status = status
                self.response.read.return_value = json.dumps({"ok": False, "error": error, "detail": "test-token"})
                with self.assertRaisesRegex(ValueError, expected) as failure:
                    stable.alert_release_failures()
                self.assertNotIn("test-token", str(failure.exception))
                self.assertNotIn("test-token", self.summary.read_text())
                self.assertIn("macOS and Windows installer checks", self.summary.read_text())

    def test_delivery_timeout_does_not_retry_or_erase_the_summary(self):
        self.connection.getresponse.side_effect = TimeoutError()
        with self.assertRaises(TimeoutError):
            stable.alert_release_failures()
        self.connection.request.assert_called_once()
        self.connection.close.assert_called_once()
        self.assertIn("runs/123/attempts/2", self.summary.read_text())

    def test_missing_token_stops_before_contacting_slack(self):
        del stable.env["SLACK_BOT_TOKEN"]
        with self.assertRaisesRegex(ValueError, "SLACK_BOT_TOKEN"):
            stable.alert_release_failures()
        self.https.assert_not_called()
        self.assertIn("installer checks", self.summary.read_text())


class Promotion(unittest.TestCase):
    def test_published_rc_precedes_stable(self):
        rc = dict(id="rc", appVersion="1.4.0-rc.2", releasedAt="yesterday")
        build = dict(id="good", appVersion="1.4.0", status="succeeded")
        with patch.object(stable, "builds", side_effect=[[rc, build], [dict(build, releasedAt="today")]]), patch.object(stable, "run") as run:
            stable.publish("good", "1.4.0")
            run.assert_called_once_with("todesktop", "release", "good", "--force")

    def test_cli_output(self):
        with patch.object(stable, "run", return_value='Loading...\n[{"id":"build42"}]\nDone'):
            self.assertEqual(stable.builds(), [dict(id="build42")])

    def test_release_requires_complete_history(self):
        target = dict(id="good", appVersion="1.4.0", status="succeeded")
        newer = dict(id="newer", appVersion="1.5.0", releasedAt="yesterday")
        builds = [target] + [dict(id=str(i)) for i in range(1599)]

        def cli(command, action, *args):
            self.assertEqual(action, "builds", "Attempted release without safe history")
            count = int(args[args.index("--count") + 1])
            return json.dumps(history[:count])

        for history, error in [
            (builds[:99] + [newer], "Already released"),
            (builds[:100] + [newer], "Already released"),
            (builds, "history may be incomplete"),
        ]:
            with self.subTest(size=len(history)), patch.object(stable, "run", side_effect=cli):
                with self.assertRaisesRegex(ValueError, error):
                    stable.publish("good", "1.4.0")

    def test_publish(self):
        build = dict(id="good", appVersion="1.4.0", status="succeeded")
        released = dict(build, releasedAt="today")
        with patch.object(stable, "builds", side_effect=[[build], [released]]), patch.object(stable, "run") as run:
            stable.publish("good", "1.4.0")
            run.assert_called_once_with("todesktop", "release", "good", "--force")
        for items in [[], [dict(build, status="failed")], [dict(build, appVersion="1.4.0-rc.1")],
                      [build, dict(released, id="other", appVersion="1.5.0")]]:
            with patch.object(stable, "builds", return_value=items), patch.object(stable, "run") as run:
                with self.assertRaises(ValueError):
                    stable.publish("good", "1.4.0")
                run.assert_not_called()
        with patch.object(stable, "builds", return_value=[released]), patch.object(stable, "run") as run:
            stable.publish("good", "1.4.0")
            run.assert_not_called()
        with patch.object(stable, "builds", return_value=[build]), patch.object(stable, "run"):
            with self.assertRaises(ValueError):
                stable.publish("good", "1.4.0")


class ReleaseFixture(unittest.TestCase):
    def setUp(self):
        import os
        import tempfile
        from contextlib import chdir
        root = pathlib.Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(chdir(root))
        self.enterContext(patch.dict(os.environ, GITHUB_REPOSITORY="org/desktop",
                                     PR_NUMBER="42", BASE_REF="release/1.4.0", BUILD_ID="build42", GITHUB_REF_NAME="v1.4.0-rc.1"))
        stable.run("git", "init", "-q")
        stable.run("git", "config", "user.name", "test")
        stable.run("git", "config", "user.email", "test@example.org")
        stable.run("git", "init", "--bare", "-q", "remote")
        stable.run("git", "remote", "add", "origin", str(root / "remote"))
        pathlib.Path("package.json").write_text('{"version":"1.4.0-rc.1","name":"desktop"}')
        record = pathlib.Path(".github/desktop-releases/1.4.0.json")
        record.parent.mkdir(parents=True)
        record.write_text('{"desktopRun":"123"}')
        stable.run("git", "add", "package.json", ".github")
        stable.run("git", "commit", "-qm", "RC")
        stable.run("git", "tag", "v1.4.0-rc.1")
        self.base = stable.run("git", "rev-parse", "HEAD")
        os.environ["GITHUB_SHA"] = self.base
        self.api = self.enterContext(patch.object(stable, "api"))
        self.api.side_effect = [{"merge_commit_sha": self.base}, {"object": {"sha": self.base}}, []]
        real = stable.run
        self.calls = []

        def fixture(*args):
            if args[0] == "gh":
                self.calls.append(args)
                return "fixture"
            return real(*args)

        self.enterContext(patch.object(stable, "run", side_effect=fixture))
        stable.propose()
        head = stable.run("git", "rev-parse", "HEAD")
        self.pr = dict(number=42, state="open", draft=False, user=dict(login="cloud-code-bot[bot]"),
                       labels=[dict(name="Release")], mergeable_state="clean",
                       base=dict(ref="release/1.4.0", sha=self.base),
                       head=dict(sha=head, ref="automation/stable/v1.4.0-rc.1", repo=dict(full_name="org/desktop")))
        stable.run("git", "commit", "--amend", "-qm", "Stable squash")
        self.sha = stable.run("git", "rev-parse", "HEAD")
        self.merged = dict(self.pr, state="closed", merged=True, merge_commit_sha=self.sha, merged_by=dict(login="writer", type="User", id=456))
        self.commit = dict(parents=[dict(sha=self.base)], tree=dict(sha=stable.run("git", "rev-parse", "HEAD^{tree}")))
        self.ci = dict(head_sha=head, head_branch=self.pr["head"]["ref"], head_repository=self.pr["head"]["repo"],
                       status="completed", conclusion="success", pull_requests=[dict(number=42)])
        self.responses = {
            "pulls/42": self.merged,
            f"git/commits/{head}": self.commit,
            f"actions/workflows/ci.yml/runs?event=pull_request&head_sha={head}&per_page=1": dict(workflow_runs=[self.ci]),
            "git/ref/heads/release/1.4.0": dict(object=dict(sha=self.sha)),
            "releases/latest": dict(tag_name="v1.4.0"),
        }
        self.api.side_effect = self.responses.__getitem__

    def test_lookup_checks_all_pages_for_the_merged_release_pr(self):
        rc = dict(number=17, merged_at="today", merge_commit_sha=self.base, base=dict(ref="release/1.4.0"))
        unrelated = [dict(rc, merged_at=None), dict(rc, merge_commit_sha="other"), dict(rc, base=dict(ref="main"))]
        lookup = ("gh", "api", "--paginate", "--slurp", f"repos/org/desktop/commits/{self.base}/pulls")
        real = stable.run
        response = unittest.mock.Mock(return_value=json.dumps([unrelated, [rc]]))

        def command(*args):
            return response() if args == lookup else real(*args)

        with patch.dict(stable.env, PR_NUMBER=""), patch.object(stable, "run", command):
            self.assertEqual(stable.release_pr(), ("17", True))
            for pages in [[unrelated], [[rc], [dict(rc, number=18)]]]:
                response.return_value = json.dumps(pages)
                with self.assertRaisesRegex(ValueError, "Expected one PR"):
                    stable.release_pr()
            response.side_effect = subprocess.CalledProcessError(1, lookup, stderr="403")
            with self.assertRaises(subprocess.CalledProcessError):
                stable.release_pr()

    def test_release_pr_override_must_match_the_tag(self):
        rc = dict(number=42, merged_at="today", merge_commit_sha=self.base, base=dict(ref="release/1.4.0"))
        self.api.side_effect = [rc, dict(rc, merged_at=None), dict(rc, merge_commit_sha="other"), dict(rc, base=dict(ref="main"))]
        self.assertEqual(stable.release_pr(), ("42", True))
        self.api.assert_called_with("pulls/42")
        for _ in range(3):
            with self.assertRaises(ValueError):
                stable.release_pr()
        with patch.dict(stable.env, PR_NUMBER="42\nnumber=7"), self.assertRaises(ValueError):
            stable.release_pr()

    def test_no_lookup_for_stable_or_legacy_tags(self):
        for tag in ["v1.4.0", "v1.5.0-rc.1", "v1.4.0-beta.1"]:
            for number in ["", "42"]:
                with patch.dict(stable.env, GITHUB_REF_NAME=tag, PR_NUMBER=number):
                    self.assertEqual(stable.release_pr(), (number, False))

    def test_prepare_opens_stable_without_a_reviewer_list(self):
        self.assertEqual(stable.route(), "propose")
        self.assertIn("https://github.com/org/desktop/pull/42", self.calls[0][-1])
        self.assertEqual(self.calls[0][:3], ("gh", "pr", "create"))
        with patch.object(stable, "prepared", return_value=False):
            self.assertEqual(stable.route(), "skip")

    def test_only_generated_stable_enters_distribution(self):
        self.api.side_effect = [dict(self.pr, head=dict(ref="release-bump")), self.pr]
        with patch.dict(stable.env, GITHUB_REF_NAME="v1.4.0"):
            self.assertEqual(stable.route(), "skip")
            self.assertEqual(stable.route(), "distribute")

    def verify(self):
        with patch.dict(stable.env, MERGE_SHA=self.sha, HEAD_REF=self.pr["head"]["ref"]):
            stable.verify_tag()

    def test_writer_merge_promotes_without_role_or_review_lookup(self):
        with patch.dict(stable.env, GITHUB_ACTOR="unrelated"):
            self.verify()
        self.assertEqual(len(self.calls), 1)
        with patch.dict(stable.env, GITHUB_SHA=self.sha, GITHUB_REF_NAME="v1.4.0"), patch.object(stable, "publish") as publish:
            stable.verify_release()
            stable.distribute()
            publish.assert_called_once_with("build42", "1.4.0")

    def test_installer_checks_select_available_builds_even_when_later_jobs_failed(self):
        workflow = pathlib.Path(__file__).resolve().parents[1] / ".github/workflows/release-installers.yml"
        step = subprocess.check_output([
            "ruby", "-ryaml", "-e",
            'puts YAML.load_file(ARGV[0])["jobs"]["resolve"]["steps"].find { |s| s["id"] == "release" }["run"]',
            workflow,
        ], text=True)

        def artifact(run_id, ref, expired=False):
            return dict(created_at=f"2026-12-{run_id}T00:00:00Z", expired=expired,
                        workflow_run=dict(id=run_id, head_branch=ref))

        artifacts = [artifact(23, "v1.4.0"), artifact(18, "v1.3.3-rc.1"),
                     artifact(24, "v1.4.1", expired=True), artifact(25, "feature")]
        gh = """
        gh() {
          case "$2" in
            */actions/artifacts*) echo "$ARTIFACTS" ;;
            */actions/runs/23) echo "$RELEASE" ;;
            *) return 1 ;;
          esac
        }
        """
        env = dict(stable.env, RUN_ID="", GH_REPO="org/desktop", GITHUB_SERVER_URL="https://github.com",
                   GITHUB_OUTPUT="outputs", GITHUB_STEP_SUMMARY="summary",
                   ARTIFACTS=json.dumps(dict(artifacts=artifacts)),
                   RELEASE=json.dumps(dict(path=".github/workflows/build-release.yml", head_branch="v1.4.0",
                                           head_sha=self.sha, conclusion="failure", event="push")))
        subprocess.run(["bash", "-ec", gh + step], env=env, check=True)
        self.assertEqual(pathlib.Path("outputs").read_text().splitlines(),
                         ["run_id=23", "tag=v1.4.0", f"sha={self.sha}"])

    def test_tag_and_dispatch_use_the_squash_while_checked_out_on_trusted_code(self):
        workflow = pathlib.Path(__file__).resolve().parents[1] / ".github/workflows/release-from-pr-label.yml"
        steps = json.loads(subprocess.check_output([
            "ruby", "-ryaml", "-rjson", "-e",
            'puts JSON.generate(YAML.load_file(ARGV[0])["jobs"]["tag"]["steps"].to_h { |s| [s["id"] || s["name"], s["run"]] })',
            workflow,
        ]))
        self.verify()
        stable.run("git", "checkout", "--quiet", "--detach", self.base)
        output = pathlib.Path("outputs")
        env = dict(stable.env, MERGE_SHA=self.sha, GITHUB_OUTPUT=str(output), TAG="v1.4.0",
                   EXISTING_RC="", SKIP_REAL_COMFY="false", PATCH='-  "version": "1.4.0-rc.1",\n+  "version": "1.4.0",')
        subprocess.run(["bash", "-ec", 'gh() { echo "$PATCH"; }\n' + steps["version"]], env=env, check=True)
        self.assertIn("tag=v1.4.0", output.read_text().splitlines())
        subprocess.run(["bash", "-ec", 'gh() { test "$*" = "auth setup-git"; }\n' + steps["tag"]], env=env, check=True)
        self.assertEqual(stable.run("git", "--git-dir=remote", "rev-parse", "refs/tags/v1.4.0"), self.sha)
        args = subprocess.check_output(["bash", "-ec", 'gh() { echo "$@"; }\n' + steps["Trigger build-release workflow"]],
                                       env=env, text=True)
        self.assertEqual(args.strip(), "workflow run build-release.yml --repo org/desktop --ref v1.4.0 --field pr_number=42")

    def test_ci_lookup_denied_stops_promotion(self):
        self.api.side_effect = [self.merged, self.commit, PermissionError("CI lookup denied")]
        with self.assertRaisesRegex(PermissionError, "CI lookup denied"):
            self.verify()

    def test_ci_after_github_drops_the_merged_pr_link(self):
        self.ci["pull_requests"] = []
        self.verify()
        self.ci["head_branch"] = "another"
        with self.assertRaisesRegex(ValueError, "CI"):
            self.verify()

    def test_ci_must_succeed_on_the_same_pr_and_head(self):
        for runs in [[], [dict(self.ci, status="in_progress")], [dict(self.ci, conclusion="failure")],
                     [dict(self.ci, head_repository=dict(full_name="fork/desktop"))],
                     [dict(self.ci, head_sha=self.base)], [dict(self.ci, pull_requests=[dict(number=41)])]]:
            self.responses[next(key for key in self.responses if key.startswith("actions/"))]["workflow_runs"] = runs
            with self.assertRaisesRegex(ValueError, "CI"):
                self.verify()

    def test_reject_unrelated_pr_or_moved_branch(self):
        for change in [dict(merged=False), dict(merge_commit_sha=self.base), dict(base=dict(ref="main")),
                       dict(labels=[dict(name="skip-real-comfy"), dict(name="Release")]),
                       dict(user=dict(login="someone")), dict(head=dict(self.pr["head"], ref="other"))]:
            self.responses["pulls/42"] = dict(self.merged, **change)
            with self.assertRaises(ValueError):
                self.verify()
        self.responses["pulls/42"] = self.merged
        self.responses["git/ref/heads/release/1.4.0"]["object"]["sha"] = self.base
        with self.assertRaisesRegex(ValueError, "branch moved"):
            self.verify()

    def test_reject_wrong_head_tree_or_parent(self):
        self.commit["tree"]["sha"] = self.base
        with self.assertRaises(ValueError):
            self.verify()
        self.commit["tree"]["sha"] = stable.run("git", "rev-parse", "HEAD^{tree}")
        self.commit["parents"] = [dict(sha=self.sha)]
        with self.assertRaises(ValueError):
            self.verify()

    def test_reject_tampered_squash_or_superseded_rc(self):
        pathlib.Path("extra").write_text("changed")
        stable.run("git", "add", "extra")
        stable.run("git", "commit", "--amend", "-qm", "modified")
        self.sha = self.merged["merge_commit_sha"] = stable.run("git", "rev-parse", "HEAD")
        with self.assertRaisesRegex(ValueError, "suffix"):
            self.verify()
        stable.run("git", "tag", "-f", "v1.4.0-rc.1", self.sha)
        with self.assertRaisesRegex(ValueError, "tagged RC"):
            self.verify()

    def test_manual_branch_and_tag_dispatch_cannot_bypass_prepared_release(self):
        self.merged["head"]["ref"] = "manual-bump"
        with self.assertRaises(ValueError):
            self.verify()
        for change in [dict(PR_NUMBER=""), dict(SKIP_REAL_COMFY="true"), dict(PR_NUMBER="42")]:
            with patch.dict(stable.env, GITHUB_SHA=self.sha, GITHUB_REF_NAME="v1.4.0", **change), self.assertRaises(ValueError):
                stable.verify_release()

    def test_rc_and_legacy_versions_remain_separate(self):
        with patch.dict(stable.env, MERGE_SHA=self.base, HEAD_REF="automation/version-bump/rc"):
            stable.verify_tag()
        with patch.object(stable, "prepared", return_value=False), patch.dict(stable.env, MERGE_SHA=self.sha, HEAD_REF="legacy"):
            stable.verify_tag()

    def retry(self, pulls, head=None):
        ref = dict(ref="refs/heads/" + self.pr["head"]["ref"], object=dict(sha=head or self.pr["head"]["sha"]))
        self.api.side_effect = [{"merge_commit_sha": self.base}, {"object": {"sha": self.base}}, [ref], pulls]
        stable.propose()

    def test_failed_rc_suite_leaves_the_stable_title_and_release_notes_unchanged(self):
        with patch.dict(stable.env, REAL_COMFY_RESULT="failure", GITHUB_RUN_ID="123"):
            self.retry([])
        self.assertEqual(self.calls[1], self.calls[0])
        self.assertEqual(self.calls[2][:4], ("gh", "pr", "comment", "fixture"))
        self.assertIn("https://github.com/org/desktop/actions/runs/123", self.calls[2][-1])

    def test_failed_installer_comment_keeps_the_proposal_unchanged_and_warns_in_the_summary(self):
        command = stable.run

        def reject_comment(*args):
            if args[:3] == ("gh", "pr", "comment"):
                raise subprocess.CalledProcessError(1, "gh")
            return command(*args)

        with patch.dict(stable.env, INSTALLERS_RESULT="failure", GITHUB_RUN_ID="123", GITHUB_STEP_SUMMARY="summary"):
            with patch.object(stable, "run", side_effect=reject_comment):
                self.retry([])
        created = self.calls[-1]
        self.assertEqual(created[:3], ("gh", "pr", "create"))
        self.assertEqual(created, self.calls[0])
        summary = pathlib.Path("summary").read_text()
        self.assertIn("installer checks", summary)
        self.assertIn("actions/runs/123", summary)

    def test_failed_rc_suite_warns_on_existing_proposal(self):
        with patch.dict(stable.env, REAL_COMFY_RESULT="failure", GITHUB_RUN_ID="123"):
            self.retry([self.pr])
        self.assertEqual(self.calls[-1][:4], ("gh", "pr", "comment", "42"))
        self.assertIn("actions/runs/123", self.calls[-1][-1])

    def test_linux_failure_names_only_the_failed_stage(self):
        for stage in ["Linux AppImage smoke", "RC telemetry setup", "RC telemetry"]:
            with self.subTest(stage=stage), patch.dict(stable.env, LINUX_RESULT="failure", LINUX_STAGE=stage,
                                                        REAL_COMFY_RESULT="success", GITHUB_RUN_ID="123"):
                self.retry([self.pr])
                message = self.calls[-1][-1]
                self.assertIn(stage, message)
                self.assertNotIn("Windows", message)
                if stage == "Linux AppImage smoke":
                    self.assertNotIn("telemetry", message)

    def test_both_failed_jobs_share_one_warning(self):
        with patch.dict(stable.env, REAL_COMFY_RESULT="failure", LINUX_RESULT="failure", GITHUB_RUN_ID="123"):
            self.retry([self.pr])
        self.assertEqual(len(self.calls), 2)
        self.assertIn("Windows Real ComfyUI", self.calls[-1][-1])
        self.assertIn("Linux AppImage", self.calls[-1][-1])

    def test_failed_installer_checks_warn_on_the_proposal(self):
        with patch.dict(stable.env, INSTALLERS_RESULT="failure", REAL_COMFY_RESULT="success", GITHUB_RUN_ID="123"):
            self.retry([self.pr])
        self.assertEqual(self.calls[-1][:4], ("gh", "pr", "comment", "42"))
        self.assertIn("macOS and Windows installer checks", self.calls[-1][-1])
        self.assertNotIn("Real ComfyUI", self.calls[-1][-1])

    def test_failed_comment_surfaces_in_run_summary(self):
        with patch.dict(stable.env, REAL_COMFY_RESULT="failure", GITHUB_RUN_ID="123", GITHUB_STEP_SUMMARY="summary"):
            with patch.object(stable, "run", side_effect=subprocess.CalledProcessError(1, "gh")):
                stable.report_rc_failure(42)
        summary = pathlib.Path("summary").read_text()
        self.assertIn("42", summary)
        self.assertIn("actions/runs/123", summary)

    def test_recover_missing_pr_after_branch_push(self):
        self.retry([])
        self.assertEqual(self.calls, [self.calls[0], self.calls[0]])
        self.retry([self.pr])
        self.assertEqual(len(self.calls), 2)

    def test_retry_rejects_unrelated_commit_closed_or_foreign_pr(self):
        with self.assertRaises(ValueError):
            self.retry([], head=self.base)
        for change in [dict(state="closed"), dict(user=dict(login="other")), dict(head=dict(self.pr["head"], sha=self.base))]:
            with self.assertRaises(ValueError):
                self.retry([dict(self.pr, **change)])
        self.assertEqual(len(self.calls), 1)

    def test_retry_and_drift(self):
        self.retry([self.pr])
        self.api.side_effect = [{"merge_commit_sha": self.base}, {"object": {"sha": "newer"}}]
        with self.assertRaises(ValueError):
            stable.propose()
        self.assertEqual(len(self.calls), 1)


if __name__ == "__main__":
    unittest.main()
