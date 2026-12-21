"""Pure-NumPy ModernBERT runtime for packed Granite-R2 weights (``GRN3PK1`` + ``GRNBPE01``)."""

from __future__ import annotations

import contextlib
import gc
import json
import math
import mmap
import struct
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import IO, cast

import numpy as np
import numpy.typing as npt

from comfy_template_search.encoder import (
    DOCUMENT_PREFIX,
    GRANITE_MAGIC,
    MAGIC,
    MAX_HEADER,
    MAX_TOKENS,
    QUERY_PREFIX,
    CacheState,
    EncodeRole,
    FloatArray,
    PackedSteW2Encoder,
    SearchBundleError,
    SearchEncoder,
    StePrecision,
    drop_mmap_pages,
    hadamard_matrix_np,
    peek_weights_magic,
    shape_of,
    stream_sha256,
    trim_windows_working_set,
)
from comfy_template_search.granite_bpe import BpeSpAdapter, GraniteBPETokenizer

GRANITE_BACKEND = "numpy-grn3pk1"

_H64: FloatArray = hadamard_matrix_np(64)
_H128: FloatArray = hadamard_matrix_np(128)


def _unpack_3bit(raw: npt.NDArray[np.uint8], total_vals: int) -> npt.NDArray[np.uint8]:
    b = raw.reshape(-1, 3)
    b0, b1, b2 = b[:, 0], b[:, 1], b[:, 2]
    out = np.empty((b.shape[0], 8), dtype=np.uint8)
    out[:, 0] = b0 & 0x07
    out[:, 1] = (b0 >> 3) & 0x07
    out[:, 2] = (b0 >> 6) | ((b1 & 0x01) << 2)
    out[:, 3] = (b1 >> 1) & 0x07
    out[:, 4] = (b1 >> 4) & 0x07
    out[:, 5] = (b1 >> 7) | ((b2 & 0x03) << 1)
    out[:, 6] = (b2 >> 2) & 0x07
    out[:, 7] = (b2 >> 5) & 0x07
    return out.reshape(-1)[:total_vals]


def _unpack_2bit(raw: npt.NDArray[np.uint8]) -> npt.NDArray[np.uint8]:
    out = np.empty((*raw.shape, 4), dtype=np.uint8)
    out[..., 0] = raw & 0x03
    out[..., 1] = (raw >> 2) & 0x03
    out[..., 2] = (raw >> 4) & 0x03
    out[..., 3] = (raw >> 6) & 0x03
    return out.reshape((*raw.shape[:-1], -1))


def _unpack_4bit_signed(raw: npt.NDArray[np.uint8]) -> FloatArray:
    out = np.empty((*raw.shape, 2), dtype=np.int8)
    out[..., 0] = (raw & 0x0F).astype(np.int8) - np.int8(8)
    out[..., 1] = (raw >> 4).astype(np.int8) - np.int8(8)
    return cast(FloatArray, out.reshape((*raw.shape[:-1], -1)).astype(np.float32))


def _unpack_10bit(raw: npt.NDArray[np.uint8]) -> npt.NDArray[np.uint16]:
    rows = shape_of(raw)[0]
    b = raw.reshape(rows, -1, 5).astype(np.uint16)
    b0, b1, b2, b3, b4 = b[..., 0], b[..., 1], b[..., 2], b[..., 3], b[..., 4]
    out = np.empty((*shape_of(b)[:2], 4), dtype=np.uint16)
    out[..., 0] = b0 | ((b1 & 0x03) << 8)
    out[..., 1] = (b1 >> 2) | ((b2 & 0x0F) << 6)
    out[..., 2] = (b2 >> 4) | ((b3 & 0x3F) << 4)
    out[..., 3] = (b3 >> 6) | (b4 << 2)
    return out.reshape(rows, -1)


def _layernorm_nobias(x: FloatArray, w: FloatArray, eps: float) -> FloatArray:
    xc = x - x.mean(axis=-1, keepdims=True)
    inv_std = np.float32(1.0) / np.sqrt((xc * xc).mean(axis=-1, keepdims=True) + np.float32(eps))
    return cast(FloatArray, (xc * inv_std) * w)


