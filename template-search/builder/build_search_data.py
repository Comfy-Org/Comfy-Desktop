"""Bit-reproducible ``catalog.json``, ``vecs.npz``, ``DSA-14`` provenance, & ``C2`` manifest builder (Wave 2 ``S2``).

Builds:
1. ``catalog.json`` + ``vecs.npz`` using ``S1``'s pure-Python + NumPy ``PackedSteW2Encoder`` (``STEW2PK1``;
   zero ``sentencepiece``, zero PyTorch), stripping all wall-clock ``generated_utc`` fields, sorting all cards
   and ``.npz`` keys deterministically, pinning explicit little-endian ``.npy`` dtypes, and normalizing every
   ZIP header (``SOURCE_DATE_EPOCH`` or fixed ``1980-01-01 00:00:00``, Unix ``0644``) so two runs over identical
   inputs produce the **exact same SHA-256**.
2. ``release_manifest.json`` (``DSA-14`` provenance record).
3. ``search-bundle.json`` matching ``Comfy-Org/cloud#22693`` (Lean ``C2`` flat 7-field ``CatalogSearchBundle``) 1:1.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import ipaddress
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import zipfile
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Protocol, cast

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

from builder.ccc_client import (  # noqa: E402
    CatalogCard,
    CatalogSnapshot,
    TaxonomyConfig,
    compute_embed_fingerprint,
    extract_graph_input_modalities,
    fetch_ccc_snapshot,
    load_fixture_snapshot,
    load_taxonomy_config,
)
from comfy_search_weights.stage import (  # noqa: E402
    ENCODER_FORMAT,
    WeightsStagingError,
    default_notice_path,
    default_terms_path,
    inspect_sentencepiece_model,
    inspect_ste_weights,
    sha256_of_file,
    validate_legal_notices,
)
from comfy_template_search.encoder import (  # noqa: E402
    GRANITE_MAGIC,
    SearchBundleError,
    is_granite_weights,
    shape_of,
)
from comfy_template_search.granite_bpe import GRNBPE_MAGIC  # noqa: E402
from comfy_template_search.granite_numpy import load_search_encoder  # noqa: E402
from comfy_template_search.router import QueryEncoder, load_region_hull_arrays  # noqa: E402

RELEASE_MANIFEST_FORMAT = "comfy-search-release-manifest/1"
GRANITE_ENCODER_FORMAT = "granite_w3_packed_v1"
DEFAULT_MODEL_VERSION = "v1"
DEFAULT_PRIMARY_CDN_BASE = "https://catalog-assets.comfy.org/search"
DEFAULT_MIRROR_CDN_BASE = "https://catalog-assets-cn.comfy.org/search"

FIXED_ZIP_DATETIME: tuple[int, int, int, int, int, int] = (1980, 1, 1, 0, 0, 0)
ZIP_MIN_EPOCH = 315532800  # 1980-01-01T00:00:00Z
UNIX_REGULAR_FILE_ATTR = 0o100644 << 16

MIN_RANKING_UNIQUE_USERS = 50
NEUTRAL_COLD_START_SCORE = 0.5

HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
HEX40_RE = re.compile(r"^[0-9a-f]{40}$")
MUTABLE_PATH_ALIASES: frozenset[str] = frozenset({"latest", "current", "head", "main", "master"})
DISALLOWED_GCS_SUFFIXES: tuple[str, ...] = (
    "storage.googleapis.com",
    "storage.cloud.google.com",
    "appspot.com",
)
FORBIDDEN_RANKING_KEYS: frozenset[str] = frozenset({
    "query",
    "queries",
    "raw_query",
    "raw_queries",
    "query_text",
    "query_string",
    "query_strings",
    "request_text",
    "search_query",
    "search_queries",
    "top_queries",
    "sample_user_queries",
    "user_query",
    "user_queries",
    "user_id",
    "user_ids",
    "distinct_id",
    "distinct_ids",
    "actor_id",
    "actor_ids",
    "email",
    "ip",
    "ip_address",
})
REQUIRED_C2_BUNDLE_PATHS: tuple[str, ...] = (
    "weights.bin",
    "tokenizer.model",
    "catalog.json",
    "vecs.npz",
    "GEMMA_TERMS_OF_USE.txt",
    "NOTICE",
)


class SearchBuildError(RuntimeError):
    """Raised when index compilation, privacy checks, or C2 manifest validation fails."""


@dataclass(frozen=True)
class EncoderArtifactPaths:
    """Resolved local paths for the 4 immutable encoder bundle files."""

    weights_path: Path
    tokenizer_path: Path
    terms_path: Path
    notice_path: Path


@dataclass(frozen=True)
class RankingRow:
    """Validated Track B k-anonymous ranking row (``uniqExact(user_id) >= 50``, zero raw queries)."""

    target_key: str
    unique_users: int
    local_score: float
    cloud_score: float
    interleaved_score: float
    reliability_demoted: bool


@dataclass(frozen=True)
class ValidatedRankingExport:
    """Validated Track B ranking export metadata and active-CCC-matched rows."""

    sync_id: str
    sha256: str
    rows_by_key: Mapping[str, RankingRow]


@dataclass(frozen=True)
class SearchBuildResult:
    """Output artifact paths and digests from a completed ``build_search_data`` run."""

    catalog_path: Path
    catalog_sha256: str
    catalog_bytes: int
    vecs_path: Path
    versioned_vecs_path: Path
    vecs_sha256: str
    vecs_bytes: int
    taxonomy_out_path: Path
    taxonomy_sha256: str
    taxonomy_bytes: int
    release_manifest_path: Path
    release_manifest: dict[str, object]
    c2_bundle_path: Path
    c2_bundle: dict[str, object]
    card_count: int
    workflow_count: int
    app_count: int


def detect_encoder_format(weights_path: Path) -> str:
    """Derive truthful ``encoder_format`` string from actual ``weights.bin`` magic header."""
    if is_granite_weights(weights_path):
        return GRANITE_ENCODER_FORMAT
    return ENCODER_FORMAT


def validate_model_version_matches_weights(model_version: str, weights_path: Path) -> None:
    """Fail fast when an explicit model label conflicts with the actual ``weights.bin`` magic header."""
    mv = model_version.strip().lower()
    is_grn = is_granite_weights(weights_path)
    if "granite" in mv and not is_grn:
        raise SearchBuildError(
            f"model_version {model_version!r} declares Granite, but {weights_path} does not have GRN3PK1 magic"
        )
    if (mv.startswith("ste-") or "gemma" in mv) and is_grn:
        raise SearchBuildError(
            f"model_version {model_version!r} declares Gemma/STE, but {weights_path} has GRN3PK1 Granite magic"
        )


def _validate_granite_legal_notices(terms_path: Path, notice_path: Path) -> None:
    if not terms_path.read_text(encoding="utf-8").strip():
        raise SearchBuildError(f"{terms_path}: Granite legal terms file must be non-empty")
    notice_txt = notice_path.read_text(encoding="utf-8").strip()
    if not notice_txt:
        raise SearchBuildError(f"{notice_path}: Granite NOTICE must be non-empty")
    low_notice = notice_txt.lower()
    if "apache" not in low_notice or "granite" not in low_notice:
        raise SearchBuildError(
            f"{notice_path}: Granite NOTICE must explicitly declare Apache 2.0 Granite provenance "
            "(refusing Gemma or generic NOTICE fallback)"
        )


def _inspect_granite_encoder_artifacts(weights_path: Path, tok_path: Path, terms_path: Path, notice_path: Path) -> None:
    """Validate ``GRN3PK1`` weights header, ``GRNBPE01`` tokenizer magic, and Granite Apache 2.0 legal files."""
    w_size = weights_path.stat().st_size
    if w_size < 16:
        raise SearchBuildError(f"{weights_path}: truncated GRN3PK1 weights binary ({w_size} bytes)")
    with weights_path.open("rb") as fh:
        magic = fh.read(8)
        if magic != GRANITE_MAGIC:
            raise SearchBuildError(f"{weights_path}: bad Granite magic {magic!r}, expected {GRANITE_MAGIC!r}")
        hlen = int.from_bytes(fh.read(4), "little")
        if hlen <= 0 or hlen > 64 * 1024 * 1024 or 12 + hlen > w_size:
            raise SearchBuildError(f"{weights_path}: invalid GRN3PK1 header length {hlen}")
        try:
            hdr = cast(object, json.loads(fh.read(hlen).decode("utf-8")))
        except (UnicodeDecodeError, json.JSONDecodeError) as e:
            raise SearchBuildError(f"{weights_path}: invalid GRN3PK1 JSON header: {e}") from e
    if not isinstance(hdr, dict) or not hdr:
        raise SearchBuildError(f"{weights_path}: GRN3PK1 header must be a non-empty JSON object")

    t_size = tok_path.stat().st_size
    if t_size < 32:
        raise SearchBuildError(f"{tok_path}: truncated GRNBPE01 tokenizer ({t_size} bytes)")
    with tok_path.open("rb") as tfh:
        t_magic = tfh.read(8)
    if t_magic != GRNBPE_MAGIC:
        raise SearchBuildError(f"{tok_path}: bad Granite BPE magic {t_magic!r}, expected {GRNBPE_MAGIC!r}")
    _validate_granite_legal_notices(terms_path, notice_path)


def _pick_optional_asset(explicit: Path | None, weights_dir: Path | None, filename: str, fallback: Path) -> Path:
    if explicit is not None:
        return explicit
    if weights_dir is not None and (weights_dir / filename).is_file():
        return weights_dir / filename
    return fallback


def _pick_required_model_asset(explicit: Path | None, weights_dir: Path | None, filename: str) -> Path:
    if explicit is not None:
        return explicit
    if weights_dir is not None:
        return weights_dir / filename
    raise SearchBuildError(f"missing required Granite legal file {filename!r} (no Gemma fallback allowed)")


def _validate_encoder_headers(eff_weights: Path, eff_tok: Path, eff_terms: Path, eff_notice: Path) -> None:
    try:
        if is_granite_weights(eff_weights):
            _inspect_granite_encoder_artifacts(eff_weights, eff_tok, eff_terms, eff_notice)
        else:
            vocab_size = inspect_ste_weights(eff_weights)
            inspect_sentencepiece_model(eff_tok, max_vocab_size=vocab_size)
            validate_legal_notices(eff_terms, eff_notice)
    except (WeightsStagingError, SearchBundleError) as e:
        raise SearchBuildError(str(e)) from e


def resolve_encoder_artifacts(  # noqa: PLR0913
    *,
    weights_dir: Path | None = None,
    weights_path: Path | None = None,
    tokenizer_path: Path | None = None,
    terms_path: Path | None = None,
    notice_path: Path | None = None,
    model_version: str | None = None,
    validate_headers: bool = True,
) -> EncoderArtifactPaths:
    """Resolve and validate ``weights.bin``, ``tokenizer.model``, ``GEMMA_TERMS_OF_USE.txt``, and ``NOTICE``."""
    eff_weights = weights_path if weights_path is not None else (weights_dir / "weights.bin" if weights_dir else None)
    eff_tok = (
        tokenizer_path if tokenizer_path is not None else (weights_dir / "tokenizer.model" if weights_dir else None)
    )
    if eff_weights is None or eff_tok is None:
        raise SearchBuildError("either --weights-dir or explicit --weights and --tokenizer paths are required")
    if not eff_weights.is_file():
        raise SearchBuildError(f"missing required weights.bin: {eff_weights}")
    if not eff_tok.is_file():
        raise SearchBuildError(f"missing required tokenizer.model: {eff_tok}")

    is_grn = is_granite_weights(eff_weights)
    if is_grn:
        # G3: Never silently fall back to Gemma legal notices for Granite builds.
        eff_terms = _pick_required_model_asset(terms_path, weights_dir, "GEMMA_TERMS_OF_USE.txt")
        eff_notice = _pick_required_model_asset(notice_path, weights_dir, "NOTICE")
    else:
        eff_terms = _pick_optional_asset(terms_path, weights_dir, "GEMMA_TERMS_OF_USE.txt", default_terms_path())
        eff_notice = _pick_optional_asset(notice_path, weights_dir, "NOTICE", default_notice_path())

    for label, p in (("GEMMA_TERMS_OF_USE.txt", eff_terms), ("NOTICE", eff_notice)):
        if not p.is_file():
            raise SearchBuildError(f"missing required {label}: {p}")

    if model_version is not None:
        validate_model_version_matches_weights(model_version, eff_weights)
    if validate_headers:
        _validate_encoder_headers(eff_weights, eff_tok, eff_terms, eff_notice)

    return EncoderArtifactPaths(
        weights_path=eff_weights,
        tokenizer_path=eff_tok,
        terms_path=eff_terms,
        notice_path=eff_notice,
    )


def resolve_zip_datetime(source_date_epoch: int | None = None) -> tuple[int, int, int, int, int, int]:
    """Resolve normalized ZIP ``date_time`` tuple from ``SOURCE_DATE_EPOCH`` or fixed ``1980-01-01 00:00:00``."""
    epoch_val = source_date_epoch
    if epoch_val is None:
        env_raw = os.environ.get("SOURCE_DATE_EPOCH", "").strip()
        if env_raw:
            try:
                epoch_val = int(env_raw)
            except ValueError as e:
                raise SearchBuildError(f"invalid SOURCE_DATE_EPOCH {env_raw!r}") from e
    if epoch_val is None:
        return FIXED_ZIP_DATETIME
    clamped = max(ZIP_MIN_EPOCH, epoch_val)
    dt = datetime.fromtimestamp(clamped, tz=timezone.utc)
    # ZIP DOS timestamps store seconds at 2-second resolution (5 bits: 0..29 * 2).
    return (dt.year, dt.month, dt.day, dt.hour, dt.minute, dt.second - (dt.second % 2))


def _canonicalize_array(key: str, arr: np.ndarray) -> np.ndarray:
    if arr.dtype.kind == "O":
        raise SearchBuildError(f"object array {key!r} is forbidden in reproducible vecs.npz")
    if arr.dtype.kind == "U":
        str_list = [str(x) for x in cast(list[object], arr.reshape(-1).tolist())]
        max_chars = max((len(s) for s in str_list), default=1)
        target_dt = np.dtype(f"<U{max(1, max_chars)}")
        return np.ascontiguousarray(np.array(arr, dtype=target_dt))
    if arr.dtype.kind == "b":
        return np.ascontiguousarray(arr, dtype=np.dtype("|b1"))
    if arr.dtype == np.float16:
        return np.ascontiguousarray(arr, dtype=np.dtype("<f2"))
    if arr.dtype == np.float32:
        return np.ascontiguousarray(arr, dtype=np.dtype("<f4"))
    if arr.dtype == np.float64:
        return np.ascontiguousarray(arr, dtype=np.dtype("<f8"))
    if arr.dtype.kind in ("i", "u") and arr.dtype.itemsize > 1:
        return np.ascontiguousarray(arr.astype(arr.dtype.newbyteorder("<"), copy=False))
    return np.ascontiguousarray(arr)


def write_reproducible_npz(
    out_path: Path,
    arrays: Mapping[str, np.ndarray],
    *,
    source_date_epoch: int | None = None,
) -> tuple[str, int]:
    """Write a 100% bit-reproducible ``.npz`` archive (``allow_pickle=False``, sorted keys, normalized ZIP headers)."""
    if "generated_utc" in arrays:
        raise SearchBuildError("generated_utc is forbidden inside vecs.npz (P2-01)")

    zip_dt = resolve_zip_datetime(source_date_epoch)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_name(f".{out_path.name}.{os.getpid()}-{secrets.token_hex(4)}.tmp.npz")
    try:
        with zipfile.ZipFile(tmp, mode="w", compression=zipfile.ZIP_STORED) as zf:
            for key in sorted(arrays):
                canon = _canonicalize_array(key, arrays[key])
                buf = io.BytesIO()
                np.lib.format.write_array(buf, canon, allow_pickle=False)
                info = zipfile.ZipInfo(filename=f"{key}.npy", date_time=zip_dt)
                info.compress_type = zipfile.ZIP_STORED
                info.create_system = 3
                info.external_attr = UNIX_REGULAR_FILE_ATTR
                info.flag_bits = 0
                info.extra = b""
                info.comment = b""
                zf.writestr(info, buf.getvalue(), compress_type=zipfile.ZIP_STORED)
        tmp.chmod(0o644)
        os.replace(tmp, out_path)
    finally:
        tmp.unlink(missing_ok=True)
    return sha256_of_file(out_path)


def write_reproducible_catalog_json(out_path: Path, payload: Mapping[str, object]) -> tuple[str, int]:
    """Write compact UTF-8 ``catalog.json`` with sorted keys for bit-reproducibility."""
    if "generated_utc" in payload:
        raise SearchBuildError("generated_utc is forbidden inside catalog.json (P2-01)")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_name(f".{out_path.name}.{os.getpid()}-{secrets.token_hex(4)}.tmp")
    raw_bytes = (json.dumps(dict(payload), ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()
    try:
        tmp.write_bytes(raw_bytes)
        tmp.chmod(0o644)
        os.replace(tmp, out_path)
    finally:
        tmp.unlink(missing_ok=True)
    return sha256_of_file(out_path)


def _atomic_write_json(path: Path, payload: Mapping[str, object]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}-{secrets.token_hex(4)}.tmp")
    try:
        tmp.write_text(json.dumps(dict(payload), indent=2) + "\n", encoding="utf-8")
        tmp.chmod(0o644)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _atomic_copy_file(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists() and dst.resolve() == src.resolve():
        return
    tmp = dst.with_name(f".{dst.name}.{os.getpid()}-{secrets.token_hex(4)}.tmp")
    try:
        shutil.copyfile(src, tmp)
        tmp.chmod(0o644)
        os.replace(tmp, dst)
    finally:
        tmp.unlink(missing_ok=True)


def compute_recency(date_str: str) -> float:
    """Smooth recency prior over ``YYYY-MM`` template release dates (``2025-01`` -> ``2026-12``)."""
    s = date_str.strip()
    if len(s) >= 7 and s[4] == "-":
        try:
            year = int(s[:4])
            month = int(s[5:7])
            months_since_2025 = (year - 2025) * 12 + (month - 1)
            return float(max(0.05, min(1.0, months_since_2025 / 24.0)))
        except ValueError:
            return 0.5
    return 0.5


def _scan_for_forbidden_ranking_keys(obj: object, path_prefix: str = "$") -> None:
    if isinstance(obj, Mapping):
        for raw_k, val in cast(Mapping[object, object], obj).items():
            key_norm = str(raw_k).strip().lower()
            if key_norm in FORBIDDEN_RANKING_KEYS or "raw_quer" in key_norm or "query_text" in key_norm:
                msg = (
                    f"Track B privacy violation at {path_prefix}.{raw_k}: "
                    f"raw query or user-ID field {raw_k!r} is forbidden"
                )
                raise SearchBuildError(msg)
            _scan_for_forbidden_ranking_keys(val, f"{path_prefix}.{raw_k}")
    elif isinstance(obj, list):
        for idx, elem in enumerate(cast(list[object], obj)):
            _scan_for_forbidden_ranking_keys(elem, f"{path_prefix}[{idx}]")


def _parse_unique_users(row_map: Mapping[str, object], idx: int) -> int:
    for field_name in ("unique_users", "uniq_exact_users", "uniq_users", "actor_count"):
        if field_name in row_map:
            raw_val = row_map[field_name]
            if isinstance(raw_val, bool) or not isinstance(raw_val, int):
                raise SearchBuildError(f"ranking rows[{idx}].{field_name} must be an integer, got {raw_val!r}")
            if raw_val < MIN_RANKING_UNIQUE_USERS:
                msg = (
                    f"Track B privacy k-anonymity violation on rows[{idx}]: "
                    f"{field_name}={raw_val} < {MIN_RANKING_UNIQUE_USERS}"
                )
                raise SearchBuildError(msg)
            return raw_val
    raise SearchBuildError(
        f"Track B privacy violation on rows[{idx}]: missing unique_users (>= {MIN_RANKING_UNIQUE_USERS} required)"
    )


def _parse_one_ranking_row(
    row_map: Mapping[str, object],
    idx: int,
    snapshot: CatalogSnapshot,
) -> RankingRow:
    uniq_users = _parse_unique_users(row_map, idx)
    uid = str(row_map.get("resource_uid") or "").strip()
    wf_name = str(row_map.get("workflow_name") or row_map.get("template_name") or "").strip()
    app_slug = str(row_map.get("app_slug") or "").strip().removeprefix("app:")
    app_key = f"app:{app_slug}" if app_slug else ""

    target_key = uid or wf_name or app_key
    if not target_key:
        raise SearchBuildError(f"ranking rows[{idx}] missing resource_uid / workflow_name / app_slug")

    in_active = (
        (bool(uid) and uid in snapshot.active_uids)
        or (bool(wf_name) and wf_name in snapshot.active_names)
        or (bool(app_key) and (app_key in snapshot.active_names or app_slug in snapshot.active_names))
    )
    if not in_active:
        raise SearchBuildError(
            f"Track B allowlist violation on rows[{idx}]: {target_key!r} is not in active CCC catalog"
        )
    if uid in snapshot.hidden_uids or wf_name in snapshot.hidden_names or app_key in snapshot.hidden_names:
        raise SearchBuildError(f"Track B visibility violation on rows[{idx}]: {target_key!r} is hidden")
    if uid in snapshot.hub_only_uids or wf_name in snapshot.hub_only_names or app_key in snapshot.hub_only_names:
        raise SearchBuildError(f"Track B surface violation on rows[{idx}]: {target_key!r} is web-only hub")

    def _score_field(k1: str, k2: str) -> float:
        raw_s = row_map.get(k1, row_map.get(k2, NEUTRAL_COLD_START_SCORE))
        val = (
            float(raw_s)
            if isinstance(raw_s, (int, float)) and not isinstance(raw_s, bool)
            else NEUTRAL_COLD_START_SCORE
        )
        return max(0.0, min(1.0, val))

    return RankingRow(
        target_key=target_key,
        unique_users=uniq_users,
        local_score=_score_field("local_score", "localScore"),
        cloud_score=_score_field("cloud_score", "cloudScore"),
        interleaved_score=_score_field("interleaved_score", "interleavedScore"),
        reliability_demoted=bool(row_map.get("reliability_demoted", row_map.get("reliabilityDemoted", False))),
    )


def validate_and_load_ranking_export(
    ranking_path: Path | None,
    snapshot: CatalogSnapshot,
) -> ValidatedRankingExport | None:
    """Validate Track B ranking export (0 raw queries, ``uniqExact >= 50``, active-CCC allowlist)."""
    if ranking_path is None:
        return None
    if not ranking_path.is_file():
        raise SearchBuildError(f"missing Track B ranking export: {ranking_path}")
    sha, _ = sha256_of_file(ranking_path)
    try:
        parsed = cast(object, json.loads(ranking_path.read_text(encoding="utf-8")))
    except (OSError, ValueError) as e:
        raise SearchBuildError(f"{ranking_path}: invalid JSON: {e}") from e
    if not isinstance(parsed, Mapping):
        raise SearchBuildError(f"{ranking_path}: ranking export root must be a JSON object")

    doc = cast(Mapping[str, object], parsed)
    _scan_for_forbidden_ranking_keys(doc)
    sync_id = str(doc.get("sync_id") or "").strip()
    if not sync_id:
        raise SearchBuildError(f"{ranking_path}: missing required 'sync_id'")
    rows_raw = doc.get("rows")
    if not isinstance(rows_raw, list):
        raise SearchBuildError(f"{ranking_path}: 'rows' must be a list")

    rows_by_key: dict[str, RankingRow] = {}
    for idx, elem in enumerate(cast(list[object], rows_raw)):
        if not isinstance(elem, Mapping):
            raise SearchBuildError(f"{ranking_path}: rows[{idx}] must be an object")
        r = _parse_one_ranking_row(cast(Mapping[str, object], elem), idx, snapshot)
        rows_by_key[r.target_key] = r

    return ValidatedRankingExport(sync_id=sync_id, sha256=sha, rows_by_key=rows_by_key)


def _match_ranking_row(card: CatalogCard, ranking: ValidatedRankingExport | None) -> RankingRow | None:
    if ranking is None:
        return None
    for candidate in (card.resource_uid, card.raw_name, card.template_name):
        if candidate and candidate in ranking.rows_by_key:
            return ranking.rows_by_key[candidate]
    return None


VecQuantMode = Literal["int8", "fp16"]


def quantize_matrix_int8(mat: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Symmetric per-row int8 + fp16 scale quantization (zero rows -> exact 0 and scale 0.0)."""
    f32 = np.asarray(mat, dtype=np.float32)
    if f32.ndim != 2 or f32.shape[0] == 0:
        rows = f32.shape[0] if f32.ndim >= 1 else 0
        return np.zeros(f32.shape, dtype=np.int8), np.zeros((rows, 1), dtype=np.dtype("<f2"))
    max_abs = np.max(np.abs(f32), axis=1, keepdims=True)
    scales_f16 = (max_abs / np.float32(127.0)).astype(np.dtype("<f2"))
    scales_eff = scales_f16.astype(np.float32)
    safe_scales = np.where(scales_eff > 0.0, scales_eff, np.float32(1.0))
    q_i8 = np.where(
        max_abs > 0.0,
        np.clip(np.rint(f32 / safe_scales), -127.0, 127.0),
        np.float32(0.0),
    ).astype(np.int8)
    return np.ascontiguousarray(q_i8), np.ascontiguousarray(scales_f16)


