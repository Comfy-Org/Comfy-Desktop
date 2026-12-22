"""Standalone pure-NumPy ``STEW2PK1`` EmbeddingGemma encoder."""

from __future__ import annotations

import contextlib
import ctypes
import gc
import hashlib
import json
import math
import mmap
import os
import secrets
import sys
import time
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import IO, Literal, Protocol, TypeAlias, cast

for _blas_var in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ.setdefault(_blas_var, "1")

import numpy as np  # noqa: E402
import numpy.typing as npt  # noqa: E402

from comfy_template_search.sp_pure import PureSentencePiece  # noqa: E402

FloatArray: TypeAlias = npt.NDArray[np.float32]
StePrecision: TypeAlias = Literal["f32", "i8"]
EncodeRole: TypeAlias = Literal["query", "document"]
CacheState: TypeAlias = Literal["none", "reused", "built"]

MAGIC = b"STEW2PK1"
GRANITE_MAGIC = b"GRN3PK1\x00"
SUPPORTED_WEIGHTS_MAGICS: frozenset[bytes] = frozenset({MAGIC, GRANITE_MAGIC})
FORMAT_ID = "ste_w2_bal16k_vq10b/1"
STE_BODY_CACHE_FORMAT = "fta-ste-w2-body/1"
STE_BACKEND = "numpy-ste-w2"
PAYLOAD_KEY = "payload_sha256"

BOS = 2
EOS = 1
MAX_TOKENS = 256
FULL_DIM = 768
MAX_HEADER = 64 * 1024 * 1024
QUERY_PREFIX = "task: search result | query: "
DOCUMENT_PREFIX = "title: none | text: "

_SQRT_2_OVER_PI = np.float32(math.sqrt(2.0 / math.pi))
_GELU_COEF = np.float32(0.044715)

_NP_DTYPES: dict[str, np.dtype[np.generic]] = {
    "U8": np.dtype("<u1"),
    "I8": np.dtype("<i1"),
    "U32": np.dtype("<u4"),
    "F16": np.dtype("<f2"),
    "F32": np.dtype("<f4"),
}

_REQUIRED_EMBED_TENSORS: tuple[str, ...] = (
    "embed.hot_ids",
    "embed.hot_qs",
    "embed.hot_d",
    "embed.cold_vq10",
    "embed.cold_scale",
    "embed.codebook",
    "embed.signs",
)


class SearchBundleError(ValueError):
    """Raised when a ``STEW2PK1`` binary, tokenizer, or search bank is malformed."""


class SearchBundleIncompatibleError(SearchBundleError):
    """Raised when a search bundle declares an unsupported major format version."""


def shape_of(a: np.ndarray) -> tuple[int, ...]:
    return cast(tuple[int, ...], a.shape)


def stream_sha256(fh: IO[bytes], start: int = 0) -> str:
    fh.seek(start)
    h = hashlib.sha256()
    while chunk := fh.read(1024 * 1024):
        h.update(chunk)
    return h.hexdigest()


_stream_sha256 = stream_sha256


def _file_identity(st: os.stat_result) -> dict[str, int]:
    return {"size": st.st_size, "mtime_ns": st.st_mtime_ns, "ino": st.st_ino}


def drop_mmap_pages(buf: mmap.mmap) -> bool:
    advice = getattr(mmap, "MADV_DONTNEED", None)
    if advice is None or not hasattr(buf, "madvise"):
        return False
    buf.madvise(cast(int, advice))
    return True


_drop_mmap_pages = drop_mmap_pages


class _WinSetWsFn(Protocol):
    argtypes: list[object]
    restype: object

    def __call__(self, handle: int, min_size: object, max_size: object) -> object: ...


def _try_set_working_set_size(kernel32: object) -> bool:
    set_ws = getattr(kernel32, "SetProcessWorkingSetSize", None)
    if not callable(set_ws):
        return False
    fn = cast(_WinSetWsFn, set_ws)
    with contextlib.suppress(OSError, AttributeError, TypeError, ValueError):
        fn.argtypes = [ctypes.c_ssize_t, ctypes.c_size_t, ctypes.c_size_t]
        fn.restype = ctypes.c_int
    with contextlib.suppress(OSError, AttributeError, TypeError, ValueError):
        return bool(fn(-1, ctypes.c_size_t(-1), ctypes.c_size_t(-1)))
    return False


def _try_empty_working_set(kernel32: object, psapi: object | None) -> bool:
    handle: object = -1
    get_proc = getattr(kernel32, "GetCurrentProcess", None)
    if callable(get_proc):
        with contextlib.suppress(OSError, AttributeError, TypeError, ValueError):
            handle = get_proc()
    for dll_obj in (kernel32, psapi):
        if dll_obj is None:
            continue
        for fn_name in ("K32EmptyWorkingSet", "EmptyWorkingSet"):
            empty_fn = getattr(dll_obj, fn_name, None)
            if not callable(empty_fn):
                continue
            with contextlib.suppress(OSError, AttributeError, TypeError, ValueError):
                fn = cast(Callable[[object], object], empty_fn)
                if bool(fn(handle)):
                    return True
    return False