def _layernorm(x: FloatArray, w: FloatArray, b: FloatArray, eps: float) -> FloatArray:
    xc = x - x.mean(axis=-1, keepdims=True)
    inv_std = np.float32(1.0) / np.sqrt((xc * xc).mean(axis=-1, keepdims=True) + np.float32(eps))
    return cast(FloatArray, (xc * inv_std) * w + b)


def _silu(x: FloatArray) -> FloatArray:
    return cast(FloatArray, x / (np.float32(1.0) + np.exp(-np.clip(x, np.float32(-80.0), np.float32(80.0)))))


def _build_rope_cache(max_len: int, head_dim: int, theta: float) -> tuple[FloatArray, FloatArray]:
    inv_freq = 1.0 / (theta ** (np.arange(0, head_dim, 2, dtype=np.float64) / head_dim))
    pos = np.arange(max_len, dtype=np.float64)
    freqs = np.outer(pos, inv_freq)
    emb = np.concatenate([freqs, freqs], axis=-1)
    return np.cos(emb).astype(np.float32), np.sin(emb).astype(np.float32)


def _apply_rope(x: FloatArray, cos: FloatArray, sin: FloatArray) -> FloatArray:
    half = shape_of(x)[-1] // 2
    x_rot = np.empty_like(x)
    x_rot[..., :half] = -x[..., half:]
    x_rot[..., half:] = x[..., :half]
    return cast(FloatArray, x * cos[None, :, :] + x_rot * sin[None, :, :])


@dataclass(slots=True)
class _GraniteLayer:
    attn_norm_w: FloatArray | None
    wqkv_t: FloatArray
    wo_attn_t: FloatArray
    mlp_norm_w: FloatArray
    wi_t: FloatArray
    wo_mlp_t: FloatArray


@dataclass(slots=True)
class _GraniteHead:
    emb_norm_w: FloatArray
    final_norm_w: FloatArray
    head_norm_w: FloatArray
    head_norm_b: FloatArray
    proj_w_t: FloatArray
    proj_b: FloatArray
    res_fc1_w_t: FloatArray
    res_fc1_b: FloatArray
    res_fc2_w_t: FloatArray
    res_fc2_b: FloatArray


@dataclass(slots=True)
class _GraniteEmbedViews:
    signs: FloatArray
    tok_lut: npt.NDArray[np.int32]
    hot_q4: npt.NDArray[np.uint8]
    hot_d: npt.NDArray[np.float16]
    cold_scale: npt.NDArray[np.float16]
    vq_cb: FloatArray | None
    cold_vq10: npt.NDArray[np.uint8] | None
    cold_lm2: npt.NDArray[np.uint8] | None


def _hdr_int(hdr: Mapping[str, object], key: str, bin_path: Path) -> int:
    val = hdr.get(key)
    if not isinstance(val, int) or isinstance(val, bool):
        raise SearchBundleError(f"{bin_path}: missing or invalid integer header field {key!r}")
    return val


def _hdr_float(hdr: Mapping[str, object], key: str, bin_path: Path) -> float:
    val = hdr.get(key)
    if not isinstance(val, (int, float)) or isinstance(val, bool):
        raise SearchBundleError(f"{bin_path}: missing or invalid numeric header field {key!r}")
    return float(val)