def _store_vec_matrix(
    arrays: dict[str, np.ndarray],
    key: str,
    mat: np.ndarray,
    *,
    quantize_vecs: VecQuantMode,
) -> None:
    if quantize_vecs == "int8":
        q_i8, scale_f16 = quantize_matrix_int8(mat)
        arrays[key] = q_i8
        arrays[f"{key}_scale"] = scale_f16
    else:
        arrays[key] = np.ascontiguousarray(mat, dtype=np.dtype("<f2"))


def _encode_cards_and_taxonomy(
    enc: QueryEncoder,
    cards: Sequence[CatalogCard],
    taxonomy: TaxonomyConfig,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, list[str]]:
    task_vecs = np.stack([enc.encode_one(c.task_text, "document") for c in cards], axis=0).astype(np.float32)
    name_vecs = np.stack([enc.encode_one(c.name_text, "document") for c in cards], axis=0).astype(np.float32)
    dim = shape_of(task_vecs)[1]

    if taxonomy.proto_anchors:
        h4_proto = np.stack([enc.encode_one(txt, "document") for txt in taxonomy.proto_anchors], axis=0).astype(
            np.float32
        )
    else:
        h4_proto = np.zeros((0, dim), dtype=np.float32)

    agent_keys = [k for k, _ in taxonomy.agent_anchors]
    if taxonomy.agent_anchors:
        h4_agent = np.stack([enc.encode_one(txt, "document") for _, txt in taxonomy.agent_anchors], axis=0).astype(
            np.float32
        )
    else:
        h4_agent = np.zeros((0, dim), dtype=np.float32)

    return task_vecs, name_vecs, h4_proto, h4_agent, agent_keys