def trim_windows_working_set() -> bool:
    """Trim Windows working set via ``SetProcessWorkingSetSize`` with ``EmptyWorkingSet`` fallback."""
    if sys.platform != "win32":
        return False
    windll: object | None = getattr(ctypes, "windll", None)
    kernel32: object | None = getattr(windll, "kernel32", None) if windll is not None else None
    if kernel32 is None:
        win_dll_cls = getattr(ctypes, "WinDLL", None)
        if callable(win_dll_cls):
            with contextlib.suppress(OSError, AttributeError, TypeError, ValueError):
                kernel32 = win_dll_cls("kernel32")
    if kernel32 is None:
        return False
    if _try_set_working_set_size(kernel32):
        return True
    psapi: object | None = getattr(windll, "psapi", None) if windll is not None else None
    return _try_empty_working_set(kernel32, psapi)


@dataclass(eq=False)
class MappedSafetensors:
    path: Path
    tensors: dict[str, np.ndarray]
    meta: dict[str, str]
    raw_map: mmap.mmap

    def drop_pages(self) -> bool:
        return _drop_mmap_pages(self.raw_map)

    def close(self) -> bool:
        self.tensors.clear()
        try:
            self.raw_map.close()
        except BufferError:
            return False
        return True


def _map_safetensors(path: Path) -> MappedSafetensors:
    with path.open("rb") as fh:
        size = os.fstat(fh.fileno()).st_size
        if size < 8:
            raise SearchBundleError(f"{path}: truncated safetensors header")
        hlen = int.from_bytes(fh.read(8), "little")
        if hlen <= 0 or hlen > MAX_HEADER or 8 + hlen > size:
            raise SearchBundleError(f"{path}: invalid safetensors header size {hlen}")
        header = cast(dict[str, object], json.loads(fh.read(hlen).decode("utf-8")))
        mm = mmap.mmap(fh.fileno(), 0, access=mmap.ACCESS_READ)
    try:
        data_start = 8 + hlen
        raw = np.frombuffer(mm, dtype=np.uint8)
        meta_raw = header.get("__metadata__")
        meta = (
            {str(k): str(v) for k, v in cast(dict[str, object], meta_raw).items()} if isinstance(meta_raw, dict) else {}
        )
        tensors: dict[str, np.ndarray] = {}
        for name, spec_obj in header.items():
            if name == "__metadata__" or not isinstance(spec_obj, dict):
                continue
            spec = cast(dict[str, object], spec_obj)
            dt = _NP_DTYPES.get(str(spec.get("dtype")))
            shp = spec.get("shape")
            offs = spec.get("data_offsets")
            if (
                dt is None
                or not isinstance(shp, list)
                or not isinstance(offs, list)
                or len(cast(list[object], offs)) != 2
            ):
                raise SearchBundleError(f"{path}: malformed tensor entry {name!r}")
            dims = [int(cast(int, d)) for d in cast(list[object], shp)]
            b0 = int(cast(int, cast(list[object], offs)[0]))
            b1 = int(cast(int, cast(list[object], offs)[1]))
            if b0 < 0 or b1 < b0 or data_start + b1 > size or (b1 - b0) != dt.itemsize * math.prod(dims):
                raise SearchBundleError(f"{path}: out-of-bounds offsets on {name!r}")
            tensors[name] = raw[data_start + b0 : data_start + b1].view(dt).reshape(dims)
        return MappedSafetensors(path=path, tensors=tensors, meta=meta, raw_map=mm)
    except BaseException:
        with contextlib.suppress(BufferError):
            mm.close()
        raise


def _cached_safetensors_meta(path: Path) -> dict[str, str] | None:
    try:
        with path.open("rb") as fh:
            raw_len = fh.read(8)
            if len(raw_len) < 8:
                return None
            hlen = int.from_bytes(raw_len, "little")
            if hlen <= 0 or hlen > MAX_HEADER:
                return None
            hdr = cast(object, json.loads(fh.read(hlen).decode("utf-8")))
    except (OSError, ValueError):
        return None
    if not isinstance(hdr, dict):
        return None
    m = cast(dict[str, object], hdr).get("__metadata__")
    return {str(k): str(v) for k, v in cast(dict[str, object], m).items()} if isinstance(m, dict) else {}


def _safetensors_payload_sha256(path: Path) -> str | None:
    try:
        with path.open("rb") as fh:
            raw_len = fh.read(8)
            if len(raw_len) < 8:
                return None
            hlen = int.from_bytes(raw_len, "little")
            return _stream_sha256(fh, 8 + hlen)
    except OSError:
        return None


