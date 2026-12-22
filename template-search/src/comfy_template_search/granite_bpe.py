"""Pure-Python stdlib Byte-Level BPE tokenizer for Granite-R2 (``GRNBPE01``)."""

from __future__ import annotations

import struct
import unicodedata
from collections.abc import Callable, Sequence
from functools import lru_cache
from pathlib import Path

GRNBPE_MAGIC = b"GRNBPE01"

_F_L = 1
_F_N = 2
_F_M = 4
_F_U = 8
_F_LOW = 16
_F_WS = 32
_F_W = 64

_NON_RUST_WS = frozenset(("\x1c", "\x1d", "\x1e", "\x1f"))


def _classify_slow(ch: str) -> int:
    cat = unicodedata.category(ch)
    c0 = cat[0]
    flags = 0
    if c0 == "L":
        flags |= _F_L | _F_W
        if cat in ("Lu", "Lt"):
            flags |= _F_U
        elif cat == "Ll":
            flags |= _F_LOW
        else:
            flags |= _F_U | _F_LOW
    elif c0 == "N":
        flags |= _F_N | (_F_W if cat == "Nd" else 0)
    elif c0 == "M":
        flags |= _F_M | _F_U | _F_LOW | _F_W
    elif cat == "Pc":
        flags |= _F_W
    if ch.isspace() and ch not in _NON_RUST_WS:
        flags |= _F_WS
    return flags


_ASCII_FLAGS: tuple[int, ...] = tuple(_classify_slow(chr(i)) for i in range(128))
_UNICODE_CACHE: dict[str, int] = {}


def _char_flags(ch: str) -> int:
    o = ord(ch)
    if o < 128:
        return _ASCII_FLAGS[o]
    f = _UNICODE_CACHE.get(ch)
    if f is None:
        f = _classify_slow(ch)
        _UNICODE_CACHE[ch] = f
    return f


def _match_contraction(text: str, pos: int, n: int) -> int:
    if pos + 1 >= n or text[pos] != "'":
        return pos
    c1 = text[pos + 1]
    if c1 in "sStTmMdD":
        return pos + 2
    if pos + 2 < n:
        c2 = text[pos + 2]
        if (c1 in "rRvV" and c2 in "eE") or (c1 in "lL" and c2 in "lL"):
            return pos + 3
    return pos


def _match_word_branch1(text: str, start: int, n: int) -> int:
    if start >= n:
        return -1
    j = start
    while j < n and (_char_flags(text[j]) & _F_U):
        j += 1
    if j < n and (_char_flags(text[j]) & _F_LOW):
        end = j + 1
        while end < n and (_char_flags(text[end]) & _F_LOW):
            end += 1
        return _match_contraction(text, end, n)
    k = j - 1
    while k >= start:
        if _char_flags(text[k]) & _F_LOW:
            return _match_contraction(text, k + 1, n)
        k -= 1
    return -1


def _match_word_branch2(text: str, start: int, n: int) -> int:
    if start >= n or not (_char_flags(text[start]) & _F_U):
        return -1
    j = start + 1
    while j < n and (_char_flags(text[j]) & _F_U):
        j += 1
    while j < n and (_char_flags(text[j]) & _F_LOW):
        j += 1
    return _match_contraction(text, j, n)


def _scan_word(text: str, pos: int, n: int, can_prefix: bool) -> int:
    for matcher in (_match_word_branch1, _match_word_branch2):
        end = matcher(text, pos + 1, n) if can_prefix else -1
        if end < 0:
            end = matcher(text, pos, n)
        if end > pos:
            return end
    return -1


def _scan_ws(text: str, pos: int, n: int, ch: str) -> int:
    ws_end = pos + 1
    last_nl = pos if ch in "\r\n" else -1
    while ws_end < n and (_char_flags(text[ws_end]) & _F_WS):
        if text[ws_end] in "\r\n":
            last_nl = ws_end
        ws_end += 1
    if last_nl >= pos:
        return last_nl + 1
    if ws_end < n and ws_end - pos > 1:
        return ws_end - 1
    return ws_end


def _scan_non_word(text: str, pos: int, n: int, ch: str, fl: int) -> int:
    if fl & _F_N:
        end = pos + 1
        lim = min(pos + 3, n)
        while end < lim and (_char_flags(text[end]) & _F_N):
            end += 1
        return end
    b4_start = pos + 1 if ch == " " else pos
    if b4_start < n and not (_char_flags(text[b4_start]) & (_F_WS | _F_L | _F_N)):
        end = b4_start + 1
        while end < n and not (_char_flags(text[end]) & (_F_WS | _F_L | _F_N)):
            end += 1
        while end < n and text[end] in "\r\n/":
            end += 1
        return end
    if fl & _F_WS:
        return _scan_ws(text, pos, n, ch)
    return pos + 1