def _parse_optional_editorial_boost(raw_json: str) -> object:
    s = raw_json.strip()
    if not s:
        return None
    try:
        return cast(object, json.loads(s))
    except ValueError:
        return s


def load_prompt_targets_map(path: Path | None) -> dict[str, dict[str, object]]:
    """Load an opt-in ``prompt_targets`` JSON map (``{"schema_version": 1, "targets": {id: {...}}}``)."""
    if path is None:
        return {}
    if not path.is_file():
        raise SearchBuildError(f"missing --prompt-targets file: {path}")
    try:
        parsed = cast(object, json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError) as e:
        raise SearchBuildError(f"{path}: invalid prompt targets JSON: {e}") from e
    if not isinstance(parsed, Mapping):
        raise SearchBuildError(f"{path}: prompt targets JSON must be an object")
    doc = cast(Mapping[str, object], parsed)
    raw_targets = doc.get("targets") if "targets" in doc else doc
    if not isinstance(raw_targets, Mapping):
        raise SearchBuildError(f"{path}: 'targets' must be an object")
    out: dict[str, dict[str, object]] = {}
    for k, v in cast(Mapping[str, object], raw_targets).items():
        if isinstance(v, Mapping):
            out[str(k).strip()] = dict(cast(Mapping[str, object], v))
    return out