def _write_safetensors(
    path: Path,
    parts: Sequence[tuple[str, str, list[int]]],
    chunks: Iterable[bytes],
    meta: Mapping[str, str],
) -> None:
    header: dict[str, object] = {}
    end = 0
    for name, dt, shape in parts:
        span = _NP_DTYPES[dt].itemsize * math.prod(shape)
        header[name] = {"dtype": dt, "shape": shape, "data_offsets": [end, end + span]}
        end += span

    def _encoded_header(digest: str) -> bytes:
        full = {"__metadata__": {**meta, PAYLOAD_KEY: digest}, **header}
        raw = json.dumps(full, separators=(",", ":")).encode("utf-8")
        return raw + b" " * ((-len(raw)) % 8)

    placeholder = _encoded_header("0" * 64)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}-{secrets.token_hex(4)}.tmp")
    h = hashlib.sha256()
    written = 0
    try:
        with tmp.open("wb") as fh:
            fh.write(len(placeholder).to_bytes(8, "little"))
            fh.write(placeholder)
            for chunk in chunks:
                fh.write(chunk)
                h.update(chunk)
                written += len(chunk)
            if written != end:
                raise SearchBundleError(f"{path}: wrote {written} payload bytes, expected {end}")
            final_hdr = _encoded_header(h.hexdigest())
            fh.seek(8)
            fh.write(final_hdr)
            fh.flush()
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


@dataclass(frozen=True)
class GemmaConfig:
    hidden_size: int
    num_hidden_layers: int
    num_attention_heads: int
    num_key_value_heads: int
    head_dim: int
    rms_norm_eps: float
    query_pre_attn_scalar: float
    layer_types: tuple[str, ...]
    rope_theta: Mapping[str, float]

    @staticmethod
    def parse(cfg_raw: Mapping[str, object], source: Path) -> GemmaConfig:
        norm = normalize_gemma_config(cfg_raw)
        try:
            lt_raw = cast(list[object], norm["layer_types"])
            layer_types = tuple(str(x) for x in lt_raw)
            rp_raw = cast(dict[str, dict[str, float]], norm["rope_parameters"])
            thetas = {t: float(rp_raw[t]["rope_theta"]) for t in set(layer_types)}
            return GemmaConfig(
                hidden_size=int(cast(int, norm["hidden_size"])),
                num_hidden_layers=int(cast(int, norm["num_hidden_layers"])),
                num_attention_heads=int(cast(int, norm["num_attention_heads"])),
                num_key_value_heads=int(cast(int, norm["num_key_value_heads"])),
                head_dim=int(cast(int, norm["head_dim"])),
                rms_norm_eps=float(cast(float, norm["rms_norm_eps"])),
                query_pre_attn_scalar=float(cast(float, norm["query_pre_attn_scalar"])),
                layer_types=layer_types,
                rope_theta=thetas,
            )
        except (KeyError, TypeError, ValueError) as e:
            raise SearchBundleError(f"{source}: invalid GemmaConfig: {e}") from e


def normalize_gemma_config(cfg_raw: Mapping[str, object]) -> dict[str, object]:
    out = dict(cfg_raw)
    if "rope_parameters" not in out:
        theta_full = out.get("rope_theta", 1000000.0)
        theta_local = out.get("rope_local_base_freq", 10000.0)
        out["rope_parameters"] = {
            "full_attention": {"rope_theta": float(cast(float, theta_full))},
            "sliding_attention": {"rope_theta": float(cast(float, theta_local))},
        }
    return out


def _dequant_q4_0(qs: np.ndarray, d: np.ndarray) -> FloatArray:
    rows = shape_of(qs)[0]
    packed = np.concatenate([qs & 0x0F, qs >> 4], axis=-1).astype(np.float32) - np.float32(8.0)
    return (packed * d.astype(np.float32)[..., None]).reshape(rows, -1)


def _to_int8_rows(w: FloatArray) -> tuple[npt.NDArray[np.int8], FloatArray]:
    peak = np.abs(w).max(axis=1)
    scales: FloatArray = (peak / np.float32(127.0)).astype(np.float32)
    safe = np.where(scales > 0, scales, np.float32(1.0))[:, None]
    codes = np.clip(np.rint(w / safe), -127, 127).astype(np.int8)
    return codes, scales


def _rms_norm(x: FloatArray, weight: FloatArray, eps: float) -> FloatArray:
    ms = (x * x).mean(axis=-1, keepdims=True)
    return cast(FloatArray, x / np.sqrt(ms + np.float32(eps)) * (np.float32(1.0) + weight))


def _rotary(theta: float, head_dim: int, max_pos: int) -> tuple[FloatArray, FloatArray]:
    half = head_dim // 2
    inv_freq = 1.0 / (theta ** (np.arange(0, head_dim, 2, dtype=np.float64) / head_dim))
    angles = np.outer(np.arange(max_pos, dtype=np.float64), inv_freq)
    cos = np.concatenate([np.cos(angles), np.cos(angles)], axis=-1).astype(np.float32)
    sin = np.concatenate([np.sin(angles), np.sin(angles)], axis=-1).astype(np.float32)
    assert shape_of(cos) == (max_pos, half * 2)
    return cos, sin


def _apply_rope(x: FloatArray, cos: FloatArray, sin: FloatArray) -> FloatArray:
    half = shape_of(x)[-1] // 2
    rotated = np.concatenate([-x[..., half:], x[..., :half]], axis=-1)
    return cast(FloatArray, x * cos[:, None, :] + rotated * sin[:, None, :])


def _gelu_tanh(x: FloatArray) -> FloatArray:
    return cast(
        FloatArray,
        np.float32(0.5) * x * (np.float32(1.0) + np.tanh(_SQRT_2_OVER_PI * (x + _GELU_COEF * x * x * x))),
    )


