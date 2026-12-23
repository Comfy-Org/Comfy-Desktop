"""``SIDECAR_PROTOCOL = 2`` HTTP and ``--stdio`` JSON-RPC worker."""

from __future__ import annotations

import contextlib
import ctypes
import ctypes.util
import gc
import hashlib
import hmac
import io
import json
import os
import queue
import secrets
import selectors
import signal
import socket
import sys
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import IO, TYPE_CHECKING, ClassVar, cast

from comfy_template_search import surfaces as catalog_surfaces
from comfy_template_search.encoder import (
    SUPPORTED_WEIGHTS_MAGICS,
    SearchBundleError,
    SearchBundleIncompatibleError,
    SearchEncoder,
    StePrecision,
    trim_windows_working_set,
)
from comfy_template_search.granite_numpy import load_search_encoder
from comfy_template_search.hardware import INCOMPATIBLE_HARDWARE_BADGES, HardwareProfile
from comfy_template_search.router import (
    SearchHit,
    SearchRequest,
    SearchResponse,
    TemplateSearchRouter,
)

if TYPE_CHECKING:
    from typing import override

    from _typeshed import WriteableBuffer
else:

    def override(fn: Callable[..., object]) -> Callable[..., object]:
        return fn


SIDECAR_VERSION = "0.4.1"
SIDECAR_PROTOCOL = 2
BUNDLE_MAJOR = 2
BUNDLE_MIN_MINOR = 0

EXIT_OK = 0
EXIT_ERROR = 1
EXIT_USAGE = 2
EXIT_RUNTIME = 3
EXIT_INCOMPATIBLE = 4
EXIT_INVALID = 5
EXIT_CACHE = 6

CODES: dict[int, str] = {
    EXIT_ERROR: "error",
    EXIT_USAGE: "usage",
    EXIT_RUNTIME: "runtime_unsupported",
    EXIT_INCOMPATIBLE: "bundle_incompatible",
    EXIT_INVALID: "bundle_invalid",
    EXIT_CACHE: "cache_unwritable",
}

THREAD_VARS: tuple[str, ...] = (
    "OPENBLAS_NUM_THREADS",
    "OMP_NUM_THREADS",
    "MKL_NUM_THREADS",
    "VECLIB_MAXIMUM_THREADS",
    "BLIS_NUM_THREADS",
    "NUMEXPR_NUM_THREADS",
)

HOST = "127.0.0.1"
MAX_BODY = 64 * 1024
MAX_SEARCH_BODY = 8 * 1024 * 1024
MAX_TEXT = 16_384
MAX_FILES = 16
READ_TIMEOUT = 5.0
REQUEST_DEADLINE = 5.0
MAX_CONNECTIONS = 4
WARM_TEXT = "a picture of a lighthouse at dusk"
_KNOWN_FILE_KINDS: frozenset[str] = frozenset({"image", "video", "audio", "3d", "mask"})


class BadSearchRequestError(ValueError):
    """Raised when a search request payload fails schema validation."""


def set_blas_threads(threads: int = 1) -> None:
    for var in THREAD_VARS:
        os.environ[var] = str(threads)


def supports_payload() -> dict[str, object]:
    return {
        "sidecar": SIDECAR_VERSION,
        "protocol": SIDECAR_PROTOCOL,
        "accepts": {"major": BUNDLE_MAJOR, "min_minor": BUNDLE_MIN_MINOR},
        "routes": ["/api/search", "/api/rpc"],
        "kinds": ["template"],
        "files": True,
        "partner": True,
        "ste_w2": True,
        "grn3pk1": True,
        "stdio": True,
        "python": {"min": "3.10", "tested": ["3.10", "3.13"]},
        "numpy": {"min": "1.25"},
        "exit_codes": {str(k): v for k, v in sorted(CODES.items())},
    }


def emit_line(stream: IO[bytes], obj: Mapping[str, object]) -> None:
    stream.write((json.dumps(dict(obj), separators=(",", ":")) + "\n").encode("utf-8"))
    stream.flush()


def emit_fatal(stream: IO[bytes], exit_code: int, message: str) -> int:
    emit_line(stream, {"event": "fatal", "code": CODES.get(exit_code, "error"), "exit": exit_code, "message": message})
    sys.stderr.write(f"comfy-template-search: {message}\n")
    sys.stderr.flush()
    return exit_code


def _malloc_trim() -> bool:
    if sys.platform != "linux":
        return False
    libc_name = ctypes.util.find_library("c") or "libc.so.6"
    try:
        libc = ctypes.CDLL(libc_name)
        trim_fn = getattr(libc, "malloc_trim", None)
        if trim_fn is None:
            return False
        trim_fn.argtypes = [ctypes.c_size_t]
        trim_fn.restype = ctypes.c_int
        fn = cast(Callable[[int], int], trim_fn)
        return fn(0) != 0
    except OSError:
        return False