# Empirical single-number hardware anchors matching C1/CCC identically.
# Format: template_name -> (resident_gb, vram_bound)
EMPIRICAL_RESIDENT_ANCHORS: Mapping[str, tuple[float, bool]] = {
    # vram_bound = True: autoregressive LLMs / VLM text-gen & heavy AR prompt-enhancers
    "llm_qwen3vl_text_gen": (12.0, True),
    "llm_qwen3_5_text_gen": (8.0, True),
    "llm_gemma4_text_gen": (10.0, True),
    "llm_qwen3_text_gen": (10.0, True),
    "image_ideogram_4_6_text_to_image": (12.0, True),
    "image_ideogram_4_6_image_edit": (12.0, True),
    # vram_bound = False: DynamicVRAM-offloadable diffusion / audio / 3D / upscale
    "video_minimax_h3_t2v": (44.0, False),
    "video_minimax_h3_i2v": (44.0, False),
    "video_minimax_h3_r2v": (44.0, False),
    "video_ltx2_5_t2v": (44.0, False),
    "video_ltx2_5_i2v": (44.0, False),
    "video_ltx2_5_flf2v": (44.0, False),
    "video_ltx2_5_dfr_i2v": (44.0, False),
    "video_wan2_2_14B_t2v": (36.0, False),
    "video_wan2_2_14B_i2v": (36.0, False),
    "video_wan2_2_5B_ti2v": (18.0, False),
    "image_minimax_h3_image_t2i": (40.0, False),
    "image_minimax_h3_image_edit": (40.0, False),
    "image_moss_image_t2i": (18.0, False),
    "image_moss_image_base_t2i": (18.0, False),
    "image_qwen_image_2_1_t2i": (14.0, False),
    "image_qwen_image_2_1_image_edit": (14.0, False),
    "image_z_image_turbo": (16.0, False),
    "image_flux3_klein_t2i": (8.0, False),
    "image_flux3_klein_image_edit": (8.0, False),
    "image_flux3_klein_distilled_t2i": (8.0, False),
    "image_flux3_klein_distilled_image_edit": (8.0, False),
    "utility_seedvr2_3b_int8_upscale_image": (10.0, False),
    "audio_ace_music_flash": (8.0, False),
}

_STT_IDENT_PATTERNS: tuple[str, ...] = ("speech_to_text", "speech to text", "transcribe", "_stt")


def compute_resident_hardware_spec(
    name: str,
    *,
    old_resident_gb: float = 0.0,
    old_vram_bound: bool = False,
    provenance: str = "unknown",
    size_bytes: int | None = None,
) -> tuple[float, bool, str]:
    """Return ``(resident_gb, vram_bound, provenance)`` honoring anchor > authored measured > size estimate."""
    if name in EMPIRICAL_RESIDENT_ANCHORS:
        res_gb, vram_bound = EMPIRICAL_RESIDENT_ANCHORS[name]
        return res_gb, vram_bound, "measured"
    if provenance == "measured" and old_resident_gb > 0.0:
        return old_resident_gb, old_vram_bound, "measured"

    sz_gb = (size_bytes or 0) / (1024**3)
    est_w = sz_gb if sz_gb > 0.5 else max(old_resident_gb, 4.0)
    if est_w >= 42.0:
        res_gb = 42.0
    elif est_w >= 30.0:
        res_gb = 34.0
    elif est_w >= 20.0:
        res_gb = 22.0
    elif est_w >= 12.0:
        res_gb = 16.0
    elif est_w <= 5.0:
        res_gb = 8.0
    else:
        res_gb = 10.0
    return res_gb, False, "estimated"


def _is_stt_identifier(name: str, title: str, task_category: str) -> bool:
    hay = f"{name} {title} {task_category}".lower()
    return any(pat in hay for pat in _STT_IDENT_PATTERNS)


def validate_catalog_input_contracts(
    rows: Sequence[Mapping[str, object]],
    *,
    cards: Sequence[CatalogCard] = (),
    graphs_by_id: Mapping[str, Mapping[str, object]] | None = None,
) -> None:
    """Enforce graph-input & STT contracts: active ``Load*`` graphs & STT cards never claim ``inputs_str='none'``."""
    card_by_name = {c.raw_name: c for c in cards}
    for row in rows:
        name = str(row.get("name") or "").strip()
        title = str(row.get("title") or "").strip()
        task_cat = str(row.get("task_category") or "").strip()
        inputs_str = str(row.get("inputs_str") or "none").strip().lower()
        accepts_zero = bool(row.get("accepts_zero_files", inputs_str == "none"))

        if _is_stt_identifier(name, title, task_cat) and (inputs_str == "none" or accepts_zero):
            raise SearchBuildError(
                f"input contract violation on STT workflow {name!r}: inputs_str={inputs_str!r}, "
                f"accepts_zero_files={accepts_zero}"
            )

        graph_mods: tuple[str, ...] = ()
        card = card_by_name.get(name)
        if card is not None and card.graph_input_modalities:
            graph_mods = card.graph_input_modalities
        elif graphs_by_id is not None:
            g_obj = graphs_by_id.get(name) or graphs_by_id.get(str(row.get("template_name") or ""))
            if g_obj is not None:
                graph_mods = extract_graph_input_modalities(g_obj)

        if graph_mods and (inputs_str == "none" or accepts_zero):
            raise SearchBuildError(
                f"graph input contract violation on {name!r}: active Load* nodes require {list(graph_mods)} "
                f"but row claims inputs_str={inputs_str!r} / accepts_zero_files={accepts_zero}"
            )


def _resolve_row_hardware(card: CatalogCard) -> tuple[float, bool, str]:
    """Resolve simplified hardware: empirical anchor > authored measured > existing > size estimate."""
    if not card.open_source:
        return 0.0, False, "unknown"
    if card.raw_name in EMPIRICAL_RESIDENT_ANCHORS:
        res_gb, vram_bound = EMPIRICAL_RESIDENT_ANCHORS[card.raw_name]
        return res_gb, vram_bound, "measured"
    if card.hardware.provenance == "measured" and card.hardware.resident_gb > 0.0:
        return card.hardware.resident_gb, card.hardware.vram_bound, "measured"
    if card.hardware.resident_gb > 0.0:
        return card.hardware.resident_gb, card.hardware.vram_bound, card.hardware.provenance
    return compute_resident_hardware_spec(
        card.raw_name,
        old_resident_gb=card.hardware.resident_gb,
        old_vram_bound=card.hardware.vram_bound,
        provenance=card.hardware.provenance,
        size_bytes=card.size_bytes,
    )


def _extract_pop_score(val: object) -> float | None:
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return float(val)
    if isinstance(val, Mapping):
        vm = cast(Mapping[str, object], val)
        raw = vm.get("score_cohort_v2", vm.get("quality_score", vm.get("score")))
        if isinstance(raw, (int, float)) and not isinstance(raw, bool):
            return float(raw)
    return None


def _parse_popularity_entries(raw_items: object, path: Path) -> dict[str, float]:
    out: dict[str, float] = {}
    if isinstance(raw_items, list):
        for elem in cast(list[object], raw_items):
            if not isinstance(elem, Mapping):
                continue
            item = cast(Mapping[str, object], elem)
            key = str(item.get("name") or item.get("template_name") or item.get("id") or "").strip()
            score = _extract_pop_score(item)
            if key and score is not None:
                out[key] = score
        return out
    if isinstance(raw_items, Mapping):
        for k, v in cast(Mapping[object, object], raw_items).items():
            key = str(k).strip()
            score = _extract_pop_score(v)
            if key and score is not None:
                out[key] = score
        return out
    raise SearchBuildError(f"{path}: popularity scores JSON must contain a list or mapping")


def load_popularity_scores_map(path: Path | None) -> dict[str, float]:
    """Load optional Track B popularity scores JSON (``templates[].{name, score_cohort_v2}`` or ``{id: score}``)."""
    if path is None:
        return {}
    if not path.is_file():
        raise SearchBuildError(f"missing --popularity-scores file: {path}")
    try:
        parsed = cast(object, json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError) as e:
        raise SearchBuildError(f"{path}: invalid popularity scores JSON: {e}") from e

    raw_items: object = parsed
    if isinstance(parsed, Mapping):
        doc = cast(Mapping[str, object], parsed)
        raw_items = doc.get("templates", doc.get("scores", doc))
    return _parse_popularity_entries(raw_items, path)


DEFAULT_POPULARITY_COLD_START = 58.0