def _softmax(x: FloatArray) -> FloatArray:
    shifted = x - x.max(axis=-1, keepdims=True)
    e = np.exp(shifted)
    return cast(FloatArray, e / e.sum(axis=-1, keepdims=True))


@dataclass(eq=False)
class _BodyWeights:
    cfg: GemmaConfig
    norms: dict[str, FloatArray]
    body: Mapping[str, np.ndarray]
    precision: StePrecision
    rope: Mapping[str, tuple[FloatArray, FloatArray]]
    buffers: dict[tuple[int, ...], FloatArray] = field(default_factory=dict)

    def matrix(self, name: str) -> FloatArray:
        if self.precision == "f32":
            return cast(FloatArray, self.body[name])
        q8 = self.body[f"{name}.q8"]
        sc = self.body[f"{name}.s"][:, None]
        shp = shape_of(q8)
        buf = self.buffers.get(shp)
        if buf is None:
            buf = np.empty(shp, dtype=np.float32)
            self.buffers[shp] = buf
        return np.multiply(q8, sc, out=buf)

    def mm(self, h: FloatArray, name: str) -> FloatArray:
        return h @ self.matrix(name).T


def _forward_layer(w: _BodyWeights, x: FloatArray, idx: int) -> FloatArray:
    cfg, n, p = w.cfg, w.norms, f"layers.{idx}."
    eps = cfg.rms_norm_eps
    h_in = _rms_norm(x, n[p + "input_layernorm.weight"], eps)
    t_len, hd = shape_of(h_in)[0], cfg.head_dim
    q = w.mm(h_in, p + "self_attn.q_proj.weight").reshape(t_len, cfg.num_attention_heads, hd)
    k = w.mm(h_in, p + "self_attn.k_proj.weight").reshape(t_len, cfg.num_key_value_heads, hd)
    v = w.mm(h_in, p + "self_attn.v_proj.weight").reshape(t_len, cfg.num_key_value_heads, hd)
    groups = cfg.num_attention_heads // cfg.num_key_value_heads
    if cfg.num_key_value_heads > 1 and groups > 1:
        k = np.repeat(k, groups, axis=1)
        v = np.repeat(v, groups, axis=1)
    cos, sin = w.rope[cfg.layer_types[idx]]
    q = _apply_rope(_rms_norm(q, n[p + "self_attn.q_norm.weight"], eps), cos[:t_len], sin[:t_len])
    k = _apply_rope(_rms_norm(k, n[p + "self_attn.k_norm.weight"], eps), cos[:t_len], sin[:t_len])
    scores = cast(FloatArray, q.transpose(1, 0, 2) @ k.transpose(1, 2, 0) * cfg.query_pre_attn_scalar**-0.5)
    mixed = cast(FloatArray, _softmax(scores) @ v.transpose(1, 0, 2))
    attn_out = mixed.transpose(1, 0, 2).reshape(t_len, -1)
    x = x + _rms_norm(w.mm(attn_out, p + "self_attn.o_proj.weight"), n[p + "post_attention_layernorm.weight"], eps)
    h_ff = _rms_norm(x, n[p + "pre_feedforward_layernorm.weight"], eps)
    gated = _gelu_tanh(w.mm(h_ff, p + "mlp.gate_proj.weight")) * w.mm(h_ff, p + "mlp.up_proj.weight")
    return x + _rms_norm(w.mm(gated, p + "mlp.down_proj.weight"), n[p + "post_feedforward_layernorm.weight"], eps)


def hadamard_matrix_np(n: int) -> FloatArray:
    h = np.ones((1, 1), dtype=np.float32)
    while shape_of(h)[0] < n:
        h = np.block([[h, h], [h, -h]])
    return np.ascontiguousarray(h / np.float32(math.sqrt(n)), dtype=np.float32)


def _build_2bit_lut() -> FloatArray:
    vals = np.array([-1.5, -0.5, 0.5, 1.5], dtype=np.float32)
    b = np.arange(256, dtype=np.uint8)
    lut = np.stack([vals[b & 3], vals[(b >> 2) & 3], vals[(b >> 4) & 3], vals[(b >> 6) & 3]], axis=1)
    return np.ascontiguousarray(lut, dtype=np.float32)


_LUT_2BIT: FloatArray = _build_2bit_lut()


