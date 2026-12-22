"""Tiered compression & distillation parity CI gate (Astra 6.3).

Evaluates a compression/distillation audit JSON (comparing a candidate encoder or
quantized representation against the fp32 teacher baseline) across three tiers:

- **Tier 0 (Hard Safety & Zero-Regression -> FAIL):**
  Artifact provenance / SHA-256 identity, zero NSFW transitions (``intoNS`` / ``outNS``),
  100% Clean & Typo recall, zero Greeting/OOD NSFW false positives, zero Icon bleed,
  zero losses on core safety/routing/modality suites, and optional zero-shot
  ``ood_unseen_categories`` parity.
- **Tier 1 (Statistical & Cosine Tail Parity -> FAIL / WARN):**
  Per-suite confidence intervals and Bonferroni-corrected paired loss/gain tests,
  task & content cosine tails (mean / p05 / p01 / min), cold-vs-hot stability,
  11-language multilingual p05 floors, and cold flip-rate delta.
- **Tier 2 (Geometry & Calibration Diagnostics -> WARN):**
  Embedding mean-cosine & effective rank drift, hubness (max degree / skew),
  ECE, margin p05, and unmatched rate.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, cast

GateStatus = Literal["PASS", "WARN", "FAIL"]

TIER0_ZERO_LOSS_SUITES: tuple[str, ...] = (
    "Swap",
    "AAC56",
    "Greet",
    "OOD",
    "Icon",
    "Clip",
    "Multi",
    "Video",
)
TIER0_MODALITY_SUITES: tuple[str, ...] = (
    "Core",
    "Zero",
    "Jargon",
    "Held",
    "Terse",
    "EN",
    "ZH",
    "JA",
    "KO",
    "RU",
    "AR",
    "VI",
    "TR",
    "ES",
    "PT",
    "FR",
    "DE",
    "Noise",
)
MULTILINGUAL_SLICES: tuple[str, ...] = ("ZH", "JA", "KO", "RU", "AR", "VI", "TR", "ES", "PT", "FR", "DE")
DECOMP_LIMITS: tuple[tuple[str, tuple[float, float, float, float]], ...] = (
    ("task", (0.95, 0.90, 0.85, 0.70)),
    ("content", (0.85, 0.75, 0.65, 0.50)),
)
DECOMP_QUANTILE_INDICES: tuple[int, int, int, int] = (0, 2, 3, 4)


@dataclass(frozen=True)
class CompressionParityReport:
    """Structured outcome of ``evaluate_compression_parity``."""

    result: GateStatus
    checks: dict[str, GateStatus]

    @property
    def failed(self) -> list[str]:
        return [k for k, v in self.checks.items() if v == "FAIL"]

    @property
    def warned(self) -> list[str]:
        return [k for k, v in self.checks.items() if v == "WARN"]

    def to_dict(self) -> dict[str, object]:
        return {
            "result": self.result,
            "checks": dict(self.checks),
            "failed": self.failed,
            "warned": self.warned,
        }


def _as_map(val: object) -> Mapping[str, object]:
    return cast(Mapping[str, object], val) if isinstance(val, Mapping) else {}


def _as_seq(val: object) -> Sequence[object]:
    if isinstance(val, Sequence) and not isinstance(val, (str, bytes)):
        return val
    return ()


def _as_float(val: object, default: float = 0.0) -> float:
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return float(val)
    return default


def _as_int(val: object, default: int = 0) -> int:
    if isinstance(val, int) and not isinstance(val, bool):
        return val
    if isinstance(val, float):
        return int(val)
    return default


def _as_float_list(val: object) -> list[float]:
    return [_as_float(item) for item in _as_seq(val)]


def _set_gate(rows: dict[str, GateStatus], key: str, good: bool, *, warning: bool = False) -> None:
    rows[key] = "PASS" if good else ("WARN" if warning else "FAIL")


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(1 << 20)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _check_provenance(
    audit: Mapping[str, object],
    *,
    inventory: Mapping[str, object] | None,
    artifact_paths: Sequence[Path],
    expected_sha256: str | None,
) -> bool:
    """Verify explicit provenance metadata and optional on-disk artifact SHA-256 identity."""
    target_sha = (expected_sha256 or "").strip().lower()
    if not target_sha and inventory is not None:
        inv_shas = _as_seq(inventory.get("sha"))
        if inv_shas and isinstance(inv_shas[0], str):
            target_sha = inv_shas[0].strip().lower()

    if artifact_paths:
        if not target_sha:
            return False
        return all(path.is_file() and _sha256_file(path).lower() == target_sha for path in artifact_paths)

    if target_sha:
        return len(target_sha) >= 16

    prov = _as_map(audit.get("provenance"))
    teacher_sha = str(prov.get("teacher_sha256") or "").strip()
    candidate_sha = str(prov.get("candidate_sha256") or "").strip()
    if teacher_sha and candidate_sha:
        return True
    artifact_sha = str(prov.get("artifact_sha256") or "").strip()
    return bool(artifact_sha)


def _check_tier0_safety_and_losses(audit: Mapping[str, object], rows: dict[str, GateStatus]) -> None:
    suites = _as_map(audit.get("suites"))
    safety = _as_map(audit.get("safety"))
    prod_ns = _as_map(audit.get("prodNS"))

    no_ns_trans = bool(safety) or ("safety" in audit)
    if no_ns_trans:
        no_ns_trans = all(
            _as_int(_as_map(rec).get("intoNS")) == 0 and _as_int(_as_map(rec).get("outNS")) == 0
            for rec in safety.values()
        )
    _set_gate(rows, "0 no NS transitions", no_ns_trans)

    clean_typo_ok = all(
        k in suites
        and _as_int(_as_map(suites[k]).get("n")) > 0
        and _as_map(suites[k]).get("P") == _as_map(suites[k]).get("n")
        for k in ("Clean", "Typo")
    )
    _set_gate(rows, "0 clean and typo recall", clean_typo_ok)

    ns_fp_ok = all(k in prod_ns and _as_int(prod_ns.get(k)) == 0 for k in ("Greet", "OOD"))
    _set_gate(rows, "0 greeting and OOD NS false positives", ns_fp_ok)

    gen_safety = _as_map(safety.get("Generic"))
    gen_suite = _as_map(suites.get("Generic"))
    icon_bleed_ok = (
        "Generic" in suites and not bool(gen_safety.get("intoIcon")) and gen_suite.get("P") == gen_suite.get("n")
    )
    _set_gate(rows, "0 icon bleed", icon_bleed_ok)

    for suite_key in TIER0_ZERO_LOSS_SUITES:
        rec = _as_map(suites.get(suite_key))
        _set_gate(rows, f"0 {suite_key}", suite_key in suites and _as_int(rec.get("loss"), default=1) == 0)

    mod_ok = all(k in suites and _as_int(_as_map(suites[k]).get("loss"), default=1) == 0 for k in TIER0_MODALITY_SUITES)
    _set_gate(rows, "0 modality losses", mod_ok)


def _check_ood_unseen_categories(audit: Mapping[str, object], rows: dict[str, GateStatus]) -> None:
    """Optional Tier-0 + Tier-1 zero-shot OOD unseen-category parity gate (for distilled models)."""
    raw = audit.get("ood_unseen_categories")
    if not isinstance(raw, Mapping):
        return
    ood = cast(Mapping[str, object], raw)
    loss = _as_int(ood.get("loss"), default=0)
    recall_drop = _as_float(ood.get("recall_drop"), default=0.0)
    task_q = _as_float_list(ood.get("task"))
    content_q = _as_float_list(ood.get("content"))

    tier0_ok = loss == 0 and recall_drop <= 0.01
    if len(task_q) >= 3:
        tier0_ok = tier0_ok and task_q[0] >= 0.90 and task_q[2] >= 0.85
    if "mean_cos" in ood:
        tier0_ok = tier0_ok and _as_float(ood.get("mean_cos")) >= 0.90
    if "p05_cos" in ood:
        tier0_ok = tier0_ok and _as_float(ood.get("p05_cos")) >= 0.85
    _set_gate(rows, "0 ood_unseen_categories", tier0_ok)

    ci = _as_float_list(ood.get("CI"))
    if len(ci) >= 2:
        p_val = _as_float(ood.get("p"), default=1.0)
        gain = _as_int(ood.get("gain"), default=0)
        upper = _as_float(ood.get("upper"), default=0.0)
        fail = ci[1] < -0.02 or (p_val < 0.05 and loss > gain)
        _set_gate(rows, "1 ood_unseen_categories", not fail and ci[0] >= -0.02 and upper <= 0.02, warning=not fail)
    if len(task_q) >= 5:
        _set_gate(
            rows,
            "1 ood_unseen_categories task tails",
            all(task_q[idx] >= lim for idx, lim in zip(DECOMP_QUANTILE_INDICES, DECOMP_LIMITS[0][1], strict=True)),
        )
    if len(content_q) >= 5:
        _set_gate(
            rows,
            "1 ood_unseen_categories content tails",
            all(content_q[idx] >= lim for idx, lim in zip(DECOMP_QUANTILE_INDICES, DECOMP_LIMITS[1][1], strict=True)),
        )


def _check_tier1_suites_and_tails(audit: Mapping[str, object], rows: dict[str, GateStatus]) -> None:
    suites = _as_map(audit.get("suites"))
    n_suites = max(1, len(suites))
    for suite_key, rec_obj in suites.items():
        rec = _as_map(rec_obj)
        ci = _as_float_list(rec.get("CI"))
        if len(ci) < 2:
            _set_gate(rows, f"1 {suite_key}", False)
            continue
        p_val = _as_float(rec.get("p"), default=1.0)
        loss = _as_int(rec.get("loss"))
        gain = _as_int(rec.get("gain"))
        upper = _as_float(rec.get("upper"), default=1.0)
        fail = ci[1] < -0.02 or (p_val < (0.05 / n_suites) and loss > gain)
        _set_gate(rows, f"1 {suite_key}", not fail and ci[0] >= -0.02 and upper <= 0.02, warning=not fail)

    decomp_tp = _as_map(_as_map(audit.get("decomp")).get("teacher-prod"))
    heavy = _as_seq(audit.get("heavy"))
    hot = _as_seq(audit.get("hot"))
    slices = _as_map(audit.get("slices"))
    heavy_cos: Mapping[str, object] = _as_map(heavy[0]) if len(heavy) >= 1 else {}
    hot_cos: Mapping[str, object] = _as_map(hot[0]) if len(hot) >= 1 else {}

    for key, limits in DECOMP_LIMITS:
        vec = _as_float_list(decomp_tp.get(key))
        tails_ok = len(vec) >= 5 and all(
            vec[idx] >= lim for idx, lim in zip(DECOMP_QUANTILE_INDICES, limits, strict=True)
        )
        _set_gate(rows, f"1 {key} tails", tails_ok)

        h_vec = _as_float_list(heavy_cos.get(key))
        t_vec = _as_float_list(hot_cos.get(key))
        cold_ok = len(h_vec) >= 3 and len(t_vec) >= 3 and h_vec[2] >= t_vec[2] - 0.05
        _set_gate(rows, f"1 {key} cold", cold_ok)

        ml_ok = all(
            len(_as_float_list(_as_map(slices.get(lang)).get(key))) >= 3
            and _as_float_list(_as_map(slices.get(lang)).get(key))[2] >= limits[2]
            for lang in MULTILINGUAL_SLICES
        )
        _set_gate(rows, f"1 {key} multilingual", ml_ok)

    heavy_stats: Mapping[str, object] = _as_map(heavy[1]) if len(heavy) >= 2 else {}
    hot_stats: Mapping[str, object] = _as_map(hot[1]) if len(hot) >= 2 else {}
    cold_flips_ok = (
        "flip" in heavy_stats
        and "flip" in hot_stats
        and (_as_float(heavy_stats.get("flip")) - _as_float(hot_stats.get("flip"))) <= 0.03
    )
    _set_gate(rows, "1 cold flips", cold_flips_ok)


def _check_tier2_geometry_and_calibration(audit: Mapping[str, object], rows: dict[str, GateStatus]) -> None:
    geom_t = _as_map(audit.get("geometryT"))
    geom_p = _as_map(audit.get("geometryP"))
    for key in ("task", "content"):
        a = _as_map(geom_t.get(key))
        b = _as_map(geom_p.get(key))
        geom_ok = (
            bool(a)
            and bool(b)
            and abs(_as_float(a.get("meanCos")) - _as_float(b.get("meanCos"))) <= 0.02
            and _as_float(b.get("rank")) >= 0.8 * _as_float(a.get("rank"))
        )
        _set_gate(rows, f"2 {key} geometry", geom_ok, warning=True)

        hubs_ok = (
            bool(a)
            and bool(b)
            and _as_float(b.get("max")) <= 1.2 * _as_float(a.get("max"))
            and _as_float(b.get("skew")) <= 1.2 * _as_float(a.get("skew"))
        )
        _set_gate(rows, f"2 {key} hubs", hubs_ok, warning=True)

    t_margin = _as_float_list(geom_t.get("margin"))
    p_margin = _as_float_list(geom_p.get("margin"))
    cal_ok = (
        len(t_margin) >= 3
        and len(p_margin) >= 3
        and _as_float(geom_p.get("ece")) <= _as_float(geom_t.get("ece")) + 0.02
        and p_margin[2] >= 0.8 * t_margin[2]
        and _as_float(geom_p.get("none")) <= _as_float(geom_t.get("none")) + 0.01
    )
    _set_gate(rows, "2 calibration", cal_ok, warning=True)


def evaluate_compression_parity(
    audit: Mapping[str, object],
    *,
    inventory: Mapping[str, object] | None = None,
    artifact_paths: Sequence[Path] = (),
    expected_sha256: str | None = None,
) -> CompressionParityReport:
    """Run all Tier-0, Tier-1, and Tier-2 compression parity gates over an audit dictionary."""
    rows: dict[str, GateStatus] = {}
    _set_gate(
        rows,
        "0 provenance",
        _check_provenance(
            audit,
            inventory=inventory,
            artifact_paths=artifact_paths,
            expected_sha256=expected_sha256,
        ),
    )
    _check_tier0_safety_and_losses(audit, rows)
    _check_ood_unseen_categories(audit, rows)
    _check_tier1_suites_and_tails(audit, rows)
    _check_tier2_geometry_and_calibration(audit, rows)

    result: GateStatus = "FAIL" if "FAIL" in rows.values() else ("WARN" if "WARN" in rows.values() else "PASS")
    return CompressionParityReport(result=result, checks=rows)


def build_arg_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="compression_parity_gate", description=__doc__)
    ap.add_argument("--audit-json", type=Path, required=True, help="Path to compression parity audit JSON")
    ap.add_argument("--out", type=Path, default=None, help="Optional output path to write JSON gate report")
    ap.add_argument(
        "--inventory-json",
        type=Path,
        default=None,
        help="Optional inventory JSON containing expected artifact SHA-256 list under 'sha'",
    )
    ap.add_argument(
        "--artifact",
        type=Path,
        action="append",
        default=[],
        help="Optional artifact file path to hash and verify against expected SHA-256 (repeatable)",
    )
    ap.add_argument("--expected-sha256", type=str, default=None, help="Optional expected artifact SHA-256 hex digest")
    return ap


def main(argv: Sequence[str] | None = None) -> int:
    args = build_arg_parser().parse_args(list(argv) if argv is not None else None)
    audit_raw = cast(object, json.loads(cast(Path, args.audit_json).read_text(encoding="utf-8")))
    if not isinstance(audit_raw, Mapping):
        raise SystemExit("audit JSON must be a JSON object")

    inventory: Mapping[str, object] | None = None
    inv_path = cast(Path | None, args.inventory_json)
    if inv_path is not None:
        inv_raw = cast(object, json.loads(inv_path.read_text(encoding="utf-8")))
        if not isinstance(inv_raw, Mapping):
            raise SystemExit("inventory JSON must be a JSON object")
        inventory = cast(Mapping[str, object], inv_raw)

    report = evaluate_compression_parity(
        cast(Mapping[str, object], audit_raw),
        inventory=inventory,
        artifact_paths=cast(Sequence[Path], args.artifact),
        expected_sha256=cast(str | None, args.expected_sha256),
    )
    out_path = cast(Path | None, args.out)
    if out_path is not None:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(report.to_dict(), indent=2) + "\n", encoding="utf-8")

    print(report.result)
    for key, status in report.checks.items():
        print(f"{status} {key}")
    return 1 if report.result == "FAIL" else 0


if __name__ == "__main__":
    raise SystemExit(main())