def trim_worker_memory(encoder_trim: Callable[[], bool]) -> dict[str, bool]:
    pages = encoder_trim()
    gc.collect()
    heap = _malloc_trim()
    working_set = trim_windows_working_set()
    return {"pages": pages, "heap": heap, "working_set": working_set}


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


@dataclass
class LoadedSearchWorker:
    bundle_dir: Path
    version: str
    catalog: str
    encoder: SearchEncoder
    router: TemplateSearchRouter
    precision: StePrecision

    def trim(self) -> dict[str, bool]:
        return trim_worker_memory(self.encoder.trim)

    def close(self) -> bool:
        return self.encoder.close()


def _resolve_bank_and_catalog(bundle_dir: Path) -> tuple[Path, Path | None]:
    for vec_rel, cat_rel in (("vecs.npz", "catalog.json"), ("bank/vecs.npz", "bank/catalog.json")):
        v_p = bundle_dir / vec_rel
        c_p = bundle_dir / cat_rel
        if v_p.is_file() and c_p.is_file():
            return v_p, c_p
    for rel in ("search_bank.npz", "bank/search_bank.npz"):
        p = bundle_dir / rel
        if p.is_file():
            return p, None
    if (bundle_dir / "vecs.npz").is_file() or (bundle_dir / "bank" / "vecs.npz").is_file():
        raise SearchBundleError(f"{bundle_dir}: vecs.npz requires companion catalog.json")
    found = sorted(p for p in bundle_dir.glob("*.npz") if p.is_file())
    if len(found) == 1:
        sib_cat = found[0].with_name("catalog.json")
        return found[0], (sib_cat if sib_cat.is_file() else None)
    raise SearchBundleError(f"{bundle_dir}: missing required vecs.npz + catalog.json or search_bank.npz")


def _resolve_bundle_files(
    bundle_dir: Path,
    *,
    verify_hashes: bool,
) -> tuple[Path, Path, Path, Path | None, Path | None, str, str, str | None]:
    if not bundle_dir.is_dir():
        raise SearchBundleError(f"{bundle_dir}: bundle directory does not exist")
    ver, cat, weights_sha = _check_manifest(bundle_dir, verify_hashes=verify_hashes)
    weights_bin = _pick_file(bundle_dir, ("weights.bin", "encoder/weights.bin", "ste_w2_h4_packed.bin"), "*.bin")
    with weights_bin.open("rb") as fh:
        magic = fh.read(8)
        if magic not in SUPPORTED_WEIGHTS_MAGICS:
            raise SearchBundleError(f"{weights_bin}: unsupported weights binary magic {magic!r}")
    tok_model: Path | None = None
    for cand in (bundle_dir / "tokenizer.model", weights_bin.with_name("tokenizer.model")):
        if cand.is_file():
            tok_model = cand
            break
    if tok_model is None:
        raise SearchBundleError(f"{bundle_dir}: missing tokenizer.model")
    bank_npz, catalog_json = _resolve_bank_and_catalog(bundle_dir)
    tax: Path | None = None
    for rel in ("taxonomy.toml", "router-intent.toml"):
        if (bundle_dir / rel).is_file():
            tax = bundle_dir / rel
            break
    return weights_bin, tok_model, bank_npz, catalog_json, tax, ver, cat, weights_sha


def _pick_file(bundle_dir: Path, preferred: tuple[str, ...], glob_pat: str) -> Path:
    for rel in preferred:
        p = bundle_dir / rel
        if p.is_file():
            return p
    found = sorted(p for p in bundle_dir.glob(glob_pat) if p.is_file())
    if len(found) == 1:
        return found[0]
    raise SearchBundleError(f"{bundle_dir}: missing required {glob_pat} file")


def _check_manifest(bundle_dir: Path, *, verify_hashes: bool) -> tuple[str, str, str | None]:
    mp = bundle_dir / "manifest.json"
    if not mp.is_file():
        mp = bundle_dir / "release_manifest.json"
    if not mp.is_file():
        return "0.1.0", "ccc-live", None
    try:
        parsed = cast(object, json.loads(mp.read_text(encoding="utf-8")))
    except (OSError, ValueError) as e:
        raise SearchBundleError(f"{mp}: malformed JSON manifest: {e}") from e
    if not isinstance(parsed, dict):
        raise SearchBundleError(f"{mp}: manifest must be a JSON object")
    doc = cast(dict[str, object], parsed)
    fmt = str(doc.get("format") or "")
    if fmt and "/" in fmt:
        pref, _, maj = fmt.rpartition("/")
        if pref in ("comfy-search-bundle", "comfy-search-weights") and maj != "1":
            raise SearchBundleIncompatibleError(f"{mp}: unsupported format {fmt!r}")
        if pref == "fta-ste-search" and maj not in ("1", "2"):
            raise SearchBundleIncompatibleError(f"{mp}: unsupported format {fmt!r}")
    weights_sha = _check_manifest_files(bundle_dir, mp, doc.get("files"), verify_hashes=verify_hashes)
    ver = str(doc.get("snapshot_id") or doc.get("revision") or doc.get("version") or "0.1.0")
    cat = str(doc.get("ccc_snapshot_id") or doc.get("catalog") or "ccc-live")
    return ver, cat, weights_sha