def _parse_granite_header(mm: mmap.mmap, bin_path: Path) -> tuple[dict[str, object], int, dict[str, dict[str, object]]]:
    if len(mm) < 12 or mm[:8] != GRANITE_MAGIC:
        raise SearchBundleError(f"{bin_path}: bad GRN3PK1 magic {bytes(mm[:8])!r}")
    (hdr_len,) = struct.unpack_from("<I", mm, 8)
    if hdr_len <= 0 or hdr_len > MAX_HEADER or 12 + hdr_len > len(mm):
        raise SearchBundleError(f"{bin_path}: invalid GRN3PK1 header size {hdr_len}")
    try:
        parsed = cast(object, json.loads(bytes(mm[12 : 12 + hdr_len]).decode("utf-8")))
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise SearchBundleError(f"{bin_path}: invalid GRN3PK1 JSON header: {e}") from e
    if not isinstance(parsed, dict):
        raise SearchBundleError(f"{bin_path}: GRN3PK1 header must be a JSON object")
    hdr = cast(dict[str, object], parsed)
    tensors_obj = hdr.get("tensors")
    if not isinstance(tensors_obj, list):
        raise SearchBundleError(f"{bin_path}: missing GRN3PK1 tensors list")
    tmap: dict[str, dict[str, object]] = {}
    for entry in cast(list[object], tensors_obj):
        if isinstance(entry, dict):
            ed = cast(dict[str, object], entry)
            name = ed.get("name")
            if isinstance(name, str):
                tmap[name] = ed
    prefix = 12 + hdr_len
    payload_start = prefix + ((16 - (prefix % 16)) % 16)
    return hdr, payload_start, tmap


