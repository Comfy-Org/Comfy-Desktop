import os
import runpy
import unittest
from pathlib import Path
from unittest.mock import patch

script = Path(__file__).resolve().parents[1] / ".github/scripts/merge-release-pr.py"


class DeliveryTest(unittest.TestCase):
    def setUp(self):
        self.env = dict(GITHUB_REPOSITORY="org/desktop", BASE="release/1.4.0",
                        BASE_SHA="a"*40, HEAD_SHA="b"*40, PR="123", VERSION="1.4.0-rc.2",
                        HEAD="automation/version-bump/release-1.4.0/v1.4.0-rc.2", NOTES="notes")
        self.enterContext(patch.dict(os.environ, self.env))
        self.guard = runpy.run_path(str(script))
        self.pr = dict(author={"login": "app/cloud-code-bot"}, baseRefName=self.env["BASE"],
                       baseRefOid=self.env["BASE_SHA"], headRefName=self.env["HEAD"],
                       headRefOid=self.env["HEAD_SHA"], isCrossRepository=False, isDraft=False,
                       state="OPEN", latestReviews=[], mergeStateStatus="CLEAN", reviewDecision="",
                       labels=[{"name":"Release"}], body="Public notes", files=[{"path":"package.json"}])
        os.environ["NOTES"] = self.guard["digest"](self.pr["body"])

    def test_only_exact_public_rc_can_merge(self):
        ready = self.guard["ready"]
        self.assertTrue(ready(self.pr))
        for key, value in dict(author={"login":"human"}, headRefOid="old", baseRefOid="old",
                               isCrossRepository=True, headRefName="bot/update-shell-ui", isDraft=True,
                               baseRefName="main", body="Draft", labels=[], state="CLOSED",
                               files=[{"path":"other"}]).items():
            with self.subTest(key=key), self.assertRaises(ValueError):
                ready({**self.pr, key:value})
        with self.assertRaises(ValueError):
            ready(dict(self.pr, labels=self.pr["labels"]+[{"name":"skip-real-comfy"}]))
        with patch.dict(os.environ, VERSION="1.4.0"):
            with self.assertRaises(ValueError):
                ready(self.pr)

    def test_protection_and_ci(self):
        self.assertFalse(self.guard["ready"](dict(self.pr, latestReviews=[{"state":"CHANGES_REQUESTED"}])))
        for state in ["BLOCKED","UNSTABLE","UNKNOWN","BEHIND"]:
            self.assertFalse(self.guard["ready"](dict(self.pr, mergeStateStatus=state)))
        for decision in ["CHANGES_REQUESTED", "REVIEW_REQUIRED"]:
            self.assertFalse(self.guard["ready"](dict(self.pr, reviewDecision=decision)))

    def test_merge_uses_exact_head_and_never_bypasses_checks(self):
        run = self.guard["merge"]
        statuses = [{"status":"completed", "conclusion":"failure"}]
        with patch.dict(run.__globals__, gh=lambda *args: {"workflow_runs":statuses} if args[0]=="api" else self.pr), \
                patch("subprocess.check_output", return_value="legacy") as publisher, \
                patch("subprocess.run") as call, patch.dict(os.environ, MERGE_TOKEN="fixture"):
            with self.assertRaises(ValueError):
                run()
            call.assert_not_called()
            statuses[0]["conclusion"] = "success"
            with self.assertRaisesRegex(ValueError, "manual RC"):
                run()
            call.assert_not_called()
            publisher.return_value = "Desktop-RC-Notes-v1"
            run()
            self.assertEqual(call.call_args.args[0], ["gh", "pr", "merge", "123", "--repo", "org/desktop",
                                                     "--match-head-commit", self.env["HEAD_SHA"], "--squash",
                                                     "--subject", "chore: bump version to 1.4.0-rc.2",
                                                     "--body", "Desktop-RC-Notes-v1\n\nPublic notes"])

    def test_approve_only_generated_main_pin_after_ci(self):
        merge = self.guard["merge"]
        head = "bot/prepare/release/1.4.0"
        pr = dict(self.pr, baseRefName="main", headRefName=head, labels=[], reviewDecision="REVIEW_REQUIRED",
                  mergeStateStatus="BLOCKED", files=[{"path": name} for name in
                  ("package.json", "pnpm-lock.yaml", ".github/desktop-releases/1.4.0.json")])
        ci = {"workflow_runs": [{"status": "completed", "conclusion": "success"}]}
        approved = dict(pr, reviewDecision="APPROVED", mergeStateStatus="CLEAN")
        with patch.dict(os.environ, BASE="main", HEAD=head, NOTES="", VERSION="0.2.0",
                        REVIEW_TOKEN="review", MERGE_TOKEN="merge"), patch("time.sleep"), \
                patch("subprocess.run") as call, patch.dict(merge.__globals__, gh=unittest.mock.Mock()) as scope:
            gh = scope["gh"]
            for bad in [dict(pr, isCrossRepository=True), dict(pr, headRefOid="other"),
                        dict(pr, baseRefOid="other"), dict(pr, files=pr["files"] + [{"path": "extra"}]),
                        dict(pr, author={"login": "human"})]:
                gh.side_effect = [ci, bad]
                with self.assertRaises(ValueError):
                    merge()
            gh.side_effect = [{"workflow_runs": [{"status": "completed", "conclusion": "failure"}]}]
            with self.assertRaises(ValueError):
                merge()
            call.assert_not_called()
            gh.side_effect = [ci, pr]
            call.side_effect = PermissionError
            with self.assertRaises(PermissionError):
                merge()
            call.reset_mock(side_effect=True)
            gh.side_effect = [ci, dict(pr, latestReviews=[{"state": "CHANGES_REQUESTED"}]), ci, pr, ci, pr, ci, approved]
            merge()
            review, queue = call.call_args_list
            self.assertEqual(review.kwargs["env"]["GH_TOKEN"], "review")
            self.assertIn("commit_id=" + self.env["HEAD_SHA"], review.args[0])
            self.assertIn("event=APPROVE", review.args[0])
            self.assertEqual(queue.kwargs["env"]["GH_TOKEN"], "merge")
            self.assertEqual(queue.args[0][-2:], ["--match-head-commit", self.env["HEAD_SHA"]])

    def test_pin_scope_and_review(self):
        branch = "bot/prepare/release/1.4.0"
        with patch.dict(os.environ, NOTES="", HEAD=branch, BASE="main", VERSION="0.2.0"):
            pr = dict(self.pr, baseRefName="main", headRefName=branch, labels=[],
                      files=[{"path":name} for name in ("package.json", "pnpm-lock.yaml",
                             ".github/desktop-releases/1.4.0.json")])
            self.assertFalse(self.guard["ready"](pr))
            pr["reviewDecision"] = "APPROVED"
            self.assertTrue(self.guard["ready"](pr))
            with self.assertRaises(ValueError):
                self.guard["ready"](dict(pr, files=pr["files"]+[{"path":"extra"}]))
        branch = "bot/shell-ui/release/1.4.0"
        with patch.dict(os.environ, NOTES="", HEAD=branch, VERSION="0.2.1"):
            pr = dict(self.pr, headRefName=branch, labels=[], files=pr["files"][:2])
            self.assertTrue(self.guard["ready"](pr))
            with self.assertRaises(ValueError):
                self.guard["ready"](dict(pr, labels=[{"name":"Release"}]))


if __name__ == "__main__":
    unittest.main()