def _resolve_safe_manifest_target(bundle_dir: Path, bundle_root: Path, mp: Path, rel: str) -> Path:
    rel_p = Path(rel)
    if rel_p.is_absolute() or ".." in rel_p.parts or "\\" in rel:
        raise SearchBundleError(f"{mp}: unsafe manifest file path {rel!r}")
    target = bundle_dir / rel_p
    if not target.resolve().is_relative_to(bundle_root):
        raise SearchBundleError(f"{mp}: manifest file {rel!r} escapes bundle directory")
    if not target.is_file():
        raise SearchBundleError(f"{mp}: listed file {rel!r} is missing")
    return target


def _check_manifest_files(
    bundle_dir: Path,
    mp: Path,
    files_obj: object,
    *,
    verify_hashes: bool,
) -> str | None:
    weights_sha: str | None = None
    if not isinstance(files_obj, list):
        return None
    bundle_root = bundle_dir.resolve()
    for item in cast(list[object], files_obj):
        if not isinstance(item, dict):
            continue
        entry = cast(dict[str, object], item)
        rel = str(entry.get("path") or entry.get("name") or "").strip()
        if not rel:
            continue
        target = _resolve_safe_manifest_target(bundle_dir, bundle_root, mp, rel)
        exp_b = entry.get("bytes")
        if isinstance(exp_b, int) and target.stat().st_size != exp_b:
            raise SearchBundleError(f"{target}: size {target.stat().st_size} != manifest {exp_b}")
        exp_sha = str(entry.get("sha256") or "").strip().lower()
        if len(exp_sha) == 64:
            if target.name.endswith(".bin"):
                weights_sha = exp_sha
            if verify_hashes and _sha256_file(target) != exp_sha:
                raise SearchBundleError(f"{target}: sha256 mismatch against {mp.name}")
    return weights_sha


def load_search_worker(
    bundle_dir: Path,
    cache_dir: Path,
    *,
    precision: StePrecision = "i8",
    verify: bool = False,
    warm: bool = True,
) -> LoadedSearchWorker:
    cache_dir.mkdir(parents=True, exist_ok=True)
    probe = cache_dir / f".probe-{os.getpid()}"
    probe.write_bytes(b"")
    probe.unlink()
    w_bin, tok_m, bank_npz, cat_json, tax, ver, cat, w_sha = _resolve_bundle_files(bundle_dir, verify_hashes=verify)
    enc = load_search_encoder(
        w_bin,
        tok_m,
        precision=precision,
        cache_dir=cache_dir,
        verify=verify,
        expected_sha256=w_sha,
    )
    try:
        router = TemplateSearchRouter(enc, bank_npz, tax, cache_dir=cache_dir, catalog_json=cat_json)
        _ = trim_worker_memory(enc.drop_embed_pages)
        if warm:
            _ = enc.encode_one(WARM_TEXT, "query")
    except BaseException:
        enc.close()
        raise
    return LoadedSearchWorker(
        bundle_dir=bundle_dir,
        version=ver,
        catalog=cat,
        encoder=enc,
        router=router,
        precision=precision,
    )


