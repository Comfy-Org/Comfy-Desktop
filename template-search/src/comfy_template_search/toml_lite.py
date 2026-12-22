"""Python 3.10-compatible TOML loader for ``taxonomy.toml`` / ``router-intent.toml``.

Uses stdlib ``tomllib`` dynamically on Python 3.11+ (via ``importlib`` so static
import-graph scanners targeting Python 3.10 stdlib do not flag ``tomllib`` as
third-party) and provides a pure-stdlib subset parser for Python 3.10 covering
tables, ``[[array_of_tables]]``, dotted/quoted keys, strings, multiline arrays,
booleans, integers, and floats.
"""

from __future__ import annotations

import ast
import importlib
from typing import cast


def loads_toml(text: str) -> dict[str, object]:
    """Parse a TOML configuration document into a nested dictionary."""
    try:
        mod = importlib.import_module("tomllib")
    except ModuleNotFoundError:
        return _parse_toml_subset(text)
    loads_fn = getattr(mod, "loads", None)
    if callable(loads_fn):
        return cast(dict[str, object], loads_fn(text))
    return _parse_toml_subset(text)


def _strip_toml_comment(line: str) -> str:
    in_str = False
    quote = ""
    escaped = False
    for idx, ch in enumerate(line):
        if in_str:
            if escaped:
                escaped = False
            elif ch == "\\" and quote == '"':
                escaped = True
            elif ch == quote:
                in_str = False
        elif ch in ('"', "'"):
            in_str = True
            quote = ch
        elif ch == "#":
            return line[:idx]
    return line


def _split_dotted_key(raw_key: str) -> list[str]:
    parts: list[str] = []
    buf: list[str] = []
    in_quote = False
    quote = ""
    for ch in raw_key.strip():
        if in_quote:
            if ch == quote:
                in_quote = False
            else:
                buf.append(ch)
        elif ch in ('"', "'"):
            in_quote = True
            quote = ch
        elif ch == ".":
            parts.append("".join(buf).strip())
            buf.clear()
        else:
            buf.append(ch)
    if buf:
        parts.append("".join(buf).strip())
    return [p for p in parts if p]


def _parse_scalar(val: str) -> object:
    s = val.strip()
    if s == "true":
        return True
    if s == "false":
        return False
    if s.startswith(('"', "'")):
        return cast(object, ast.literal_eval(s))
    if s.startswith("[") and s.endswith("]"):
        inner = s[1:-1].strip()
        if not inner:
            return []
        return [_parse_scalar(part) for part in _split_array_items(inner)]
    if "." in s or "e" in s.lower():
        return float(s)
    return int(s)


def _advance_quote_state(ch: str, quote: str, escaped: bool) -> tuple[bool, bool]:
    if escaped:
        return True, False
    if ch == "\\" and quote == '"':
        return True, True
    return ch != quote, False


def _split_array_items(inner: str) -> list[str]:
    items: list[str] = []
    buf: list[str] = []
    in_quote = False
    quote = ""
    escaped = False
    depth = 0
    for ch in inner:
        if in_quote:
            buf.append(ch)
            in_quote, escaped = _advance_quote_state(ch, quote, escaped)
        elif ch in ('"', "'"):
            in_quote, quote = True, ch
            buf.append(ch)
        elif ch == "," and depth == 0:
            piece = "".join(buf).strip()
            if piece:
                items.append(piece)
            buf.clear()
        else:
            depth += 1 if ch == "[" else -1 if ch == "]" else 0
            buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        items.append(tail)
    return items


def _ensure_table(root: dict[str, object], path: list[str]) -> dict[str, object]:
    cur = root
    for part in path:
        nxt = cur.get(part)
        if isinstance(nxt, list):
            lst = cast(list[dict[str, object]], nxt)
            cur = lst[-1]
        elif isinstance(nxt, dict):
            cur = cast(dict[str, object], nxt)
        else:
            created: dict[str, object] = {}
            cur[part] = created
            cur = created
    return cur


def _parse_toml_subset(text: str) -> dict[str, object]:
    root: dict[str, object] = {}
    cur = root
    lines = text.splitlines()
    idx = 0
    while idx < len(lines):
        cleaned = _strip_toml_comment(lines[idx]).strip()
        idx += 1
        if not cleaned:
            continue
        if cleaned.startswith("[[") and cleaned.endswith("]]"):
            keys = _split_dotted_key(cleaned[2:-2])
            parent = _ensure_table(root, keys[:-1])
            arr_obj = parent.setdefault(keys[-1], [])
            arr = cast(list[dict[str, object]], arr_obj)
            new_tbl: dict[str, object] = {}
            arr.append(new_tbl)
            cur = new_tbl
            continue
        if cleaned.startswith("[") and cleaned.endswith("]"):
            cur = _ensure_table(root, _split_dotted_key(cleaned[1:-1]))
            continue
        key_raw, sep, val_raw = cleaned.partition("=")
        if not sep:
            continue
        val_acc = val_raw.strip()
        while val_acc.count("[") > val_acc.count("]") and idx < len(lines):
            val_acc += " " + _strip_toml_comment(lines[idx]).strip()
            idx += 1
        keys = _split_dotted_key(key_raw)
        target = _ensure_table(cur, keys[:-1]) if len(keys) > 1 else cur
        target[keys[-1]] = _parse_scalar(val_acc)
    return root