def pre_tokenize_o200k(text: str) -> list[str]:
    """Exact pure-Python stdlib implementation of the Granite/o200k_base pre-tokenizer."""
    out: list[str] = []
    n = len(text)
    pos = 0
    while pos < n:
        ch = text[pos]
        fl = _char_flags(ch)
        can_prefix = ch not in "\r\n" and not (fl & (_F_L | _F_N))
        end = _scan_word(text, pos, n, can_prefix)
        if end < 0:
            end = _scan_non_word(text, pos, n, ch, fl)
        out.append(text[pos:end])
        pos = end
    return out


def _best_bpe_pair(parts: list[bytes], ids: list[int], vocab: dict[bytes, int]) -> tuple[int, int]:
    best_ab = 0x7FFFFFFF
    best_a = 0x7FFFFFFF
    best_idx = -1
    for i in range(len(parts) - 1):
        mab = vocab.get(parts[i] + parts[i + 1])
        if mab is not None and (mab < best_ab or (mab == best_ab and ids[i] < best_a)):
            best_ab = mab
            best_a = ids[i]
            best_idx = i
    return best_idx, best_ab


def _merge_all_pair(
    parts: list[bytes],
    ids: list[int],
    wa: bytes,
    wb: bytes,
    merged_id: int,
) -> tuple[list[bytes], list[int]]:
    wab = wa + wb
    new_parts: list[bytes] = []
    new_ids: list[int] = []
    i = 0
    n = len(parts)
    while i < n:
        if i < n - 1 and parts[i] == wa and parts[i + 1] == wb:
            new_parts.append(wab)
            new_ids.append(merged_id)
            i += 2
        else:
            new_parts.append(parts[i])
            new_ids.append(ids[i])
            i += 1
    return new_parts, new_ids


def _match_added_at(
    text: str,
    pos: int,
    n: int,
    cands: list[tuple[str, int, bool]],
) -> tuple[int, int]:
    for content, aid, single_word in cands:
        if not text.startswith(content, pos):
            continue
        clen = len(content)
        if single_word:
            if pos > 0 and (_char_flags(text[pos - 1]) & _F_W):
                continue
            end_p = pos + clen
            if end_p < n and (_char_flags(text[end_p]) & _F_W):
                continue
        return aid, clen
    return -1, 0