def parse_wire_search(raw_obj: object) -> tuple[SearchRequest, tuple[str, ...], tuple[str, ...], tuple[str, ...]]:
    if not isinstance(raw_obj, dict):
        raise BadSearchRequestError("search request must be a JSON object")
    doc = cast(dict[str, object], raw_obj)
    known = {
        "query",
        "kinds",
        "files",
        "require",
        "exclude",
        "limit",
        "top_k",
        "surface",
        "filter_mode",
        "hf_authenticated",
        "cloud_signed_in",
        "hardware",
        "allow_llm_templates",
        "disabled_modalities",
        "ignore_files",
        "dual_modality_mode",
        "ready_ids",
        "readyIds",
        "browse_default",
        "browseDefault",
        "templates",
        "models",
        "debug",
    }
    ignored = tuple(sorted(k for k in doc if k not in known))
    bd_key = "browse_default" if "browse_default" in doc else "browseDefault"
    browse_default = bool(_opt_bool(doc, bd_key) or False)
    q_raw = doc.get("query")
    if q_raw is None and browse_default:
        q_raw = ""
    if not isinstance(q_raw, str) or len(q_raw) > MAX_TEXT:
        raise BadSearchRequestError("bad request: query must be a string <= 16384 chars")
    kinds_raw = doc.get("kinds")
    if kinds_raw is not None and (
        not isinstance(kinds_raw, list) or any(x != "template" for x in cast(list[object], kinds_raw))
    ):
        raise BadSearchRequestError("bad request: kinds supports only 'template'")
    lim_raw = doc.get("top_k", doc.get("limit", 24))
    if isinstance(lim_raw, bool) or not isinstance(lim_raw, int) or lim_raw < 0 or lim_raw > 500:
        raise BadSearchRequestError("bad request: limit must be an int in 0..500")
    fm_raw = str(doc.get("filter_mode", "all") or "all").strip().lower()
    if fm_raw not in ("all", "apps", "workflows"):
        raise BadSearchRequestError(f"bad request: unsupported filter_mode {fm_raw!r}")
    dm_raw = doc.get("dual_modality_mode")
    dm_mode: str | None = None
    if dm_raw is not None:
        if not isinstance(dm_raw, str):
            raise BadSearchRequestError("bad request: dual_modality_mode must be a string or null")
        dm_norm = dm_raw.strip().lower()
        if dm_norm not in (
            "off",
            "region",
            "action_and_nsfw_grouped",
            "action_and_nsfw_interleaved",
            "always_unspec_grouped",
        ):
            raise BadSearchRequestError(f"bad request: unsupported dual_modality_mode {dm_raw!r}")
        dm_mode = dm_norm
    ready_raw = doc.get("ready_ids") if doc.get("ready_ids") is not None else doc.get("readyIds")
    dis_mods_raw = _str_list_field(doc.get("disabled_modalities"), "disabled_modalities")
    dis_mods = tuple(m.strip().lower() for m in dis_mods_raw if m.strip()) or None
    req = SearchRequest(
        query=q_raw,
        top_k=max(1, lim_raw) if lim_raw > 0 else 1,
        surface=str(doc.get("surface", catalog_surfaces.LOCAL) or catalog_surfaces.LOCAL).strip(),
        filter_mode=fm_raw,
        hf_authenticated=_opt_bool(doc, "hf_authenticated"),
        cloud_signed_in=_opt_bool(doc, "cloud_signed_in"),
        hardware=_parse_wire_hw(doc.get("hardware")),
        allow_llm_templates=_opt_bool(doc, "allow_llm_templates"),
        disabled_modalities=dis_mods,
        exclude_tags=_str_list_field(doc.get("exclude"), "exclude"),
        require_tags=_str_list_field(doc.get("require"), "require"),
        dual_modality_mode=dm_mode,
        ready_ids=_str_list_field(ready_raw, "ready_ids"),
        browse_default=browse_default,
    )
    return req, req.require_tags, req.exclude_tags, ignored


def _opt_bool(doc: Mapping[str, object], key: str) -> bool | None:
    v = doc.get(key)
    if v is None:
        return None
    if not isinstance(v, bool):
        raise BadSearchRequestError(f"bad request: {key} must be boolean or null")
    return v


def _str_list_field(raw: object, key: str) -> tuple[str, ...]:
    if raw is None:
        return ()
    if not isinstance(raw, list) or any(not isinstance(x, str) for x in cast(list[object], raw)):
        raise BadSearchRequestError(f"bad request: {key} must be a list of strings")
    return tuple(cast(list[str], raw))


def _parse_wire_hw(raw: object) -> HardwareProfile | None:
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise BadSearchRequestError("bad request: hardware must be an object")
    hw = cast(dict[str, object], raw)

    def _num(k: str) -> float | None:
        v = hw.get(k)
        if v is None:
            return None
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            raise BadSearchRequestError(f"bad request: hardware.{k} must be numeric")
        return float(v)

    um = hw.get("unified_memory", False)
    if not isinstance(um, bool):
        raise BadSearchRequestError("bad request: hardware.unified_memory must be boolean")
    backend = hw.get("backend")
    if backend is not None and not isinstance(backend, str):
        raise BadSearchRequestError("bad request: hardware.backend must be string")
    cv = hw.get("comfyui_version") if hw.get("comfyui_version") is not None else hw.get("comfyuiVersion")
    if cv is not None and not isinstance(cv, str):
        raise BadSearchRequestError("bad request: hardware.comfyui_version must be string")
    return HardwareProfile(
        vram_gb=_num("vram_gb"),
        ram_gb=_num("ram_gb"),
        unified_ram_gb=_num("unified_ram_gb"),
        unified_memory=um,
        backend=backend,
        comfyui_version=cv.strip() if isinstance(cv, str) and cv.strip() else None,
    )


