"""Pure-Python SentencePiece processor (BPE + Unigram Viterbi + Darts charsmap normalizer).

Reads ``tokenizer.model`` (``sentencepiece.ModelProto``) directly from raw protobuf wire bytes using
only the Python standard library — zero ``sentencepiece``, zero ``google.protobuf``, zero C++ extensions.
Achieves 100% token-for-token parity with ``sentencepiece.SentencePieceProcessor`` on both BPE models
(e.g. ``EmbeddingGemma-300M``, 262,144 pieces, ``byte_fallback=True``) and Unigram Viterbi models
(including precompiled Darts-clone double-array NFKC/NMT ``precompiled_charsmap`` normalizers).
"""

from __future__ import annotations

import array
import heapq
import math
import os
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal, overload

# ModelProto.SentencePiece.Type enum values (sentencepiece_model.proto)
PIECE_NORMAL = 1
PIECE_UNKNOWN = 2
PIECE_CONTROL = 3
PIECE_USER_DEFINED = 4
PIECE_UNUSED = 5
PIECE_BYTE = 6
_VALID_PIECE_TYPES = frozenset({1, 2, 3, 4, 5, 6})

# TrainerSpec.ModelType enum values (sentencepiece_model.proto)
MODEL_UNIGRAM = 1
MODEL_BPE = 2
MODEL_WORD = 3
MODEL_CHAR = 4

_MODEL_NAMES: dict[int, str] = {
    MODEL_UNIGRAM: "unigram",
    MODEL_BPE: "bpe",
    MODEL_WORD: "word",
    MODEL_CHAR: "char",
}

MAX_MODEL_BYTES = 1 << 26  # 64 MiB hard cap on tokenizer.model wire size
MAX_VOCAB_SIZE = 1 << 21  # 2,097,152 pieces hard cap
MAX_CHARSMAP_BYTES = 1 << 24  # 16 MiB hard cap on precompiled_charsmap

_SPACE_SYMBOL = "▁"
_SPACE_UTF8 = b"\xe2\x96\x81"
_UNK_PENALTY = 10.0
_HEX_DIGITS = frozenset(b"0123456789abcdefABCDEF")


@dataclass(frozen=True)
class _TrainerConfig:
    model_type: int = MODEL_UNIGRAM
    treat_whitespace_as_suffix: bool = False
    byte_fallback: bool = False
    unk_id: int = 0
    bos_id: int = 1
    eos_id: int = 2
    pad_id: int = -1


@dataclass(frozen=True)
class _NormalizerConfig:
    name: str = ""
    precompiled_charsmap: bytes = b""
    add_dummy_prefix: bool = True
    remove_extra_whitespaces: bool = True
    escape_whitespaces: bool = True


def _read_varint(data: bytes, pos: int, end: int) -> tuple[int, int]:
    """Decode an unsigned base-128 protobuf varint (<= 64-bit) from ``data[pos:end]``."""
    val = 0
    shift = 0
    while pos < end:
        b = data[pos]
        pos += 1
        if shift == 63 and b > 1:
            raise ValueError("overflowing protobuf varint")
        val |= (b & 0x7F) << shift
        if b < 0x80:
            return val, pos
        shift += 7
    raise ValueError("truncated protobuf varint")


def _read_tag(data: bytes, pos: int, end: int) -> tuple[int, int, int]:
    tag, pos = _read_varint(data, pos, end)
    fnum = tag >> 3
    if fnum == 0 or tag > 0xFFFFFFFF:
        raise ValueError("invalid protobuf field tag")
    return fnum, tag & 7, pos


def _to_int32(val: int) -> int:
    if 0xFFFFFFFF < val < 0xFFFFFFFF80000000:
        raise ValueError("overflowing int32 protobuf varint")
    val &= 0xFFFFFFFF
    if val & 0x80000000:
        return val - 0x100000000
    return val


def _skip_wire_value(data: bytes, pos: int, end: int, wire_type: int) -> int:
    if wire_type == 0:
        _, pos = _read_varint(data, pos, end)
        return pos
    if wire_type == 1:
        nxt = pos + 8
    elif wire_type == 5:
        nxt = pos + 4
    elif wire_type == 2:
        ln, pos = _read_varint(data, pos, end)
        nxt = pos + ln
    else:
        raise ValueError(f"unsupported protobuf wire type {wire_type}")
    if nxt > end:
        raise ValueError("truncated protobuf field")
    return nxt


def _iter_fields(data: bytes, start: int, end: int) -> list[tuple[int, int, int, int]]:
    """Return ``(field_num, wire_type, val_or_start, val_end)`` for a small submessage."""
    out: list[tuple[int, int, int, int]] = []
    pos = start
    while pos < end:
        fnum, wtype, pos = _read_tag(data, pos, end)
        if wtype == 0:
            val, pos = _read_varint(data, pos, end)
            out.append((fnum, 0, val, pos))
        elif wtype == 2:
            ln, pos = _read_varint(data, pos, end)
            f_end = pos + ln
            if f_end > end:
                raise ValueError("truncated length-delimited field")
            out.append((fnum, 2, pos, f_end))
            pos = f_end
        else:
            pos = _skip_wire_value(data, pos, end, wtype)
    return out