class _TensorReader:
    def __init__(
        self,
        mm: mmap.mmap,
        payload_start: int,
        tmap: Mapping[str, Mapping[str, object]],
        lm_3bit: FloatArray,
        bin_path: Path,
    ) -> None:
        self._mm = mm
        self._start = payload_start
        self._tmap = tmap
        self._lm3 = lm_3bit
        self._bin_path = bin_path

    def entry(self, name: str) -> Mapping[str, object]:
        t = self._tmap.get(name)
        if t is None:
            raise SearchBundleError(f"{self._bin_path}: missing tensor {name!r}")
        return t

    def view_u8(self, name: str) -> npt.NDArray[np.uint8]:
        t = self.entry(name)
        off = self._start + int(cast(int, t["offset"]))
        nbytes = int(cast(int, t["nbytes"]))
        if off < 0 or off + nbytes > len(self._mm):
            raise SearchBundleError(f"{self._bin_path}: tensor {name!r} out of bounds")
        return np.frombuffer(self._mm, dtype=np.uint8, count=nbytes, offset=off)

    def view_f16(self, name: str, count: int) -> npt.NDArray[np.float16]:
        t = self.entry(name)
        off = self._start + int(cast(int, t["offset"]))
        if off < 0 or off + count * 2 > len(self._mm):
            raise SearchBundleError(f"{self._bin_path}: tensor {name!r} out of bounds")
        return np.frombuffer(self._mm, dtype="<f2", count=count, offset=off)

    def view_u32(self, name: str, count: int) -> npt.NDArray[np.uint32]:
        t = self.entry(name)
        off = self._start + int(cast(int, t["offset"]))
        if off < 0 or off + count * 4 > len(self._mm):
            raise SearchBundleError(f"{self._bin_path}: tensor {name!r} out of bounds")
        return np.frombuffer(self._mm, dtype="<u4", count=count, offset=off)

    def read_f32(self, name: str) -> FloatArray:
        t = self.entry(name)
        nbytes = int(cast(int, t["nbytes"]))
        shp = tuple(int(cast(int, d)) for d in cast(list[object], t["shape"]))
        return self.view_f16(name, nbytes // 2).reshape(shp).astype(np.float32)

    def load_w3_t(self, base_name: str) -> FloatArray:
        tq = self.entry(base_name + ".q3")
        shp = [int(cast(int, d)) for d in cast(list[object], tq["shape"])]
        out_f, in_f = shp[0], shp[1]
        gs = int(cast(int, tq["group_size"]))
        ng = in_f // gs
        idx = _unpack_3bit(self.view_u8(base_name + ".q3"), out_f * in_f).reshape(out_f, ng, gs)
        sc = self.view_f16(base_name + ".s", out_f * ng).reshape(out_f, ng, 1).astype(np.float32)
        w_rot = self._lm3[idx] * sc
        w_eff = (w_rot.reshape(-1, 64) @ _H64).reshape(out_f, in_f)
        return cast(FloatArray, np.ascontiguousarray(w_eff.T))


def _load_embed_views(
    reader: _TensorReader,
    vocab_size: int,
    hidden_size: int,
    cold_mode: str,
    bin_path: Path,
) -> _GraniteEmbedViews:
    signs_bits = np.unpackbits(reader.view_u8("emb.signs"), bitorder="little")[:hidden_size]
    emb_signs = cast(FloatArray, signs_bits.astype(np.float32) * np.float32(2.0) - np.float32(1.0))

    hot_t = reader.entry("emb.hot_ids")
    hot_k = int(cast(list[int], hot_t["shape"])[0])
    hot_ids = reader.view_u32("emb.hot_ids", hot_k)
    lut = np.empty(vocab_size, dtype=np.int32)
    is_hot = np.zeros(vocab_size, dtype=bool)
    is_hot[hot_ids] = True
    lut[hot_ids] = np.arange(hot_k, dtype=np.int32)
    cold_ids = np.flatnonzero(~is_hot)
    cold_k = int(len(cold_ids))
    lut[cold_ids] = -(np.arange(cold_k, dtype=np.int32) + 1)

    hot_q4 = reader.view_u8("emb.hot_q4").reshape(hot_k, hidden_size // 2)
    hot_d = reader.view_f16("emb.hot_d", hot_k * (hidden_size // 32)).reshape(hot_k, hidden_size // 32)
    cold_scale = reader.view_f16("emb.cold_scale", cold_k)

    if cold_mode == "vq10":
        vq_cb = reader.read_f32("emb.vq_codebook")
        vq_row_bytes = (hidden_size // 8) * 5 // 4
        cold_vq10 = reader.view_u8("emb.cold_vq10").reshape(cold_k, vq_row_bytes)
        return _GraniteEmbedViews(emb_signs, lut, hot_q4, hot_d, cold_scale, vq_cb, cold_vq10, None)
    if cold_mode == "lm2":
        cold_lm2 = reader.view_u8("emb.cold_lm2").reshape(cold_k, hidden_size // 4)
        return _GraniteEmbedViews(emb_signs, lut, hot_q4, hot_d, cold_scale, None, None, cold_lm2)
    raise SearchBundleError(f"{bin_path}: unsupported emb_cold_mode {cold_mode!r}")


def _load_layers_and_head(reader: _TensorReader, n_layers: int) -> tuple[list[_GraniteLayer], _GraniteHead]:
    layers: list[_GraniteLayer] = []
    for i in range(n_layers):
        p = f"backbone.layers.{i}."
        layers.append(
            _GraniteLayer(
                attn_norm_w=None if i == 0 else reader.read_f32(p + "attn_norm.weight"),
                wqkv_t=reader.load_w3_t(p + "attn.Wqkv.weight"),
                wo_attn_t=reader.load_w3_t(p + "attn.Wo.weight"),
                mlp_norm_w=reader.read_f32(p + "mlp_norm.weight"),
                wi_t=reader.load_w3_t(p + "mlp.Wi.weight"),
                wo_mlp_t=reader.load_w3_t(p + "mlp.Wo.weight"),
            )
        )
    head = _GraniteHead(
        emb_norm_w=reader.read_f32("backbone.embeddings.norm.weight"),
        final_norm_w=reader.read_f32("backbone.final_norm.weight"),
        head_norm_w=reader.read_f32("head_norm.weight"),
        head_norm_b=reader.read_f32("head_norm.bias"),
        proj_w_t=reader.load_w3_t("proj.weight"),
        proj_b=reader.read_f32("proj.bias"),
        res_fc1_w_t=reader.load_w3_t("res_fc1.weight"),
        res_fc1_b=reader.read_f32("res_fc1.bias"),
        res_fc2_w_t=reader.load_w3_t("res_fc2.weight"),
        res_fc2_b=reader.read_f32("res_fc2.bias"),
    )
    return layers, head


def _validate_tokenizer_bounds(tok: GraniteBPETokenizer, vocab_size: int, tok_path: Path) -> None:
    max_id = max(
        tok.vocab_size - 1,
        tok.bos_id,
        tok.eos_id,
        tok.pad_id,
        *(aid for _, aid, _, _ in tok.added_tokens),
    )
    if max_id >= vocab_size:
        raise SearchBundleError(f"{tok_path}: tokenizer token ID {max_id} exceeds vocab_size {vocab_size}")


class GraniteNumpyEncoder:
    """Standalone pure-NumPy Granite-R2 ModernBERT encoder (``GRN3PK1`` + ``GRNBPE01``)."""

    def __init__(  # noqa: PLR0913
        self,
        weights_bin: str | Path,
        tokenizer_bin: str | Path,
        *,
        max_rope_len: int = 512,
        precision: StePrecision = "i8",
        verify: bool = False,
        expected_sha256: str | None = None,
    ) -> None:
        t0 = time.monotonic()
        bin_path = Path(weights_bin)
        tok_path = Path(tokenizer_bin)
        try:
            self.tokenizer = GraniteBPETokenizer(tok_path)
        except (OSError, ValueError, struct.error, UnicodeDecodeError) as e:
            raise SearchBundleError(f"{tok_path}: invalid GRNBPE01 tokenizer: {e}") from e
        self.sp = BpeSpAdapter(self.tokenizer)

        try:
            fp: IO[bytes] = bin_path.open("rb")
        except OSError as e:
            raise SearchBundleError(f"cannot open {bin_path}: {e.strerror or e}") from e
        mm: mmap.mmap | None = None
        try:
            sha = stream_sha256(fp) if (verify or expected_sha256 is not None) else ""
            if expected_sha256 is not None and sha != expected_sha256:
                raise SearchBundleError(f"{bin_path}: sha256 mismatch against manifest")
            mm = mmap.mmap(fp.fileno(), 0, access=mmap.ACCESS_READ)
            hdr, payload_start, tmap = _parse_granite_header(mm, bin_path)

            self.cfg: dict[str, object] = hdr
            self.vocab_size: int = _hdr_int(hdr, "vocab_size", bin_path)
            self.hidden_size: int = _hdr_int(hdr, "hidden_size", bin_path)
            self.n_layers: int = _hdr_int(hdr, "num_hidden_layers", bin_path)
            self.n_heads: int = _hdr_int(hdr, "num_attention_heads", bin_path)
            self.head_dim: int = self.hidden_size // self.n_heads
            self.intermediate_size: int = _hdr_int(hdr, "intermediate_size", bin_path)
            self.global_every: int = _hdr_int(hdr, "global_attn_every_n_layers", bin_path)
            self.sliding_half: int = _hdr_int(hdr, "local_attention", bin_path) // 2
            self.norm_eps: float = _hdr_float(hdr, "norm_eps", bin_path)
            self.out_dim: int = _hdr_int(hdr, "out_dim", bin_path)
            self.cold_mode: str = str(hdr.get("emb_cold_mode") or "")
            self.global_rope_theta: float = _hdr_float(hdr, "global_rope_theta", bin_path)
            self.local_rope_theta: float = _hdr_float(hdr, "local_rope_theta", bin_path)
            self.lm_3bit: FloatArray = np.array(hdr["lm_3bit"], dtype=np.float32)
            self.lm_2bit: FloatArray = np.array(hdr["lm_2bit"], dtype=np.float32)
            _validate_tokenizer_bounds(self.tokenizer, self.vocab_size, tok_path)

            reader = _TensorReader(mm, payload_start, tmap, self.lm_3bit, bin_path)
            self._emb: _GraniteEmbedViews | None = _load_embed_views(
                reader,
                self.vocab_size,
                self.hidden_size,
                self.cold_mode,
                bin_path,
            )
            layers, head = _load_layers_and_head(reader, self.n_layers)
            self._layers: list[_GraniteLayer] = layers
            self._head: _GraniteHead | None = head
            drop_mmap_pages(mm)

            self._fp: IO[bytes] | None = fp
            self._mm: mmap.mmap | None = mm
            self._rope_max_len: int = max_rope_len
            self._rope_global: tuple[FloatArray, FloatArray] | None = _build_rope_cache(
                max_rope_len,
                self.head_dim,
                self.global_rope_theta,
            )
            self._rope_local: tuple[FloatArray, FloatArray] | None = _build_rope_cache(
                max_rope_len,
                self.head_dim,
                self.local_rope_theta,
            )
            self.precision: StePrecision = precision
            self.cache: CacheState = "none"
            self.sha256: str = sha
            self.unpack_seconds: float = time.monotonic() - t0
            self.query_prefix: str = str(hdr.get("query_prefix") or QUERY_PREFIX)
            self.document_prefix: str = str(hdr.get("document_prefix") or DOCUMENT_PREFIX)
        except BaseException:
            if mm is not None:
                with contextlib.suppress(BufferError):
                    mm.close()
            fp.close()
            raise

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
    ) -> GraniteNumpyEncoder:
        _ = cache_dir
        tok_path = tokenizer_model if tokenizer_model is not None else bin_path.with_name("tokenizer.model")
        return cls(
            bin_path,
            tok_path,
            precision=precision,
            verify=verify,
            expected_sha256=expected_sha256,
        )

    @property
    def dim(self) -> int:
        return self.out_dim

    @property
    def model_id(self) -> str:
        digest = self.sha256 or "unhashed"
        return f"{GRANITE_BACKEND}:sha256-{digest}?dim={self.dim}"

    def drop_embed_pages(self) -> bool:
        dropped = drop_mmap_pages(self._mm) if self._mm is not None else False
        return dropped or trim_windows_working_set()

    def trim(self) -> bool:
        gc.collect()
        return self.drop_embed_pages()

    def close(self) -> bool:
        self._emb = None
        self._layers.clear()
        self._head = None
        self._rope_global = None
        self._rope_local = None
        self._rope_max_len = 0
        ok_bin = True
        if self._mm is not None:
            try:
                self._mm.close()
            except BufferError:
                ok_bin = False
            self._mm = None
        if self._fp is not None:
            self._fp.close()
            self._fp = None
        return ok_bin

    def _ensure_rope(self, seq_len: int) -> tuple[tuple[FloatArray, FloatArray], tuple[FloatArray, FloatArray]]:
        if self._rope_global is None or self._rope_local is None or seq_len > self._rope_max_len:
            new_len = max(seq_len, self._rope_max_len * 2, 1)
            self._rope_global = _build_rope_cache(new_len, self.head_dim, self.global_rope_theta)
            self._rope_local = _build_rope_cache(new_len, self.head_dim, self.local_rope_theta)
            self._rope_max_len = new_len
        return self._rope_global, self._rope_local

    def lookup_embed(self, ids: npt.NDArray[np.int32]) -> FloatArray:
        emb = self._emb
        if emb is None:
            raise SearchBundleError("GraniteNumpyEncoder is closed")
        seq_len = len(ids)
        slots = emb.tok_lut[ids]
        rot = np.empty((seq_len, self.hidden_size), dtype=np.float32)

        hot_mask = slots >= 0
        if bool(np.any(hot_mask)):
            h_slots = slots[hot_mask]
            q4 = _unpack_4bit_signed(emb.hot_q4[h_slots]).reshape(-1, self.hidden_size // 32, 32)
            d = emb.hot_d[h_slots].astype(np.float32)[:, :, None]
            rot[hot_mask] = (q4 * d).reshape(-1, self.hidden_size)

        cold_mask = ~hot_mask
        if bool(np.any(cold_mask)):
            c_slots = -slots[cold_mask] - 1
            sc = emb.cold_scale[c_slots].astype(np.float32)[:, None]
            if emb.vq_cb is not None and emb.cold_vq10 is not None:
                idx = _unpack_10bit(emb.cold_vq10[c_slots])
                rot[cold_mask] = emb.vq_cb[idx].reshape(-1, self.hidden_size) * sc
            elif emb.cold_lm2 is not None:
                idx2 = _unpack_2bit(emb.cold_lm2[c_slots])
                rot[cold_mask] = self.lm_2bit[idx2] * sc

        blocks = self.hidden_size // 128
        unrot = (rot.reshape(seq_len, blocks, 128) @ _H128).reshape(seq_len, self.hidden_size)
        return cast(FloatArray, unrot * emb.signs)

    def _run_layer(  # noqa: PLR0913
        self,
        x: FloatArray,
        layer: _GraniteLayer,
        *,
        is_global: bool,
        cos: FloatArray,
        sin: FloatArray,
        sw_mask: npt.NDArray[np.bool_] | None,
    ) -> FloatArray:
        seq_len = shape_of(x)[0]
        h = x if layer.attn_norm_w is None else _layernorm_nobias(x, layer.attn_norm_w, self.norm_eps)
        qkv = (h @ layer.wqkv_t).reshape(seq_len, 3, self.n_heads, self.head_dim)
        q = _apply_rope(cast(FloatArray, np.ascontiguousarray(qkv[:, 0].transpose(1, 0, 2))), cos, sin)
        k = _apply_rope(cast(FloatArray, np.ascontiguousarray(qkv[:, 1].transpose(1, 0, 2))), cos, sin)
        v = cast(FloatArray, np.ascontiguousarray(qkv[:, 2].transpose(1, 0, 2)))

        scores = cast(FloatArray, np.matmul(q, k.transpose(0, 2, 1)) * np.float32(1.0 / math.sqrt(self.head_dim)))
        if (not is_global) and sw_mask is not None:
            scores[:, sw_mask] = np.float32(-1e9)
        scores -= scores.max(axis=-1, keepdims=True)
        probs = cast(FloatArray, np.exp(scores))
        probs /= probs.sum(axis=-1, keepdims=True)

        ctx = cast(FloatArray, np.matmul(probs, v)).transpose(1, 0, 2).reshape(seq_len, self.hidden_size)
        x = cast(FloatArray, x + (ctx @ layer.wo_attn_t))
        m = _layernorm_nobias(x, layer.mlp_norm_w, self.norm_eps)
        wi = cast(FloatArray, m @ layer.wi_t)
        inter = self.intermediate_size
        return cast(FloatArray, x + ((_silu(wi[:, :inter]) * wi[:, inter:]) @ layer.wo_mlp_t))

    def forward_ids(self, token_ids: Sequence[int] | npt.NDArray[np.int32], *, normalize: bool = True) -> FloatArray:
        head = self._head
        if head is None or self._emb is None:
            raise SearchBundleError("GraniteNumpyEncoder is closed")
        ids = np.asarray(token_ids, dtype=np.int32)
        seq_len = len(ids)
        rope_global, rope_local = self._ensure_rope(seq_len)
        cos_g, sin_g = rope_global[0][:seq_len], rope_global[1][:seq_len]
        cos_l, sin_l = rope_local[0][:seq_len], rope_local[1][:seq_len]
        sw_mask: npt.NDArray[np.bool_] | None = None
        if seq_len > self.sliding_half + 1:
            pos = np.arange(seq_len)
            sw_mask = np.abs(pos[:, None] - pos[None, :]) > self.sliding_half

        x = _layernorm_nobias(self.lookup_embed(ids), head.emb_norm_w, self.norm_eps)
        for i, layer in enumerate(self._layers):
            is_global = (i % self.global_every) == 0
            x = self._run_layer(
                x,
                layer,
                is_global=is_global,
                cos=cos_g if is_global else cos_l,
                sin=sin_g if is_global else sin_l,
                sw_mask=sw_mask,
            )

        x = _layernorm_nobias(x, head.final_norm_w, self.norm_eps)
        feat = np.concatenate([x[0], x.mean(axis=0)], axis=-1)
        feat = _layernorm(feat, head.head_norm_w, head.head_norm_b, self.norm_eps)
        out = cast(FloatArray, feat @ head.proj_w_t + head.proj_b)
        res_h = _silu(cast(FloatArray, out @ head.res_fc1_w_t + head.res_fc1_b))
        out = cast(FloatArray, out + (res_h @ head.res_fc2_w_t + head.res_fc2_b))
        if normalize:
            with np.errstate(divide="ignore", invalid="ignore"):
                out = (out / np.float32(max(float(np.linalg.norm(out)), 1e-12))).astype(np.float32)
        return out

    def tokenize(self, text: str, role: EncodeRole = "query") -> list[int]:
        prefix = self.query_prefix if role == "query" else self.document_prefix
        return self.tokenizer.encode(prefix + text, add_special_tokens=True, max_length=MAX_TOKENS, truncation=True)

    def count_query_tokens(self, text: str) -> int:
        return len(self.tokenizer.encode(text, add_special_tokens=False, truncation=False))

    def tokenize_tail(self, text: str, tail_tokens: int = 96, role: EncodeRole = "query") -> list[int]:
        prefix = self.query_prefix if role == "query" else self.document_prefix
        p_ids = self.tokenizer.encode(prefix, add_special_tokens=False, truncation=False)
        body = self.tokenizer.encode(text, add_special_tokens=False, truncation=False)
        keep = body[-tail_tokens:] if tail_tokens > 0 else []
        max_body = max(0, MAX_TOKENS - 2 - len(p_ids))
        if len(keep) > max_body:
            keep = keep[-max_body:]
        return [self.tokenizer.bos_id, *p_ids, *keep, self.tokenizer.eos_id]

    def encode_ids(self, ids: Sequence[int]) -> FloatArray:
        res = self.forward_ids(ids, normalize=True)
        if not bool(np.isfinite(res).all()):
            raise SearchBundleError("GRN3PK1 encoder produced non-finite components")
        return res

    def encode_raw(self, text: str, *, max_length: int = MAX_TOKENS, normalize: bool = True) -> FloatArray:
        ids = self.tokenizer.encode(text, add_special_tokens=True, max_length=max_length, truncation=True)
        res = self.forward_ids(ids, normalize=normalize)
        if not bool(np.isfinite(res).all()):
            raise SearchBundleError("GRN3PK1 encoder produced non-finite components")
        return res

    def encode_one(self, text: str, role: EncodeRole = "query") -> FloatArray:
        return self.encode_ids(self.tokenize(text, role))

    def encode(self, texts: Sequence[str], role: EncodeRole = "query") -> FloatArray:
        if not texts:
            return np.zeros((0, self.dim), dtype=np.float32)
        return np.stack([self.encode_one(t, role) for t in texts], axis=0)


def load_search_encoder(  # noqa: PLR0913
    bin_path: Path,
    tokenizer_model: Path | None = None,
    *,
    precision: StePrecision = "i8",
    cache_dir: Path | None = None,
    verify: bool = False,
    expected_sha256: str | None = None,
) -> SearchEncoder:
    """Auto-detect ``GRN3PK1`` Granite or ``STEW2PK1`` Gemma weights by 8-byte magic."""
    magic = peek_weights_magic(bin_path)
    if magic == GRANITE_MAGIC:
        return GraniteNumpyEncoder.load(
            bin_path,
            tokenizer_model,
            precision=precision,
            cache_dir=cache_dir,
            verify=verify,
            expected_sha256=expected_sha256,
        )
    if magic == MAGIC:
        return PackedSteW2Encoder.load(
            bin_path,
            tokenizer_model,
            precision=precision,
            cache_dir=cache_dir,
            verify=verify,
            expected_sha256=expected_sha256,
        )
    raise SearchBundleError(f"{bin_path}: unsupported weights magic {magic!r} (expected STEW2PK1 or GRN3PK1)")