def _format_hit(
    hit: SearchHit,
    query: str,
    idx: int,
    *,
    is_fallback: bool = False,
) -> dict[str, object]:
    tags: list[str] = []
    if hit.tier == "partner":
        tags.append("partner")
    if "needs_hf_login" in hit.badges:
        tags.append("needs_agreement")
    if is_fallback:
        why: list[str] = []
    elif hit.lex >= 0.70:
        why = ["named_model"]
    elif idx == 0 and hit.hardware_badge not in INCOMPATIBLE_HARDWARE_BADGES:
        why = ["best_match"]
    else:
        why = []
    return {
        "kind": "template",
        "id": hit.id,
        "resource_uid": hit.resource_uid,
        "template_name": hit.template_name,
        "title": hit.title,
        "template_kind": hit.template_kind,
        "launch_kind": hit.launch_kind,
        "modality": hit.modality,
        "inputs": hit.inputs,
        "tier": hit.tier,
        "open_source": hit.open_source,
        "fit": hit.score,
        "score": hit.score,
        "relevance_score": hit.relevance_score,
        "task_cos": hit.task_cos,
        "lex": hit.lex,
        "tags": tags,
        "badges": list(hit.badges),
        "why": why,
        "requires_hf_auth": hit.requires_hf_auth,
        "hardware_provenance": hit.hardware_provenance,
        "hardware_badge": hit.hardware_badge,
        "speed_tier": hit.speed_tier,
        "resident_gb": hit.resident_gb,
        "vram_bound": hit.vram_bound,
        "disk_gb": hit.disk_gb,
        "editorial_pin_slot": hit.editorial_pin_slot,
        "workflow_uid": hit.workflow_uid,
        "works_offline": hit.works_offline,
        "auto_swapped_for_vram": hit.auto_swapped_for_vram,
        "requires_update": hit.requires_update,
        "min_comfyui_version": hit.min_comfyui_version,
        "prompt_target": dict(hit.prompt_target) if hit.prompt_target is not None else None,
        "rank_path": hit.rank_path,
        "rank_tier": hit.rank_tier,
        "sem_score": hit.sem_score,
        "lex_score": hit.lex_score,
        "quality_score": hit.quality_score,
        "size_gb": hit.size_gb,
        "version_incompatible": hit.version_incompatible,
        "prompt": {"text": query, "enhance": hit.modality != "text"},
    }


def _passes_tag_filters(
    item: Mapping[str, object], badges: tuple[str, ...], req_tags: tuple[str, ...], exc_tags: tuple[str, ...]
) -> bool:
    tag_set = set(cast(list[str], item["tags"])) | set(badges)
    if req_tags and not all(t in tag_set for t in req_tags):
        return False
    return not (exc_tags and any(t in tag_set for t in exc_tags))


def execute_protocol2_search(worker: LoadedSearchWorker, raw_obj: object) -> dict[str, object]:
    t0 = time.perf_counter()
    req, req_tags, exc_tags, ignored = parse_wire_search(raw_obj)
    raw_lim = cast(dict[str, object], raw_obj).get("limit") if isinstance(raw_obj, dict) else None
    resp: SearchResponse = worker.router.search(req)

    hits: list[dict[str, object]] = []
    for i, h in enumerate(resp.results):
        item = _format_hit(h, req.query, i)
        if _passes_tag_filters(item, h.badges, req_tags, exc_tags):
            hits.append(item)

    shown = [] if raw_lim == 0 else hits[: req.top_k]
    fallbacks = [
        item
        for i, h in enumerate(resp.fallback_templates)
        if _passes_tag_filters(item := _format_hit(h, req.query, i, is_fallback=True), h.badges, req_tags, exc_tags)
    ]
    if resp.action == "handoff_to_agent" and resp.matched_region == "nothing_fits":
        answer = "nothing_fits"
    elif resp.action == "handoff_to_agent":
        answer = "not_a_request" if resp.matched_region == "bad_input" else "agent"
    elif not hits:
        answer = "nothing_fits"
    else:
        answer = "templates"

    out: dict[str, object] = {
        "protocol": SIDECAR_PROTOCOL,
        "results": shown,
        "total": len(hits),
        "answer": answer,
        "action": resp.action,
        "matched_region": resp.matched_region,
        "runner_up_region": resp.runner_up_region,
        "region_margin": resp.region_margin,
        "routing_path": resp.routing_path,
        "is_starter_slate": resp.is_starter_slate,
        "name_override": resp.name_override,
        "fallback_templates": fallbacks,
        "long_prompt_window": resp.long_prompt_window,
        "unknown_total": 0,
        "install_state": "unknown",
        "models_skipped": 0,
        "data": {
            "version": worker.version,
            "catalog": worker.router.ccc_snapshot_id or worker.catalog,
            "template_library": None,
        },
        "ignored": list(ignored),
        "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
    }
    if answer in ("agent", "nothing_fits"):
        out["offer_agent"] = True
    return out


@dataclass
class WorkerState:
    worker: LoadedSearchWorker
    token: str
    base_info: dict[str, object]
    wake: Callable[[str], None]
    lock: threading.Lock = field(default_factory=threading.Lock)
    port: int = 0
    requests: int = 0
    last_request: float = field(default_factory=time.monotonic)
    trimmed: bool = False

    def run_search(self, payload: object) -> dict[str, object]:
        self.last_request = time.monotonic()
        try:
            with self.lock:
                res = execute_protocol2_search(self.worker, payload)
                self.requests += 1
                self.trimmed = False
        finally:
            self.last_request = time.monotonic()
        self.wake("rearm")
        return res

    def run_trim(self) -> dict[str, bool]:
        with self.lock:
            done = self.worker.trim()
            self.trimmed = True
        return done

    def info_payload(self) -> dict[str, object]:
        return {**self.base_info, "port": self.port, "requests": self.requests, "trimmed": self.trimmed}