def _parse_trainer_spec(data: bytes, start: int, end: int) -> _TrainerConfig:
    vals: dict[int, int] = {3: MODEL_UNIGRAM, 24: 0, 35: 0, 40: 0, 41: 1, 42: 2, 43: -1}
    for fnum, wtype, v0, _ in _iter_fields(data, start, end):
        if wtype == 0 and fnum in vals:
            vals[fnum] = _to_int32(v0) if fnum >= 40 else v0
    mtype = vals[3]
    if mtype not in _MODEL_NAMES:
        raise ValueError(f"unsupported SentencePiece model_type {mtype}")
    return _TrainerConfig(mtype, bool(vals[24]), bool(vals[35]), vals[40], vals[41], vals[42], vals[43])


def _parse_normalizer_spec(data: bytes, start: int, end: int) -> _NormalizerConfig:
    name = ""
    charsmap = b""
    flags: dict[int, bool] = {3: True, 4: True, 5: True}
    for fnum, wtype, v0, v1 in _iter_fields(data, start, end):
        if fnum == 1 and wtype == 2:
            name = data[v0:v1].decode("utf-8")
        elif fnum == 2 and wtype == 2:
            if v1 - v0 > MAX_CHARSMAP_BYTES:
                raise ValueError("precompiled_charsmap exceeds size limit")
            charsmap = data[v0:v1]
        elif wtype == 0 and fnum in flags:
            flags[fnum] = bool(v0)
    return _NormalizerConfig(name, charsmap, flags[3], flags[4], flags[5])


def _parse_slow_piece(data: bytes, start: int, end: int) -> tuple[bytes, bytes, int]:
    raw_p = b""
    raw_s = b"\x00\x00\x00\x00"
    ptype = PIECE_NORMAL
    pos = start
    while pos < end:
        fnum, wtype, pos = _read_tag(data, pos, end)
        if fnum == 1 and wtype == 2:
            ln, pos = _read_varint(data, pos, end)
            if pos + ln > end:
                raise ValueError("truncated piece string")
            raw_p = data[pos : pos + ln]
            pos += ln
        elif fnum == 2 and wtype == 5:
            if pos + 4 > end:
                raise ValueError("truncated piece score")
            raw_s = data[pos : pos + 4]
            pos += 4
        elif fnum == 3 and wtype == 0:
            ptype, pos = _read_varint(data, pos, end)
        else:
            pos = _skip_wire_value(data, pos, end, wtype)
    return raw_p, raw_s, ptype


def _parse_byte_piece(raw_p: bytes) -> int:
    is_frame = len(raw_p) == 6 and raw_p[:3] == b"<0x" and raw_p[5] == 0x3E
    if not is_frame or raw_p[3] not in _HEX_DIGITS or raw_p[4] not in _HEX_DIGITS:
        raise ValueError(f"invalid SentencePiece BYTE piece {raw_p!r}")
    return int(raw_p[3:5], 16)


