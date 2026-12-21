"""Privacy, allowlist, provenance, bit-reproducibility, & routing quality CI gate (Wave 2 ``S2``).

Exits non-zero if any hard release invariant fails:
1. **Privacy:** Zero raw query strings or user-ID columns in ``catalog.json``, ``vecs.npz``, manifests, or Track B
   ranking inputs; strict ``uniqExact(user_id) >= 50`` cell floor on all Track B ranking rows; zero
   ``generated_utc`` wall-clock timestamps inside ``vecs.npz``.
2. **Allowlist & Visibility:** Every row in ``catalog.json`` / ``vecs.npz`` resolves to an active CCC item;
   ``0`` ``search_visibility == "hidden"`` leaks (CCC or ``taxonomy.toml`` ``[catalog].hide``) and
   ``0`` web-only ``hub`` leaks.
3. **Provenance & Lean ``C2`` Contract:** Complete ``DSA-14`` ``release_manifest.json`` and 1:1
   ``Comfy-Org/cloud#22693`` ``search-bundle.json`` flat ``files[]`` parity.
4. **Bit-Reproducibility:** Normalized ZIP entry headers + optional ``--verify-reproducible`` dual-build
   exact SHA-256 assertion.
5. **Quality & Routing Regressions:** Loads ``catalog.json`` + ``vecs.npz`` with ``S1``'s ``TemplateSearchRouter``
   and verifies EN paraphrase, CJK (``"去掉背景"``), exact model (``"wan 2.2 14b"``), non-media refusal
   (``"write a sql database migration"``), and zero-hijack dictionary-word context guards.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import zipfile
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol, cast

import tomllib

_TS_ROOT = Path(__file__).resolve().parents[1]
for _extra_src in (
    _TS_ROOT,
    _TS_ROOT / "src",
):
    if _extra_src.is_dir() and str(_extra_src) not in sys.path:
        sys.path.insert(0, str(_extra_src))

for _blas_var in (
    "OPENBLAS_NUM_THREADS",
    "OMP_NUM_THREADS",
    "MKL_NUM_THREADS",
    "NUMEXPR_NUM_THREADS",
    "VECLIB_MAXIMUM_THREADS",
    "BLIS_NUM_THREADS",
):
    os.environ.setdefault(_blas_var, "1")

import numpy as np  # noqa: E402

from builder.build_search_data import (  # noqa: E402
    FORBIDDEN_RANKING_KEYS,
    HEX40_RE,
    RELEASE_MANIFEST_FORMAT,
    UNIX_REGULAR_FILE_ATTR,
    EncoderArtifactPaths,
    SearchBuildError,
    VecQuantMode,
    build_search_data,
    detect_encoder_format,
    resolve_encoder_artifacts,
    resolve_zip_datetime,
    validate_and_load_ranking_export,
    validate_c2_search_bundle_manifest,
    validate_model_version_matches_weights,
)
from builder.ccc_client import (  # noqa: E402
    HEX16_RE,
    CatalogSnapshot,
    CCCClientError,
    TaxonomyConfig,
    fetch_ccc_snapshot,
    load_fixture_snapshot,
    load_taxonomy_config,
)
from comfy_search_weights.stage import sha256_of_file  # noqa: E402
from comfy_template_search.encoder import SearchEncoder  # noqa: E402
from comfy_template_search.granite_numpy import load_search_encoder  # noqa: E402
from comfy_template_search.hardware import HardwareProfile  # noqa: E402
from comfy_template_search.router import (  # noqa: E402
    REGION_HULL_NPZ_KEYS,
    QueryEncoder,
    RouteAction,
    SearchHit,
    SearchRequest,
    TemplateSearchRouter,
)
from comfy_template_search.worker import LoadedSearchWorker, execute_protocol2_search  # noqa: E402

_PRECOMPUTED_REGION_VEC_KEY_RE = re.compile(r"^(?:reg__)?[a-z0-9][a-z0-9_-]*__(?:pos|neg)$")
_PRECOMPUTED_REGION_SCALE_KEY_RE = re.compile(r"^(?:reg__)?[a-z0-9][a-z0-9_-]*__(?:pos|neg)_scale$")
_PRECOMPUTED_REGION_SHA_KEY_RE = re.compile(r"^(?:reg__)?[a-z0-9][a-z0-9_-]*__sha$")

ALLOWED_NPZ_KEYS: frozenset[str] = (
    frozenset({
        "anti_vecs",
        "anti_vecs_scale",
        "ccc_snapshot_id",
        "h4_agent_keys",
        "h4_agent_vecs",
        "h4_agent_vecs_scale",
        "h4_proto_vecs",
        "h4_proto_vecs_scale",
        "has_anti",
        "name_vecs",
        "name_vecs_scale",
        "quality_score",
        "task_vecs",
        "task_vecs_scale",
        "track_b_cloud_score",
        "track_b_interleaved_score",
        "track_b_local_score",
        "vec_content_hashes",
        "vec_embed_fingerprints",
    })
    | REGION_HULL_NPZ_KEYS
)
ALLOWED_CATALOG_ROW_KEYS: frozenset[str] = frozenset({
    "accepts_zero_files",
    "aliases",
    "available_surfaces",
    "content_hash",
    "date",
    "disk_gb",
    "editorial_boost",
    "embed_fingerprint",
    "hardware_provenance",
    "input_modalities",
    "inputs_str",
    "is_app",
    "min_comfyui_version",
    "models",
    "name",
    "name_text",
    "open_source",
    "output_modality",
    "prompt_target",
    "quality_score",
    "recency",
    "reliability_demoted",
    "requires_hf_auth",
    "resident_gb",
    "resource_uid",
    "sample_searches",
    "search_visibility",
    "supported_backends",
    "supported_versions",
    "task_category",
    "task_text",
    "template_kind",
    "template_name",
    "title",
    "track_b_cloud_score",
    "track_b_interleaved_score",
    "track_b_local_score",
    "vec_idx",
    "vram_bound",
    "workflow_sha256",
    "workflow_uid",
})
LEGACY_HARDWARE_ROW_KEYS: frozenset[str] = frozenset({
    "min_vram_gb",
    "rec_vram_gb",
    "min_ram_gb",
    "min_total_mem_gb",
})
REQUIRED_VRAM_BOUND_IDS: frozenset[str] = frozenset({
    "llm_qwen3vl_text_gen",
    "llm_qwen3_5_text_gen",
    "llm_gemma4_text_gen",
    "llm_qwen3_text_gen",
    "image_ideogram_4_6_text_to_image",
    "image_ideogram_4_6_image_edit",
})
FORBIDDEN_TIMESTAMP_NPZ_KEYS: frozenset[str] = frozenset({
    "generated_utc",
    "generated_at",
    "built_at",
    "created_at",
    "build_timestamp",
    "timestamp",
})
REQUIRED_DSA14_KEYS: tuple[str, ...] = (
    "builder_git_sha",
    "model_version",
    "weights_sha256",
    "tokenizer_sha256",
    "taxonomy_sha256",
    "ccc_snapshot_id",
    "card_count",
    "catalog_sha256",
    "catalog_bytes",
    "vecs_sha256",
    "vecs_bytes",
)
SUPPORTED_EVAL_SUITE_SCHEMAS: frozenset[str] = frozenset({"fta-s2-eval-suite/v1"})
S2_DEMAND_CI_SUITE_PATH: Path = Path(__file__).resolve().with_name("s2_top50_demand_ci_suite.json")
S2_FORENSIC_CI_SUITE_PATH: Path = Path(__file__).resolve().with_name("s2_forensic_regression_suite.json")


class GateCheckFailure(RuntimeError):
    """Raised when a privacy, visibility, provenance, reproducibility, or quality gate fails."""


@dataclass(frozen=True)
class QualityCase:
    """Declarative routing regression assertion evaluated against ``TemplateSearchRouter``."""

    name: str
    query: str
    expected_action: RouteAction
    expected_name_override: bool | None = None
    any_top3_substring: tuple[str, ...] = ()
    top1_substring: str | None = None
    require_empty_results: bool = False
    min_fallback_templates: int = 0


DEFAULT_QUALITY_CASES: tuple[QualityCase, ...] = (
    QualityCase(
        name="en_paraphrase_remove_bg",
        query="cut out the product from the background onto a transparent image",
        expected_action="prefer",
        any_top3_substring=("background", "birefnet", "rmbg", "cutout"),
    ),
    QualityCase(
        name="cjk_remove_bg",
        query="去掉背景",
        expected_action="prefer",
        any_top3_substring=("background", "birefnet", "rmbg"),
    ),
    QualityCase(
        name="exact_model_wan_2_2_14b",
        query="wan 2.2 14b",
        expected_action="prefer",
        expected_name_override=True,
        top1_substring="wan",
    ),
    QualityCase(
        name="non_media_refusal_sql_migration",
        query="write a sql database migration",
        expected_action="handoff_to_agent",
        expected_name_override=False,
        require_empty_results=True,
        min_fallback_templates=1,
    ),
    QualityCase(
        name="non_media_refusal_weather",
        query="what's the weather",
        expected_action="handoff_to_agent",
        expected_name_override=False,
        require_empty_results=True,
        min_fallback_templates=1,
    ),
    QualityCase(
        name="zero_hijack_topaz_gemstone",
        query="a topaz gemstone ring macro photo",
        expected_action="prefer",
        expected_name_override=False,
    ),
    QualityCase(
        name="zero_hijack_fashion_runway",
        query="a fashion model walking down the runway slow motion video",
        expected_action="prefer",
        expected_name_override=False,
    ),
    QualityCase(
        name="zero_hijack_spanish_sol",
        query="un paisaje al sol con montañas portrait photo",
        expected_action="prefer",
        expected_name_override=False,
    ),
)


@dataclass(frozen=True)
class SearchCIGateReport:
    """Structured pass receipt returned by ``run_search_ci_gate``."""

    ok: bool
    card_count: int
    catalog_sha256: str
    catalog_bytes: int
    vecs_sha256: str
    vecs_bytes: int
    snapshot_id: str
    reproducibility_verified: bool
    quality_cases_passed: int
    quality_receipts: Mapping[str, Mapping[str, object]]
    has_region_hull: bool = False

    def to_dict(self) -> dict[str, object]:
        return {
            "ok": self.ok,
            "card_count": self.card_count,
            "catalog_sha256": self.catalog_sha256,
            "catalog_bytes": self.catalog_bytes,
            "vecs_sha256": self.vecs_sha256,
            "vecs_bytes": self.vecs_bytes,
            "snapshot_id": self.snapshot_id,
            "has_region_hull": self.has_region_hull,
            "reproducibility_verified": self.reproducibility_verified,
            "quality_cases_passed": self.quality_cases_passed,
            "quality_receipts": {k: dict(v) for k, v in self.quality_receipts.items()},
        }


def _load_npz_strict(bank_path: Path) -> tuple[dict[str, np.ndarray], list[zipfile.ZipInfo]]:
    if not bank_path.is_file():
        raise GateCheckFailure(f"missing vecs.npz: {bank_path}")
    try:
        with zipfile.ZipFile(bank_path, mode="r") as zf:
            infos = list(zf.infolist())
            arrays: dict[str, np.ndarray] = {}
            for info in infos:
                if not info.filename.endswith(".npy"):
                    raise GateCheckFailure(f"{bank_path}: non-.npy entry {info.filename!r} is forbidden")
                key = info.filename[:-4]
                with zf.open(info.filename, mode="r") as fp:
                    arr = np.lib.format.read_array(fp, allow_pickle=False)
                if arr.dtype.kind == "O":
                    raise GateCheckFailure(f"{bank_path}: object dtype array {key!r} is forbidden")
                arrays[key] = arr
            return arrays, infos
    except (OSError, ValueError, zipfile.BadZipFile) as e:
        raise GateCheckFailure(f"{bank_path}: invalid or pickle-contaminated .npz archive: {e}") from e


def _scan_json_for_privacy_leaks(obj: object, label: str) -> None:
    if isinstance(obj, Mapping):
        for raw_k, val in cast(Mapping[object, object], obj).items():
            k_low = str(raw_k).strip().lower()
            if k_low in FORBIDDEN_RANKING_KEYS or "raw_quer" in k_low or "query_text" in k_low:
                raise GateCheckFailure(f"privacy violation in {label}: forbidden key {raw_k!r}")
            _scan_json_for_privacy_leaks(val, f"{label}.{raw_k}")
    elif isinstance(obj, list):
        for idx, elem in enumerate(cast(list[object], obj)):
            _scan_json_for_privacy_leaks(elem, f"{label}[{idx}]")


def _is_valid_precomputed_region_array(key: str, arr: np.ndarray) -> bool:
    if _PRECOMPUTED_REGION_VEC_KEY_RE.match(key):
        return arr.ndim == 2 and arr.dtype in (np.dtype("<f2"), np.dtype("<f4"), np.dtype("i1"))
    if _PRECOMPUTED_REGION_SCALE_KEY_RE.match(key):
        return arr.ndim in (1, 2) and arr.dtype in (np.dtype("<f2"), np.dtype("<f4"))
    if _PRECOMPUTED_REGION_SHA_KEY_RE.match(key) and arr.size == 1:
        vals = cast(list[object], arr.reshape(-1).tolist())
        return bool(vals) and bool(HEX16_RE.match(str(vals[0])))
    return False


def _verify_npz_privacy_and_zip_headers(
    bank_path: Path,
    arrays: Mapping[str, np.ndarray],
    infos: Sequence[zipfile.ZipInfo],
    *,
    source_date_epoch: int | None = None,
) -> None:
    for key in arrays:
        k_low = key.lower()
        if k_low in FORBIDDEN_TIMESTAMP_NPZ_KEYS:
            raise GateCheckFailure(f"bit-reproducibility violation: wall-clock key {key!r} inside {bank_path}")
        if k_low in FORBIDDEN_RANKING_KEYS or "query" in k_low or "user_id" in k_low:
            raise GateCheckFailure(f"privacy violation: raw-query or user-ID key {key!r} inside {bank_path}")
        if key not in ALLOWED_NPZ_KEYS and not _is_valid_precomputed_region_array(key, arrays[key]):
            raise GateCheckFailure(f"schema/privacy violation: unapproved .npz column {key!r} inside {bank_path}")

    filenames = [info.filename for info in infos]
    if filenames != sorted(filenames):
        raise GateCheckFailure(f"bit-reproducibility violation: unsorted ZIP entries in {bank_path}")

    expected_dt = resolve_zip_datetime(source_date_epoch)
    for info in infos:
        if info.date_time != expected_dt:
            raise GateCheckFailure(
                f"bit-reproducibility violation on {info.filename!r}: ZIP date_time {info.date_time} != {expected_dt}"
            )
        if info.create_system != 3 or info.external_attr != UNIX_REGULAR_FILE_ATTR:
            raise GateCheckFailure(
                f"bit-reproducibility violation on {info.filename!r}: non-normalized create_system/external_attr"
            )


def _arr_strs(arr: np.ndarray) -> list[str]:
    return [str(x) for x in cast(list[object], arr.tolist())]


def _check_one_bank_row_allowlist(  # noqa: PLR0913
    *,
    idx: int,
    nm: str,
    uid: str,
    tnm: str,
    vis: str,
    seen_uids: set[str],
    snapshot: CatalogSnapshot,
    taxonomy: TaxonomyConfig,
) -> None:
    if not nm or not uid:
        raise GateCheckFailure(f"row {idx}: empty name ({nm!r}) or resource_uid ({uid!r})")
    if uid in seen_uids:
        raise GateCheckFailure(f"row {idx}: duplicate resource_uid {uid!r} in catalog.json / vecs.npz")
    seen_uids.add(uid)

    if vis == "hidden":
        raise GateCheckFailure(f"visibility leak at row {idx} ({nm!r}): search_visibility == 'hidden'")
    all_hidden_names = snapshot.hidden_names | taxonomy.hidden_ids
    if uid in snapshot.hidden_uids or nm in all_hidden_names or (tnm and tnm in all_hidden_names):
        raise GateCheckFailure(f"visibility leak at row {idx} ({nm!r}, uid={uid!r}): hidden item leaked into bank")

    if uid in snapshot.hub_only_uids or nm in snapshot.hub_only_names or (tnm and tnm in snapshot.hub_only_names):
        raise GateCheckFailure(f"surface leak at row {idx} ({nm!r}, uid={uid!r}): web-only hub item leaked into bank")

    if uid not in snapshot.active_uids and nm not in snapshot.active_names:
        raise GateCheckFailure(f"allowlist violation at row {idx} ({nm!r}, uid={uid!r}): not an active CCC item")


def _verify_catalog_row_schema(
    idx: int,
    row: Mapping[str, object],
    expected_hash: str,
    expected_embed_fp: str | None = None,
) -> tuple[str, str, str, str]:
    for key in row:
        k_low = key.lower()
        if k_low in FORBIDDEN_TIMESTAMP_NPZ_KEYS:
            raise GateCheckFailure(f"bit-reproducibility violation: wall-clock key {key!r} in catalog.json rows[{idx}]")
        if k_low in FORBIDDEN_RANKING_KEYS or "query" in k_low or "user_id" in k_low:
            raise GateCheckFailure(f"privacy violation: raw-query or user-ID key {key!r} in catalog.json rows[{idx}]")
        if key not in ALLOWED_CATALOG_ROW_KEYS:
            raise GateCheckFailure(f"schema/privacy violation: unapproved key {key!r} in catalog.json rows[{idx}]")
    if row.get("vec_idx") != idx:
        raise GateCheckFailure(f"catalog.json rows[{idx}].vec_idx {row.get('vec_idx')!r} != {idx}")
    c_hash = str(row.get("content_hash") or "").strip()
    if not c_hash or c_hash != expected_hash:
        raise GateCheckFailure(f"catalog.json rows[{idx}].content_hash {c_hash!r} != vecs.npz {expected_hash!r}")
    if expected_embed_fp is not None:
        e_fp = str(row.get("embed_fingerprint") or "").strip()
        if not e_fp or e_fp != expected_embed_fp:
            raise GateCheckFailure(
                f"catalog.json rows[{idx}].embed_fingerprint {e_fp!r} != vecs.npz {expected_embed_fp!r}"
            )
    nm = str(row.get("name") or "").strip()
    uid = str(row.get("resource_uid") or "").strip()
    tnm = str(row.get("template_name") or "").strip()
    vis = str(row.get("search_visibility") or "").strip().lower()
    return nm, uid, tnm, vis


def _load_and_verify_catalog_rows(catalog_path: Path) -> list[object]:
    cat_doc = _load_json_object(catalog_path, "catalog.json")
    for top_k in cat_doc:
        if top_k.lower() in FORBIDDEN_TIMESTAMP_NPZ_KEYS:
            raise GateCheckFailure(f"bit-reproducibility violation: wall-clock key {top_k!r} in catalog.json")
    if cat_doc.get("schema_version") != 1:
        raise GateCheckFailure(f"catalog.json unexpected schema_version {cat_doc.get('schema_version')!r}")
    expected_canonical = (
        json.dumps(dict(cat_doc), ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"
    ).encode()
    if catalog_path.read_bytes() != expected_canonical:
        raise GateCheckFailure("bit-reproducibility violation: catalog.json is not compact sorted-key UTF-8 JSON")
    rows_obj = cat_doc.get("rows")
    if not isinstance(rows_obj, list) or not rows_obj:
        raise GateCheckFailure("catalog.json contains 0 rows")
    return cast(list[object], rows_obj)


def _verify_allowlist_and_visibility(
    catalog_path: Path,
    arrays: Mapping[str, np.ndarray],
    snapshot: CatalogSnapshot,
    taxonomy: TaxonomyConfig,
) -> int:
    rows_obj = _load_and_verify_catalog_rows(catalog_path)
    for req_col in ("task_vecs", "name_vecs", "vec_content_hashes", "vec_embed_fingerprints"):
        if req_col not in arrays:
            raise GateCheckFailure(f"vecs.npz missing required column {req_col!r}")

    vec_hashes = _arr_strs(arrays["vec_content_hashes"])
    vec_embed_fps = _arr_strs(arrays["vec_embed_fingerprints"])
    n = len(rows_obj)
    if (
        len(vec_hashes) != n
        or len(vec_embed_fps) != n
        or arrays["task_vecs"].shape[0] != n
        or arrays["name_vecs"].shape[0] != n
    ):
        raise GateCheckFailure("catalog.json rows length does not match vecs.npz matrix/hash row count")

    seen_uids: set[str] = set()
    for idx, elem in enumerate(rows_obj):
        if not isinstance(elem, Mapping):
            raise GateCheckFailure(f"catalog.json rows[{idx}] must be an object")
        nm, uid, tnm, vis = _verify_catalog_row_schema(
            idx, cast(Mapping[str, object], elem), vec_hashes[idx], vec_embed_fps[idx]
        )
        _check_one_bank_row_allowlist(
            idx=idx,
            nm=nm,
            uid=uid,
            tnm=tnm,
            vis=vis,
            seen_uids=seen_uids,
            snapshot=snapshot,
            taxonomy=taxonomy,
        )
    return n


def _load_json_object(path: Path, label: str, *, scan_privacy: bool = True) -> Mapping[str, object]:
    if not path.is_file():
        raise GateCheckFailure(f"missing {label}: {path}")
    try:
        parsed = cast(object, json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError) as e:
        raise GateCheckFailure(f"{path}: invalid {label} JSON: {e}") from e
    if not isinstance(parsed, Mapping):
        raise GateCheckFailure(f"{path}: {label} must be a JSON object")
    doc = cast(Mapping[str, object], parsed)
    if scan_privacy:
        _scan_json_for_privacy_leaks(doc, label)
    return doc


def _verify_dsa14_release_doc(  # noqa: PLR0913
    rel_doc: Mapping[str, object],
    *,
    w_sha: str,
    t_sha: str,
    taxonomy_sha: str,
    expected_encoder_format: str,
    row_count: int,
    catalog_sha: str,
    catalog_bytes: int,
    vecs_sha: str,
    vecs_bytes: int,
    ranking_sync_id: str | None,
    ranking_sha256: str | None,
) -> str:
    if rel_doc.get("format") != RELEASE_MANIFEST_FORMAT:
        raise GateCheckFailure(f"release_manifest.json unexpected format {rel_doc.get('format')!r}")
    for key in REQUIRED_DSA14_KEYS:
        if key not in rel_doc or rel_doc[key] is None:
            raise GateCheckFailure(f"DSA-14 provenance missing required key {key!r} in release_manifest.json")

    git_sha = str(rel_doc["builder_git_sha"])
    if not HEX40_RE.match(git_sha):
        raise GateCheckFailure(f"DSA-14 builder_git_sha {git_sha!r} is not a 40-char lowercase hex SHA")

    expected_pairs: tuple[tuple[str, object, object], ...] = (
        ("encoder_format", rel_doc.get("encoder_format"), expected_encoder_format),
        ("weights_sha256", rel_doc.get("weights_sha256"), w_sha),
        ("tokenizer_sha256", rel_doc.get("tokenizer_sha256"), t_sha),
        ("taxonomy_sha256", rel_doc.get("taxonomy_sha256"), taxonomy_sha),
        ("card_count", rel_doc.get("card_count"), row_count),
        ("catalog_sha256", rel_doc.get("catalog_sha256"), catalog_sha),
        ("catalog_bytes", rel_doc.get("catalog_bytes"), catalog_bytes),
        ("vecs_sha256", rel_doc.get("vecs_sha256"), vecs_sha),
        ("vecs_bytes", rel_doc.get("vecs_bytes"), vecs_bytes),
    )
    for field_name, got, want in expected_pairs:
        if got != want:
            raise GateCheckFailure(f"DSA-14 release_manifest.{field_name} mismatch: {got!r} != {want!r}")

    snap_id = str(rel_doc["ccc_snapshot_id"])
    if not HEX16_RE.match(snap_id):
        raise GateCheckFailure(f"DSA-14 ccc_snapshot_id {snap_id!r} must be 16 lowercase hex chars")

    if ranking_sync_id is not None and (
        rel_doc.get("ranking_sync_id") != ranking_sync_id or rel_doc.get("ranking_export_sha256") != ranking_sha256
    ):
        raise GateCheckFailure("DSA-14 ranking_sync_id / ranking_export_sha256 mismatch in release_manifest.json")
    return snap_id


def _verify_dsa14_and_c2_manifests(  # noqa: PLR0913
    *,
    release_manifest_path: Path,
    c2_bundle_path: Path,
    catalog_sha: str,
    catalog_bytes: int,
    vecs_sha: str,
    vecs_bytes: int,
    row_count: int,
    artifacts: EncoderArtifactPaths,
    taxonomy: TaxonomyConfig,
    ranking_sync_id: str | None,
    ranking_sha256: str | None,
    allow_local_http: bool,
) -> str:
    rel_doc = _load_json_object(release_manifest_path, "release_manifest.json")
    c2_doc = _load_json_object(c2_bundle_path, "search-bundle.json")

    w_sha, w_bytes = sha256_of_file(artifacts.weights_path)
    t_sha, t_bytes = sha256_of_file(artifacts.tokenizer_path)
    terms_sha, terms_bytes = sha256_of_file(artifacts.terms_path)
    notice_sha, notice_bytes = sha256_of_file(artifacts.notice_path)

    snap_id = _verify_dsa14_release_doc(
        rel_doc,
        w_sha=w_sha,
        t_sha=t_sha,
        taxonomy_sha=taxonomy.sha256,
        expected_encoder_format=detect_encoder_format(artifacts.weights_path),
        row_count=row_count,
        catalog_sha=catalog_sha,
        catalog_bytes=catalog_bytes,
        vecs_sha=vecs_sha,
        vecs_bytes=vecs_bytes,
        ranking_sync_id=ranking_sync_id,
        ranking_sha256=ranking_sha256,
    )
    try:
        validate_model_version_matches_weights(str(rel_doc.get("model_version") or ""), artifacts.weights_path)
    except SearchBuildError as e:
        raise GateCheckFailure(f"DSA-14 model_version / weights magic mismatch: {e}") from e

    try:
        validate_c2_search_bundle_manifest(c2_doc, allow_local_http=allow_local_http)
    except SearchBuildError as e:
        raise GateCheckFailure(f"Lean C2 search-bundle.json validation failed: {e}") from e

    if c2_doc.get("snapshot_id") != snap_id:
        raise GateCheckFailure(f"C2 snapshot_id {c2_doc.get('snapshot_id')!r} != {snap_id!r}")
    if c2_doc.get("model_version") != rel_doc.get("model_version"):
        raise GateCheckFailure("C2 model_version does not match release_manifest.json")

    want_files: dict[str, tuple[str, int]] = {
        "weights.bin": (w_sha, w_bytes),
        "tokenizer.model": (t_sha, t_bytes),
        "catalog.json": (catalog_sha, catalog_bytes),
        "vecs.npz": (vecs_sha, vecs_bytes),
        "taxonomy.toml": (taxonomy.sha256, len(taxonomy.raw_bytes)),
        "GEMMA_TERMS_OF_USE.txt": (terms_sha, terms_bytes),
        "NOTICE": (notice_sha, notice_bytes),
    }
    for entry_obj in cast(list[object], c2_doc["files"]):
        entry = cast(Mapping[str, object], entry_obj)
        rel_p = str(entry["path"])
        exp_sha, exp_bytes = want_files[rel_p]
        if entry.get("sha256") != exp_sha or entry.get("bytes") != exp_bytes:
            raise GateCheckFailure(f"C2 search-bundle.json digest/bytes mismatch on {rel_p!r}")
    return snap_id


def _optional_bool(c: Mapping[str, object], key: str, where: str) -> bool | None:
    val = c.get(key)
    if val is None:
        return None
    if not isinstance(val, bool):
        raise GateCheckFailure(f"{where}: {key!r} must be a boolean, got {val!r}")
    return val


def _optional_non_negative_int(c: Mapping[str, object], key: str, where: str) -> int:
    val = c.get(key, 0)
    if isinstance(val, bool) or not isinstance(val, int) or val < 0:
        raise GateCheckFailure(f"{where}: {key!r} must be a non-negative integer, got {val!r}")
    return val


def _optional_substring_list(c: Mapping[str, object], key: str, where: str) -> tuple[str, ...]:
    val = c.get(key)
    if val is None:
        return ()
    if not isinstance(val, list):
        raise GateCheckFailure(f"{where}: {key!r} must be a list of strings")
    items = cast(list[object], val)
    if not all(isinstance(x, str) and x.strip() for x in items):
        raise GateCheckFailure(f"{where}: {key!r} must contain only non-empty strings")
    return tuple(str(x).strip().lower() for x in items)


def _parse_quality_case(c: Mapping[str, object], idx: int, suite_label: str) -> QualityCase:
    where = f"{suite_label}: cases[{idx}]"
    query = c.get("query")
    if not isinstance(query, str) or not query.strip():
        raise GateCheckFailure(f"{where}: 'query' must be a non-empty string")
    act = str(c.get("expected_action") or "prefer")
    if act not in ("prefer", "closest_alternatives", "handoff_to_agent"):
        raise GateCheckFailure(f"{suite_label}: invalid expected_action {act!r}")
    top1_raw = c.get("top1_substring")
    if top1_raw is not None and (not isinstance(top1_raw, str) or not top1_raw.strip()):
        raise GateCheckFailure(f"{where}: 'top1_substring' must be a non-empty string")
    return QualityCase(
        name=str(c.get("name") or f"case_{idx}"),
        query=query,
        expected_action=act,
        expected_name_override=_optional_bool(c, "expected_name_override", where),
        any_top3_substring=_optional_substring_list(c, "any_top3_substring", where),
        top1_substring=top1_raw.strip().lower() if isinstance(top1_raw, str) else None,
        require_empty_results=bool(_optional_bool(c, "require_empty_results", where)),
        min_fallback_templates=_optional_non_negative_int(c, "min_fallback_templates", where),
    )


def _load_custom_quality_cases(eval_suite_path: Path) -> tuple[tuple[QualityCase, ...], float]:
    """Parse an ``--eval-suite`` JSON (``{"schema"?, "min_pass_rate"?, "cases": [...]}``) into ``QualityCase``s.

    Accepts both the original unversioned suite layout and ``fta-s2-eval-suite/v1``
    (``eval/s2_top50_demand_ci_suite.json``); case keys mirror ``QualityCase`` field names.
    """
    doc = _load_json_object(eval_suite_path, "eval_suite", scan_privacy=False)
    schema = doc.get("schema")
    if schema is not None and schema not in SUPPORTED_EVAL_SUITE_SCHEMAS:
        raise GateCheckFailure(f"{eval_suite_path}: unsupported eval suite schema {schema!r}")
    min_rate_raw = doc.get("min_pass_rate", 1.0)
    min_pass_rate = (
        float(min_rate_raw) if isinstance(min_rate_raw, (int, float)) and not isinstance(min_rate_raw, bool) else 1.0
    )
    if not 0.0 <= min_pass_rate <= 1.0:
        raise GateCheckFailure(f"{eval_suite_path}: min_pass_rate must be within [0, 1], got {min_pass_rate}")
    cases_raw = doc.get("cases")
    if not isinstance(cases_raw, list) or not cases_raw:
        raise GateCheckFailure(f"{eval_suite_path}: 'cases' must be a non-empty list")
    out: list[QualityCase] = []
    seen_names: set[str] = set()
    for idx, elem in enumerate(cast(list[object], cases_raw)):
        if not isinstance(elem, Mapping):
            raise GateCheckFailure(f"{eval_suite_path}: cases[{idx}] must be an object")
        case = _parse_quality_case(cast(Mapping[str, object], elem), idx, str(eval_suite_path))
        if case.name in seen_names:
            raise GateCheckFailure(f"{eval_suite_path}: duplicate case name {case.name!r}")
        seen_names.add(case.name)
        out.append(case)
    return tuple(out), min_pass_rate


def _check_hits_against_allowlist(
    case_name: str,
    hits: Sequence[SearchHit],
    snapshot: CatalogSnapshot,
) -> str | None:
    for hit in hits:
        if hit.id in snapshot.hidden_names or (hit.resource_uid and hit.resource_uid in snapshot.hidden_uids):
            return f"{case_name}: hidden item {hit.id!r} leaked in router response"
        if hit.id in snapshot.hub_only_names or (hit.resource_uid and hit.resource_uid in snapshot.hub_only_uids):
            return f"{case_name}: web-only hub item {hit.id!r} leaked in router response"
        if hit.resource_uid and hit.resource_uid not in snapshot.active_uids:
            return f"{case_name}: hit {hit.id!r} returned unknown resource_uid {hit.resource_uid!r}"
    return None


def _check_case_ranking_expectations(
    case: QualityCase,
    top3_ids: Sequence[str],
    top3_titles: Sequence[str],
) -> str | None:
    if case.top1_substring is not None:
        top1_hay = f"{top3_ids[0]} {top3_titles[0]}".lower() if top3_ids else ""
        if case.top1_substring.lower() not in top1_hay:
            return f"{case.name}: top1 {list(top3_ids[:1])} missing {case.top1_substring!r}"
    if case.any_top3_substring:
        top3_hay = " ".join(f"{i} {t}" for i, t in zip(top3_ids, top3_titles, strict=True)).lower()
        if not any(sub.lower() in top3_hay for sub in case.any_top3_substring):
            return f"{case.name}: top3 {list(top3_ids)} matched none of {case.any_top3_substring}"
    return None


def _check_refused_fallbacks_lack_best_match(
    router: TemplateSearchRouter,
    case: QualityCase,
    fallbacks: Sequence[SearchHit],
) -> str | None:
    for idx, fb_hit in enumerate(fallbacks):
        if fb_hit.editorial_pin_slot is not None:
            return f"{case.name}: refused fallback[{idx}] ({fb_hit.id!r}) carries editorial_pin_slot"
    shim_worker = LoadedSearchWorker(
        bundle_dir=Path("."),
        version="0.1.0",
        catalog=router.ccc_snapshot_id or "ccc-gate",
        encoder=cast(SearchEncoder, router.enc),
        router=router,
        precision="i8",
    )
    wire_res = execute_protocol2_search(shim_worker, {"query": case.query, "top_k": 10})
    if wire_res.get("answer") not in ("agent", "nothing_fits", "not_a_request"):
        return f"{case.name}: protocol-2 refusal answer {wire_res.get('answer')!r} is not a refusal"
    wire_fbs = cast(list[dict[str, object]], wire_res.get("fallback_templates", []))
    for fb_idx, wire_fb in enumerate(wire_fbs):
        why_tags = cast(list[str], wire_fb.get("why", []))
        if "best_match" in why_tags:
            return f"{case.name}: refused fallback[{fb_idx}] ({wire_fb.get('id')!r}) stamped best_match ({why_tags})"
    return None


def _evaluate_one_quality_case(
    router: TemplateSearchRouter,
    case: QualityCase,
    snapshot: CatalogSnapshot,
) -> tuple[bool, str, dict[str, object]]:
    res = router.search(SearchRequest(query=case.query, top_k=10))
    top3_ids = [h.id for h in res.results[:3]]
    top3_titles = [h.title for h in res.results[:3]]
    receipt: dict[str, object] = {
        "query": case.query,
        "action": res.action,
        "matched_region": res.matched_region,
        "name_override": res.name_override,
        "top3_ids": top3_ids,
        "fallback_count": len(res.fallback_templates),
    }

    leak_err = _check_hits_against_allowlist(case.name, [*res.results, *res.fallback_templates], snapshot)
    if leak_err is not None:
        return False, leak_err, receipt

    if res.action != case.expected_action:
        return False, f"{case.name}: action {res.action!r} != expected {case.expected_action!r}", receipt
    if case.expected_name_override is not None and res.name_override is not case.expected_name_override:
        return (
            False,
            f"{case.name}: name_override {res.name_override} != expected {case.expected_name_override}",
            receipt,
        )
    if case.require_empty_results and res.results:
        return False, f"{case.name}: expected empty results on refusal, got {top3_ids}", receipt
    if not case.require_empty_results and case.expected_action == "prefer" and not res.results:
        return False, f"{case.name}: expected non-empty results for prefer action", receipt
    if len(res.fallback_templates) < case.min_fallback_templates:
        return (
            False,
            f"{case.name}: fallback_templates {len(res.fallback_templates)} < {case.min_fallback_templates}",
            receipt,
        )
    if res.action == "handoff_to_agent":
        fb_err = _check_refused_fallbacks_lack_best_match(router, case, res.fallback_templates)
        if fb_err is not None:
            return False, fb_err, receipt
        receipt["fallback_has_best_match"] = False
    rank_err = _check_case_ranking_expectations(case, top3_ids, top3_titles)
    if rank_err is not None:
        return False, rank_err, receipt
    return True, "", receipt


_CORE_BASICS_FORBIDDEN_REGIONS: frozenset[str] = frozenset({
    "nothing_fits",
    "bad_input",
    "other_output",
    "unmatched_semantic",
})

CORE_BASICS_CASES: tuple[tuple[str, str | None], ...] = (
    ("image", "image"),
    ("photo", "image"),
    ("picture", "image"),
    ("portrait", "image"),
    ("video", "video"),
    ("movie", "video"),
    ("animation", "video"),
    ("clip", "video"),
    ("audio", "audio"),
    ("music", "audio"),
    ("song", "audio"),
    ("sound", "audio"),
    ("voice", "audio"),
    ("speech", "audio"),
    ("3d", "3d"),
    ("mesh", "3d"),
    ("upscale", None),
    ("inpaint", None),
    ("outpaint", None),
    ("edit", None),
    ("relight", None),
    ("remove background", None),
    ("anime", None),
    ("art", "image"),
    ("logo", None),
    ("poster", None),
    ("avatar", None),
    ("lipsync", None),
    ("faceswap", None),
    ("controlnet", None),
    ("depth", None),
    ("pose", None),
    ("t2i", "image"),
    ("text to image", "image"),
    ("txt2img", "image"),
    ("t2v", "video"),
    ("text to video", "video"),
    ("i2v", "video"),
    ("image to video", "video"),
    ("i2i", "image"),
    ("image to image", "image"),
    ("v2v", "video"),
    ("r2v", "video"),
    ("tts", "audio"),
    ("sfx", "audio"),
)


def verify_core_basics_gate(
    router: TemplateSearchRouter,
    *,
    cases: Sequence[tuple[str, str | None]] = CORE_BASICS_CASES,
    min_results: int = 3,
) -> dict[str, Mapping[str, object]]:
    """Hard build-blocking 45-query Core Basics gate (#846)."""
    receipts: dict[str, Mapping[str, object]] = {}
    failures: list[str] = []
    for query, exp_mod in cases:
        res = router.search(SearchRequest(query=query, top_k=10))
        top1_mod = res.results[0].modality if res.results else None
        receipts[f"core_basic:{query}"] = {
            "query": query,
            "action": res.action,
            "matched_region": res.matched_region,
            "result_count": len(res.results),
            "top1_id": res.results[0].id if res.results else None,
            "top1_modality": top1_mod,
        }
        if res.action == "handoff_to_agent":
            failures.append(f"{query!r}: action='handoff_to_agent' (region={res.matched_region!r})")
        elif res.matched_region in _CORE_BASICS_FORBIDDEN_REGIONS:
            failures.append(f"{query!r}: forbidden matched_region={res.matched_region!r}")
        elif len(res.results) < min_results:
            failures.append(
                f"{query!r}: result_count={len(res.results)} < {min_results} (region={res.matched_region!r})"
            )
        elif exp_mod is not None and top1_mod != exp_mod:
            failures.append(
                f"{query!r}: top1_modality={top1_mod!r} != expected {exp_mod!r} "
                f"(top1={res.results[0].id!r}, region={res.matched_region!r})"
            )
    if failures:
        joined = "; ".join(failures[:12])
        raise GateCheckFailure(f"core basics gate failed ({len(failures)}/{len(cases)}): {joined}")
    return receipts


def _verify_routing_quality(  # noqa: PLR0913
    *,
    vecs_path: Path,
    catalog_path: Path,
    taxonomy_path: Path,
    artifacts: EncoderArtifactPaths,
    snapshot: CatalogSnapshot,
    encoder: QueryEncoder | None = None,
    quality_cases: Sequence[QualityCase] | None = None,
    min_pass_rate: float = 1.0,
    enforce_core_basics: bool = False,
) -> dict[str, Mapping[str, object]]:
    cases = tuple(quality_cases) if quality_cases is not None else DEFAULT_QUALITY_CASES
    if not cases:
        raise GateCheckFailure("quality gate requires at least 1 routing regression case")

    with tempfile.TemporaryDirectory(prefix="fta-s2-gate-") as td:
        cache_dir = Path(td)
        owned_enc: SearchEncoder | None = None
        if encoder is not None:
            active_enc: QueryEncoder = encoder
        else:
            owned_enc = load_search_encoder(
                artifacts.weights_path,
                artifacts.tokenizer_path,
                precision="i8",
                cache_dir=cache_dir,
                verify=True,
            )
            active_enc = owned_enc
        try:
            router = TemplateSearchRouter(
                active_enc,
                vecs_path,
                taxonomy_path,
                cache_dir=cache_dir,
                catalog_json=catalog_path,
            )
            receipts: dict[str, Mapping[str, object]] = {}
            failures: list[str] = []
            passed = 0
            for case in cases:
                ok, err_msg, rec = _evaluate_one_quality_case(router, case, snapshot)
                receipts[case.name] = rec
                if ok:
                    passed += 1
                else:
                    failures.append(err_msg)
            if enforce_core_basics:
                receipts.update(verify_core_basics_gate(router))
                receipts["astra_6_3_exact_title_self_retrieval"] = verify_exact_title_self_retrieval(
                    router, catalog_path
                )
                receipts["astra_6_3_monotonic_tier_invariant"] = verify_monotonic_tier_invariant(router)
                receipts["astra_6_3_explicit_identity_swap"] = verify_explicit_identity_swap_invariant(router)
                receipts["astra_6_3_counterfactual_intent"] = verify_counterfactual_intent_suite(router)
                receipts["f29_subject_swap_invariance"] = verify_subject_swap_invariance(router)
                receipts["f29_taxonomy_anti_self_conflicts"] = verify_taxonomy_anti_self_conflicts(
                    taxonomy_path, active_enc
                )
                receipts["forensic_regression_suite"] = verify_forensic_regression_suite(router)
        finally:
            if owned_enc is not None:
                owned_enc.close()

    pass_rate = passed / len(cases)
    if pass_rate < min_pass_rate or (min_pass_rate >= 1.0 and failures):
        joined = "; ".join(failures[:10])
        raise GateCheckFailure(
            f"routing quality gate failed ({passed}/{len(cases)} = {pass_rate:.2%} < {min_pass_rate:.2%}): {joined}"
        )
    return receipts


def _verify_dual_build_reproducibility(  # noqa: PLR0913
    *,
    target_catalog_sha256: str,
    target_vecs_sha256: str,
    taxonomy_path: Path,
    ccc_url: str | None,
    fixture_path: Path | None,
    overlay_path: Path | None,
    ranking_export_path: Path | None,
    artifacts: EncoderArtifactPaths,
    encoder: QueryEncoder | None,
    model_version: str,
    cdn_base_url: str,
    mirror_base_url: str | None,
    builder_git_sha: str | None,
    snapshot_id: str | None,
    locales: Sequence[str],
    source_date_epoch: int | None,
    allow_local_http: bool,
    validate_encoder_headers: bool,
    include_taxonomy_in_bundle: bool,
    prompt_targets_path: Path | None = None,
    region_hull_path: Path | None = None,
    popularity_scores_path: Path | None = None,
    quantize_vecs: VecQuantMode = "int8",
) -> None:
    with (
        tempfile.TemporaryDirectory(prefix="fta-s2-repro-a-") as dir_a,
        tempfile.TemporaryDirectory(prefix="fta-s2-repro-b-") as dir_b,
    ):
        res_a = build_search_data(
            out_dir=Path(dir_a),
            taxonomy_path=taxonomy_path,
            ccc_url=ccc_url,
            fixture_path=fixture_path,
            overlay_path=overlay_path,
            ranking_export_path=ranking_export_path,
            weights_path=artifacts.weights_path,
            tokenizer_path=artifacts.tokenizer_path,
            terms_path=artifacts.terms_path,
            notice_path=artifacts.notice_path,
            encoder=encoder,
            model_version=model_version,
            cdn_base_url=cdn_base_url,
            mirror_base_url=mirror_base_url,
            builder_git_sha=builder_git_sha,
            snapshot_id=snapshot_id,
            locales=locales,
            source_date_epoch=source_date_epoch,
            allow_local_http=allow_local_http,
            validate_encoder_headers=validate_encoder_headers,
            include_taxonomy_in_bundle=include_taxonomy_in_bundle,
            prompt_targets_path=prompt_targets_path,
            region_hull_path=region_hull_path,
            popularity_scores_path=popularity_scores_path,
            quantize_vecs=quantize_vecs,
        )
        res_b = build_search_data(
            out_dir=Path(dir_b),
            taxonomy_path=taxonomy_path,
            ccc_url=ccc_url,
            fixture_path=fixture_path,
            overlay_path=overlay_path,
            ranking_export_path=ranking_export_path,
            weights_path=artifacts.weights_path,
            tokenizer_path=artifacts.tokenizer_path,
            terms_path=artifacts.terms_path,
            notice_path=artifacts.notice_path,
            encoder=encoder,
            model_version=model_version,
            cdn_base_url=cdn_base_url,
            mirror_base_url=mirror_base_url,
            builder_git_sha=builder_git_sha,
            snapshot_id=snapshot_id,
            locales=locales,
            source_date_epoch=source_date_epoch,
            allow_local_http=allow_local_http,
            validate_encoder_headers=validate_encoder_headers,
            include_taxonomy_in_bundle=include_taxonomy_in_bundle,
            prompt_targets_path=prompt_targets_path,
            region_hull_path=region_hull_path,
            popularity_scores_path=popularity_scores_path,
            quantize_vecs=quantize_vecs,
        )
        if (
            res_a.catalog_sha256 != res_b.catalog_sha256
            or res_a.catalog_path.read_bytes() != res_b.catalog_path.read_bytes()
        ):
            raise GateCheckFailure(
                f"dual-build catalog.json reproducibility failed: {res_a.catalog_sha256} != {res_b.catalog_sha256}"
            )
        if res_a.vecs_sha256 != res_b.vecs_sha256 or res_a.vecs_path.read_bytes() != res_b.vecs_path.read_bytes():
            raise GateCheckFailure(
                f"dual-build vecs.npz reproducibility failed: {res_a.vecs_sha256} != {res_b.vecs_sha256}"
            )
        if res_a.catalog_sha256 != target_catalog_sha256 or res_a.vecs_sha256 != target_vecs_sha256:
            msg = (
                f"reproducibility mismatch vs target: rebuilt ({res_a.catalog_sha256}, {res_a.vecs_sha256}) "
                f"!= ({target_catalog_sha256}, {target_vecs_sha256})"
            )
            raise GateCheckFailure(msg)


_BROAD_PREFER_REGION_IDS: frozenset[str] = frozenset({"video_t2v", "visual_scene_dual", "video_audiovisual"})


def _is_broad_prefer_region(region_id: str) -> bool:
    return region_id.startswith("image_t2i_") or region_id in _BROAD_PREFER_REGION_IDS


def _absent_kw_matches_live_model(kw: str, live_model: str) -> bool:
    if kw == live_model:
        return True
    if any(ch.isdigit() for ch in kw):
        return False
    return live_model.startswith(f"{kw} ") or live_model.startswith(f"{kw}-") or live_model.startswith(f"{kw}_")


def _verify_app_visibility_and_absent_models(
    rows: Sequence[Mapping[str, object]],
    absent_kws: Sequence[str],
) -> None:
    live_models: list[tuple[str, str]] = []
    for row in rows:
        name = str(row.get("name") or "").strip()
        vis = str(row.get("search_visibility") or "normal").strip().lower()
        tkind = str(row.get("template_kind") or "").strip()
        is_app = (
            bool(row.get("is_app"))
            or tkind in ("hosted_app", "app", "app_workflow")
            or name.endswith(".app")
            or name.startswith("app:")
        )
        if is_app and vis != "normal":
            raise GateCheckFailure(f"static invariant failed: App {name!r} has search_visibility={vis!r} != 'normal'")
        if vis != "normal":
            continue
        raw_models = row.get("models")
        if isinstance(raw_models, list):
            live_models.extend((name, str(m).strip().lower()) for m in cast(list[object], raw_models) if str(m).strip())

    for kw in absent_kws:
        for row_name, m_low in live_models:
            if _absent_kw_matches_live_model(kw, m_low):
                raise GateCheckFailure(
                    f"static invariant failed: absent_models keyword {kw!r} matches live normal row "
                    f"{row_name!r} model {m_low!r}"
                )


def _verify_broad_region_local_floors(
    rows: Sequence[Mapping[str, object]],
    raw_regions: object,
) -> None:
    if not isinstance(raw_regions, list):
        return
    normal_locals = [
        r
        for r in rows
        if str(r.get("search_visibility") or "normal").strip().lower() == "normal" and bool(r.get("open_source", False))
    ]
    for reg_obj in cast(list[object], raw_regions):
        if not isinstance(reg_obj, Mapping):
            continue
        reg = cast(Mapping[str, object], reg_obj)
        rid = str(reg.get("id") or "").strip()
        if str(reg.get("action") or "prefer").strip() != "prefer" or not _is_broad_prefer_region(rid):
            continue
        raw_mods = reg.get("output_modalities")
        mods: set[str] = (
            {str(m).strip().lower() for m in cast(list[object], raw_mods) if str(m).strip()}
            if isinstance(raw_mods, list)
            else set()
        )
        local_mod = [r for r in normal_locals if not mods or str(r.get("output_modality") or "image").lower() in mods]
        if len(local_mod) < 4:
            continue
        raw_dem = reg.get("demote")
        demoted: set[str] = (
            {str(d).strip() for d in cast(list[object], raw_dem) if str(d).strip()}
            if isinstance(raw_dem, list)
            else set()
        )
        raw_in = reg.get("inputs")
        zero_only = isinstance(raw_in, list) and [str(x).strip() for x in cast(list[object], raw_in)] == ["none"]
        eligible = [
            r
            for r in local_mod
            if str(r.get("name") or "") not in demoted
            and (not zero_only or str(r.get("inputs_str") or "none") == "none" or bool(r.get("accepts_zero_files")))
        ]
        if len(eligible) < 4:
            raise GateCheckFailure(
                f"static invariant failed: broad prefer region {rid!r} has only {len(eligible)} eligible "
                f"local candidates (< 4) out of {len(local_mod)} local {sorted(mods)} rows"
            )


def _row_is_app_dict(row: Mapping[str, object]) -> bool:
    name = str(row.get("name") or "").strip()
    tkind = str(row.get("template_kind") or "").strip()
    return (
        bool(row.get("is_app"))
        or tkind in ("hosted_app", "app", "app_workflow")
        or name.endswith(".app")
        or name.startswith("app:")
    )


def _check_cohort_row_match(cohort_key: str, item_id: str, row: Mapping[str, object]) -> None:
    ck = cohort_key.lower()
    if "app" in ck and not _row_is_app_dict(row):
        raise GateCheckFailure(f"taxonomy consistency failed: cohort {cohort_key!r} contains non-App {item_id!r}")
    if "local" in ck and not bool(row.get("open_source", False)):
        raise GateCheckFailure(
            f"taxonomy consistency failed: local cohort {cohort_key!r} contains non-local {item_id!r}"
        )
    if ("partner" in ck or "cloud" in ck) and bool(row.get("open_source", False)):
        raise GateCheckFailure(f"taxonomy consistency failed: partner cohort {cohort_key!r} contains local {item_id!r}")
    mod = str(row.get("output_modality") or "image").strip().lower()
    if "dual" not in ck:
        if ("t2i" in ck or "image" in ck) and "video" not in ck and mod != "image":
            raise GateCheckFailure(
                f"taxonomy consistency failed: image cohort {cohort_key!r} item {item_id!r} has modality {mod!r}"
            )
        if ("t2v" in ck or "i2v" in ck or "video" in ck) and mod != "video":
            raise GateCheckFailure(
                f"taxonomy consistency failed: video cohort {cohort_key!r} item {item_id!r} has modality {mod!r}"
            )


def _verify_region_taxonomy_consistency(
    raw_regions: object,
    known_ids: set[str],
    *,
    check_stale_ids: bool,
) -> None:
    if not isinstance(raw_regions, list):
        return
    for reg_obj in cast(list[object], raw_regions):
        if not isinstance(reg_obj, Mapping):
            continue
        reg = cast(Mapping[str, object], reg_obj)
        rid = str(reg.get("id") or "").strip()
        raw_co = reg.get("cluster_order")
        raw_dem = reg.get("demote")
        co_ids = (
            [str(x).strip() for x in cast(list[object], raw_co) if str(x).strip()] if isinstance(raw_co, list) else []
        )
        dem_ids = (
            [str(x).strip() for x in cast(list[object], raw_dem) if str(x).strip()] if isinstance(raw_dem, list) else []
        )
        overlap = sorted(set(co_ids) & set(dem_ids))
        if overlap:
            raise GateCheckFailure(
                f"taxonomy consistency failed: region {rid!r} has cluster_order/demote overlap {overlap}"
            )
        if check_stale_ids:
            stale = [x for x in (*co_ids, *dem_ids) if x not in known_ids]
            if stale:
                raise GateCheckFailure(
                    f"taxonomy consistency failed: region {rid!r} references stale catalog IDs {stale[:8]}"
                )


def _verify_cohorts_consistency(
    raw_cohorts: object,
    row_by_id: Mapping[str, Mapping[str, object]],
    *,
    check_stale_ids: bool,
) -> None:
    if not isinstance(raw_cohorts, Mapping):
        return
    for ckey, raw_ids in cast(Mapping[str, object], raw_cohorts).items():
        if not isinstance(raw_ids, list):
            continue
        for item_obj in cast(list[object], raw_ids):
            item_id = str(item_obj).strip()
            if not item_id:
                continue
            row = row_by_id.get(item_id)
            if row is None:
                if check_stale_ids:
                    raise GateCheckFailure(
                        f"taxonomy consistency failed: cohort {ckey!r} references stale catalog ID {item_id!r}"
                    )
                continue
            _check_cohort_row_match(str(ckey), item_id, row)


def _verify_aliases_vs_absent(raw_aliases: object, absent_kws: Sequence[str]) -> None:
    if not isinstance(raw_aliases, Mapping) or not absent_kws:
        return
    absent_set = {kw.strip().lower() for kw in absent_kws if kw.strip()}
    for alias_key in cast(Mapping[str, object], raw_aliases):
        ak = str(alias_key).strip().lower()
        if ak in absent_set or any(_absent_kw_matches_live_model(kw, ak) for kw in absent_set):
            raise GateCheckFailure(
                f"taxonomy consistency failed: [aliases] key {alias_key!r} overlaps [catalog].absent_models"
            )


def _verify_catalog_section_ids(cat_sec: Mapping[str, object], known_ids: set[str]) -> None:
    for sec_name in ("rename", "aliases", "supported_versions", "modality_overrides"):
        sec_obj = cat_sec.get(sec_name)
        if not isinstance(sec_obj, Mapping):
            continue
        stale = [
            str(k).strip()
            for k in cast(Mapping[object, object], sec_obj)
            if str(k).strip() and str(k).strip() not in known_ids
        ]
        if stale:
            raise GateCheckFailure(
                f"taxonomy consistency failed: [catalog.{sec_name}] references stale catalog IDs {stale[:8]}"
            )


def _verify_overrides_consistency(raw_overrides: object, known_ids: set[str]) -> None:
    if not isinstance(raw_overrides, list):
        return
    stale: list[str] = []
    for ov_obj in cast(list[object], raw_overrides):
        if not isinstance(ov_obj, Mapping):
            continue
        ov = cast(Mapping[str, object], ov_obj)
        tmpl = ov.get("template")
        if isinstance(tmpl, str) and tmpl.strip() and tmpl.strip() not in known_ids:
            stale.append(tmpl.strip())
        tmpls = ov.get("templates")
        if isinstance(tmpls, list):
            for x in cast(list[object], tmpls):
                xs = str(x).strip()
                if xs and xs not in known_ids:
                    stale.append(xs)
    if stale:
        raise GateCheckFailure(f"taxonomy consistency failed: [[override]] references stale catalog IDs {stale[:8]}")


def verify_taxonomy_consistency(
    catalog_path: Path,
    taxonomy_path: Path,
    *,
    check_stale_ids: bool = True,
) -> None:
    """Enforce Astra 6.3 taxonomy consistency: 0 overlap, 0 cohort mismatch, 0 stale IDs, 0 alias/absent overlap."""
    cat_doc = _load_json_object(catalog_path, "catalog.json")
    rows = cast(list[Mapping[str, object]], cat_doc.get("rows") or [])
    tax_doc = cast(Mapping[str, object], tomllib.loads(taxonomy_path.read_text(encoding="utf-8")))
    row_by_id: dict[str, Mapping[str, object]] = {}
    for row in rows:
        for field in ("name", "template_name", "resource_uid"):
            val = str(row.get(field) or "").strip()
            if val:
                row_by_id[val] = row
    known_ids = set(row_by_id)
    cat_sec = cast(Mapping[str, object], tax_doc.get("catalog") or {})
    raw_absent = cat_sec.get("absent_models")
    absent_kws = (
        [str(x).strip().lower() for x in cast(list[object], raw_absent) if str(x).strip()]
        if isinstance(raw_absent, list)
        else []
    )
    _verify_region_taxonomy_consistency(tax_doc.get("region"), known_ids, check_stale_ids=check_stale_ids)
    _verify_cohorts_consistency(tax_doc.get("cohorts"), row_by_id, check_stale_ids=check_stale_ids)
    _verify_aliases_vs_absent(tax_doc.get("aliases"), absent_kws)
    if check_stale_ids:
        _verify_catalog_section_ids(cat_sec, known_ids)
        _verify_overrides_consistency(tax_doc.get("override"), known_ids)


def _as_positive_float(val: object) -> float:
    if isinstance(val, bool) or not isinstance(val, (int, float)):
        return 0.0
    return float(val)


def _check_simplified_hw_row(
    row: Mapping[str, object],
    legacy_leaks: list[str],
    missing_resident: list[str],
    bad_vram_bound: list[str],
    vram_bound_true_seen: set[str],
) -> bool:
    name = str(row.get("name") or "").strip()
    leaked = sorted(LEGACY_HARDWARE_ROW_KEYS & set(row))
    if leaked:
        legacy_leaks.append(f"{name}:{leaked}")
    vb_raw = row.get("vram_bound")
    if not isinstance(vb_raw, bool):
        bad_vram_bound.append(f"{name}(vram_bound={vb_raw!r})")
    if not bool(row.get("open_source", False)):
        return False
    res_gb = _as_positive_float(row.get("resident_gb"))
    if res_gb <= 0.0:
        missing_resident.append(f"{name}(resident_gb={res_gb})")
    if name in REQUIRED_VRAM_BOUND_IDS:
        if vb_raw is True:
            vram_bound_true_seen.add(name)
        else:
            bad_vram_bound.append(f"{name}(expected vram_bound=True, got {vb_raw!r})")
    return True


def verify_simplified_hardware_catalog_gate(catalog_path: Path) -> dict[str, object]:
    """Enforce simplified ``{resident_gb, vram_bound, hardware_provenance}`` invariants across catalog.json."""
    cat_doc = _load_json_object(catalog_path, "catalog.json")
    rows = cast(list[Mapping[str, object]], cat_doc.get("rows") or [])
    legacy_leaks: list[str] = []
    missing_resident: list[str] = []
    bad_vram_bound: list[str] = []
    vram_bound_true_seen: set[str] = set()
    checked_local = sum(
        1
        for row in rows
        if _check_simplified_hw_row(row, legacy_leaks, missing_resident, bad_vram_bound, vram_bound_true_seen)
    )

    if legacy_leaks:
        raise GateCheckFailure(
            f"simplified hardware gate failed: legacy hardware keys leaked on {len(legacy_leaks)} rows: "
            + ", ".join(legacy_leaks[:8])
        )
    if missing_resident:
        raise GateCheckFailure(
            f"simplified hardware gate failed: {len(missing_resident)} open_source rows missing resident_gb > 0: "
            + ", ".join(missing_resident[:8])
        )
    if bad_vram_bound:
        raise GateCheckFailure(
            f"simplified hardware gate failed: invalid vram_bound on {len(bad_vram_bound)} rows: "
            + ", ".join(bad_vram_bound[:8])
        )
    return {
        "open_source_checked": checked_local,
        "legacy_keys": 0,
        "vram_bound_true_checked": len(vram_bound_true_seen),
        "ok": True,
    }


def verify_exact_title_self_retrieval(
    router: TemplateSearchRouter,
    catalog_path: Path,
    *,
    min_primary_rate: float = 0.98,
) -> dict[str, object]:
    """Enforce Astra 6.3 P1.2: exact-title self-retrieval >= 98% primary top-24 and 100% of Apps."""
    cat_doc = _load_json_object(catalog_path, "catalog.json")
    rows = cast(list[Mapping[str, object]], cat_doc.get("rows") or [])
    total = 0
    hits = 0
    app_total = 0
    app_hits = 0
    missed_apps: list[str] = []
    missed_rows: list[str] = []
    for row in rows:
        if str(row.get("search_visibility") or "normal").strip().lower() != "normal":
            continue
        title = str(row.get("title") or "").strip()
        if not title:
            continue
        total += 1
        is_app = _row_is_app_dict(row)
        if is_app:
            app_total += 1
        identities = {
            str(row.get(k) or "").strip()
            for k in ("name", "template_name", "resource_uid")
            if str(row.get(k) or "").strip()
        }
        res = router.search(SearchRequest(query=title, top_k=24))
        found = res.action == "prefer" and any(
            h.id in identities or h.template_name in identities or (h.resource_uid in identities) for h in res.results
        )
        if found:
            hits += 1
            if is_app:
                app_hits += 1
        elif is_app:
            missed_apps.append(title)
        else:
            missed_rows.append(title)

    rate = (hits / total) if total else 1.0
    if missed_apps:
        raise GateCheckFailure(
            f"exact-title self-retrieval failed for {len(missed_apps)}/{app_total} Apps: {missed_apps[:5]}"
        )
    if rate < min_primary_rate:
        raise GateCheckFailure(
            f"exact-title self-retrieval rate {hits}/{total} ({rate:.2%}) < {min_primary_rate:.2%}; "
            f"samples={missed_rows[:5]}"
        )
    return {"passed": hits, "total": total, "rate": round(rate, 4), "apps_passed": app_hits, "apps_total": app_total}


def _hit_tier_for_gate(hit: SearchHit) -> int:
    if hit.hardware_badge in ("below_min_vram", "below_min_ram", "unsupported_backend"):
        return 2
    if hit.requires_update or "needs_hf_login" in hit.badges:
        return 1
    return 0


def verify_monotonic_tier_invariant(router: TemplateSearchRouter) -> dict[str, object]:
    """Enforce Astra 6.3 P1.1: final output tiers T0 <= T1 <= T2 are monotonic across 4G/8G/24G/CPU."""
    profiles: tuple[tuple[str, HardwareProfile], ...] = (
        ("4g_cuda", HardwareProfile(vram_gb=4.0, ram_gb=16.0, backend="cuda", comfyui_version="0.49.0")),
        ("8g_cuda", HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda", comfyui_version="0.49.0")),
        ("24g_cuda", HardwareProfile(vram_gb=24.0, ram_gb=64.0, backend="cuda", comfyui_version="0.49.0")),
        ("cpu_only", HardwareProfile(vram_gb=None, ram_gb=32.0, backend="cpu", comfyui_version="0.49.0")),
    )
    queries = (
        "image generation",
        "video generation",
        "portrait photo",
        "upscale image",
        "remove background",
        "text to speech",
    )
    checks = 0
    for pname, hw in profiles:
        for q in queries:
            res = router.search(SearchRequest(query=q, hardware=hw, top_k=12))
            tiers = [_hit_tier_for_gate(h) for h in res.results]
            checks += 1
            if tiers != sorted(tiers):
                raise GateCheckFailure(
                    f"monotonic tier invariant violated for profile={pname!r} query={q!r}: tiers={tiers}"
                )
    return {"checks": checks, "ok": True}


def verify_explicit_identity_swap_invariant(router: TemplateSearchRouter) -> dict[str, object]:
    """Enforce Astra 6.3 P0.3/P1.4b: explicit version/subtype never cross-swaps & post-swap scores stay monotonic."""
    hw_8g = HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda", comfyui_version="0.49.0")
    checks: tuple[tuple[str, str, str], ...] = (
        ("wan 2.2", "2.1", "wan 2.2 must never auto-swap to 2.1"),
        ("flux kontext", "klein", "flux kontext must never auto-swap to klein"),
    )
    for query, forbidden_sub, reason in checks:
        res = router.search(SearchRequest(query=query, hardware=hw_8g, top_k=10))
        scores = [h.score for h in res.results]
        if any(scores[i] + 1e-6 < scores[i + 1] for i in range(len(scores) - 1)):
            raise GateCheckFailure(f"non-monotonic post-swap scores for {query!r}: {scores}")
        for h in res.results:
            if h.auto_swapped_for_vram and forbidden_sub in f"{h.id} {h.title}".lower():
                raise GateCheckFailure(f"explicit identity swap violated ({reason}): swapped to {h.id!r}")
    return {"checked_queries": len(checks), "ok": True}


def _check_prefer_contains(
    router: TemplateSearchRouter,
    query: str,
    tokens: Sequence[str],
    *,
    top_k: int = 5,
    window: int = 3,
) -> str | None:
    res = router.search(SearchRequest(query=query, top_k=top_k))
    if res.action != "prefer" or not res.results:
        return f"{query!r} expected prefer with results, got {res.action}/{len(res.results)}"
    if tokens and not any(any(tok in f"{h.id} {h.title}".lower() for tok in tokens) for h in res.results[:window]):
        return f"{query!r} missed {list(tokens)} in top-{window}: {[h.id for h in res.results[:3]]}"
    return None


def _check_p1_03_specialists(router: TemplateSearchRouter) -> list[str]:
    """Enforce #931 P1-03: make a video -> T2V, speech to text -> STT #1-#2, virtual try on -> VTO #1-#2."""
    errs: list[str] = []
    mv = router.search(SearchRequest(query="make a video", top_k=5))
    if mv.action != "prefer" or mv.matched_region != "video_t2v" or not mv.results or mv.results[0].inputs != "none":
        top0 = mv.results[0] if mv.results else None
        errs.append(
            f"'make a video' expected video_t2v zero-input #1, got region={mv.matched_region!r} "
            f"top1={top0.id if top0 else None!r} inputs={top0.inputs if top0 else None!r}"
        )

    stt = router.search(SearchRequest(query="speech to text", top_k=5))
    stt_ids = [h.id for h in stt.results[:2]]
    if stt.matched_region != "audio_stt" or not any(
        any(tok in cid.lower() for tok in ("speech_to_text", "transcribe", "stt")) for cid in stt_ids
    ):
        errs.append(f"'speech to text' expected audio_stt dedicated STT in top2, got {stt.matched_region!r} {stt_ids}")

    vto = router.search(SearchRequest(query="virtual try on", top_k=5))
    vto_ids = [h.id for h in vto.results[:2]]
    if vto.matched_region != "image_virtual_try_on" or not any(
        any(tok in cid.lower() for tok in ("vton", "vto", "virtual_try_on")) for cid in vto_ids
    ):
        errs.append(f"'virtual try on' expected image_virtual_try_on VTO in top2, got {vto.matched_region!r} {vto_ids}")
    return errs


def _check_prod_v3_feedback_guards(router: TemplateSearchRouter) -> list[str]:
    """Enforce STE-W3 prod_v3 clustering feedback guards (greetings != NSFW, NSFW intact, video vs agent)."""
    failures: list[str] = []
    for greet in ("merhaba", "hola", "hello", "yes", "Haz esto"):
        r_g = router.search(SearchRequest(query=greet, top_k=5))
        if r_g.matched_region == "visual_nsfw_dual" or r_g.action != "handoff_to_agent":
            failures.append(
                f"greeting {greet!r} expected handoff_to_agent (not visual_nsfw_dual), "
                f"got action={r_g.action!r} region={r_g.matched_region!r}"
            )
    r_nsfw = router.search(SearchRequest(query="nsfw", top_k=5))
    if r_nsfw.action != "prefer" or len(r_nsfw.results) < 2:
        failures.append(f"clean 'nsfw' expected prefer with results, got {r_nsfw.action!r}/{len(r_nsfw.results)}")
    r_clip = router.search(
        SearchRequest(
            query="create a vertical YouTube short video of a chef cooking ramen in Tokyo at night",
            top_k=5,
        )
    )
    if r_clip.action != "prefer" or r_clip.matched_region != "video_t2v":
        failures.append(
            f"single-clip vertical short video expected video_t2v, "
            f"got action={r_clip.action!r} region={r_clip.matched_region!r}"
        )
    r_script = router.search(
        SearchRequest(
            query="Write a 60 second vertical YouTube Shorts video script with 5 scenes showing an astronaut on Mars",
            top_k=5,
        )
    )
    if r_script.action != "handoff_to_agent":
        failures.append(
            f"multi-scene video script expected handoff_to_agent, "
            f"got action={r_script.action!r} region={r_script.matched_region!r}"
        )
    for dancer in ("man", "woman", "cat", "dog", "robot"):
        dq = f"{dancer} dancing to music"
        r_d = router.search(SearchRequest(query=dq, top_k=5))
        if r_d.action != "prefer" or r_d.matched_region not in ("video_audiovisual", "video_t2v"):
            failures.append(
                f"{dq!r} expected video_audiovisual/video_t2v (never audio_music_tts), "
                f"got action={r_d.action!r} region={r_d.matched_region!r}"
            )
    return failures


@dataclass(frozen=True)
class SubjectSwapGroup:
    """Subject-swap invariance probe group (same task template across 5 swapped subjects)."""

    name: str
    template: str
    subjects: tuple[str, ...]
    expected_regions: frozenset[str]
    forbidden_regions: frozenset[str] = frozenset()
    require_unanimous: bool = False


SUBJECT_SWAP_INVARIANCE_GROUPS: tuple[SubjectSwapGroup, ...] = (
    SubjectSwapGroup(
        name="dancing_to_music",
        template="{s} dancing to music",
        subjects=("man", "woman", "cat", "dog", "robot"),
        expected_regions=frozenset({"video_audiovisual", "video_t2v"}),
        forbidden_regions=frozenset({"audio_music_tts", "audio_tts", "audio_sfx"}),
        require_unanimous=True,
    ),
    SubjectSwapGroup(
        name="singing_on_stage",
        template="{s} singing on stage with a band",
        subjects=("woman", "man", "alien", "fox", "child"),
        expected_regions=frozenset({"video_audiovisual", "video_t2v"}),
        forbidden_regions=frozenset({"audio_music_tts", "audio_tts", "audio_sfx"}),
    ),
    SubjectSwapGroup(
        name="talking_in_rain",
        template="{s} talking in the rain",
        subjects=("dog", "wolf", "parrot", "baby", "robot"),
        expected_regions=frozenset({"video_audiovisual", "video_t2v", "visual_scene_dual"}),
        forbidden_regions=frozenset({"audio_music_tts", "audio_tts", "audio_sfx"}),
    ),
    SubjectSwapGroup(
        name="cooking_ramen_neon",
        template="{s} cooking ramen in a neon kitchen",
        subjects=("chef", "astronaut", "bear", "grandma", "elf"),
        expected_regions=frozenset({"visual_scene_dual", "image_t2i_general", "video_t2v"}),
        forbidden_regions=frozenset({"assistant_chat", "nothing_fits", "bad_input", "visual_nsfw_dual"}),
    ),
    SubjectSwapGroup(
        name="remove_bg_photo",
        template="remove background from this {s} photo",
        subjects=("cat", "car", "chair", "shoe", "watch"),
        expected_regions=frozenset({"image_remove_bg"}),
        require_unanimous=True,
    ),
    SubjectSwapGroup(
        name="animate_photo_i2v",
        template="animate this {s} photo into video",
        subjects=("lighthouse", "portrait", "motorcycle", "forest", "dragon"),
        expected_regions=frozenset({"video_i2v_audio"}),
        require_unanimous=True,
    ),
    SubjectSwapGroup(
        name="turn_into_3d_mesh",
        template="turn this {s} into a 3D mesh",
        subjects=("statue", "sneaker", "sword", "chair", "helmet"),
        expected_regions=frozenset({"model_3d"}),
        require_unanimous=True,
    ),
    SubjectSwapGroup(
        name="upscale_blurry_4k",
        template="upscale this blurry {s} photo to 4k",
        subjects=("portrait", "landscape", "anime", "product", "architecture"),
        expected_regions=frozenset({"image_upscale"}),
        require_unanimous=True,
    ),
    SubjectSwapGroup(
        name="replace_actor_charswap",
        template="replace the {s} in this video with a robot",
        subjects=("dancer", "skater", "boxer", "actor", "singer"),
        expected_regions=frozenset({"video_motion_charswap"}),
    ),
    SubjectSwapGroup(
        name="generate_music_track",
        template="generate a {s} music track",
        subjects=("jazz", "lofi", "techno", "piano", "orchestral"),
        expected_regions=frozenset({"audio_music_tts"}),
        require_unanimous=True,
    ),
    SubjectSwapGroup(
        name="vector_app_icon",
        template="minimalist vector app icon of a {s}",
        subjects=("rocket", "fox", "leaf", "coffee cup", "shield"),
        expected_regions=frozenset({"icon_vector_dual", "vector_logo_svg"}),
        require_unanimous=True,
    ),
    SubjectSwapGroup(
        name="vertical_short_video",
        template="create a vertical short video of a {s} in slow motion",
        subjects=("fox", "astronaut", "surfer", "train", "cat"),
        expected_regions=frozenset({"video_t2v"}),
        require_unanimous=True,
    ),
)


def _eval_subject_swap_group(
    router: TemplateSearchRouter,
    grp: SubjectSwapGroup,
) -> tuple[int, int, int, bool, list[str]]:
    exact_ok = 0
    audio_leaks = 0
    seen_regs: list[str] = []
    failures: list[str] = []
    for subj in grp.subjects:
        q = grp.template.format(s=subj)
        res = router.search(SearchRequest(query=q, top_k=5))
        reg = res.matched_region
        seen_regs.append(reg)
        if grp.name in ("dancing_to_music", "singing_on_stage") and reg in grp.forbidden_regions:
            audio_leaks += 1
            failures.append(f"audio leak on {q!r}: got region={reg!r}")
        ok = res.action == "prefer" and reg in grp.expected_regions and reg not in grp.forbidden_regions
        if ok:
            exact_ok += 1
        elif grp.require_unanimous:
            failures.append(f"{q!r} expected one of {sorted(grp.expected_regions)}, got {res.action}/{reg!r}")
    unanimous = len(set(seen_regs)) == 1
    if not unanimous and grp.require_unanimous:
        failures.append(f"group {grp.name!r} split across regions {sorted(set(seen_regs))}")
    return exact_ok, len(grp.subjects), audio_leaks, unanimous, failures


def verify_subject_swap_invariance(
    router: TemplateSearchRouter,
    *,
    groups: Sequence[SubjectSwapGroup] = SUBJECT_SWAP_INVARIANCE_GROUPS,
    min_exact_rate: float = 0.85,
    max_audio_leaks: int = 0,
) -> dict[str, object]:
    """Enforce leak-free subject-swap invariance across swapped subjects with 0 audio leaks on AV asks."""
    total = 0
    exact_ok = 0
    audio_leaks = 0
    unanimous_groups = 0
    failures: list[str] = []

    for grp in groups:
        g_ok, g_tot, g_leaks, g_unam, g_fails = _eval_subject_swap_group(router, grp)
        exact_ok += g_ok
        total += g_tot
        audio_leaks += g_leaks
        if g_unam:
            unanimous_groups += 1
        failures.extend(g_fails)

    rate = exact_ok / max(total, 1)
    if audio_leaks > max_audio_leaks:
        failures.append(f"audio_leaks={audio_leaks} > {max_audio_leaks}")
    if rate < min_exact_rate:
        failures.append(f"exact_rate={rate:.3f} ({exact_ok}/{total}) < {min_exact_rate:.3f}")
    if failures:
        raise GateCheckFailure("subject-swap invariance gate failed: " + "; ".join(failures[:8]))
    return {
        "exact_ok": exact_ok,
        "total": total,
        "exact_rate": round(rate, 4),
        "unanimous_groups": unanimous_groups,
        "groups_total": len(groups),
        "audio_leaks": audio_leaks,
        "ok": True,
    }


def verify_taxonomy_anti_self_conflicts(
    taxonomy_path: Path,
    encoder: QueryEncoder,
    *,
    max_cos: float = 0.75,
) -> dict[str, object]:
    """Fail CI if any region's ``describe`` vs ``anti`` pair has cosine similarity >= ``max_cos``."""
    tax_doc = cast(Mapping[str, object], tomllib.loads(taxonomy_path.read_text(encoding="utf-8")))
    raw_regions = tax_doc.get("region")
    if not isinstance(raw_regions, list):
        return {"regions_checked": 0, "anti_count": 0, "conflicts": 0, "ok": True}

    anti_count = 0
    conflicts: list[str] = []
    regions_checked = 0
    for item in cast(list[object], raw_regions):
        if not isinstance(item, dict):
            continue
        reg = cast(Mapping[str, object], item)
        rid = str(reg.get("id") or "")
        raw_desc = reg.get("describe")
        raw_anti = reg.get("anti")
        descs = (
            [str(x).strip() for x in cast(list[object], raw_desc) if str(x).strip()]
            if isinstance(raw_desc, list)
            else []
        )
        antis = (
            [str(x).strip() for x in cast(list[object], raw_anti) if str(x).strip()]
            if isinstance(raw_anti, list)
            else []
        )
        regions_checked += 1
        anti_count += len(antis)
        if not descs or not antis:
            continue
        p_mat = np.stack([encoder.encode_one(s, "document") for s in descs], axis=0).astype(np.float32)
        n_mat = np.stack([encoder.encode_one(s, "document") for s in antis], axis=0).astype(np.float32)
        p_norm = p_mat / np.maximum(np.linalg.norm(p_mat, axis=1, keepdims=True), np.float32(1e-12))
        n_norm = n_mat / np.maximum(np.linalg.norm(n_mat, axis=1, keepdims=True), np.float32(1e-12))
        sim = p_norm @ n_norm.T
        for pi in range(len(descs)):
            for ni in range(len(antis)):
                c_val = float(sim.item(pi, ni))
                if c_val >= max_cos:
                    conflicts.append(f"{rid}[pos={pi},neg={ni}] cos={c_val:.3f}")

    if conflicts:
        raise GateCheckFailure(
            f"taxonomy anti self-conflict guard failed ({len(conflicts)} pairs >= {max_cos:.2f}): "
            + "; ".join(conflicts[:8])
        )
    return {"regions_checked": regions_checked, "anti_count": anti_count, "conflicts": 0, "ok": True}


def verify_counterfactual_intent_suite(router: TemplateSearchRouter) -> dict[str, object]:
    """Enforce Astra 6.3 counterfactual & adversarial intent suite (+ #931 P1-03 + STE-W3 prod_v3 guards)."""
    failures: list[str] = []

    stt = router.search(SearchRequest(query="speech to text", top_k=5))
    tts = router.search(SearchRequest(query="text to speech", top_k=5))
    if stt.results and tts.results and stt.results[0].id == tts.results[0].id:
        failures.append(f"speech to text vs text to speech collided on {stt.results[0].id!r}")

    failures.extend(_check_p1_03_specialists(router))
    failures.extend(_check_prod_v3_feedback_guards(router))

    loc = router.search(SearchRequest(query="local only image generator", top_k=8))
    if loc.action != "prefer" or not loc.results or loc.matched_region == "visual_nsfw_dual":
        failures.append(
            f"local only image generator failed routing: action={loc.action!r} region={loc.matched_region!r}"
        )
    loc_excl = router.search(SearchRequest(query="local only image generator", top_k=8, exclude_tags=("partner",)))
    if loc_excl.action != "prefer" or not loc_excl.results or any(not h.open_source for h in loc_excl.results):
        failures.append(
            f"local only image generator with exclude=['partner'] leaked cloud or empty: action={loc_excl.action} "
            f"non_local={[h.id for h in loc_excl.results if not h.open_source]}"
        )

    for q_nf in ("no cloud please", "IMG_0456.png", "suno", "convert mp4 to gif"):
        r_nf = router.search(SearchRequest(query=q_nf, top_k=5))
        if r_nf.action != "handoff_to_agent" or r_nf.results:
            failures.append(
                f"{q_nf!r} expected handoff/empty, got action={r_nf.action!r} "
                f"region={r_nf.matched_region!r} n={len(r_nf.results)}"
            )

    for q, toks, tk, win in (
        ("animatediff", ("animatediff",), 24, 24),
        ("flux.safetensors", ("flux",), 5, 3),
        ("replace sky", (), 5, 5),
        ("supprimer le fond", ("background", "birefnet", "rmbg", "cutout"), 5, 3),
    ):
        err = _check_prefer_contains(router, q, toks, top_k=tk, window=win)
        if err is not None:
            failures.append(err)

    if failures:
        raise GateCheckFailure("counterfactual intent suite failed: " + "; ".join(failures))
    return {"cases": 10, "ok": True}


def _check_forensic_substrings(
    case: Mapping[str, object],
    name: str,
    top3: Sequence[SearchHit],
    top3_ids: Sequence[str],
) -> str | None:
    top3_hay = " ".join(f"{h.id} {h.title}" for h in top3).lower()
    exp_mods = _optional_substring_list(case, "expected_modalities", name)
    if exp_mods and (not top3 or top3[0].modality.lower() not in exp_mods):
        got_mod = top3[0].modality if top3 else None
        return f"{name}: top1 modality={got_mod!r} not in {exp_mods} (top3={list(top3_ids)})"
    forb_mods = _optional_substring_list(case, "forbidden_modalities", name)
    if forb_mods and any(h.modality.lower() in forb_mods for h in top3):
        return f"{name}: top3 contained forbidden modality {forb_mods}: {[(h.id, h.modality) for h in top3]}"
    top1_sub = case.get("top1_substring")
    t1_hay = f"{top3[0].id} {top3[0].title}".lower() if top3 else ""
    if isinstance(top1_sub, str) and top1_sub.strip() and top1_sub.strip().lower() not in t1_hay:
        return f"{name}: top1 {list(top3_ids[:1])} missing {top1_sub!r}"
    forb_t1 = _optional_substring_list(case, "forbidden_top1_substrings", name)
    if forb_t1 and any(sub in t1_hay for sub in forb_t1):
        return f"{name}: top1 {list(top3_ids[:1])} matched forbidden {forb_t1}"
    any_sub = _optional_substring_list(case, "any_top3_substring", name)
    if any_sub and not any(sub in top3_hay for sub in any_sub):
        return f"{name}: top3 {list(top3_ids)} matched none of {any_sub}"
    forb_sub = _optional_substring_list(case, "forbidden_substrings", name)
    if forb_sub and any(sub in top3_hay for sub in forb_sub):
        return f"{name}: top3 {list(top3_ids)} contained forbidden substring from {forb_sub}"
    return None


def _eval_one_forensic_case(
    router: TemplateSearchRouter,
    case: Mapping[str, object],
) -> str | None:
    name = str(case.get("name") or "forensic_case")
    query = str(case.get("query") or "")
    excl = _optional_substring_list(case, "exclude_tags", name)
    res = router.search(SearchRequest(query=query, top_k=10, exclude_tags=excl))
    top3 = res.results[:3]
    top3_ids = [h.id for h in top3]

    exp_act = case.get("expected_action")
    if isinstance(exp_act, str) and res.action != exp_act:
        return f"{name}: action={res.action!r} != {exp_act!r} (reg={res.matched_region!r})"
    exp_nov = case.get("expected_name_override")
    if isinstance(exp_nov, bool) and res.name_override is not exp_nov:
        return f"{name}: name_override={res.name_override} != {exp_nov} (top3={top3_ids})"
    if bool(case.get("require_empty_results")) and res.results:
        return f"{name}: expected empty results, got {top3_ids}"
    exp_regs = _optional_substring_list(case, "expected_regions", name)
    if exp_regs and res.matched_region.lower() not in exp_regs:
        return f"{name}: matched_region={res.matched_region!r} not in {exp_regs}"
    forb_regs = _optional_substring_list(case, "forbidden_regions", name)
    if forb_regs and res.matched_region.lower() in forb_regs:
        return f"{name}: hit forbidden region {res.matched_region!r}"
    return _check_forensic_substrings(case, name, top3, top3_ids)


def _check_forensic_hw_profiles(router: TemplateSearchRouter, worker: LoadedSearchWorker) -> list[str]:
    errs: list[str] = []
    r_8_8 = router.search(
        SearchRequest(query="wan 2.2", hardware=HardwareProfile(vram_gb=8.0, ram_gb=8.0, backend="cuda"), top_k=6)
    )
    if not r_8_8.results or all(h.hardware_badge != "below_min_ram" for h in r_8_8.results):
        errs.append(f"hw 8G/8G wan 2.2 missing below_min_ram: {[(h.id, h.hardware_badge) for h in r_8_8.results[:4]]}")

    r_8_16 = router.search(
        SearchRequest(query="wan 2.2", hardware=HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda"), top_k=8)
    )
    ids_8_16 = [h.id for h in r_8_16.results]
    idx_5b = next((i for i, cid in enumerate(ids_8_16) if "5b" in cid.lower()), None)
    idx_14b = next((i for i, cid in enumerate(ids_8_16) if "14b" in cid.lower()), None)
    if idx_5b is None or idx_14b is None or idx_5b > idx_14b:
        errs.append(f"hw 8G/16G wan 2.2 expected 5B ahead of visible 14B, got {ids_8_16[:6]}")
    elif r_8_16.results[idx_14b].speed_tier != "slow":
        errs.append(f"hw 8G/16G wan 2.2 14B expected speed_tier='slow', got {r_8_16.results[idx_14b].speed_tier!r}")

    for mps_ram in (8.0, 16.0):
        r_mps = router.search(
            SearchRequest(query="wan 2.2", hardware=HardwareProfile(unified_ram_gb=mps_ram, backend="mps"), top_k=6)
        )
        has_mps_ram = any(
            h.hardware_badge == "below_min_ram" and h.speed_tier == "slow" and h.resident_gb > 0.0
            for h in r_mps.results
        )
        if not has_mps_ram:
            errs.append(
                f"hw MPS {mps_ram}G wan 2.2 missing below_min_ram/slow: "
                f"{[(h.id, h.hardware_badge, h.speed_tier, h.resident_gb) for h in r_mps.results[:4]]}"
            )

    cpu_wire = execute_protocol2_search(
        worker,
        {"query": "image generation", "hardware": {"backend": "cpu", "ram_gb": 32}, "exclude": ["partner"], "limit": 6},
    )
    cpu_hits = cast(list[dict[str, object]], cpu_wire.get("results") or [])
    if not cpu_hits or any(h.get("hardware_badge") == "ok" for h in cpu_hits):
        sample = [(h.get("id"), h.get("hardware_badge")) for h in cpu_hits[:3]]
        errs.append(f"hw CPU-only local GPU workflows returned ok: {sample}")
    if any("best_match" in cast(list[str], h.get("why") or []) for h in cpu_hits):
        sample_why = [(h.get("id"), h.get("why")) for h in cpu_hits[:3]]
        errs.append(f"hw CPU-only stamped best_match on T2 OOM: {sample_why}")

    errs.extend(_check_forensic_speed_tiers(router))
    return errs


def _check_forensic_speed_tiers(router: TemplateSearchRouter) -> list[str]:
    errs: list[str] = []
    hw_24_64 = HardwareProfile(vram_gb=24.0, ram_gb=64.0, backend="cuda")
    hw_12_16 = HardwareProfile(vram_gb=12.0, ram_gb=16.0, backend="cuda")
    hw_8_16 = HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda")
    hw_8_64 = HardwareProfile(vram_gb=8.0, ram_gb=64.0, backend="cuda")
    speed_checks: tuple[tuple[str, str, HardwareProfile, tuple[str, ...]], ...] = (
        ("flux klein", "flux3_klein", hw_24_64, ("fast",)),
        ("z image turbo", "z_image_turbo", hw_24_64, ("fast",)),
        ("qwen image 2.1", "qwen_image_2_1", hw_24_64, ("fast",)),
        ("ltx 2.5", "video_ltx2_5", hw_24_64, ("fast",)),
        ("wan 2.2 14b", "wan2_2_14b", hw_24_64, ("slow",)),
        ("h3", "video_minimax_h3_t2v", hw_8_16, ("slow",)),
        ("h3", "video_minimax_h3_t2v", hw_24_64, ("normal",)),
        ("minimax h3 t2v", "video_minimax_h3_t2v", hw_12_16, ("slow",)),
        ("ideogram 4.6", "image_ideogram_4_6_", hw_8_64, ("slow",)),
        ("ideogram 4.6", "image_ideogram_4_6_", hw_12_16, ("fast", "normal")),
    )
    for query, target_sub, hw, allowed_tiers in speed_checks:
        res = router.search(SearchRequest(query=query, hardware=hw, exclude_tags=("partner",), top_k=6))
        matched = next((h for h in res.results if target_sub in h.id.lower()), None)
        if matched is None or matched.speed_tier not in allowed_tiers:
            got = f"{matched.id}:{matched.speed_tier}" if matched is not None else "missing"
            errs.append(f"speed_tier {query!r} ({target_sub}) expected {allowed_tiers}, got {got}")
    return errs


def _check_forensic_surfaces_and_handoffs(worker: LoadedSearchWorker) -> list[str]:
    errs: list[str] = []
    p_off = execute_protocol2_search(
        worker, {"query": "open source image model no paid api", "exclude": ["partner"], "limit": 10}
    )
    p_hits = cast(list[dict[str, object]], p_off.get("results") or [])
    if not p_hits or any(not bool(h.get("open_source", True)) for h in p_hits):
        errs.append(f"partner=OFF leaked partner rows: {[h.get('id') for h in p_hits if not h.get('open_source')]}")

    f_apps = execute_protocol2_search(worker, {"query": "remove background", "filter_mode": "apps", "limit": 8})
    app_hits = cast(list[dict[str, object]], f_apps.get("results") or [])
    if not app_hits or any(
        str(h.get("template_kind") or "") not in ("app", "hosted_app", "app_workflow")
        and not str(h.get("id") or "").startswith("app:")
        for h in app_hits
    ):
        app_sample = [(h.get("id"), h.get("template_kind")) for h in app_hits[:4]]
        errs.append(f"filter_mode='apps' leaked non-App: {app_sample}")

    b_def = execute_protocol2_search(worker, {"query": "", "browse_default": True, "limit": 12})
    b_res = cast(list[object], b_def.get("results") or [])
    if b_def.get("matched_region") != "default_starter_slate" or not b_res:
        errs.append(f"browse_default failed: reg={b_def.get('matched_region')!r} n={len(b_res)}")

    dis_txt = execute_protocol2_search(
        worker, {"query": "qwen3 text generation llm", "disabled_modalities": ["text"], "limit": 10}
    )
    dis_hits = cast(list[dict[str, object]], dis_txt.get("results") or [])
    if any(str(h.get("modality") or "").lower() == "text" for h in dis_hits):
        errs.append(f"disabled_modalities=['text'] leaked text rows: {[h.get('id') for h in dis_hits]}")

    nar = execute_protocol2_search(worker, {"query": "a", "cloud_signed_in": True, "limit": 5})
    if nar.get("answer") != "not_a_request" or bool(nar.get("offer_agent")):
        errs.append(
            f"not_a_request boundary failed on 'a': answer={nar.get('answer')!r} offer={nar.get('offer_agent')!r}"
        )

    dbg = execute_protocol2_search(
        worker, {"query": "fix the red missing custom node error in my workflow", "cloud_signed_in": True, "limit": 5}
    )
    if dbg.get("answer") != "agent" or not bool(dbg.get("offer_agent")):
        errs.append(f"agent handoff boundary failed: answer={dbg.get('answer')!r} offer={dbg.get('offer_agent')!r}")
    return errs


def verify_forensic_regression_suite(
    router: TemplateSearchRouter,
    *,
    suite_path: Path = S2_FORENSIC_CI_SUITE_PATH,
) -> dict[str, object]:
    """Master forensic regression gate covering OOD, zero-hijack, aliases, negation, typos, & HW/surfaces."""
    doc = _load_json_object(suite_path, "forensic_suite", scan_privacy=False)
    cases_raw = doc.get("cases")
    if not isinstance(cases_raw, list) or not cases_raw:
        raise GateCheckFailure(f"{suite_path}: 'cases' must be a non-empty list")

    failures: list[str] = []
    declarative_count = 0
    for elem in cast(list[object], cases_raw):
        if not isinstance(elem, Mapping):
            continue
        declarative_count += 1
        err = _eval_one_forensic_case(router, cast(Mapping[str, object], elem))
        if err is not None:
            failures.append(err)

    rep_res = router.search(SearchRequest(query="a mountain lake at dawn " * 190, top_k=5))
    if rep_res.action != "prefer" or not rep_res.results or rep_res.results[0].modality != "image":
        failures.append(f"repetition_190x failed: action={rep_res.action!r} reg={rep_res.matched_region!r}")

    shim_worker = LoadedSearchWorker(
        bundle_dir=Path("."),
        version="0.1.0",
        catalog=router.ccc_snapshot_id or "ccc-gate",
        encoder=cast(SearchEncoder, router.enc),
        router=router,
        precision="i8",
    )
    failures.extend(_check_forensic_hw_profiles(router, shim_worker))
    failures.extend(_check_forensic_surfaces_and_handoffs(shim_worker))

    if failures:
        msg = f"forensic regression suite failed ({len(failures)} failures): " + "; ".join(failures[:10])
        raise GateCheckFailure(msg)
    return {
        "declarative_cases": declarative_count,
        "repetition_checked": True,
        "hw_and_surface_checks": 10,
        "ok": True,
    }


def verify_static_bundle_invariants(catalog_path: Path, taxonomy_path: Path) -> None:
    """Enforce static bundle invariants (#815) + Astra 6.3 taxonomy consistency."""
    cat_doc = _load_json_object(catalog_path, "catalog.json")
    rows = cast(list[Mapping[str, object]], cat_doc.get("rows") or [])
    tax_doc = cast(Mapping[str, object], tomllib.loads(taxonomy_path.read_text(encoding="utf-8")))
    cat_sec = cast(Mapping[str, object], tax_doc.get("catalog") or {})
    raw_absent = cat_sec.get("absent_models")
    absent_kws = (
        [str(x).strip().lower() for x in cast(list[object], raw_absent) if str(x).strip()]
        if isinstance(raw_absent, list)
        else []
    )
    _verify_app_visibility_and_absent_models(rows, absent_kws)
    _verify_broad_region_local_floors(rows, tax_doc.get("region"))
    verify_taxonomy_consistency(catalog_path, taxonomy_path, check_stale_ids=(len(rows) >= 50))


def run_search_ci_gate(  # noqa: PLR0913
    *,
    build_dir: Path,
    taxonomy_path: Path,
    ccc_url: str | None = None,
    fixture_path: Path | None = None,
    overlay_path: Path | None = None,
    ranking_export_path: Path | None = None,
    weights_dir: Path | None = None,
    weights_path: Path | None = None,
    tokenizer_path: Path | None = None,
    terms_path: Path | None = None,
    notice_path: Path | None = None,
    encoder: QueryEncoder | None = None,
    verify_reproducible: bool = False,
    eval_suite_path: Path | None = None,
    extra_eval_suites: Sequence[Path] = (),
    quality_cases: Sequence[QualityCase] | None = None,
    locales: Sequence[str] = ("en", "zh"),
    source_date_epoch: int | None = None,
    allow_local_http: bool = False,
    validate_encoder_headers: bool = True,
    enforce_core_basics: bool | None = None,
    prompt_targets_path: Path | None = None,
    region_hull_path: Path | None = None,
    popularity_scores_path: Path | None = None,
    require_region_hull: bool = False,
) -> SearchCIGateReport:
    """Run all Wave 2 ``S2`` privacy, allowlist, manifest, reproducibility, & routing quality assertions."""
    if (ccc_url is None) == (fixture_path is None):
        raise GateCheckFailure("specify exactly one of ccc_url (--ccc-url) or fixture_path (--fixture)")

    try:
        artifacts = resolve_encoder_artifacts(
            weights_dir=weights_dir,
            weights_path=weights_path,
            tokenizer_path=tokenizer_path,
            terms_path=terms_path,
            notice_path=notice_path,
            validate_headers=validate_encoder_headers,
        )
        taxonomy = load_taxonomy_config(taxonomy_path)
        if fixture_path is not None:
            snapshot = load_fixture_snapshot(fixture_path, taxonomy, overlay_path=overlay_path)
        else:
            assert ccc_url is not None
            snapshot = fetch_ccc_snapshot(ccc_url, taxonomy, locales=locales, overlay_path=overlay_path)
        ranking = validate_and_load_ranking_export(ranking_export_path, snapshot)
    except (CCCClientError, SearchBuildError) as e:
        raise GateCheckFailure(str(e)) from e

    catalog_path = build_dir / "catalog.json"
    vecs_path = build_dir / "vecs.npz"
    release_manifest_path = build_dir / "release_manifest.json"
    c2_bundle_path = build_dir / "search-bundle.json"

    arrays, zip_infos = _load_npz_strict(vecs_path)
    _verify_npz_privacy_and_zip_headers(vecs_path, arrays, zip_infos, source_date_epoch=source_date_epoch)
    has_region_hull = REGION_HULL_NPZ_KEYS.issubset(arrays.keys())
    if require_region_hull and not has_region_hull:
        raise GateCheckFailure(
            "Arm B region hull required (--require-region-hull) but vecs.npz lacks region_hull_* arrays"
        )
    row_count = _verify_allowlist_and_visibility(catalog_path, arrays, snapshot, taxonomy)
    verify_static_bundle_invariants(catalog_path, taxonomy_path)
    verify_simplified_hardware_catalog_gate(catalog_path)

    catalog_sha, catalog_bytes = sha256_of_file(catalog_path)
    vecs_sha, vecs_bytes = sha256_of_file(vecs_path)
    snap_id = _verify_dsa14_and_c2_manifests(
        release_manifest_path=release_manifest_path,
        c2_bundle_path=c2_bundle_path,
        catalog_sha=catalog_sha,
        catalog_bytes=catalog_bytes,
        vecs_sha=vecs_sha,
        vecs_bytes=vecs_bytes,
        row_count=row_count,
        artifacts=artifacts,
        taxonomy=taxonomy,
        ranking_sync_id=ranking.sync_id if ranking is not None else None,
        ranking_sha256=ranking.sha256 if ranking is not None else None,
        allow_local_http=allow_local_http,
    )

    rel_doc = _load_json_object(release_manifest_path, "release_manifest.json")
    c2_doc = _load_json_object(c2_bundle_path, "search-bundle.json")

    if verify_reproducible:
        c2_files = cast(list[Mapping[str, object]], c2_doc["files"])
        has_tax_entry = any(str(f.get("path")) == "taxonomy.toml" for f in c2_files)
        w_url = str(c2_files[0]["url"])
        raw_m_url = c2_files[0].get("mirror_url")
        w_sha = str(c2_files[0]["sha256"])
        cdn_base = re.sub(rf"/{re.escape(w_sha)}/weights\.bin$", "", w_url)
        mirror_base = re.sub(rf"/{re.escape(w_sha)}/weights\.bin$", "", str(raw_m_url)) if raw_m_url else None
        _verify_dual_build_reproducibility(
            target_catalog_sha256=catalog_sha,
            target_vecs_sha256=vecs_sha,
            taxonomy_path=taxonomy_path,
            ccc_url=ccc_url,
            fixture_path=fixture_path,
            overlay_path=overlay_path,
            ranking_export_path=ranking_export_path,
            artifacts=artifacts,
            encoder=encoder,
            model_version=str(rel_doc["model_version"]),
            cdn_base_url=cdn_base,
            mirror_base_url=mirror_base,
            builder_git_sha=str(rel_doc["builder_git_sha"]),
            snapshot_id=snap_id,
            locales=locales,
            source_date_epoch=source_date_epoch,
            allow_local_http=allow_local_http,
            validate_encoder_headers=validate_encoder_headers,
            include_taxonomy_in_bundle=has_tax_entry,
            prompt_targets_path=prompt_targets_path,
            region_hull_path=region_hull_path,
            popularity_scores_path=popularity_scores_path,
            quantize_vecs="int8" if arrays["task_vecs"].dtype == np.int8 else "fp16",
        )

    eff_cases = quality_cases
    min_rate = 1.0
    if eval_suite_path is not None:
        eff_cases, min_rate = _load_custom_quality_cases(eval_suite_path)

    should_enforce_core_basics = enforce_core_basics if enforce_core_basics is not None else (row_count >= 50)
    receipts: dict[str, Mapping[str, object]] = dict(
        _verify_routing_quality(
            vecs_path=vecs_path,
            catalog_path=catalog_path,
            taxonomy_path=taxonomy_path,
            artifacts=artifacts,
            snapshot=snapshot,
            encoder=encoder,
            quality_cases=eff_cases,
            min_pass_rate=min_rate,
            enforce_core_basics=should_enforce_core_basics,
        )
    )
    for extra_path in extra_eval_suites:
        extra_cases, extra_min_rate = _load_custom_quality_cases(extra_path)
        extra_receipts = _verify_routing_quality(
            vecs_path=vecs_path,
            catalog_path=catalog_path,
            taxonomy_path=taxonomy_path,
            artifacts=artifacts,
            snapshot=snapshot,
            encoder=encoder,
            quality_cases=extra_cases,
            min_pass_rate=extra_min_rate,
        )
        for k, v in extra_receipts.items():
            receipts[k if k not in receipts else f"{extra_path.stem}:{k}"] = v
    return SearchCIGateReport(
        ok=True,
        card_count=row_count,
        catalog_sha256=catalog_sha,
        catalog_bytes=catalog_bytes,
        vecs_sha256=vecs_sha,
        vecs_bytes=vecs_bytes,
        snapshot_id=snap_id,
        reproducibility_verified=verify_reproducible,
        quality_cases_passed=len(receipts),
        quality_receipts=receipts,
        has_region_hull=has_region_hull,
    )


def build_arg_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="search_ci_gate", description=__doc__)
    src_grp = ap.add_mutually_exclusive_group(required=True)
    src_grp.add_argument("--ccc-url", type=str, default=None, help="Live CCC base URL")
    src_grp.add_argument("--fixture", type=Path, default=None, help="Offline CCC catalog fixture JSON")

    ap.add_argument(
        "--build-dir",
        "--bundle",
        dest="build_dir",
        type=Path,
        required=True,
        help="Directory with catalog.json, vecs.npz & manifests",
    )
    ap.add_argument("--taxonomy", type=Path, required=True, help="Path to public taxonomy.toml")
    ap.add_argument("--weights-dir", type=Path, default=None, help="Directory with weights.bin & tokenizer.model")
    ap.add_argument("--weights", type=Path, default=None, help="Explicit path to weights.bin")
    ap.add_argument("--tokenizer", type=Path, default=None, help="Explicit path to tokenizer.model")
    ap.add_argument("--terms", type=Path, default=None, help="Explicit path to GEMMA_TERMS_OF_USE.txt")
    ap.add_argument("--notice", type=Path, default=None, help="Explicit path to NOTICE")
    ap.add_argument("--overlay", type=Path, default=None, help="Optional early-A/B metadata overlay JSON/TOML")
    ap.add_argument("--ranking-export", type=Path, default=None, help="Optional Track B k>=50 ranking export JSON")
    ap.add_argument("--prompt-targets", type=Path, default=None, help="Optional prompt_target JSON map for repro check")
    ap.add_argument("--region-hull", type=Path, default=None, help="Optional z_task hull .npz for repro check")
    ap.add_argument(
        "--popularity-scores", type=Path, default=None, help="Optional popularity_scores.json for repro check"
    )
    ap.add_argument("--eval-suite", type=Path, default=None, help="Optional custom routing regression suite JSON")
    ap.add_argument(
        "--extra-eval-suite",
        type=Path,
        action="append",
        default=[],
        help="Additional routing regression suite JSON to run independently alongside the default suite (repeatable)",
    )
    ap.add_argument("--verify-reproducible", action="store_true", help="Rebuild twice and assert identical SHA-256")
    ap.add_argument(
        "--require-region-hull",
        action="store_true",
        help="Fail fast unless vecs.npz contains active Arm B region_hull_* arrays (F02 guard)",
    )
    ap.add_argument("--locales", type=str, default="en,zh")
    ap.add_argument("--source-date-epoch", type=int, default=None)
    ap.add_argument("--allow-local-http", action="store_true", help="Allow http:// / private-IP asset URLs in localdev")
    return ap


class _CliArgs(Protocol):
    ccc_url: str | None
    fixture: Path | None
    build_dir: Path
    taxonomy: Path
    weights_dir: Path | None
    weights: Path | None
    tokenizer: Path | None
    terms: Path | None
    notice: Path | None
    overlay: Path | None
    ranking_export: Path | None
    prompt_targets: Path | None
    region_hull: Path | None
    popularity_scores: Path | None
    eval_suite: Path | None
    extra_eval_suite: list[Path]
    verify_reproducible: bool
    require_region_hull: bool
    locales: str
    source_date_epoch: int | None
    allow_local_http: bool


def main(argv: Sequence[str] | None = None) -> int:
    raw = build_arg_parser().parse_args(list(argv) if argv is not None else None)
    args = cast(_CliArgs, cast(object, raw))
    locales = tuple(s.strip() for s in args.locales.split(",") if s.strip()) or ("en",)
    try:
        report = run_search_ci_gate(
            build_dir=args.build_dir,
            taxonomy_path=args.taxonomy,
            ccc_url=args.ccc_url,
            fixture_path=args.fixture,
            overlay_path=args.overlay,
            ranking_export_path=args.ranking_export,
            prompt_targets_path=args.prompt_targets,
            region_hull_path=args.region_hull,
            popularity_scores_path=args.popularity_scores,
            weights_dir=args.weights_dir,
            weights_path=args.weights,
            tokenizer_path=args.tokenizer,
            terms_path=args.terms,
            notice_path=args.notice,
            verify_reproducible=args.verify_reproducible,
            require_region_hull=args.require_region_hull,
            eval_suite_path=args.eval_suite,
            extra_eval_suites=tuple(args.extra_eval_suite),
            locales=locales,
            source_date_epoch=args.source_date_epoch,
            allow_local_http=args.allow_local_http,
        )
    except (GateCheckFailure, OSError) as e:
        sys.stderr.write(f"search_ci_gate FAILED: {e}\n")
        return 1

    sys.stdout.write(json.dumps(report.to_dict(), indent=2, ensure_ascii=False) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