def dispatch_jsonrpc(state: WorkerState, raw: bytes) -> tuple[dict[str, object], bool]:
    try:
        parsed = cast(object, json.loads(raw))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "parse error"}}, False
    if not isinstance(parsed, dict):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "invalid request"}}, False
    doc = cast(dict[str, object], parsed)
    req_id = doc.get("id")
    method = doc.get("method")
    if doc.get("jsonrpc") not in (None, "2.0") or not isinstance(method, str):
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32600, "message": "invalid request"}}, False
    return _call_jsonrpc_method(state, req_id, method, doc.get("params"))


def _call_jsonrpc_method(
    state: WorkerState,
    req_id: object,
    method: str,
    params: object,
) -> tuple[dict[str, object], bool]:
    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"pong": True, "protocol": SIDECAR_PROTOCOL}}, False
    if method == "info":
        return {"jsonrpc": "2.0", "id": req_id, "result": state.info_payload()}, False
    if method == "trim":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"trimmed": state.run_trim()}}, False
    if method == "stop":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"stopping": True}}, True
    if method == "search":
        try:
            res = state.run_search(params if params is not None else {})
            return {"jsonrpc": "2.0", "id": req_id, "result": res}, False
        except BadSearchRequestError as e:
            return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32602, "message": str(e)}}, False
        except SearchBundleError as e:
            return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32603, "message": str(e)}}, False
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"unknown method {method!r}"}}, False


class _DeadlineReader(io.RawIOBase):
    def __init__(self, sock: socket.socket, handler: _HttpHandler) -> None:
        super().__init__()
        self._sock = sock
        self._handler = handler

    @override
    def readable(self) -> bool:
        return True

    @override
    def readinto(self, buffer: WriteableBuffer, /) -> int:
        left = self._handler.deadline_at - time.monotonic()
        if left <= 0:
            raise TimeoutError("request timed out")
        self._sock.settimeout(min(READ_TIMEOUT, left))
        return self._sock.recv_into(buffer)


class _HttpHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = READ_TIMEOUT
    server_version = "comfy-template-search"
    sys_version = ""
    state: ClassVar[WorkerState]
    deadline_at: float = 0.0

    @override
    def setup(self) -> None:
        super().setup()
        self.rfile = io.BufferedReader(_DeadlineReader(cast(socket.socket, self.connection), self))

    @override
    def handle_one_request(self) -> None:
        self.deadline_at = time.monotonic() + REQUEST_DEADLINE
        super().handle_one_request()

    @override
    def log_message(self, format: str, *args: object) -> None:
        return

    def do_GET(self) -> None:
        self._dispatch("GET")

    def do_POST(self) -> None:
        self._dispatch("POST")

    def _send_json(self, status: int, body: bytes) -> None:
        cast(socket.socket, self.connection).settimeout(READ_TIMEOUT)
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_err(self, status: int, code: str, msg: str) -> None:
        self._send_json(status, json.dumps({"error": msg, "code": code}).encode("utf-8"))

    def _check_auth(self) -> tuple[int, str, str] | None:
        st = self.state
        host = self.headers.get("Host", "")
        if host not in {f"{HOST}:{st.port}", f"localhost:{st.port}"}:
            return 403, "bad_host", "loopback Host header required"
        if self.headers.get("Origin") is not None:
            return 403, "browser", "Origin header refused"
        auth = self.headers.get("Authorization", "")
        if not hmac.compare_digest(auth.encode(), f"Bearer {st.token}".encode()):
            return 401, "unauthorised", "missing or wrong Bearer token"
        return None

    def _read_body(self, limit: int = MAX_BODY) -> bytes | None:
        if self.headers.get("Transfer-Encoding") is not None:
            self._send_err(411, "length_required", "Content-Length required")
            return None
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = -1
        if length < 0 or length > limit:
            self._send_err(413, "too_large", f"body exceeds {limit} bytes")
            return None
        return self.rfile.read(length)

    def _dispatch(self, method: str) -> None:
        refusal = self._check_auth()
        if refusal is not None:
            self.close_connection = True
            self._send_err(*refusal)
            return
        path = self.path.split("?", 1)[0]
        if (method, path) == ("GET", "/api/info"):
            self._send_json(200, json.dumps(self.state.info_payload()).encode("utf-8"))
        elif (method, path) == ("POST", "/api/search"):
            self._handle_search()
        elif (method, path) == ("POST", "/api/rpc"):
            self._handle_rpc()
        elif (method, path) == ("POST", "/api/trim"):
            if self._read_body() is not None:
                self._send_json(200, json.dumps({"trimmed": self.state.run_trim()}).encode("utf-8"))
        elif (method, path) == ("POST", "/api/stop"):
            if self._read_body() is not None:
                self.close_connection = True
                self._send_json(200, b'{"stopping":true}')
                self.state.wake("stop")
        else:
            self._send_err(404, "not_found", f"no {method} {path}")

    def _handle_search(self) -> None:
        raw = self._read_body(MAX_SEARCH_BODY)
        if raw is None:
            return
        if self.headers.get_content_type() != "application/json":
            self._send_err(415, "json_only", "send application/json")
            return
        try:
            payload = cast(object, json.loads(raw))
            res = self.state.run_search(payload)
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_err(400, "bad_json", "the body is not JSON")
            return
        except BadSearchRequestError as e:
            self._send_err(400, "bad_request", str(e))
            return
        except SearchBundleError as e:
            self._send_err(500, "failed", str(e))
            return
        self._send_json(200, json.dumps(res, separators=(",", ":")).encode("utf-8"))

    def _handle_rpc(self) -> None:
        raw = self._read_body(MAX_SEARCH_BODY)
        if raw is None:
            return
        if self.headers.get_content_type() != "application/json":
            self._send_err(415, "json_only", "send application/json")
            return
        reply, should_stop = dispatch_jsonrpc(self.state, raw)
        if should_stop:
            self.close_connection = True
        self._send_json(200, json.dumps(reply, separators=(",", ":")).encode("utf-8"))
        if should_stop:
            self.state.wake("stop")