def _compute_row_quality_score(
    card: CatalogCard,
    recency: float,
    popularity_scores: Mapping[str, float] | None,
) -> float:
    base_pop = DEFAULT_POPULARITY_COLD_START
    if popularity_scores is not None:
        if card.raw_name in popularity_scores:
            base_pop = popularity_scores[card.raw_name]
        elif card.template_name and card.template_name in popularity_scores:
            base_pop = popularity_scores[card.template_name]
    return round(base_pop + 20.0 * recency, 4)


def _build_catalog_row(  # noqa: PLR0913
    card: CatalogCard,
    vec_idx: int,
    *,
    rel_demoted: bool,
    ranking_row: RankingRow | None,
    prompt_targets: Mapping[str, Mapping[str, object]] | None = None,
    modality_overrides: Mapping[str, str] | None = None,
    popularity_scores: Mapping[str, float] | None = None,
) -> dict[str, object]:
    out_mod = card.output_type
    if modality_overrides:
        ov_mod = modality_overrides.get(card.raw_name) or modality_overrides.get(card.template_name)
        if ov_mod:
            out_mod = ov_mod

    res_gb, vram_bound, hw_prov = _resolve_row_hardware(card)
    disk_gb = round(card.size_bytes / 1e9, 2) if (card.open_source and card.size_bytes and card.size_bytes > 0) else 0.0
    recency = round(compute_recency(card.date), 6)
    quality_score = _compute_row_quality_score(card, recency, popularity_scores)

    row: dict[str, object] = {
        "accepts_zero_files": card.inputs_str == "none",
        "aliases": list(card.aliases),
        "available_surfaces": list(card.available_surfaces),
        "content_hash": card.content_hash,
        "date": card.date,
        "disk_gb": disk_gb,
        "editorial_boost": _parse_optional_editorial_boost(card.editorial_boost_json),
        "embed_fingerprint": card.embed_fingerprint or compute_embed_fingerprint(card.task_text, card.name_text),
        "hardware_provenance": hw_prov,
        "input_modalities": list(card.input_modalities),
        "inputs_str": card.inputs_str,
        "is_app": card.is_app,
        "models": list(card.models),
        "name": card.raw_name,
        "name_text": card.name_text,
        "open_source": card.open_source,
        "output_modality": out_mod,
        "quality_score": quality_score,
        "recency": recency,
        "reliability_demoted": rel_demoted,
        "requires_hf_auth": card.requires_hf_auth,
        "resident_gb": res_gb,
        "resource_uid": card.resource_uid,
        "sample_searches": list(card.sample_searches),
        "search_visibility": card.search_visibility,
        "supported_versions": list(card.supported_versions),
        "task_category": card.task_category,
        "task_text": card.task_text,
        "template_kind": card.template_kind,
        "template_name": card.template_name,
        "title": card.title,
        "vec_idx": vec_idx,
        "vram_bound": vram_bound,
        "workflow_sha256": card.workflow_sha256,
        "workflow_uid": card.workflow_uid,
    }
    if card.hardware.supported_backends:
        row["supported_backends"] = list(card.hardware.supported_backends)
    if card.min_comfyui_version:
        row["min_comfyui_version"] = card.min_comfyui_version
    pt: Mapping[str, object] | None = None
    if prompt_targets is not None:
        pt = prompt_targets.get(card.raw_name) or prompt_targets.get(card.template_name)
    if pt is None:
        pt = card.prompt_target
    if pt is not None:
        row["prompt_target"] = dict(pt)
    if ranking_row is not None:
        row["track_b_local_score"] = ranking_row.local_score
        row["track_b_cloud_score"] = ranking_row.cloud_score
        row["track_b_interleaved_score"] = ranking_row.interleaved_score
    return row


def _build_catalog_and_vecs(  # noqa: PLR0913
    snapshot: CatalogSnapshot,
    taxonomy: TaxonomyConfig,
    enc: QueryEncoder,
    ranking: ValidatedRankingExport | None,
    *,
    prompt_targets: Mapping[str, Mapping[str, object]] | None = None,
    region_hull_arrays: Mapping[str, np.ndarray] | None = None,
    popularity_scores: Mapping[str, float] | None = None,
    quantize_vecs: VecQuantMode = "int8",
) -> tuple[dict[str, object], dict[str, np.ndarray]]:
    cards = snapshot.cards
    task_vecs, name_vecs, h4_proto, h4_agent, agent_keys = _encode_cards_and_taxonomy(enc, cards, taxonomy)

    rows_list: list[dict[str, object]] = []
    local_scores: list[float] = []
    cloud_scores: list[float] = []
    interleaved_scores: list[float] = []
    quality_scores: list[float] = []
    for idx, card in enumerate(cards):
        r_row = _match_ranking_row(card, ranking)
        if r_row is None:
            rel_dem = False
            local_scores.append(NEUTRAL_COLD_START_SCORE)
            cloud_scores.append(NEUTRAL_COLD_START_SCORE)
            interleaved_scores.append(NEUTRAL_COLD_START_SCORE)
        else:
            rel_dem = r_row.reliability_demoted
            local_scores.append(r_row.local_score)
            cloud_scores.append(r_row.cloud_score)
            interleaved_scores.append(r_row.interleaved_score)
        row = _build_catalog_row(
            card,
            idx,
            rel_demoted=rel_dem,
            ranking_row=r_row if ranking else None,
            prompt_targets=prompt_targets,
            modality_overrides=taxonomy.modality_overrides,
            popularity_scores=popularity_scores,
        )
        quality_scores.append(float(cast(float, row["quality_score"])))
        rows_list.append(row)

    validate_catalog_input_contracts(rows_list, cards=cards)

    catalog_doc: dict[str, object] = {
        "ccc_snapshot_id": snapshot.snapshot_id,
        "rows": rows_list,
        "schema_version": 1,
    }

    arrays: dict[str, np.ndarray] = {
        "ccc_snapshot_id": np.array([snapshot.snapshot_id]),
        "h4_agent_keys": np.array(agent_keys),
        "quality_score": np.array(quality_scores, dtype=np.float32),
        "vec_content_hashes": np.array([c.content_hash for c in cards]),
        "vec_embed_fingerprints": np.array([
            c.embed_fingerprint or compute_embed_fingerprint(c.task_text, c.name_text) for c in cards
        ]),
    }
    _store_vec_matrix(arrays, "h4_agent_vecs", h4_agent, quantize_vecs=quantize_vecs)
    _store_vec_matrix(arrays, "h4_proto_vecs", h4_proto, quantize_vecs=quantize_vecs)
    _store_vec_matrix(arrays, "name_vecs", name_vecs, quantize_vecs=quantize_vecs)
    _store_vec_matrix(arrays, "task_vecs", task_vecs, quantize_vecs=quantize_vecs)
    if ranking is not None:
        arrays["track_b_local_score"] = np.array(local_scores, dtype=np.float32)
        arrays["track_b_cloud_score"] = np.array(cloud_scores, dtype=np.float32)
        arrays["track_b_interleaved_score"] = np.array(interleaved_scores, dtype=np.float32)

    dim = shape_of(task_vecs)[1]
    for rid, descs, antis in taxonomy.region_phrases:
        pos_mat = (
            np.stack([enc.encode_one(s, "document") for s in descs], axis=0).astype(np.float32)
            if descs
            else np.zeros((0, dim), dtype=np.float32)
        )
        neg_mat = (
            np.stack([enc.encode_one(s, "document") for s in antis], axis=0).astype(np.float32)
            if antis
            else np.zeros((0, dim), dtype=np.float32)
        )
        _store_vec_matrix(arrays, f"{rid}__pos", pos_mat, quantize_vecs=quantize_vecs)
        _store_vec_matrix(arrays, f"{rid}__neg", neg_mat, quantize_vecs=quantize_vecs)
        reg_sha = hashlib.sha256(
            json.dumps([list(descs), list(antis)], ensure_ascii=False, separators=(",", ":")).encode()
        ).hexdigest()[:16]
        arrays[f"{rid}__sha"] = np.array([reg_sha])
    if region_hull_arrays:
        arrays.update(region_hull_arrays)
    return catalog_doc, arrays


def _extract_lower_hex_digest_tokens(url_path: str) -> list[str]:
    tokens: list[str] = []
    start = -1
    all_lower = True
    for idx, ch in enumerate(url_path):
        if ("0" <= ch <= "9") or ("a" <= ch <= "f"):
            if start < 0:
                start = idx
                all_lower = True
        elif "A" <= ch <= "F":
            if start < 0:
                start = idx
            all_lower = False
        elif start >= 0:
            span = idx - start
            if all_lower and 12 <= span <= 64:
                tokens.append(url_path[start:idx])
            start = -1
            all_lower = True
    if start >= 0:
        span = len(url_path) - start
        if all_lower and 12 <= span <= 64:
            tokens.append(url_path[start:])
    return tokens


def _is_disallowed_bundle_host(hostname: str) -> bool:
    host = hostname.strip().lower().rstrip(".")
    if not host:
        return True
    if host == "localhost" or host.endswith((".local", ".internal")):
        return True
    for gcs_sfx in DISALLOWED_GCS_SUFFIXES:
        if host == gcs_sfx or host.endswith("." + gcs_sfx):
            return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    cgnat = ipaddress.ip_network("100.64.0.0/10")
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_unspecified
        or (isinstance(ip, ipaddress.IPv4Address) and ip in cgnat)
    )