class GraniteBPETokenizer:
    """Pure-Python stdlib Granite-R2 Byte-Level BPE tokenizer loaded from ``GRNBPE01``."""

    __slots__ = (
        "_added_by_first",
        "_added_triggers",
        "_bpe_cache",
        "added_tokens",
        "bos_id",
        "eos_id",
        "id_to_bytes",
        "max_length",
        "pad_id",
        "vocab",
        "vocab_size",
    )

    def __init__(self, bin_path: str | Path) -> None:
        path = Path(bin_path)
        data = path.read_bytes()
        if len(data) < 32 or data[:8] != GRNBPE_MAGIC:
            raise ValueError(f"Bad GRNBPE01 magic in {path}: {data[:8]!r}")
        vocab_size, n_added, bos_id, eos_id, pad_id, max_length = struct.unpack_from("<6I", data, 8)
        self.vocab_size: int = vocab_size
        self.bos_id: int = bos_id
        self.eos_id: int = eos_id
        self.pad_id: int = pad_id
        self.max_length: int = max_length

        off = 32
        if off + vocab_size > len(data):
            raise ValueError(f"{path}: truncated GRNBPE01 length table")
        lengths = memoryview(data)[off : off + vocab_size]
        off += vocab_size

        vocab: dict[bytes, int] = {}
        for tid in range(vocab_size):
            ln = lengths[tid] + 1
            if off + ln > len(data):
                raise ValueError(f"{path}: truncated GRNBPE01 vocab at token {tid}")
            vocab[data[off : off + ln]] = tid
            off += ln
        self.vocab: dict[bytes, int] = vocab
        self.id_to_bytes: list[bytes] | None = None

        added: list[tuple[str, int, bool, bool]] = []
        for _ in range(n_added):
            if off + 7 > len(data):
                raise ValueError(f"{path}: truncated GRNBPE01 added token header")
            aid, flags, clen = struct.unpack_from("<IBH", data, off)
            off += 7
            if off + clen > len(data):
                raise ValueError(f"{path}: truncated GRNBPE01 added token bytes")
            content = data[off : off + clen].decode("utf-8")
            off += clen
            added.append((content, aid, bool(flags & 1), bool(flags & 2)))
        added.sort(key=lambda x: (-len(x[0]), x[1]))
        self.added_tokens: list[tuple[str, int, bool, bool]] = added
        by_first: dict[str, list[tuple[str, int, bool]]] = {}
        for content, aid, sw, _ in added:
            if content:
                by_first.setdefault(content[0], []).append((content, aid, sw))
        self._added_by_first: dict[str, list[tuple[str, int, bool]]] = by_first
        self._added_triggers: tuple[str, ...] = tuple(sorted({c[:2] for c, _, _, _ in added if c}))
        self._bpe_cache: Callable[[bytes], tuple[int, ...]] = lru_cache(maxsize=65536)(self._bpe_bytes_uncached)

    def _bpe_bytes_uncached(self, piece: bytes) -> tuple[int, ...]:
        vocab = self.vocab
        direct = vocab.get(piece)
        if direct is not None:
            return (direct,)
        parts: list[bytes] = []
        ids: list[int] = []
        for b in piece:
            sb = bytes((b,))
            tid = vocab.get(sb)
            if tid is not None:
                parts.append(sb)
                ids.append(tid)
        while len(parts) > 1:
            best_idx, best_ab = _best_bpe_pair(parts, ids, vocab)
            if best_idx < 0:
                break
            parts, ids = _merge_all_pair(parts, ids, parts[best_idx], parts[best_idx + 1], best_ab)
        return tuple(ids)

    def _split_added(self, text: str) -> list[str | int]:
        if not any(trig in text for trig in self._added_triggers):
            return [text]
        out: list[str | int] = []
        n = len(text)
        seg_start = 0
        pos = 0
        by_first = self._added_by_first
        while pos < n:
            cands = by_first.get(text[pos])
            matched_id, matched_len = _match_added_at(text, pos, n, cands) if cands is not None else (-1, 0)
            if matched_id >= 0:
                if pos > seg_start:
                    out.append(text[seg_start:pos])
                out.append(matched_id)
                pos += matched_len
                seg_start = pos
            else:
                pos += 1
        if seg_start < n:
            out.append(text[seg_start:n])
        return out

    def encode(
        self,
        text: str,
        *,
        add_special_tokens: bool = True,
        max_length: int | None = None,
        truncation: bool = True,
    ) -> list[int]:
        """Encode ``text`` to exact Granite-R2 token IDs."""
        ids: list[int] = []
        if text:
            bpe = self._bpe_cache
            for seg in self._split_added(text):
                if isinstance(seg, int):
                    ids.append(seg)
                else:
                    for piece in pre_tokenize_o200k(seg):
                        ids.extend(bpe(piece.encode("utf-8")))
        if truncation:
            lim = self.max_length if max_length is None else max_length
            body_lim = max(0, lim - 2) if add_special_tokens else max(0, lim)
            if len(ids) > body_lim:
                ids = ids[:body_lim]
        if add_special_tokens:
            return [self.bos_id, *ids, self.eos_id]
        return ids

    def decode(self, ids: Sequence[int], *, skip_special_tokens: bool = False) -> str:
        """Decode token IDs back to UTF-8 text."""
        if self.id_to_bytes is None:
            inv = [b""] * self.vocab_size
            for tok_b, tid in self.vocab.items():
                inv[tid] = tok_b
            self.id_to_bytes = inv
        id_to_bytes = self.id_to_bytes
        added_map = {aid: (c, sp) for c, aid, _, sp in self.added_tokens}
        buf = bytearray()
        parts: list[str] = []

        def flush() -> None:
            if buf:
                parts.append(buf.decode("utf-8", errors="replace"))
                buf.clear()

        for tid in ids:
            if 0 <= tid < self.vocab_size:
                buf += id_to_bytes[tid]
            elif tid in added_map:
                content, is_sp = added_map[tid]
                if not (skip_special_tokens and is_sp):
                    flush()
                    parts.append(content)
        flush()
        return "".join(parts)


class BpeSpAdapter:
    """SentencePiece-compatible ``.sp`` adapter exposing Granite BPE vocab to ``lexical.py``."""

    def __init__(self, tok: GraniteBPETokenizer) -> None:
        self._tok = tok
        inv = [""] * tok.vocab_size
        for raw_b, tid in tok.vocab.items():
            try:
                s = raw_b.decode("utf-8")
            except UnicodeDecodeError:
                continue
            if s.startswith(" "):
                s = "\u2581" + s[1:]
            inv[tid] = s
        self._pieces: list[str] = inv

    def vocab_size(self) -> int:
        return len(self._pieces)

    def get_piece_size(self) -> int:
        return len(self._pieces)

    def id_to_piece(self, i: int) -> str:
        return self._pieces[i]

    def encode(self, text: str) -> list[int]:
        return self._tok.encode(text, add_special_tokens=False, truncation=False)