class _BoundedServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False
    _sem: threading.BoundedSemaphore | None = None

    def _slots(self) -> threading.BoundedSemaphore:
        if self._sem is None:
            self._sem = threading.BoundedSemaphore(MAX_CONNECTIONS)
        return self._sem

    @override
    def process_request(self, request: socket.socket | tuple[bytes, socket.socket], client_address: object) -> None:
        if not self._slots().acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self._slots().release()
            raise

    @override
    def process_request_thread(
        self, request: socket.socket | tuple[bytes, socket.socket], client_address: object
    ) -> None:
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._slots().release()


def _make_base_info(worker: LoadedSearchWorker, extra: Mapping[str, object]) -> dict[str, object]:
    return {
        "sidecar": SIDECAR_VERSION,
        "protocol": SIDECAR_PROTOCOL,
        "accepts": {"major": BUNDLE_MAJOR, "min_minor": BUNDLE_MIN_MINOR, "sidecar": SIDECAR_VERSION},
        "bundle": {
            "name": "comfy-template-search",
            "version": worker.version,
            "router": "ste-w2-router/1",
            "catalog": worker.router.ccc_snapshot_id or worker.catalog,
            "taste": "5A-policies/1",
            "head": "potential_field",
            "encoder_id": worker.encoder.model_id,
            "precision": worker.precision,
            "rows": worker.router.row_count,
        },
        "kinds": ["template"],
        "files": True,
        "partner": True,
        **dict(extra),
    }


_STDIO_READ_CHUNK = 65536
_OVERSIZED_STDIO_LINE: bytes = b"__oversized_stdio_line__"


def _emit_completed_stdio_line(
    buf: bytearray,
    part: bytes,
    oversized: bool,
    out_q: queue.Queue[bytes | None],
    max_line_bytes: int,
) -> bool:
    has_cr = part.endswith(b"\r") if part else buf.endswith(b"\r")
    total_len = len(buf) + len(part) - (1 if has_cr else 0)
    if oversized or total_len > max_line_bytes:
        buf.clear()
        out_q.put(_OVERSIZED_STDIO_LINE)
        return False
    if buf:
        buf.extend(part)
        if has_cr:
            del buf[-1]
        line = bytes(buf)
        buf.clear()
    else:
        line = part[:-1] if has_cr else part
    out_q.put(line)
    return False


def _consume_stdio_chunk(
    chunk: bytes,
    buf: bytearray,
    oversized: bool,
    out_q: queue.Queue[bytes | None],
    max_line_bytes: int,
) -> bool:
    start = 0
    n = len(chunk)
    while start < n:
        nl = chunk.find(b"\n", start)
        if nl < 0:
            rem = chunk[start:]
            if not oversized:
                if len(buf) + len(rem) > max_line_bytes + 1:
                    buf.clear()
                    oversized = True
                else:
                    buf.extend(rem)
            break
        oversized = _emit_completed_stdio_line(buf, chunk[start:nl], oversized, out_q, max_line_bytes)
        start = nl + 1
    return oversized


def _read_stdio_lines(
    stdin_fd: int,
    out_q: queue.Queue[bytes | None],
    max_line_bytes: int = MAX_SEARCH_BODY,
) -> None:
    buf = bytearray()
    oversized = False
    try:
        while True:
            try:
                chunk = os.read(stdin_fd, _STDIO_READ_CHUNK)
            except OSError:
                break
            if not chunk:
                break
            oversized = _consume_stdio_chunk(chunk, buf, oversized, out_q, max_line_bytes)
        if buf.endswith(b"\r"):
            del buf[-1]
        if oversized or len(buf) > max_line_bytes:
            out_q.put(_OVERSIZED_STDIO_LINE)
        elif buf:
            out_q.put(bytes(buf))
    finally:
        out_q.put(None)