def _validate_one_c2_asset_url(
    raw_url: str,
    *,
    field_name: str,
    required_suffix: str,
    expected_sha256: str,
    allow_local_http: bool,
) -> list[str]:
    if not raw_url or raw_url.strip() != raw_url or "?" in raw_url or "#" in raw_url:
        raise SearchBuildError(f"{field_name} {raw_url!r} must have no whitespace, query string, or fragment")
    parsed = urllib.parse.urlsplit(raw_url)
    host = (parsed.hostname or "").lower()
    if not host or parsed.username is not None or parsed.password is not None or parsed.query or parsed.fragment:
        raise SearchBuildError(f"{field_name} {raw_url!r} must be a clean URL without credentials/query/fragment")

    scheme_ok = parsed.scheme == "https" or (allow_local_http and parsed.scheme == "http")
    if not scheme_ok:
        raise SearchBuildError(f"{field_name} {raw_url!r} must use https://")
    if not allow_local_http and _is_disallowed_bundle_host(host):
        raise SearchBuildError(f"{field_name} host {host!r} is disallowed (no GCS, loopback, internal, or private IPs)")
    if allow_local_http and any(host == s or host.endswith("." + s) for s in DISALLOWED_GCS_SUFFIXES):
        raise SearchBuildError(f"{field_name} host {host!r} cannot use GFW-blocked Google Cloud Storage")

    if not parsed.path or not parsed.path.endswith(required_suffix):
        raise SearchBuildError(f"{field_name} path {parsed.path!r} must end with {required_suffix!r}")
    segments = [seg for seg in parsed.path.strip("/").split("/") if seg]
    if any(seg in (".", "..") or seg.lower() in MUTABLE_PATH_ALIASES for seg in segments):
        raise SearchBuildError(f"{field_name} path {parsed.path!r} contains mutable or non-normalized segments")

    digests = _extract_lower_hex_digest_tokens(parsed.path)
    if not digests:
        raise SearchBuildError(f"{field_name} path {parsed.path!r} must include a >=12-char lowercase hex digest")
    if expected_sha256 and not any(expected_sha256.startswith(tok) for tok in digests):
        raise SearchBuildError(f"{field_name} path {parsed.path!r} must embed a >=12-char prefix of sha256")
    return digests


def _is_valid_relative_bundle_path(rel_p: str) -> bool:
    if not rel_p or len(rel_p) > 256 or rel_p.strip() != rel_p:
        return False
    if rel_p.startswith("/") or rel_p.endswith("/") or "\\" in rel_p:
        return False
    return not any(seg in ("", ".", "..") for seg in rel_p.split("/"))


def _validate_c2_file_entry(entry_obj: object, idx: int, seen_paths: set[str], *, allow_local_http: bool) -> str:
    if not isinstance(entry_obj, Mapping):
        raise SearchBuildError(f"search-bundle files[{idx}] must be an object")
    entry = cast(Mapping[str, object], entry_obj)
    required_keys = {"path", "url", "sha256", "bytes"}
    allowed_keys = required_keys | {"mirror_url"}
    entry_keys = set(entry.keys())
    if not required_keys.issubset(entry_keys) or not entry_keys.issubset(allowed_keys):
        raise SearchBuildError(
            f"search-bundle files[{idx}] keys {sorted(entry_keys)} "
            f"must be {sorted(required_keys)} (+ optional mirror_url)"
        )
    rel_p = str(entry["path"])
    if not _is_valid_relative_bundle_path(rel_p):
        raise SearchBuildError(f"search-bundle files[{idx}].path {rel_p!r} is invalid")
    if rel_p in seen_paths:
        raise SearchBuildError(f"duplicate search-bundle file path {rel_p!r}")
    seen_paths.add(rel_p)

    sha = str(entry["sha256"])
    if not HEX64_RE.match(sha):
        raise SearchBuildError(f"search-bundle files[{idx}].sha256 {sha!r} must be 64 lowercase hex chars")
    nbytes = entry["bytes"]
    if isinstance(nbytes, bool) or not isinstance(nbytes, int) or nbytes <= 0:
        raise SearchBuildError(f"search-bundle files[{idx}].bytes {nbytes!r} must be a positive int")

    primary_url = str(entry["url"])
    req_suffix = ".npz" if rel_p.endswith(".npz") else f"/{rel_p}"
    exp_sha = sha
    p_digests = _validate_one_c2_asset_url(
        primary_url,
        field_name=f"files[{idx}].url",
        required_suffix=req_suffix,
        expected_sha256=exp_sha,
        allow_local_http=allow_local_http,
    )
    raw_mirror = entry.get("mirror_url")
    if raw_mirror is not None:
        mirror_url = str(raw_mirror)
        if primary_url.lower() == mirror_url.lower():
            raise SearchBuildError(f"search-bundle files[{idx}] ({rel_p}): mirror_url must be distinct from url")
        m_digests = _validate_one_c2_asset_url(
            mirror_url,
            field_name=f"files[{idx}].mirror_url",
            required_suffix=req_suffix,
            expected_sha256=exp_sha,
            allow_local_http=allow_local_http,
        )
        if p_digests != m_digests:
            raise SearchBuildError(
                f"search-bundle files[{idx}] ({rel_p}): url and mirror_url must share identical digest path tokens"
            )
    return rel_p


def validate_c2_search_bundle_manifest(
    manifest: Mapping[str, object],
    *,
    allow_local_http: bool = False,
) -> None:
    """Enforce 1:1 ``Comfy-Org/cloud#22693`` (``ccc_search_bundle.go``) schema and URL validation rules."""
    expected_top = {"snapshot_id", "model_version", "files"}
    if set(manifest.keys()) != expected_top:
        raise SearchBuildError(f"search-bundle top-level keys {sorted(manifest.keys())} != {sorted(expected_top)}")

    snap_id = manifest.get("snapshot_id")
    if not isinstance(snap_id, str) or not snap_id or len(snap_id) > 128 or any(ch.isspace() for ch in snap_id):
        raise SearchBuildError(f"invalid search-bundle snapshot_id {snap_id!r}")

    model_ver = manifest.get("model_version")
    if not isinstance(model_ver, str) or not model_ver or len(model_ver) > 64 or model_ver.strip() != model_ver:
        raise SearchBuildError(f"invalid search-bundle model_version {model_ver!r}")

    files_obj = manifest.get("files")
    if not isinstance(files_obj, list):
        raise SearchBuildError("search-bundle 'files' must be a list of 1..32 entries")
    files_seq = cast(list[object], files_obj)
    if not (1 <= len(files_seq) <= 32):
        raise SearchBuildError("search-bundle 'files' must be a list of 1..32 entries")

    seen_paths: set[str] = set()
    ordered_paths: list[str] = []
    for idx, entry_obj in enumerate(files_seq):
        ordered_paths.append(_validate_c2_file_entry(entry_obj, idx, seen_paths, allow_local_http=allow_local_http))

    for req_path in REQUIRED_C2_BUNDLE_PATHS:
        if req_path not in seen_paths:
            raise SearchBuildError(f"search-bundle missing required coupled file {req_path!r}")
    with_mid_tax = (
        "weights.bin",
        "tokenizer.model",
        "catalog.json",
        "vecs.npz",
        "taxonomy.toml",
        "GEMMA_TERMS_OF_USE.txt",
        "NOTICE",
    )
    allowed_orders = (REQUIRED_C2_BUNDLE_PATHS, with_mid_tax, (*REQUIRED_C2_BUNDLE_PATHS, "taxonomy.toml"))
    if tuple(ordered_paths) not in allowed_orders:
        raise SearchBuildError(f"search-bundle files order {ordered_paths} != {list(REQUIRED_C2_BUNDLE_PATHS)}")