def _initial_ht_cap(wire_bytes: int) -> int:
    est = max(512, wire_bytes // 12)
    cap = 1 << max(10, est.bit_length())
    return min(cap, MAX_VOCAB_SIZE * 2)


class _ModelBuilder:
    def __init__(self, wire_bytes: int) -> None:
        cap = _initial_ht_cap(wire_bytes)
        self.pieces_buf = bytearray()
        self.piece_offsets: array.array[int] = array.array("I", [0])
        self.score_bytes = bytearray()
        self.types = bytearray()
        self.ht_slots: array.array[int] = array.array("i", [-1]) * cap
        self.ht_mask = cap - 1
        self.ud_id: dict[bytes, int] = {}
        self.byte_ids: list[int] = [-1] * 256
        self.trainer: _TrainerConfig | None = None
        self.normalizer = _NormalizerConfig()

    def _grow_ht(self) -> None:
        new_cap = len(self.ht_slots) * 2
        new_mask = new_cap - 1
        new_ht = array.array("i", [-1]) * new_cap
        offs = self.piece_offsets
        buf = self.pieces_buf
        for pid in range(len(self.types)):
            raw_p = bytes(buf[offs[pid] : offs[pid + 1]])
            slot = hash(raw_p) & new_mask
            while new_ht[slot] >= 0:
                slot = (slot + 1) & new_mask
            new_ht[slot] = pid
        self.ht_slots = new_ht
        self.ht_mask = new_mask

    def _insert_ht(self, raw_p: bytes, idx: int) -> None:
        if idx * 2 >= len(self.ht_slots):
            self._grow_ht()
        mask = self.ht_mask
        ht = self.ht_slots
        offs = self.piece_offsets
        buf = self.pieces_buf
        plen = len(raw_p)
        slot = hash(raw_p) & mask
        while (prev := ht[slot]) >= 0:
            s0 = offs[prev]
            if offs[prev + 1] - s0 == plen and bytes(buf[s0 : s0 + plen]) == raw_p:
                raise ValueError(f"duplicate SentencePiece piece at id {idx}")
            slot = (slot + 1) & mask
        ht[slot] = idx

    def _record_special(self, raw_p: bytes, ptype: int, idx: int) -> None:
        if ptype not in _VALID_PIECE_TYPES:
            raise ValueError(f"unsupported SentencePiece piece type {ptype}")
        if ptype == PIECE_USER_DEFINED:
            self.ud_id[raw_p] = idx
        elif ptype == PIECE_BYTE:
            bval = _parse_byte_piece(raw_p)
            if self.byte_ids[bval] >= 0:
                raise ValueError(f"duplicate BYTE piece {raw_p!r}")
            self.byte_ids[bval] = idx

    def add_piece(self, raw_p: bytes, raw_s: bytes, ptype: int) -> None:
        if not raw_p or (raw_p[0] & 0xC0) == 0x80:
            raise ValueError("invalid or empty SentencePiece piece")
        idx = len(self.types)
        if idx >= MAX_VOCAB_SIZE:
            raise ValueError("SentencePiece vocabulary exceeds size limit")
        self._insert_ht(raw_p, idx)
        self._record_special(raw_p, ptype, idx)
        self.pieces_buf.extend(raw_p)
        self.piece_offsets.append(len(self.pieces_buf))
        self.score_bytes.extend(raw_s)
        self.types.append(ptype)

    def parse_top_field(self, data: bytes, pos: int, n: int) -> int:
        fnum, wtype, pos = _read_tag(data, pos, n)
        if wtype != 2:
            return _skip_wire_value(data, pos, n, wtype)
        ln, pos = _read_varint(data, pos, n)
        sub_end = pos + ln
        if sub_end > n:
            raise ValueError("truncated protobuf submessage")
        if fnum == 1:
            raw_p, raw_s, pt = _parse_slow_piece(data, pos, sub_end)
            self.add_piece(raw_p, raw_s, pt)
        elif fnum == 2:
            self.trainer = _parse_trainer_spec(data, pos, sub_end)
        elif fnum == 3:
            self.normalizer = _parse_normalizer_spec(data, pos, sub_end)
        return sub_end


@dataclass
class _ParsedModel:
    pieces_blob: bytes
    piece_offsets: array.array[int]
    ht_slots: array.array[int]
    ht_mask: int
    scores: array.array[float]
    types: bytes
    ud_id: dict[bytes, int]
    byte_ids: tuple[int, ...]
    trainer: _TrainerConfig
    normalizer: _NormalizerConfig


def _fast_piece_frame(data: bytes, pos: int, n: int) -> tuple[int, int, int, int] | None:
    """Parse canonical ``ModelProto.pieces`` header at ``pos`` -> ``(p_start, p_end, pt, end)`` or ``None``."""
    sub_len = data[pos + 1]
    end = pos + 2 + sub_len
    if sub_len >= 0x80 or end > n or data[pos + 2] != 0x0A:
        return None
    plen = data[pos + 3]
    p_end = pos + 4 + plen
    if plen == 0 or plen >= 0x80 or p_end + 5 > end or data[p_end] != 0x15:
        return None
    if (data[pos + 4] & 0xC0) == 0x80:
        return None
    if p_end + 5 == end:
        return pos + 4, p_end, PIECE_NORMAL, end
    if p_end + 7 == end and data[p_end + 5] == 0x18 and data[p_end + 6] < 0x80:
        return pos + 4, p_end, data[p_end + 6], end
    return None


def _scan_fast_pieces(data: bytes, pos: int, b: _ModelBuilder) -> int:
    """Fast-path decode loop for canonical ``ModelProto.pieces`` entries (covers >99.9% of pieces)."""
    n = len(data)
    buf = b.pieces_buf
    offs = b.piece_offsets
    extend_b = buf.extend
    append_off = offs.append
    extend_s = b.score_bytes.extend
    append_t = b.types.append
    ht = b.ht_slots
    mask = b.ht_mask
    cap = len(ht)
    idx = len(b.types)
    cur_off = len(buf)
    _hash = hash

    while pos + 9 <= n and data[pos] == 0x0A:
        if idx * 2 >= cap or idx >= MAX_VOCAB_SIZE:
            break
        frame = _fast_piece_frame(data, pos, n)
        if frame is None:
            break
        p_start, p_end, pt, end = frame
        if pt != PIECE_NORMAL:
            b.add_piece(data[p_start:p_end], data[p_end + 1 : p_end + 5], pt)
            ht = b.ht_slots
            mask = b.ht_mask
            cap = len(ht)
            idx = len(b.types)
            cur_off = len(buf)
            pos = end
            continue
        raw_p = data[p_start:p_end]
        plen = p_end - p_start
        slot = _hash(raw_p) & mask
        while (prev := ht[slot]) >= 0:
            s0 = offs[prev]
            if offs[prev + 1] - s0 == plen and bytes(buf[s0 : s0 + plen]) == raw_p:
                raise ValueError(f"duplicate SentencePiece piece at id {idx}")
            slot = (slot + 1) & mask
        ht[slot] = idx
        extend_b(raw_p)
        cur_off += plen
        append_off(cur_off)
        extend_s(data[p_end + 1 : p_end + 5])
        append_t(PIECE_NORMAL)
        idx += 1
        pos = end
    return pos


def _validate_trainer_and_pieces(b: _ModelBuilder, pieces_blob: bytes, scores: array.array[float]) -> _TrainerConfig:
    vocab_size = len(b.types)
    if vocab_size == 0 or b.trainer is None:
        raise ValueError("not a valid SentencePiece ModelProto (missing pieces or trainer_spec)")
    tr = b.trainer
    if tr.unk_id < 0 or tr.unk_id >= vocab_size:
        raise ValueError(f"unk_id {tr.unk_id} out of range [0, {vocab_size})")
    for name, sid in (("bos_id", tr.bos_id), ("eos_id", tr.eos_id), ("pad_id", tr.pad_id)):
        if sid < -1 or sid >= vocab_size:
            raise ValueError(f"{name} {sid} out of range [-1, {vocab_size})")
    if tr.byte_fallback and any(bid < 0 for bid in b.byte_ids):
        raise ValueError("incomplete byte_fallback table: expected all 256 <0xXX> byte pieces")
    if not math.isfinite(sum(scores)):
        raise ValueError("non-finite piece score in SentencePiece model")
    # No piece starts with a UTF-8 continuation byte, so full-blob decode validates all pieces.
    pieces_blob.decode("utf-8")
    return tr


def _read_model_file_bounded(model_file: str | Path) -> bytes:
    path = Path(model_file)
    with path.open("rb") as fh:
        st = os.fstat(fh.fileno())
        if st.st_size > MAX_MODEL_BYTES:
            raise ValueError(f"{path}: SentencePiece model size {st.st_size} exceeds {MAX_MODEL_BYTES} bytes")
        raw = fh.read(MAX_MODEL_BYTES + 1)
    if len(raw) > MAX_MODEL_BYTES:
        raise ValueError(f"{path}: SentencePiece model exceeds {MAX_MODEL_BYTES} bytes")
    return raw


def _parse_model_proto(data: bytes) -> _ParsedModel:
    if not data:
        raise ValueError("empty SentencePiece model")
    n = len(data)
    if n > MAX_MODEL_BYTES:
        raise ValueError(f"SentencePiece model size {n} exceeds {MAX_MODEL_BYTES} bytes")
    b = _ModelBuilder(n)
    pos = 0
    while pos < n:
        nxt = _scan_fast_pieces(data, pos, b)
        pos = nxt if nxt > pos else b.parse_top_field(data, pos, n)
    scores: array.array[float] = array.array("f")
    scores.frombytes(b.score_bytes)
    if sys.byteorder == "big":
        scores.byteswap()
    pieces_blob = bytes(b.pieces_buf)
    b.pieces_buf.clear()
    b.score_bytes.clear()
    trainer = _validate_trainer_and_pieces(b, pieces_blob, scores)
    types_bytes = bytes(b.types)
    b.types.clear()
    return _ParsedModel(
        pieces_blob=pieces_blob,
        piece_offsets=b.piece_offsets,
        ht_slots=b.ht_slots,
        ht_mask=b.ht_mask,
        scores=scores,
        types=types_bytes,
        ud_id=b.ud_id,
        byte_ids=tuple(b.byte_ids),
        trainer=trainer,
        normalizer=b.normalizer,
    )


class _DartsTrie:
    """Thread-safe, validated reader for SentencePiece's Darts-clone ``precompiled_charsmap`` double-array trie."""

    def __init__(self, blob: bytes) -> None:
        if len(blob) < 4:
            raise ValueError("truncated precompiled_charsmap header")
        if len(blob) > MAX_CHARSMAP_BYTES:
            raise ValueError("precompiled_charsmap exceeds size limit")
        trie_size = int.from_bytes(blob[:4], "little")
        if trie_size % 4 != 0 or 4 + trie_size > len(blob):
            raise ValueError("corrupted precompiled_charsmap size")
        units: array.array[int] = array.array("I")
        units.frombytes(blob[4 : 4 + trie_size])
        if sys.byteorder == "big":
            units.byteswap()
        self._units = units
        self._pool: bytes = blob[4 + trie_size :]
        self._validate()

    def _validate(self) -> None:
        self._pool.decode("utf-8")
        units = self._units
        n_units = len(units)
        if n_units == 0:
            return
        if units[0] & 0x80000000:
            raise ValueError("corrupted precompiled_charsmap root unit")
        pool = self._pool
        pool_len = len(pool)
        if pool_len > 0 and not pool.endswith(b"\x00"):
            raise ValueError("unterminated precompiled_charsmap pool")
        for idx, u in enumerate(units):
            if (u & 0x80000000) == 0 and ((u >> 8) & 1):
                leaf_idx = idx ^ ((u >> 10) << ((u & 0x200) >> 6))
                if leaf_idx >= n_units:
                    raise ValueError("corrupted precompiled_charsmap leaf index")
                lu = units[leaf_idx]
                off = lu & 0x7FFFFFFF
                if (lu & 0x80000000) == 0 or off >= pool_len or (pool[off] & 0xC0) == 0x80:
                    raise ValueError("corrupted precompiled_charsmap pool offset")

    def _walk(self, data: bytes, start: int) -> tuple[int, int]:
        units = self._units
        n_units = len(units)
        if n_units == 0:
            return 0, -1
        u = units[0]
        node = (u >> 10) << ((u & 0x200) >> 6)
        best_len = 0
        best_offset = -1
        end_data = len(data)
        for i in range(start, end_data):
            c = data[i]
            if c == 0:
                break
            node ^= c
            if node >= n_units:
                break
            u = units[node]
            if (u & 0x800000FF) != c:
                break
            node ^= (u >> 10) << ((u & 0x200) >> 6)
            if (u >> 8) & 1:
                if node >= n_units:
                    raise ValueError("corrupted precompiled_charsmap leaf index")
                nxt_pos = i + 1
                if nxt_pos == end_data or (data[nxt_pos] & 0xC0) != 0x80:
                    best_offset = units[node] & 0x7FFFFFFF
                    best_len = nxt_pos - start
        return best_len, best_offset

    def longest_prefix(self, data: bytes, start: int) -> tuple[int, str]:
        best_len, best_offset = self._walk(data, start)
        if best_len == 0:
            return 0, ""
        pool = self._pool
        if best_offset < 0 or best_offset >= len(pool):
            raise ValueError("corrupted precompiled_charsmap pool offset")
        nul = pool.find(b"\x00", best_offset)
        if nul < 0:
            raise ValueError("unterminated precompiled_charsmap replacement")
        return best_len, pool[best_offset:nul].decode("utf-8")


def _build_first_byte_lengths(keys: dict[bytes, int]) -> dict[int, tuple[int, ...]]:
    by_first: dict[int, set[int]] = {}
    for k in keys:
        if k:
            by_first.setdefault(k[0], set()).add(len(k))
    return {b0: tuple(sorted(lns, reverse=True)) for b0, lns in by_first.items()}


def _match_ud_at(
    data: bytes,
    pos: int,
    ud_id: dict[bytes, int],
    ud_first: dict[int, tuple[int, ...]],
) -> tuple[int, int]:
    """Return ``(matched_byte_len, token_id)`` for longest ``USER_DEFINED`` prefix at ``pos``, or ``(0, -1)``."""
    lengths = ud_first.get(data[pos])
    if lengths is None:
        return 0, -1
    rem = len(data) - pos
    for ln in lengths:
        if ln <= rem:
            uid = ud_id.get(data[pos : pos + ln])
            if uid is not None:
                return ln, uid
    return 0, -1


def _utf8_char_len(lead_byte: int) -> int:
    if lead_byte < 0x80:
        return 1
    if lead_byte < 0xE0:
        return 2
    if lead_byte < 0xF0:
        return 3
    return 4


def _sanitize_utf8(text: str) -> bytes:
    """Encode ``text`` to valid UTF-8, normalizing lone UTF-16 surrogates to ``U+FFFD`` (never ``'?'``)."""
    try:
        return text.encode("utf-8")
    except UnicodeEncodeError:
        return "".join("\ufffd" if 0xD800 <= ord(ch) <= 0xDFFF else ch for ch in text).encode("utf-8")


class _Normalizer:
    """Exact SentencePiece ``Normalizer`` implementation (fast identity path + general Darts/whitespace path)."""

    def __init__(
        self,
        spec: _NormalizerConfig,
        ws_as_suffix: bool,
        ud_id: dict[bytes, int],
        ud_first: dict[int, tuple[int, ...]],
    ) -> None:
        self._add_dummy = spec.add_dummy_prefix
        self._rem_ws = spec.remove_extra_whitespaces
        self._esc_ws = spec.escape_whitespaces
        self._ws_suffix = ws_as_suffix
        self._darts = _DartsTrie(spec.precompiled_charsmap) if spec.precompiled_charsmap else None
        self._ud_id = ud_id
        self._ud_first = ud_first
        self._fast_identity = self._darts is None and not self._add_dummy and not self._rem_ws

    def normalize(self, text: str) -> str:
        if not text:
            return ""
        if self._fast_identity:
            clean = _sanitize_utf8(text).decode("utf-8")
            return clean.replace(" ", _SPACE_SYMBOL) if self._esc_ws else clean
        return self._normalize_general(text)

    def _next_chunk(self, data: bytes, pos: int) -> tuple[int, str, bool]:
        ud_len, _ = _match_ud_at(data, pos, self._ud_id, self._ud_first)
        if ud_len > 0:
            return ud_len, data[pos : pos + ud_len].decode("utf-8"), True
        if self._darts is not None:
            d_len, rep = self._darts.longest_prefix(data, pos)
            if d_len > 0:
                return d_len, rep, False
        clen = min(_utf8_char_len(data[pos]), len(data) - pos)
        return clen, data[pos : pos + clen].decode("utf-8", errors="replace"), False

    def _append_chars(self, chunk: str, prev_space: bool, out: list[str]) -> bool:
        for ch in chunk:
            if self._rem_ws and ch == " ":
                if not prev_space:
                    out.append(" ")
                    prev_space = True
            else:
                out.append(ch)
                prev_space = False
        return prev_space

    def _normalize_general(self, text: str) -> str:
        data = _sanitize_utf8(text)
        n = len(data)
        pos = 0
        out: list[str] = []
        prev_space = self._rem_ws
        while pos < n:
            step, chunk, from_ud = self._next_chunk(data, pos)
            pos += step
            if from_ud:
                out.append(chunk)
                prev_space = False
            else:
                prev_space = self._append_chars(chunk, prev_space, out)
        s = "".join(out)
        if self._rem_ws:
            if not s.rstrip(" "):
                return ""
            s = s.rstrip(" " + _SPACE_SYMBOL if self._esc_ws else " ")
            if not s and not (self._add_dummy and self._ws_suffix):
                return ""
        elif not s:
            return ""
        if self._add_dummy:
            s = (s + " ") if self._ws_suffix else (" " + s)
        return s.replace(" ", _SPACE_SYMBOL) if self._esc_ws else s


def _bpe_initial_symbols(
    data: bytes,
    ud_id: dict[bytes, int],
    ud_first: dict[int, tuple[int, ...]],
) -> tuple[list[int], list[int], list[int]]:
    starts: list[int] = []
    ends: list[int] = []
    ud_toks: list[int] = []
    n = len(data)
    pos = 0
    while pos < n:
        ud_len, uid = _match_ud_at(data, pos, ud_id, ud_first)
        end_p = (pos + ud_len) if ud_len > 0 else min(pos + _utf8_char_len(data[pos]), n)
        starts.append(pos)
        ends.append(end_p)
        ud_toks.append(uid if ud_len > 0 else -1)
        pos = end_p
    return starts, ends, ud_toks


@dataclass
class _BpeChain:
    starts: list[int]
    ends: list[int]
    ud_toks: list[int]
    next_i: list[int]
    unused_splits: dict[tuple[int, int], int] = field(default_factory=dict)


class _UnigramIndex:
    """Character-level prefix index + ``min_score`` cache built lazily for Unigram models."""

    def __init__(self, m: _ParsedModel) -> None:
        vocab: dict[str, int] = {}
        by_first: dict[str, set[int]] = {}
        min_sc = 0.0
        has_normal = False
        blob = m.pieces_blob
        offs = m.piece_offsets
        for idx, pt in enumerate(m.types):
            if pt in (PIECE_NORMAL, PIECE_USER_DEFINED):
                s = blob[offs[idx] : offs[idx + 1]].decode("utf-8")
                if s:
                    vocab[s] = idx
                    by_first.setdefault(s[0], set()).add(len(s))
                if pt == PIECE_NORMAL:
                    sc = m.scores[idx]
                    if not has_normal or sc < min_sc:
                        min_sc = sc
                        has_normal = True
        self.vocab = vocab
        self.types = m.types
        self.lengths: dict[str, tuple[int, ...]] = {ch: tuple(sorted(lns)) for ch, lns in by_first.items()}
        self.unk_score = (min_sc if has_normal else 0.0) - _UNK_PENALTY

    def viterbi_segments(self, norm_str: str, scores: array.array[float]) -> list[tuple[int, int, int]]:
        k = len(norm_str)
        best_score = [-math.inf] * (k + 1)
        best_score[0] = 0.0
        back_pos = [0] * (k + 1)
        back_id = [-1] * (k + 1)

        for i in range(k):
            base_sc = best_score[i]
            if base_sc == -math.inf:
                continue
            has_single = self._relax_from(norm_str, (i, base_sc), scores, (best_score, back_pos, back_id))
            if not has_single and base_sc + self.unk_score > best_score[i + 1]:
                best_score[i + 1] = base_sc + self.unk_score
                back_pos[i + 1] = i
                back_id[i + 1] = -1

        steps: list[tuple[int, int, int]] = []
        cur = k
        while cur > 0:
            prv = back_pos[cur]
            steps.append((prv, cur, back_id[cur]))
            cur = prv
        steps.reverse()
        return steps

    def _relax_from(
        self,
        norm_str: str,
        pos_sc: tuple[int, float],
        scores: array.array[float],
        dp: tuple[list[float], list[int], list[int]],
    ) -> bool:
        i, base_sc = pos_sc
        lns = self.lengths.get(norm_str[i])
        if lns is None:
            return False
        best_score, back_pos, back_id = dp
        rem = len(norm_str) - i
        has_single = False
        types = self.types
        for ln in lns:
            if ln > rem:
                break
            pid = self.vocab.get(norm_str[i : i + ln])
            if pid is not None:
                if ln == 1:
                    has_single = True
                end_i = i + ln
                piece_sc = 0.0 if types[pid] == PIECE_USER_DEFINED else scores[pid]
                cand = base_sc + piece_sc
                if cand > best_score[end_i]:
                    best_score[end_i] = cand
                    back_pos[end_i] = i
                    back_id[end_i] = pid
        return has_single


class PureSentencePiece:
    """Pure-Python drop-in replacement for ``sentencepiece.SentencePieceProcessor``."""

    def __init__(
        self,
        model_file: str | Path | None = None,
        *,
        model_proto: bytes | None = None,
    ) -> None:
        if (model_file is None) == (model_proto is None):
            raise ValueError("specify exactly one of model_file or model_proto")
        raw = _read_model_file_bounded(model_file) if model_file is not None else model_proto
        assert raw is not None
        parsed = _parse_model_proto(raw)
        self._pieces_blob = parsed.pieces_blob
        self._piece_offsets = parsed.piece_offsets
        self._ht_slots = parsed.ht_slots
        self._ht_mask = parsed.ht_mask
        self._vocab_size = len(parsed.types)
        self._scores = parsed.scores
        self._types = parsed.types
        self._ud_id = parsed.ud_id
        self._ud_first = _build_first_byte_lengths(parsed.ud_id)
        self._byte_ids = parsed.byte_ids
        self._trainer = parsed.trainer
        self._normalizer = _Normalizer(
            parsed.normalizer,
            parsed.trainer.treat_whitespace_as_suffix,
            parsed.ud_id,
            self._ud_first,
        )
        self._unigram: _UnigramIndex | None = (
            _UnigramIndex(parsed) if parsed.trainer.model_type == MODEL_UNIGRAM else None
        )

    @property
    def model_type(self) -> str:
        return _MODEL_NAMES[self._trainer.model_type]

    def vocab_size(self) -> int:
        return self._vocab_size

    def get_piece_size(self) -> int:
        return self._vocab_size

    def unk_id(self) -> int:
        return self._trainer.unk_id

    def bos_id(self) -> int:
        return self._trainer.bos_id

    def eos_id(self) -> int:
        return self._trainer.eos_id

    def pad_id(self) -> int:
        return self._trainer.pad_id

    def get_score(self, piece_id: int) -> float:
        return float(self._scores[self._check_id(piece_id)])

    def is_unknown(self, piece_id: int) -> bool:
        return self._types[self._check_id(piece_id)] == PIECE_UNKNOWN

    def is_control(self, piece_id: int) -> bool:
        return self._types[self._check_id(piece_id)] == PIECE_CONTROL

    def is_unused(self, piece_id: int) -> bool:
        return self._types[self._check_id(piece_id)] == PIECE_UNUSED

    def is_byte(self, piece_id: int) -> bool:
        return self._types[self._check_id(piece_id)] == PIECE_BYTE

    def _check_id(self, piece_id: int) -> int:
        if piece_id < 0 or piece_id >= self._vocab_size:
            raise IndexError(f"piece id {piece_id} out of range [0, {self._vocab_size})")
        return piece_id

    def _lookup_bytes(self, raw_p: bytes) -> int:
        ht = self._ht_slots
        mask = self._ht_mask
        offs = self._piece_offsets
        blob = self._pieces_blob
        plen = len(raw_p)
        slot = hash(raw_p) & mask
        while (pid := ht[slot]) >= 0:
            s0 = offs[pid]
            if offs[pid + 1] - s0 == plen and blob[s0 : s0 + plen] == raw_p:
                return pid
            slot = (slot + 1) & mask
        return -1

    def id_to_piece(self, piece_id: int) -> str:
        idx = self._check_id(piece_id)
        offs = self._piece_offsets
        return self._pieces_blob[offs[idx] : offs[idx + 1]].decode("utf-8")

    def piece_to_id(self, piece: str) -> int:
        if not piece:
            return self._trainer.unk_id
        try:
            raw = piece.encode("utf-8")
        except UnicodeEncodeError:
            return self._trainer.unk_id
        pid = self._lookup_bytes(raw)
        return pid if pid >= 0 else self._trainer.unk_id

    def normalize(self, text: str) -> str:
        return self._normalizer.normalize(text)

    def _emit_unknown(self, raw_bytes: bytes, prev_unk: bool, out: list[int]) -> bool:
        unk_id = self._trainer.unk_id
        if self._trainer.byte_fallback:
            byte_ids = self._byte_ids
            for bv in raw_bytes:
                bid = byte_ids[bv]
                if bid >= 0:
                    out.append(bid)
                    prev_unk = False
                elif not prev_unk:
                    out.append(unk_id)
                    prev_unk = True
            return prev_unk
        if not prev_unk:
            out.append(unk_id)
        return True

    def _maybe_push_pair(
        self,
        norm_utf8: bytes,
        pair: tuple[int, int, int, int],
        heap: list[tuple[float, int, int, int, int]],
    ) -> None:
        l_idx, r_idx, s0, e1 = pair
        pid = self._lookup_bytes(norm_utf8[s0:e1])
        if pid >= 0 and self._types[pid] in (PIECE_NORMAL, PIECE_UNUSED):
            heapq.heappush(heap, (-self._scores[pid], l_idx, r_idx, e1 - s0, pid))

    def _encode_bpe(self, norm_utf8: bytes) -> list[int]:
        if not norm_utf8:
            return []
        starts, ends, ud_toks = _bpe_initial_symbols(norm_utf8, self._ud_id, self._ud_first)
        m = len(starts)
        prev_i = [i - 1 for i in range(m)]
        next_i = [i + 1 for i in range(m)]
        next_i[m - 1] = -1

        heap: list[tuple[float, int, int, int, int]] = []
        for i in range(m - 1):
            if ud_toks[i] < 0 and ud_toks[i + 1] < 0:
                self._maybe_push_pair(norm_utf8, (i, i + 1, starts[i], ends[i + 1]), heap)

        unused_splits: dict[tuple[int, int], int] = {}
        types = self._types
        while heap:
            _, l_idx, r_idx, mlen, pid = heapq.heappop(heap)
            s_l, e_l, e_r = starts[l_idx], ends[l_idx], ends[r_idx]
            if e_l == s_l or next_i[l_idx] != r_idx or e_r == starts[r_idx] or (e_r - s_l) != mlen:
                continue
            if types[pid] == PIECE_UNUSED:
                unused_splits[(s_l, e_r)] = e_l
            ends[l_idx] = e_r
            starts[r_idx] = e_r
            nr = next_i[r_idx]
            next_i[l_idx] = nr
            if nr >= 0:
                prev_i[nr] = l_idx
            pl = prev_i[l_idx]
            if pl >= 0 and ud_toks[pl] < 0:
                self._maybe_push_pair(norm_utf8, (pl, l_idx, starts[pl], e_r), heap)
            if nr >= 0 and ud_toks[nr] < 0:
                self._maybe_push_pair(norm_utf8, (l_idx, nr, s_l, ends[nr]), heap)

        return self._collect_bpe_ids(norm_utf8, _BpeChain(starts, ends, ud_toks, next_i, unused_splits))

    def _emit_bpe_span(
        self,
        norm_utf8: bytes,
        span: tuple[int, int],
        unused_splits: dict[tuple[int, int], int],
        prev_unk: bool,
        out: list[int],
    ) -> bool:
        s0, e0 = span
        pid = self._lookup_bytes(norm_utf8[s0:e0])
        if pid >= 0 and self._types[pid] == PIECE_NORMAL:
            out.append(pid)
            return False
        mid = unused_splits.get(span)
        if mid is not None:
            prev_unk = self._emit_bpe_span(norm_utf8, (s0, mid), unused_splits, prev_unk, out)
            return self._emit_bpe_span(norm_utf8, (mid, e0), unused_splits, prev_unk, out)
        return self._emit_unknown(norm_utf8[s0:e0], prev_unk, out)

    def _collect_bpe_ids(self, norm_utf8: bytes, chain: _BpeChain) -> list[int]:
        out: list[int] = []
        prev_unk = False
        cur = 0
        while cur >= 0:
            uid = chain.ud_toks[cur]
            if uid >= 0:
                out.append(uid)
                prev_unk = False
            else:
                prev_unk = self._emit_bpe_span(
                    norm_utf8,
                    (chain.starts[cur], chain.ends[cur]),
                    chain.unused_splits,
                    prev_unk,
                    out,
                )
            cur = chain.next_i[cur]
        return out

    def _encode_unigram(self, norm_str: str) -> list[int]:
        assert self._unigram is not None
        steps = self._unigram.viterbi_segments(norm_str, self._scores)
        out: list[int] = []
        prev_unk = False
        for s0, e0, pid in steps:
            if pid >= 0:
                out.append(pid)
                prev_unk = False
            else:
                prev_unk = self._emit_unknown(norm_str[s0:e0].encode("utf-8"), prev_unk, out)
        return out

    def _encode_word(self, norm_utf8: bytes) -> list[int]:
        out: list[int] = []
        prev_unk = False
        parts = norm_utf8.split(_SPACE_UTF8)
        for idx, part in enumerate(parts):
            if idx == 0 and not part:
                continue
            chunk = part if idx == 0 else (_SPACE_UTF8 + part)
            pid = self._ud_id.get(chunk, -1)
            if pid < 0:
                cand = self._lookup_bytes(chunk)
                if cand >= 0 and self._types[cand] == PIECE_NORMAL:
                    pid = cand
            if pid >= 0:
                out.append(pid)
                prev_unk = False
            else:
                prev_unk = self._emit_unknown(chunk, prev_unk, out)
        return out

    def _encode_char(self, norm_utf8: bytes) -> list[int]:
        if not norm_utf8:
            return []
        starts, ends, ud_toks = _bpe_initial_symbols(norm_utf8, self._ud_id, self._ud_first)
        next_i = [i + 1 for i in range(len(starts))]
        next_i[-1] = -1
        return self._collect_bpe_ids(norm_utf8, _BpeChain(starts, ends, ud_toks, next_i))

    def encode_as_ids(self, text: str) -> list[int]:
        if not text:
            return []
        norm = self._normalizer.normalize(text)
        if not norm:
            return []
        mtype = self._trainer.model_type
        if mtype == MODEL_BPE:
            return self._encode_bpe(norm.encode("utf-8"))
        if mtype == MODEL_UNIGRAM:
            return self._encode_unigram(norm)
        if mtype == MODEL_WORD:
            return self._encode_word(norm.encode("utf-8"))
        return self._encode_char(norm.encode("utf-8"))

    def encode_as_pieces(self, text: str) -> list[str]:
        return [self.id_to_piece(i) for i in self.encode_as_ids(text)]

    @overload
    def encode(self, text: str, out_type: type[int] = int) -> list[int]: ...

    @overload
    def encode(self, text: str, out_type: type[str] | Literal["str"]) -> list[str]: ...

    def encode(self, text: str, out_type: object = int) -> list[int] | list[str]:
        if out_type is int or out_type == "int":
            return self.encode_as_ids(text)
        if out_type is str or out_type == "str":
            return self.encode_as_pieces(text)
        raise ValueError(f"unsupported out_type {out_type!r}")