def serve_stdio_worker(  # noqa: PLR0913
    worker: LoadedSearchWorker,
    protocol_out: IO[bytes],
    *,
    idle_trim_s: float = 120.0,
    extra_info: Mapping[str, object] | None = None,
    stdin_fd: int | None = None,
    max_line_bytes: int = MAX_SEARCH_BODY,
) -> int:
    info = _make_base_info(worker, extra_info or {})
    state = WorkerState(worker=worker, token="", base_info=info, wake=lambda _r: None)
    fd = sys.stdin.fileno() if stdin_fd is None else stdin_fd
    line_q: queue.Queue[bytes | None] = queue.Queue()
    threading.Thread(
        target=_read_stdio_lines,
        args=(fd, line_q, max_line_bytes),
        name="stdio-reader",
        daemon=True,
    ).start()
    emit_line(protocol_out, {"event": "ready", "protocol": SIDECAR_PROTOCOL, "transport": "stdio", **info})
    while True:
        idle_s = time.monotonic() - state.last_request
        due = (idle_trim_s - idle_s) if (idle_trim_s > 0 and not state.trimmed) else None
        if due is not None and due <= 0:
            state.run_trim()
            continue
        try:
            line = line_q.get(timeout=due)
        except queue.Empty:
            continue
        if line is None:
            return EXIT_OK
        if line is _OVERSIZED_STDIO_LINE:
            emit_line(
                protocol_out,
                {
                    "jsonrpc": "2.0",
                    "id": None,
                    "error": {"code": -32600, "message": f"request exceeds {max_line_bytes} bytes"},
                },
            )
            continue
        stripped = line.strip()
        if not stripped:
            continue
        reply, should_stop = dispatch_jsonrpc(state, stripped)
        emit_line(protocol_out, reply)
        if should_stop:
            return EXIT_OK


def _drain_wake_socket(r_sock: socket.socket, reasons: list[str], r_lock: threading.Lock) -> bool:
    with contextlib.suppress(OSError):
        while r_sock.recv(64):
            pass
    with r_lock:
        stops = [r for r in reasons if r != "rearm"]
        reasons.clear()
    return bool(stops)


def _run_http_select_loop(  # noqa: PLR0913
    server: _BoundedServer,
    state: WorkerState,
    *,
    r_sock: socket.socket,
    reasons: list[str],
    r_lock: threading.Lock,
    idle_trim_s: float,
) -> int:
    sel = selectors.DefaultSelector()
    sel.register(server.socket, selectors.EVENT_READ, "accept")
    sel.register(r_sock, selectors.EVENT_READ, "wake")
    server.timeout = 0
    try:
        while True:
            idle_s = time.monotonic() - state.last_request
            due = (idle_trim_s - idle_s) if (idle_trim_s > 0 and not state.trimmed) else None
            if due is not None and due <= 0:
                state.run_trim()
                continue
            for key, _ in sel.select(timeout=due):
                if cast(str, key.data) == "wake":
                    if _drain_wake_socket(r_sock, reasons, r_lock):
                        return EXIT_OK
                else:
                    server.handle_request()
    finally:
        sel.close()


def serve_http_worker(
    worker: LoadedSearchWorker,
    protocol_out: IO[bytes],
    *,
    idle_trim_s: float = 120.0,
    watch_stdin: bool = True,
    extra_info: Mapping[str, object] | None = None,
) -> int:
    r_sock, w_sock = socket.socketpair()
    r_sock.setblocking(False)
    reasons: list[str] = []
    r_lock = threading.Lock()

    def _wake(reason: str) -> None:
        with r_lock:
            reasons.append(reason)
        with contextlib.suppress(OSError):
            w_sock.send(b"x")

    token = secrets.token_urlsafe(32)
    info = _make_base_info(worker, extra_info or {})
    state = WorkerState(worker=worker, token=token, base_info=info, wake=_wake)
    bound_cls = type("BoundWorkerHandler", (_HttpHandler,), {"state": state})
    server = _BoundedServer((HOST, 0), bound_cls)
    state.port = int(cast(tuple[str, int], server.server_address)[1])

    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda signum, _f: _wake(f"signal {signum}"))

    if watch_stdin:
        stdin_fd = sys.stdin.fileno()

        def _watch() -> None:
            with contextlib.suppress(OSError):
                while os.read(stdin_fd, 4096):
                    pass
            _wake("stdin closed")

        threading.Thread(target=_watch, name="stdin-watch", daemon=True).start()

    emit_line(
        protocol_out,
        {"event": "ready", "protocol": SIDECAR_PROTOCOL, "port": state.port, "token": token, **info},
    )
    try:
        return _run_http_select_loop(
            server,
            state,
            r_sock=r_sock,
            reasons=reasons,
            r_lock=r_lock,
            idle_trim_s=idle_trim_s,
        )
    finally:
        server.server_close()
        r_sock.close()
        w_sock.close()