def resolve_builder_git_sha(explicit_sha: str | None = None) -> str:
    """Resolve 40-hex ``builder_git_sha`` from explicit flag, ``GITHUB_SHA``, or ``git rev-parse HEAD``."""
    for cand in (explicit_sha, os.environ.get("GITHUB_SHA")):
        if cand:
            cleaned = cand.strip().lower()
            if HEX40_RE.match(cleaned):
                return cleaned
            raise SearchBuildError(f"builder_git_sha {cand!r} must be a 40-char lowercase hex git SHA")
    try:
        proc = subprocess.run(
            ["git", "-C", str(_TS_ROOT), "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        sha = proc.stdout.strip().lower()
        if proc.returncode == 0 and HEX40_RE.match(sha):
            return sha
    except OSError:
        pass
    return "0" * 40


def _make_c2_file_entry(  # noqa: PLR0913
    *,
    path: str,
    digest_token: str,
    sha256: str,
    nbytes: int,
    primary_base: str,
    mirror_base: str,
) -> dict[str, object]:
    entry: dict[str, object] = {
        "path": path,
        "url": f"{primary_base}/{digest_token}/{path}",
        "sha256": sha256,
        "bytes": nbytes,
    }
    if mirror_base:
        entry["mirror_url"] = f"{mirror_base}/{digest_token}/{path}"
    return entry


def _assemble_c2_manifest(  # noqa: PLR0913
    *,
    snapshot_id: str,
    model_version: str,
    cdn_base_url: str,
    mirror_base_url: str | None = None,
    weights_sha: str,
    weights_bytes: int,
    tok_sha: str,
    tok_bytes: int,
    terms_sha: str,
    terms_bytes: int,
    notice_sha: str,
    notice_bytes: int,
    catalog_sha: str,
    catalog_bytes: int,
    vecs_sha: str,
    vecs_bytes: int,
    taxonomy_sha: str | None = None,
    taxonomy_bytes: int | None = None,
    allow_local_http: bool,
) -> dict[str, object]:
    primary = cdn_base_url.strip().rstrip("/")
    mirror = (mirror_base_url or "").strip().rstrip("/")
    files_list: list[dict[str, object]] = [
        _make_c2_file_entry(
            path="weights.bin",
            digest_token=weights_sha,
            sha256=weights_sha,
            nbytes=weights_bytes,
            primary_base=primary,
            mirror_base=mirror,
        ),
        _make_c2_file_entry(
            path="tokenizer.model",
            digest_token=tok_sha,
            sha256=tok_sha,
            nbytes=tok_bytes,
            primary_base=primary,
            mirror_base=mirror,
        ),
        _make_c2_file_entry(
            path="catalog.json",
            digest_token=catalog_sha,
            sha256=catalog_sha,
            nbytes=catalog_bytes,
            primary_base=primary,
            mirror_base=mirror,
        ),
        _make_c2_file_entry(
            path="vecs.npz",
            digest_token=vecs_sha,
            sha256=vecs_sha,
            nbytes=vecs_bytes,
            primary_base=primary,
            mirror_base=mirror,
        ),
    ]
    if taxonomy_sha is not None and taxonomy_bytes is not None:
        files_list.append(
            _make_c2_file_entry(
                path="taxonomy.toml",
                digest_token=taxonomy_sha,
                sha256=taxonomy_sha,
                nbytes=taxonomy_bytes,
                primary_base=primary,
                mirror_base=mirror,
            )
        )
    files_list.extend([
        _make_c2_file_entry(
            path="GEMMA_TERMS_OF_USE.txt",
            digest_token=terms_sha,
            sha256=terms_sha,
            nbytes=terms_bytes,
            primary_base=primary,
            mirror_base=mirror,
        ),
        _make_c2_file_entry(
            path="NOTICE",
            digest_token=notice_sha,
            sha256=notice_sha,
            nbytes=notice_bytes,
            primary_base=primary,
            mirror_base=mirror,
        ),
    ])
    c2_bundle: dict[str, object] = {
        "snapshot_id": snapshot_id,
        "model_version": model_version,
        "files": files_list,
    }
    validate_c2_search_bundle_manifest(c2_bundle, allow_local_http=allow_local_http)
    return c2_bundle


def _stage_immutable_cdn_tree(  # noqa: PLR0913
    *,
    cdn_stage_dir: Path,
    artifacts: EncoderArtifactPaths,
    weights_sha: str,
    tok_sha: str,
    terms_sha: str,
    notice_sha: str,
    catalog_path: Path,
    catalog_sha: str,
    vecs_path: Path,
    vecs_sha: str,
    versioned_vecs_filename: str,
    taxonomy_path: Path,
    taxonomy_sha: str,
) -> None:
    _atomic_copy_file(artifacts.weights_path, cdn_stage_dir / weights_sha / "weights.bin")
    _atomic_copy_file(artifacts.tokenizer_path, cdn_stage_dir / tok_sha / "tokenizer.model")
    _atomic_copy_file(artifacts.terms_path, cdn_stage_dir / terms_sha / "GEMMA_TERMS_OF_USE.txt")
    _atomic_copy_file(artifacts.notice_path, cdn_stage_dir / notice_sha / "NOTICE")
    _atomic_copy_file(catalog_path, cdn_stage_dir / catalog_sha / "catalog.json")
    _atomic_copy_file(vecs_path, cdn_stage_dir / vecs_sha / "vecs.npz")
    _atomic_copy_file(vecs_path, cdn_stage_dir / vecs_sha / versioned_vecs_filename)
    _atomic_copy_file(taxonomy_path, cdn_stage_dir / taxonomy_sha / "taxonomy.toml")


def build_search_data(  # noqa: PLR0913
    *,
    out_dir: Path,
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
    model_version: str = DEFAULT_MODEL_VERSION,
    cdn_base_url: str = DEFAULT_PRIMARY_CDN_BASE,
    mirror_base_url: str | None = None,
    builder_git_sha: str | None = None,
    snapshot_id: str | None = None,
    locales: Sequence[str] = ("en", "zh"),
    source_date_epoch: int | None = None,
    allow_local_http: bool = False,
    stage_cdn_dir: Path | None = None,
    validate_encoder_headers: bool = True,
    include_taxonomy_in_bundle: bool = True,
    prompt_targets_path: Path | None = None,
    region_hull_path: Path | None = None,
    popularity_scores_path: Path | None = None,
    quantize_vecs: VecQuantMode = "int8",
) -> SearchBuildResult:
    """Build bit-reproducible ``catalog.json``, ``vecs.npz``, ``release_manifest.json``, and ``search-bundle.json``."""
    if (ccc_url is None) == (fixture_path is None):
        raise SearchBuildError("specify exactly one of ccc_url (--ccc-url) or fixture_path (--fixture)")

    artifacts = resolve_encoder_artifacts(
        weights_dir=weights_dir,
        weights_path=weights_path,
        tokenizer_path=tokenizer_path,
        terms_path=terms_path,
        notice_path=notice_path,
        model_version=model_version,
        validate_headers=validate_encoder_headers,
    )
    taxonomy = load_taxonomy_config(taxonomy_path)

    if fixture_path is not None:
        snapshot = load_fixture_snapshot(
            fixture_path,
            taxonomy,
            overlay_path=overlay_path,
            snapshot_id=snapshot_id,
        )
    else:
        assert ccc_url is not None
        snapshot = fetch_ccc_snapshot(
            ccc_url,
            taxonomy,
            locales=locales,
            overlay_path=overlay_path,
            snapshot_id=snapshot_id,
        )

    ranking = validate_and_load_ranking_export(ranking_export_path, snapshot)
    prompt_targets = load_prompt_targets_map(prompt_targets_path)
    popularity_scores = (
        load_popularity_scores_map(popularity_scores_path) if popularity_scores_path is not None else None
    )
    region_hull_arrays: dict[str, np.ndarray] | None = None
    if region_hull_path is not None:
        try:
            region_hull_arrays = load_region_hull_arrays(region_hull_path)
        except (SearchBundleError, OSError) as e:
            raise SearchBuildError(f"invalid --region-hull {region_hull_path}: {e}") from e
    git_sha = resolve_builder_git_sha(builder_git_sha)

    if encoder is not None:
        catalog_doc, arrays = _build_catalog_and_vecs(
            snapshot,
            taxonomy,
            encoder,
            ranking,
            prompt_targets=prompt_targets,
            region_hull_arrays=region_hull_arrays,
            popularity_scores=popularity_scores,
            quantize_vecs=quantize_vecs,
        )
    else:
        with tempfile.TemporaryDirectory(prefix="fta-s2-enc-") as tmp_cache:
            packed_enc = load_search_encoder(
                artifacts.weights_path,
                artifacts.tokenizer_path,
                precision="i8",
                cache_dir=Path(tmp_cache),
                verify=True,
            )
            try:
                catalog_doc, arrays = _build_catalog_and_vecs(
                    snapshot,
                    taxonomy,
                    packed_enc,
                    ranking,
                    prompt_targets=prompt_targets,
                    region_hull_arrays=region_hull_arrays,
                    popularity_scores=popularity_scores,
                    quantize_vecs=quantize_vecs,
                )
            finally:
                packed_enc.close()

    out_dir.mkdir(parents=True, exist_ok=True)
    catalog_path = out_dir / "catalog.json"
    catalog_sha, catalog_bytes = write_reproducible_catalog_json(catalog_path, catalog_doc)

    vecs_path = out_dir / "vecs.npz"
    vecs_sha, vecs_bytes = write_reproducible_npz(vecs_path, arrays, source_date_epoch=source_date_epoch)
    versioned_vecs_filename = f"vecs-rev{snapshot.live_rev}-{vecs_sha[:16]}.npz"
    versioned_vecs_path = out_dir / versioned_vecs_filename
    _atomic_copy_file(vecs_path, versioned_vecs_path)

    taxonomy_out_path = out_dir / "taxonomy.toml"
    _atomic_copy_file(taxonomy_path, taxonomy_out_path)
    taxonomy_sha, taxonomy_bytes = sha256_of_file(taxonomy_out_path)

    weights_sha, weights_bytes = sha256_of_file(artifacts.weights_path)
    tok_sha, tok_bytes = sha256_of_file(artifacts.tokenizer_path)
    terms_sha, terms_bytes = sha256_of_file(artifacts.terms_path)
    notice_sha, notice_bytes = sha256_of_file(artifacts.notice_path)

    c2_bundle = _assemble_c2_manifest(
        snapshot_id=snapshot.snapshot_id,
        model_version=model_version,
        cdn_base_url=cdn_base_url,
        mirror_base_url=mirror_base_url,
        weights_sha=weights_sha,
        weights_bytes=weights_bytes,
        tok_sha=tok_sha,
        tok_bytes=tok_bytes,
        terms_sha=terms_sha,
        terms_bytes=terms_bytes,
        notice_sha=notice_sha,
        notice_bytes=notice_bytes,
        catalog_sha=catalog_sha,
        catalog_bytes=catalog_bytes,
        vecs_sha=vecs_sha,
        vecs_bytes=vecs_bytes,
        taxonomy_sha=taxonomy_sha if include_taxonomy_in_bundle else None,
        taxonomy_bytes=taxonomy_bytes if include_taxonomy_in_bundle else None,
        allow_local_http=allow_local_http,
    )
    c2_bundle_path = out_dir / "search-bundle.json"
    _atomic_write_json(c2_bundle_path, c2_bundle)

    wf_count = sum(1 for c in snapshot.cards if not c.is_app)
    app_count = sum(1 for c in snapshot.cards if c.is_app)
    release_manifest: dict[str, object] = {
        "format": RELEASE_MANIFEST_FORMAT,
        "builder_git_sha": git_sha,
        "model_version": model_version,
        "encoder_format": detect_encoder_format(artifacts.weights_path),
        "weights_sha256": weights_sha,
        "weights_bytes": weights_bytes,
        "tokenizer_sha256": tok_sha,
        "tokenizer_bytes": tok_bytes,
        "terms_sha256": terms_sha,
        "terms_bytes": terms_bytes,
        "notice_sha256": notice_sha,
        "notice_bytes": notice_bytes,
        "taxonomy_sha256": taxonomy_sha,
        "taxonomy_bytes": taxonomy_bytes,
        "seed_overlay_sha256": snapshot.overlay_sha256,
        "ccc_snapshot_id": snapshot.snapshot_id,
        "ccc_live_rev": snapshot.live_rev,
        "ranking_sync_id": ranking.sync_id if ranking is not None else None,
        "ranking_export_sha256": ranking.sha256 if ranking is not None else None,
        "card_count": len(snapshot.cards),
        "workflow_count": wf_count,
        "app_count": app_count,
        "catalog_filename": "catalog.json",
        "catalog_sha256": catalog_sha,
        "catalog_bytes": catalog_bytes,
        "vecs_filename": "vecs.npz",
        "versioned_vecs_filename": versioned_vecs_filename,
        "vecs_sha256": vecs_sha,
        "vecs_bytes": vecs_bytes,
    }
    release_manifest_path = out_dir / "release_manifest.json"
    _atomic_write_json(release_manifest_path, release_manifest)

    if stage_cdn_dir is not None:
        _stage_immutable_cdn_tree(
            cdn_stage_dir=stage_cdn_dir,
            artifacts=artifacts,
            weights_sha=weights_sha,
            tok_sha=tok_sha,
            terms_sha=terms_sha,
            notice_sha=notice_sha,
            catalog_path=catalog_path,
            catalog_sha=catalog_sha,
            vecs_path=vecs_path,
            vecs_sha=vecs_sha,
            versioned_vecs_filename=versioned_vecs_filename,
            taxonomy_path=taxonomy_out_path,
            taxonomy_sha=taxonomy_sha,
        )

    return SearchBuildResult(
        catalog_path=catalog_path,
        catalog_sha256=catalog_sha,
        catalog_bytes=catalog_bytes,
        vecs_path=vecs_path,
        versioned_vecs_path=versioned_vecs_path,
        vecs_sha256=vecs_sha,
        vecs_bytes=vecs_bytes,
        taxonomy_out_path=taxonomy_out_path,
        taxonomy_sha256=taxonomy_sha,
        taxonomy_bytes=taxonomy_bytes,
        release_manifest_path=release_manifest_path,
        release_manifest=release_manifest,
        c2_bundle_path=c2_bundle_path,
        c2_bundle=c2_bundle,
        card_count=len(snapshot.cards),
        workflow_count=wf_count,
        app_count=app_count,
    )


def build_arg_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="build_search_data", description=__doc__)
    src_grp = ap.add_mutually_exclusive_group(required=True)
    src_grp.add_argument("--ccc-url", type=str, default=None, help="Live CCC base URL (e.g. https://cloud.comfy.org)")
    src_grp.add_argument("--fixture", type=Path, default=None, help="Offline deterministic CCC catalog JSON fixture")

    ap.add_argument("--taxonomy", type=Path, required=True, help="Path to public workflow_templates taxonomy.toml")
    ap.add_argument(
        "--out-dir", type=Path, required=True, help="Output directory for catalog.json, vecs.npz, & manifests"
    )
    ap.add_argument(
        "--weights-dir", type=Path, default=None, help="Directory with staged weights.bin & tokenizer.model"
    )
    ap.add_argument("--weights", type=Path, default=None, help="Explicit path to STEW2PK1 weights.bin")
    ap.add_argument("--tokenizer", type=Path, default=None, help="Explicit path to SentencePiece tokenizer.model")
    ap.add_argument("--terms", type=Path, default=None, help="Explicit path to GEMMA_TERMS_OF_USE.txt")
    ap.add_argument("--notice", type=Path, default=None, help="Explicit path to NOTICE")
    ap.add_argument("--overlay", type=Path, default=None, help="Optional early-A/B metadata overlay JSON/TOML")
    ap.add_argument("--ranking-export", type=Path, default=None, help="Optional Track B k>=50 ranking export JSON")
    ap.add_argument(
        "--prompt-targets",
        type=Path,
        default=None,
        help="Optional opt-in prompt_target JSON map to attach onto matching catalog.json rows",
    )
    ap.add_argument(
        "--region-hull",
        type=Path,
        default=None,
        help="Optional z_task bounded discriminative hull .npz (Arm B) to pack into vecs.npz",
    )
    ap.add_argument(
        "--popularity-scores",
        type=Path,
        default=None,
        help="Optional Track B popularity_scores.json to compute Simple C quality_score = score_cohort_v2 + 20*recency",
    )
    ap.add_argument(
        "--quantize-vecs",
        choices=("int8", "fp16"),
        default="int8",
        help="Embedding matrix storage format inside vecs.npz (default: int8 with per-row fp16 scales)",
    )
    ap.add_argument("--model-version", type=str, default=DEFAULT_MODEL_VERSION)
    ap.add_argument("--cdn-base-url", type=str, default=DEFAULT_PRIMARY_CDN_BASE)
    ap.add_argument(
        "--mirror-base-url",
        type=str,
        default=None,
        help="Optional mirror CDN base URL (when omitted or empty, mirror_url is omitted from search-bundle.json)",
    )
    ap.add_argument("--builder-git-sha", type=str, default=None)
    ap.add_argument("--snapshot-id", type=str, default=None)
    ap.add_argument("--locales", type=str, default="en,zh", help="Comma-separated CCC locales to fetch")
    ap.add_argument("--source-date-epoch", type=int, default=None)
    ap.add_argument("--stage-cdn-dir", type=Path, default=None, help="Optional directory to stage <sha256>/<file> tree")
    ap.add_argument("--allow-local-http", action="store_true", help="Allow http:// / private-IP asset URLs in localdev")
    return ap


class _CliArgs(Protocol):
    ccc_url: str | None
    fixture: Path | None
    taxonomy: Path
    out_dir: Path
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
    quantize_vecs: VecQuantMode
    model_version: str
    cdn_base_url: str
    mirror_base_url: str | None
    builder_git_sha: str | None
    snapshot_id: str | None
    locales: str
    source_date_epoch: int | None
    stage_cdn_dir: Path | None
    allow_local_http: bool


def main(argv: Sequence[str] | None = None) -> int:
    raw = build_arg_parser().parse_args(list(argv) if argv is not None else None)
    args = cast(_CliArgs, cast(object, raw))
    locales = tuple(s.strip() for s in args.locales.split(",") if s.strip()) or ("en",)
    try:
        res = build_search_data(
            out_dir=args.out_dir,
            taxonomy_path=args.taxonomy,
            ccc_url=args.ccc_url,
            fixture_path=args.fixture,
            overlay_path=args.overlay,
            ranking_export_path=args.ranking_export,
            weights_dir=args.weights_dir,
            weights_path=args.weights,
            tokenizer_path=args.tokenizer,
            terms_path=args.terms,
            notice_path=args.notice,
            model_version=args.model_version,
            cdn_base_url=args.cdn_base_url,
            mirror_base_url=args.mirror_base_url,
            builder_git_sha=args.builder_git_sha,
            snapshot_id=args.snapshot_id,
            locales=locales,
            source_date_epoch=args.source_date_epoch,
            allow_local_http=args.allow_local_http,
            stage_cdn_dir=args.stage_cdn_dir,
            prompt_targets_path=args.prompt_targets,
            region_hull_path=args.region_hull,
            popularity_scores_path=args.popularity_scores,
            quantize_vecs=args.quantize_vecs,
        )
    except (SearchBuildError, OSError) as e:
        sys.stderr.write(f"build_search_data error: {e}\n")
        return 1

    summary = {
        "ok": True,
        "card_count": res.card_count,
        "workflow_count": res.workflow_count,
        "app_count": res.app_count,
        "snapshot_id": res.c2_bundle["snapshot_id"],
        "model_version": res.c2_bundle["model_version"],
        "catalog_path": str(res.catalog_path),
        "catalog_sha256": res.catalog_sha256,
        "catalog_bytes": res.catalog_bytes,
        "vecs_path": str(res.vecs_path),
        "versioned_vecs_path": str(res.versioned_vecs_path),
        "vecs_sha256": res.vecs_sha256,
        "vecs_bytes": res.vecs_bytes,
        "taxonomy_path": str(res.taxonomy_out_path),
        "taxonomy_sha256": res.taxonomy_sha256,
        "release_manifest_path": str(res.release_manifest_path),
        "c2_bundle_path": str(res.c2_bundle_path),
    }
    sys.stdout.write(json.dumps(summary, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