def unpack_2bit_matrix(q2: np.ndarray, scales_fp16: np.ndarray, h64: FloatArray) -> FloatArray:
    q2_dims = shape_of(q2)
    sc_dims = shape_of(scales_fp16)
    out_f, in_f = q2_dims[0], q2_dims[1] * 4
    n_groups = sc_dims[1]
    w_q = _LUT_2BIT[q2].reshape(out_f, n_groups, in_f // n_groups) * scales_fp16.astype(np.float32)[..., None]
    w_eff = (w_q.reshape(out_f, in_f // 64, 64) @ h64).reshape(out_f, in_f)
    return np.ascontiguousarray(w_eff, dtype=np.float32)


def unpack_10bit_indices(packed: np.ndarray) -> np.ndarray:
    p = np.asarray(packed, dtype=np.uint16)
    dims = shape_of(p)
    lead, groups = dims[:-1], dims[-1] // 5
    g = p.reshape(*lead, groups, 5)
    b0, b1, b2, b3, b4 = g[..., 0], g[..., 1], g[..., 2], g[..., 3], g[..., 4]
    out = np.empty((*lead, groups, 4), dtype=np.uint16)
    out[..., 0] = b0 | ((b1 & 0x03) << 8)
    out[..., 1] = (b1 >> 2) | ((b2 & 0x0F) << 6)
    out[..., 2] = (b2 >> 4) | ((b3 & 0x3F) << 4)
    out[..., 3] = (b3 >> 6) | (b4 << 2)
    return out.reshape(*lead, groups * 4)


def unpack_signs_bits(packed: np.ndarray, dim: int = FULL_DIM) -> FloatArray:
    bits = np.unpackbits(packed)[:dim]
    return cast(FloatArray, np.where(bits > 0, np.float32(1.0), np.float32(-1.0)))


def _ste_source_sha256(fh: IO[bytes], cache_dir: Path | None, *, verify: bool) -> str:
    if cache_dir is None:
        return _stream_sha256(fh)
    ident = _file_identity(os.fstat(fh.fileno()))
    marker = cache_dir / "ste-w2-source.identity.json"
    if not verify:
        try:
            obj = cast(dict[str, object], json.loads(marker.read_text(encoding="utf-8")))
            sha = obj.get("sha256")
            if obj.get("identity") == ident and isinstance(sha, str) and len(sha) == 64:
                return sha
        except (OSError, ValueError):
            pass
    sha = _stream_sha256(fh)
    tmp = marker.with_name(f".{marker.name}.{os.getpid()}-{secrets.token_hex(4)}.tmp")
    try:
        tmp.write_text(json.dumps({"identity": ident, "sha256": sha}), encoding="utf-8")
        tmp.replace(marker)
    finally:
        tmp.unlink(missing_ok=True)
    return sha


def _ste_body_parts(views: Mapping[str, np.ndarray], precision: StePrecision) -> list[tuple[str, str, list[int]]]:
    parts: list[tuple[str, str, list[int]]] = []
    for q2_name in sorted(k for k in views if not k.startswith("embed.") and k.endswith(".q2")):
        base = q2_name.removesuffix(".q2")
        dims = shape_of(views[q2_name])
        rows, cols = dims[0], dims[1] * 4
        if precision == "i8":
            parts.append((f"{base}.q8", "I8", [rows, cols]))
            parts.append((f"{base}.s", "F32", [rows]))
        else:
            parts.append((base, "F32", [rows, cols]))
    return parts


def _iter_body_chunks(
    views: Mapping[str, np.ndarray],
    precision: StePrecision,
    h64: FloatArray,
) -> Iterator[bytes]:
    for q2_name in sorted(k for k in views if not k.startswith("embed.") and k.endswith(".q2")):
        base = q2_name.removesuffix(".q2")
        w_eff = unpack_2bit_matrix(views[q2_name], views[f"{base}.s"], h64)
        if precision == "i8":
            q8, sc = _to_int8_rows(w_eff)
            yield q8.tobytes()
            yield sc.tobytes()
        else:
            yield w_eff.tobytes()


def _ensure_body_cache(  # noqa: PLR0913
    fh: IO[bytes],
    mm: mmap.mmap,
    views: Mapping[str, np.ndarray],
    cache_dir: Path,
    *,
    precision: StePrecision,
    verify: bool,
    expected_sha256: str | None,
    bin_path: Path,
) -> tuple[MappedSafetensors, CacheState, str]:
    cache_dir.mkdir(parents=True, exist_ok=True)
    sha = _ste_source_sha256(fh, cache_dir, verify=verify)
    if expected_sha256 is not None and sha != expected_sha256:
        raise SearchBundleError(f"{bin_path}: sha256 mismatch against manifest")
    body_path = cache_dir / f"ste-w2-body-{sha[:16]}-{precision}-v1.safetensors"
    want_meta = {"format": STE_BODY_CACHE_FORMAT, "packed_sha256": sha, "precision": precision}
    parts = _ste_body_parts(views, precision)
    meta = _cached_safetensors_meta(body_path)
    meta_ok = meta is not None and all(meta.get(k) == v for k, v in want_meta.items())
    payload_ok = not verify or (meta or {}).get(PAYLOAD_KEY) == _safetensors_payload_sha256(body_path)
    if meta_ok and payload_ok:
        try:
            mapped = _map_safetensors(body_path)
            want = {name: (_NP_DTYPES[dt], tuple(shp)) for name, dt, shp in parts}
            got = {name: (arr.dtype, shape_of(arr)) for name, arr in mapped.tensors.items()}
            if got == want:
                return mapped, "reused", sha
            mapped.close()
        except SearchBundleError:
            pass
    _write_safetensors(body_path, parts, _iter_body_chunks(views, precision, hadamard_matrix_np(64)), want_meta)
    _drop_mmap_pages(mm)
    prefix = f"ste-w2-body-{sha[:16]}-"
    for old in cache_dir.glob(f"ste-w2-body-*-{precision}-v1.safetensors"):
        if not old.name.startswith(prefix):
            with contextlib.suppress(OSError):
                old.unlink(missing_ok=True)
    return _map_safetensors(body_path), "built", sha


def _parse_header(fh: IO[bytes], bin_path: Path) -> tuple[dict[str, object], int]:
    magic = fh.read(8)
    if magic != MAGIC:
        raise SearchBundleError(f"{bin_path}: bad magic {magic!r}, expected {MAGIC!r}")
    len_raw = fh.read(8)
    hlen = int.from_bytes(len_raw, "little") if len(len_raw) == 8 else -1
    if hlen <= 0 or hlen > MAX_HEADER:
        raise SearchBundleError(f"{bin_path}: invalid header size {hlen}")
    try:
        parsed = cast(object, json.loads(fh.read(hlen).decode("utf-8")))
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise SearchBundleError(f"{bin_path}: invalid JSON header: {e}") from e
    if not isinstance(parsed, dict):
        raise SearchBundleError(f"{bin_path}: header must be a JSON object")
    hdr = cast(dict[str, object], parsed)
    if hdr.get("format") != FORMAT_ID:
        raise SearchBundleError(f"{bin_path}: unsupported STEW2PK1 format {hdr.get('format')!r}")
    return hdr, 16 + hlen


def _extract_views(
    raw: np.ndarray,
    header: Mapping[str, object],
    data_start: int,
    bin_path: Path,
) -> dict[str, np.ndarray]:
    tensors_obj = header.get("tensors")
    if not isinstance(tensors_obj, dict):
        raise SearchBundleError(f"{bin_path}: missing tensors table")
    views: dict[str, np.ndarray] = {}
    for name, spec_obj in cast(dict[str, object], tensors_obj).items():
        if not isinstance(spec_obj, dict):
            raise SearchBundleError(f"{bin_path}: malformed tensor spec {name!r}")
        spec = cast(dict[str, object], spec_obj)
        dt = _NP_DTYPES.get(str(spec.get("dtype")))
        shp = spec.get("shape")
        offs = spec.get("offsets")
        if dt is None or not isinstance(shp, list) or not isinstance(offs, list) or len(cast(list[object], offs)) != 2:
            raise SearchBundleError(f"{bin_path}: invalid tensor entry {name!r}")
        dims = [int(cast(int, d)) for d in cast(list[object], shp)]
        b0 = int(cast(int, cast(list[object], offs)[0]))
        b1 = int(cast(int, cast(list[object], offs)[1]))
        if b0 < 0 or b1 < b0 or data_start + b1 > raw.size or (b1 - b0) != dt.itemsize * math.prod(dims):
            raise SearchBundleError(f"{bin_path}: invalid offsets on {name!r}")
        views[name] = raw[data_start + b0 : data_start + b1].view(dt).reshape(dims)
    for req in _REQUIRED_EMBED_TENSORS:
        if req not in views:
            raise SearchBundleError(f"{bin_path}: missing required tensor {req!r}")
    return views


def _unpack_heap_body_tensors(views: Mapping[str, np.ndarray], precision: StePrecision) -> dict[str, np.ndarray]:
    h64 = hadamard_matrix_np(64)
    heap_body: dict[str, np.ndarray] = {}
    for name in views:
        if not name.startswith("embed.") and name.endswith(".q2"):
            base = name.removesuffix(".q2")
            w_eff = unpack_2bit_matrix(views[name], views[f"{base}.s"], h64)
            if precision == "i8":
                q8, sc = _to_int8_rows(w_eff)
                heap_body[f"{base}.q8"] = q8
                heap_body[f"{base}.s"] = sc
            else:
                heap_body[base] = w_eff
    return heap_body


def _resolve_ste_body(  # noqa: PLR0913
    fh: IO[bytes],
    mm: mmap.mmap,
    views: Mapping[str, np.ndarray],
    *,
    cache_dir: Path | None,
    precision: StePrecision,
    verify: bool,
    expected_sha256: str | None,
    bin_path: Path,
) -> tuple[MappedSafetensors | None, Mapping[str, np.ndarray], CacheState, str]:
    if cache_dir is not None:
        body_map, cache_state, sha = _ensure_body_cache(
            fh,
            mm,
            views,
            cache_dir,
            precision=precision,
            verify=verify,
            expected_sha256=expected_sha256,
            bin_path=bin_path,
        )
        return body_map, body_map.tensors, cache_state, sha
    sha = ""
    if verify or expected_sha256 is not None:
        sha = _stream_sha256(fh)
        if expected_sha256 is not None and sha != expected_sha256:
            raise SearchBundleError(f"{bin_path}: sha256 mismatch against manifest")
    return None, _unpack_heap_body_tensors(views, precision), "none", sha


@dataclass(eq=False)
class PackedSteW2Encoder:
    """Standalone pure-NumPy EmbeddingGemma encoder backed by ``STEW2PK1`` ``weights.bin``."""

    _weights: _BodyWeights
    sp: PureSentencePiece
    slot_of: np.ndarray
    hot_qs: np.ndarray
    hot_d: np.ndarray
    cold_vq10: np.ndarray
    cold_scale: np.ndarray
    codebook32: FloatArray
    signs: FloatArray
    h256: FloatArray
    _mmap: mmap.mmap
    _fh: IO[bytes]
    unpack_seconds: float
    precision: StePrecision
    _body_map: MappedSafetensors | None = None
    cache: CacheState = "none"
    sha256: str = ""
    query_prefix: str = QUERY_PREFIX
    document_prefix: str = DOCUMENT_PREFIX

    @property
    def dim(self) -> int:
        return FULL_DIM

    @property
    def model_id(self) -> str:
        digest = self.sha256 or "unhashed"
        return f"{STE_BACKEND}:sha256-{digest}?dim={self.dim}"

    @classmethod
    def load(  # noqa: PLR0913
        cls,
        bin_path: Path,
        tokenizer_model: Path | None = None,
        *,
        precision: StePrecision = "i8",
        cache_dir: Path | None = None,
        verify: bool = False,
        expected_sha256: str | None = None,
    ) -> PackedSteW2Encoder:
        t0 = time.monotonic()
        tok_path = tokenizer_model if tokenizer_model is not None else bin_path.with_name("tokenizer.model")
        try:
            fh = bin_path.open("rb")
        except OSError as e:
            raise SearchBundleError(f"cannot open {bin_path}: {e.strerror or e}") from e
        mm: mmap.mmap | None = None
        body_map: MappedSafetensors | None = None
        try:
            header, data_start = _parse_header(fh, bin_path)
            mm = mmap.mmap(fh.fileno(), 0, access=mmap.ACCESS_READ)
            views = _extract_views(np.frombuffer(mm, dtype=np.uint8), header, data_start, bin_path)
            cfg_raw = header.get("config")
            if not isinstance(cfg_raw, dict):
                raise SearchBundleError(f"{bin_path}: missing Gemma config")
            cfg = GemmaConfig.parse(cast(dict[str, object], cfg_raw), bin_path)
            embed_meta = cast(dict[str, object], header.get("embed") or {})
            vocab_size = int(cast(int, embed_meta.get("vocab_size", 0)))
            hot_ids = views["embed.hot_ids"]
            is_hot = np.zeros(vocab_size, dtype=bool)
            is_hot[hot_ids] = True
            slot_of = np.empty(vocab_size, dtype=np.int32)
            slot_of[hot_ids] = np.arange(len(hot_ids), dtype=np.int32)
            cold_ids = np.where(~is_hot)[0]
            slot_of[cold_ids] = ~np.arange(len(cold_ids), dtype=np.int32)

            sp = PureSentencePiece(model_file=tok_path)
            if sp.vocab_size() > vocab_size:
                raise SearchBundleError(f"{tok_path}: tokenizer vocab_size exceeds {vocab_size}")

            norms: dict[str, FloatArray] = {
                name: views[name].astype(np.float32)
                for name in views
                if not name.startswith("embed.") and not name.endswith(".q2") and not name.endswith(".s")
            }
            codebook32: FloatArray = np.ascontiguousarray(views["embed.codebook"].astype(np.float32))
            signs = unpack_signs_bits(views["embed.signs"], dim=cfg.hidden_size)
            body_map, body, cache_state, sha = _resolve_ste_body(
                fh,
                mm,
                views,
                cache_dir=cache_dir,
                precision=precision,
                verify=verify,
                expected_sha256=expected_sha256,
                bin_path=bin_path,
            )
            _drop_mmap_pages(mm)
            rope_map = {lt: _rotary(theta, cfg.head_dim, MAX_TOKENS) for lt, theta in cfg.rope_theta.items()}
            weights = _BodyWeights(cfg=cfg, norms=norms, body=body, precision=precision, rope=rope_map)
            return cls(
                _weights=weights,
                sp=sp,
                slot_of=slot_of,
                hot_qs=views["embed.hot_qs"],
                hot_d=views["embed.hot_d"],
                cold_vq10=views["embed.cold_vq10"],
                cold_scale=views["embed.cold_scale"],
                codebook32=codebook32,
                signs=signs,
                h256=hadamard_matrix_np(256),
                _mmap=mm,
                _fh=fh,
                unpack_seconds=time.monotonic() - t0,
                precision=precision,
                _body_map=body_map,
                cache=cache_state,
                sha256=sha,
            )
        except BaseException:
            if body_map is not None:
                body_map.close()
            if mm is not None:
                with contextlib.suppress(BufferError):
                    mm.close()
            fh.close()
            raise

    def drop_embed_pages(self) -> bool:
        dropped = _drop_mmap_pages(self._mmap)
        return dropped or trim_windows_working_set()

    def trim(self) -> bool:
        self._weights.buffers.clear()
        gc.collect()
        dropped_bin = _drop_mmap_pages(self._mmap)
        dropped_body = self._body_map.drop_pages() if self._body_map is not None else False
        trimmed_ws = trim_windows_working_set()
        if self._body_map is None:
            return trimmed_ws
        return (dropped_bin and dropped_body) or trimmed_ws

    def close(self) -> bool:
        self._weights.body = {}
        self._weights.norms.clear()
        self._weights.buffers.clear()
        self.hot_qs = np.empty((0, 0, 0), dtype=np.uint8)
        self.hot_d = np.empty((0, 0), dtype=np.float16)
        self.cold_vq10 = np.empty((0, 0), dtype=np.uint8)
        self.cold_scale = np.empty((0,), dtype=np.float16)
        ok_body = self._body_map.close() if self._body_map is not None else True
        ok_bin = True
        try:
            self._mmap.close()
        except BufferError:
            ok_bin = False
        self._fh.close()
        return ok_body and ok_bin

    def lookup_embed(self, ids: Sequence[int]) -> FloatArray:
        tok = np.asarray(ids, dtype=np.int32)
        slots = self.slot_of[tok]
        out = np.empty((len(tok), self._weights.cfg.hidden_size), dtype=np.float32)
        is_hot = slots >= 0
        if bool(np.any(is_hot)):
            h_slots = slots[is_hot]
            out[is_hot] = _dequant_q4_0(self.hot_qs[h_slots], self.hot_d[h_slots])
        if bool(np.any(~is_hot)):
            c_slots = ~slots[~is_hot]
            vq_idx = unpack_10bit_indices(self.cold_vq10[c_slots])
            rot = self.codebook32[vq_idx].reshape(-1, 3, 256)
            rec = (rot @ self.h256).reshape(-1, self._weights.cfg.hidden_size) * self.signs
            rec = rec * self.cold_scale[c_slots].astype(np.float32)[:, None]
            out[~is_hot] = rec
        return out

    def tokenize(self, text: str, role: EncodeRole = "query") -> list[int]:
        prefix = self.query_prefix if role == "query" else self.document_prefix
        ids = [BOS, *self.sp.encode(prefix + text)]
        if len(ids) >= MAX_TOKENS:
            ids = ids[: MAX_TOKENS - 1]
        ids.append(EOS)
        return ids

    def count_query_tokens(self, text: str) -> int:
        return len(self.sp.encode(text))

    def tokenize_tail(self, text: str, tail_tokens: int = 96, role: EncodeRole = "query") -> list[int]:
        prefix = self.query_prefix if role == "query" else self.document_prefix
        body = list(self.sp.encode(text))
        keep = body[-tail_tokens:] if tail_tokens > 0 else []
        return [BOS, *self.sp.encode(prefix), *keep, EOS]

    def encode_ids(self, ids: Sequence[int]) -> FloatArray:
        w = self._weights
        x = self.lookup_embed(ids) * np.float32(math.sqrt(w.cfg.hidden_size))
        for i in range(w.cfg.num_hidden_layers):
            x = _forward_layer(w, x, i)
        x = _rms_norm(x, w.norms["norm.weight"], w.cfg.rms_norm_eps)
        pooled = x.mean(axis=0, keepdims=True)
        out = cast(FloatArray, w.mm(w.mm(pooled, "dense_2.weight"), "dense_3.weight")[0])
        with np.errstate(divide="ignore", invalid="ignore"):
            res = (out / np.float32(max(float(np.linalg.norm(out)), 1e-12))).astype(np.float32)
        if not bool(np.isfinite(res).all()):
            raise SearchBundleError("STEW2PK1 encoder produced non-finite components")
        return res

    def encode_one(self, text: str, role: EncodeRole = "query") -> FloatArray:
        return self.encode_ids(self.tokenize(text, role))

    def encode(self, texts: Sequence[str], role: EncodeRole = "query") -> FloatArray:
        if not texts:
            return np.zeros((0, self.dim), dtype=np.float32)
        return np.stack([self.encode_one(t, role) for t in texts], axis=0)


class SearchEncoder(Protocol):
    """Common runtime interface shared by ``STEW2PK1`` Gemma and ``GRN3PK1`` Granite encoders."""

    cache: CacheState
    precision: StePrecision
    sha256: str
    unpack_seconds: float
    query_prefix: str
    document_prefix: str

    @property
    def dim(self) -> int: ...

    @property
    def model_id(self) -> str: ...

    def encode_one(self, text: str, role: EncodeRole = "query") -> FloatArray: ...

    def encode(self, texts: Sequence[str], role: EncodeRole = "query") -> FloatArray: ...

    def count_query_tokens(self, text: str) -> int: ...

    def tokenize_tail(self, text: str, tail_tokens: int = 96, role: EncodeRole = "query") -> list[int]: ...

    def encode_ids(self, ids: Sequence[int]) -> FloatArray: ...

    def drop_embed_pages(self) -> bool: ...

    def trim(self) -> bool: ...

    def close(self) -> bool: ...


def peek_weights_magic(bin_path: Path) -> bytes:
    """Read the 8-byte format magic from a packed encoder weights file."""
    try:
        with bin_path.open("rb") as fh:
            return fh.read(8)
    except OSError as e:
        raise SearchBundleError(f"cannot open {bin_path}: {e.strerror or e}") from e


def is_granite_weights(bin_path: Path) -> bool:
    """True when ``bin_path`` begins with ``GRN3PK1\\x00``."""
    return peek_weights_magic(bin_path) == GRANITE_MAGIC
