import importlib.util
import json
import pathlib
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("stable", pathlib.Path(__file__).resolve().parents[1] / ".github/scripts/stable.py")
stable = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stable)


class Promotion(unittest.TestCase):
    def test_schedule(self):
        self.assertEqual(stable.scheduled("2026-12-21=1.4.0", "2026-12-21"), "1.4.0")
        self.assertEqual(stable.scheduled("2026-12-21=1.4.0", "2026-12-28"), "")
        self.assertEqual(stable.scheduled("", "2026-12-21"), "")
        with self.assertRaises(ValueError):
            stable.scheduled("2026-12-21=1.4.0-rc.1", "2026-12-21")

    def test_non_monday(self):
        with self.assertRaises(ValueError):
            stable.scheduled("2026-12-22=1.4.0", "2026-12-21")

    def test_published_rc_precedes_stable(self):
        rc = dict(id="rc", appVersion="1.4.0-rc.2", releasedAt="yesterday")
        build = dict(id="good", appVersion="1.4.0", status="succeeded")
        with patch.object(stable, "builds", side_effect=[[rc, build], [dict(build, releasedAt="today")]]), patch.object(stable, "run") as run:
            stable.publish("good", "1.4.0")
            run.assert_called_once_with("todesktop", "release", "good", "--force")

    def test_reviews(self):
        approval = dict(user=dict(login="QA"), state="APPROVED", commit_id="head")
        for reviews, expected in [
            ([], False), ([approval], True), ([dict(approval, commit_id="old")], False),
            ([approval, dict(approval, state="DISMISSED")], False),
            ([approval, dict(approval, state="CHANGES_REQUESTED")], False),
            ([dict(approval, user=dict(login="dev"))], False),
            ([approval, dict(approval, state="COMMENTED")], True)
        ]:
            self.assertEqual(stable.approved(reviews, "head", "qa,qa2"), expected)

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
        self.enterContext(patch.dict(os.environ, GITHUB_REPOSITORY="org/desktop", QA_REVIEWERS="qa",
                                     PR_NUMBER="42", BUILD_ID="build42", GITHUB_REF_NAME="v1.4.0-rc.1"))
        stable.run("git", "init", "-q")
        stable.run("git", "config", "user.name", "test")
        stable.run("git", "config", "user.email", "test@example.org")
        stable.run("git", "init", "--bare", "-q", "remote")
        stable.run("git", "remote", "add", "origin", str(root / "remote"))
        pathlib.Path("package.json").write_text('{"version":"1.4.0-rc.1","name":"desktop"}')
        stable.run("git", "add", "package.json")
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
        os.environ["REVIEW_SHA"] = head
        self.pr = dict(number=42, state="open", draft=False, user=dict(login="cloud-code-bot[bot]"),
                       labels=[dict(name="Release")], mergeable_state="clean",
                       base=dict(ref="release/1.4.0", sha=self.base),
                       head=dict(sha=head, ref="automation/stable/v1.4.0-rc.1", repo=dict(full_name="org/desktop")))
        self.reviews = [dict(user=dict(login="qa"), state="APPROVED", commit_id=head)]

    def test_release(self):
        self.assertIn("https://github.com/org/desktop/pull/42", self.calls[0][-1])
        self.assertEqual(self.calls[0][:3], ("gh", "pr", "create"))
        self.api.side_effect = [self.pr, self.reviews, dict(workflow_runs=[dict(status="completed", conclusion="success")])]
        stable.merge()
        head = self.pr["head"]["sha"]
        self.assertEqual(self.calls[-1], ("gh", "pr", "merge", "42", "--squash", "--match-head-commit", head))
        self.api.side_effect = [dict(self.pr, merged=True, merge_commit_sha=head), self.reviews, dict(tag_name="v1.4.0")]
        with patch.dict(stable.env, GITHUB_SHA=head, GITHUB_REF_NAME="v1.4.0"), patch.object(stable, "publish") as publish:
            stable.distribute()
            publish.assert_called_once_with("build42", "1.4.0")

    def test_fail_closed(self):
        for responses in [
            [dict(self.pr, base=dict(self.pr["base"], sha=self.pr["head"]["sha"]))],
            [dict(self.pr, labels=[dict(name="skip-real-comfy")])],
            [dict(self.pr, user=dict(login="someone"))],
            [self.pr, []],
            [self.pr, self.reviews, dict(workflow_runs=[dict(status="completed", conclusion="failure")])]
        ]:
            self.api.side_effect = responses
            with self.assertRaises(ValueError):
                stable.merge()
        self.assertEqual(len(self.calls), 1)

    def test_permission_denied(self):
        self.api.side_effect = PermissionError("Actions access denied")
        with self.assertRaises(PermissionError):
            stable.merge()
        self.assertEqual(len(self.calls), 1)

    def test_retry_and_drift(self):
        self.api.side_effect = [{"merge_commit_sha": self.base}, {"object": {"sha": self.base}}, [dict(ref="existing")]]
        stable.propose()
        self.api.side_effect = [{"merge_commit_sha": self.base}, {"object": {"sha": "newer"}}]
        with self.assertRaises(ValueError):
            stable.propose()
        self.assertEqual(len(self.calls), 1)


if __name__ == "__main__":
    unittest.main()
