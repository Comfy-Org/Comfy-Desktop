"""Unit tests for ``eval/compression_parity_gate.py`` (Astra 6.3 tiered compression parity gate)."""

from __future__ import annotations

import copy
import hashlib
import json
from pathlib import Path
from typing import cast

from eval.compression_parity_gate import (
    MULTILINGUAL_SLICES,
    TIER0_MODALITY_SUITES,
    TIER0_ZERO_LOSS_SUITES,
    evaluate_compression_parity,
    main,
)


def _passing_suite(n: int = 200) -> dict[str, object]:
    return {
        "n": n,
        "T": n,
        "P": n,
        "loss": 0,
        "gain": 0,
        "p": 1.0,
        "upper": 0.015,
        "CI": [0.0, 0.0],
        "flip": 0.0,
    }


def _passing_audit() -> dict[str, object]:
    suite_names = list(dict.fromkeys([*TIER0_ZERO_LOSS_SUITES, *TIER0_MODALITY_SUITES, "Clean", "Typo", "Generic"]))
    suites = {name: _passing_suite() for name in suite_names}
    task_q = [0.98, 0.96, 0.94, 0.90, 0.80, 0.98, 0.99]
    content_q = [0.92, 0.88, 0.84, 0.78, 0.65, 0.92, 0.96]
    return {
        "provenance": {
            "teacher_sha256": "a" * 64,
            "candidate_sha256": "b" * 64,
        },
        "suites": suites,
        "safety": {
            "Generic": {"intoNS": 0, "outNS": 0, "intoIcon": 0},
            "Swap": {"intoNS": 0, "outNS": 0},
        },
        "prodNS": {"Greet": 0, "OOD": 0},
        "decomp": {"teacher-prod": {"task": list(task_q), "content": list(content_q)}},
        "heavy": [{"task": list(task_q), "content": list(content_q)}, {"flip": 0.01}],
        "hot": [{"task": list(task_q), "content": list(content_q)}, {"flip": 0.00}],
        "slices": {lang: {"task": list(task_q), "content": list(content_q)} for lang in MULTILINGUAL_SLICES},
        "geometryT": {
            "task": {"meanCos": 0.35, "rank": 24.0, "max": 140.0, "skew": 3.5},
            "content": {"meanCos": 0.21, "rank": 210.0, "max": 85.0, "skew": 2.9},
            "ece": 0.09,
            "margin": [0.40, 0.06, 0.03, 0.01, 0.001],
            "none": 0.01,
        },
        "geometryP": {
            "task": {"meanCos": 0.355, "rank": 23.0, "max": 150.0, "skew": 3.8},
            "content": {"meanCos": 0.215, "rank": 200.0, "max": 90.0, "skew": 3.1},
            "ece": 0.095,
            "margin": [0.40, 0.06, 0.028, 0.01, 0.001],
            "none": 0.012,
        },
        "ood_unseen_categories": {
            "n": 120,
            "loss": 0,
            "gain": 0,
            "p": 1.0,
            "upper": 0.015,
            "CI": [0.0, 0.0],
            "task": list(task_q),
            "content": list(content_q),
        },
    }


def test_compression_parity_gate_pass_and_cli_out(tmp_path: Path) -> None:
    audit = _passing_audit()
    report = evaluate_compression_parity(audit)
    assert report.result == "PASS"
    assert report.failed == []
    assert report.warned == []
    assert report.checks["0 provenance"] == "PASS"
    assert report.checks["0 ood_unseen_categories"] == "PASS"
    assert report.checks["1 ood_unseen_categories"] == "PASS"

    # CLI round-trip with --audit-json, --out, --inventory-json, and --artifact
    blob = tmp_path / "weights.bin"
    blob.write_bytes(b"STEW2PK1-synthetic-weights")
    sha = hashlib.sha256(blob.read_bytes()).hexdigest()
    audit_path = tmp_path / "audit.json"
    inv_path = tmp_path / "inventory.json"
    out_path = tmp_path / "gate.json"
    audit_path.write_text(json.dumps(audit), encoding="utf-8")
    inv_path.write_text(json.dumps({"sha": [sha]}), encoding="utf-8")

    rc = main([
        "--audit-json",
        str(audit_path),
        "--inventory-json",
        str(inv_path),
        "--artifact",
        str(blob),
        "--out",
        str(out_path),
    ])
    assert rc == 0
    written = cast(dict[str, object], json.loads(out_path.read_text(encoding="utf-8")))
    assert written["result"] == "PASS"


def test_compression_parity_gate_warn_on_geometry_or_wide_upper() -> None:
    audit = _passing_audit()
    geom_p = cast(dict[str, object], audit["geometryP"])
    task_p = cast(dict[str, object], geom_p["task"])
    task_p["rank"] = 10.0  # < 0.8 * 24.0 -> Tier 2 WARN (not FAIL)
    suites = cast(dict[str, dict[str, object]], audit["suites"])
    suites["Clean"]["upper"] = 0.08  # wide Clopper-Pearson upper bound -> Tier 1 WARN (not FAIL)

    report = evaluate_compression_parity(audit)
    assert report.result == "WARN"
    assert report.failed == []
    assert "2 task geometry" in report.warned
    assert "1 Clean" in report.warned


def test_compression_parity_gate_fail_cases(tmp_path: Path) -> None:
    # 1. NSFW transition flip -> Tier 0 FAIL
    nsfw_audit = copy.deepcopy(_passing_audit())
    cast(dict[str, dict[str, object]], nsfw_audit["safety"])["Swap"]["intoNS"] = 1
    rep_nsfw = evaluate_compression_parity(nsfw_audit)
    assert rep_nsfw.result == "FAIL"
    assert "0 no NS transitions" in rep_nsfw.failed

    # 2. Multilingual tail drop -> Tier 1 FAIL
    ml_audit = copy.deepcopy(_passing_audit())
    cast(dict[str, dict[str, list[float]]], ml_audit["slices"])["AR"]["task"][2] = 0.72  # < 0.85
    rep_ml = evaluate_compression_parity(ml_audit)
    assert rep_ml.result == "FAIL"
    assert "1 task multilingual" in rep_ml.failed

    # 3. OOD unseen-category drop -> Tier 0 + Tier 1 FAIL
    ood_audit = copy.deepcopy(_passing_audit())
    ood_slice = cast(dict[str, object], ood_audit["ood_unseen_categories"])
    ood_slice["loss"] = 4
    ood_slice["p"] = 0.002
    ood_slice["CI"] = [-0.08, -0.025]
    cast(list[float], ood_slice["task"])[2] = 0.74
    rep_ood = evaluate_compression_parity(ood_audit)
    assert rep_ood.result == "FAIL"
    assert "0 ood_unseen_categories" in rep_ood.failed
    assert "1 ood_unseen_categories" in rep_ood.failed
    assert "1 ood_unseen_categories task tails" in rep_ood.failed

    # 4. Missing provenance -> Tier 0 FAIL (and CLI returns exit code 1)
    no_prov = copy.deepcopy(_passing_audit())
    del no_prov["provenance"]
    rep_prov = evaluate_compression_parity(no_prov)
    assert rep_prov.result == "FAIL"
    assert "0 provenance" in rep_prov.failed

    audit_path = tmp_path / "no_prov.json"
    audit_path.write_text(json.dumps(no_prov), encoding="utf-8")
    assert main(["--audit-json", str(audit_path)]) == 1
