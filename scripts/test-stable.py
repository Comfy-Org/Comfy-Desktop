import importlib.util
import json
import pathlib
import subprocess
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("stable", pathlib.Path(__file__).resolve().parents[1] / ".github/scripts/stable.py")
stable = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stable)


class Promotion(unittest.TestCase):
    def test_team_lookup_requires_a_dedicated_credential(self):
        with patch.dict(stable.env, GH_TOKEN="repo", DESKTOP_TEAM_READ_TOKEN=""), self.assertRaisesRegex(ValueError, "TOKEN"):
            stable.desktop_admin_ids()

    def test_team_lookup_includes_all_pages_and_only_people(self):
        pages = [[dict(id=123, type="User")], [dict(id=456, type="Bot"), dict(id=789, type="User")]]
        with patch.dict(stable.env, GH_TOKEN="repo", DESKTOP_TEAM_READ_TOKEN="team"):
            with patch.object(subprocess, "check_output", return_value=json.dumps(pages)) as lookup:
                self.assertEqual(stable.desktop_admin_ids(), {123, 789})
                self.assertEqual(lookup.call_args.args[0][-1], "orgs/Comfy-Org/teams/comfy_desktop_admins/members")
                self.assertEqual(lookup.call_args.kwargs["env"]["GH_TOKEN"], "team")
                self.assertEqual(stable.env["GH_TOKEN"], "repo")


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
            if args == ("gh", "api", "--paginate", "--slurp", "repos/org/desktop/pulls/42/reviews"):
                return json.dumps(self.review_pages)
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
        self.admin = dict(login="owner", type="User", id=123)
        stable.run("git", "commit", "--amend", "-qm", "Stable squash")
        self.sha = stable.run("git", "rev-parse", "HEAD")
        self.merged = dict(self.pr, state="closed", merged=True, merge_commit_sha=self.sha,
                           merged_at="2026-12-18T01:34:08Z", merged_by=dict(login="writer", type="User", id=456))
        self.approval = dict(user=self.admin, state="APPROVED", commit_id=head, submitted_at="2026-12-18T01:33:37Z")
        self.review_pages = [[self.approval]]
        self.members = self.enterContext(patch.object(stable, "desktop_admin_ids", return_value={123, 789}))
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

    def test_admin_approval_allows_writer_merge_through_distribution(self):
        with patch.dict(stable.env, GITHUB_ACTOR="unrelated"):
            self.verify()
        self.assertEqual(len(self.calls), 1)
        with patch.dict(stable.env, GITHUB_SHA=self.sha, GITHUB_REF_NAME="v1.4.0"), patch.object(stable, "publish") as publish:
            stable.verify_release()
            stable.distribute()
            publish.assert_called_once_with("build42", "1.4.0")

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

    def test_admin_merger_cannot_replace_approval_on_the_final_head(self):
        self.merged["merged_by"] = self.admin
        for reviews in [[], [dict(self.approval, commit_id=self.base)], [dict(self.approval, state="DISMISSED")],
                        [dict(self.approval, submitted_at="2026-12-18T01:34:09Z")],
                        [dict(self.approval, user=None)], [dict(self.approval, user=dict(self.admin, type="Bot"))]]:
            self.review_pages = [reviews]
            with self.subTest(reviews=reviews), self.assertRaisesRegex(ValueError, "admin"):
                self.verify()

    def test_latest_decision_per_reviewer_across_pages(self):
        for state in ["CHANGES_REQUESTED", "DISMISSED"]:
            self.review_pages = [[self.approval], [dict(self.approval, state=state)]]
            with self.assertRaisesRegex(ValueError, "admin"):
                self.verify()
        self.review_pages = [[dict(self.approval, state="CHANGES_REQUESTED")],
                             [self.approval, dict(self.approval, state="COMMENTED"),
                              dict(self.approval, user=self.merged["merged_by"])]]
        self.verify()

    def test_repo_admin_outside_the_team_cannot_authorize(self):
        self.responses["collaborators/owner/permission"] = dict(user=self.admin, permission="admin")
        self.members.return_value = {789}
        with self.assertRaisesRegex(ValueError, "comfy_desktop_admins"):
            self.verify()

    def test_another_team_members_change_request_blocks_promotion(self):
        objection = dict(self.approval, state="CHANGES_REQUESTED", user=dict(self.admin, id=789, login="second"))
        self.review_pages = [[self.approval], [objection]]
        with self.assertRaisesRegex(ValueError, "requested changes"):
            self.verify()
        self.review_pages.append([dict(objection, state="DISMISSED")])
        self.verify()
        self.review_pages = [[self.approval, dict(objection, user=self.merged["merged_by"])]]
        self.verify()

    def test_team_lookup_failure_stops_promotion(self):
        self.members.side_effect = PermissionError("Lookup denied")
        with self.assertRaises(PermissionError):
            self.verify()

    def test_release_and_distribution_recheck_approval(self):
        self.review_pages = [[]]
        with patch.dict(stable.env, GITHUB_SHA=self.sha, GITHUB_REF_NAME="v1.4.0"), patch.object(stable, "publish") as publish:
            for check in [stable.verify_release, stable.distribute]:
                with self.assertRaisesRegex(ValueError, "admin"):
                    check()
            publish.assert_not_called()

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

    def test_failed_rc_suite_is_reported_separately_from_release_notes(self):
        with patch.dict(stable.env, REAL_COMFY_RESULT="failure", GITHUB_RUN_ID="123"):
            self.retry([])
        self.assertEqual(self.calls[1], self.calls[0])
        self.assertEqual(self.calls[2][:4], ("gh", "pr", "comment", "fixture"))
        self.assertIn("https://github.com/org/desktop/actions/runs/123", self.calls[2][-1])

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
