"""Pure-Python staging and SHA-256 ``manifest.json`` generator/verifier for ``comfy-search-weights``.

Stages:
- ``weights.bin`` (``STEW2PK1`` / ``ste_w2_bal16k_vq10b/1``)
- ``tokenizer.model`` (SentencePiece ``ModelProto``, BPE ``model_type=2`` or Unigram ``model_type=1``)
- ``GEMMA_TERMS_OF_USE.txt`` (Gemma Terms of Use §3.1/§3.2 pass-through)
- ``NOTICE`` (mandatory §3.1 attribution + ``LicenseRef-Gemma-Terms-of-Use``)
- ``manifest.json`` (SHA-256 + byte lengths + optional R2 ``url`` & China-reachable ``mirror_url``)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import secrets
import shutil
import sys
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol, cast

MANIFEST_FORMAT = "comfy-search-weights/1"
ENCODER_FORMAT = "ste_w2_bal16k_vq10b/1"
STE_MAGIC = b"STEW2PK1"
LICENSE_ID = "LicenseRef-Gemma-Terms-of-Use"
GEMMA_TERMS_URL = "https://ai.google.dev/gemma/terms"
PROHIBITED_USE_URL = "https://ai.google.dev/gemma/prohibited_use_policy"
MANDATORY_NOTICE_PHRASE = (
    "Gemma is provided under and subject to the Gemma Terms of Use found at ai.google.dev/gemma/terms"
)

REQUIRED_BUNDLE_FILES: tuple[str, ...] = (
    "weights.bin",
    "tokenizer.model",
    "GEMMA_TERMS_OF_USE.txt",
    "NOTICE",
)

_DTYPE_BYTES: dict[str, int] = {
    "U8": 1,
    "I8": 1,
    "F16": 2,
    "U32": 4,
    "F32": 4,
}


class WeightsStagingError(ValueError):
    """Raised when an encoder weights artifact, tokenizer, notice, or manifest fails validation."""


@dataclass(frozen=True)
class StagedFileRecord:
    path: str
    sha256: str
    bytes: int
    url: str | None = None
    mirror_url: str | None = None

    def to_dict(self) -> dict[str, object]:
        out: dict[str, object] = {
            "path": self.path,
            "sha256": self.sha256,
            "bytes": self.bytes,
        }
        if self.url is not None:
            out["url"] = self.url
        if self.mirror_url is not None:
            out["mirror_url"] = self.mirror_url
        return out


def _package_root() -> Path:
    return Path(__file__).resolve().parent


def default_terms_path() -> Path:
    return _package_root() / "GEMMA_TERMS_OF_USE.txt"


def default_notice_path() -> Path:
    return _package_root() / "NOTICE"


def sha256_of_file(path: Path) -> tuple[str, int]:
    """Stream-compute ``(sha256_hex, total_bytes)`` for ``path``."""
    h = hashlib.sha256()
    total = 0
    with path.open("rb") as fh:
        while chunk := fh.read(1024 * 1024):
            h.update(chunk)
            total += len(chunk)
    return h.hexdigest(), total


def inspect_ste_weights(weights_path: Path) -> int:
    """Validate a ``STEW2PK1`` binary header and tensor table; return ``vocab_size``."""
    if not weights_path.is_file():
        raise WeightsStagingError(f"missing STEW2PK1 weights file: {weights_path}")
    file_size = weights_path.stat().st_size
    if file_size < 24:
        raise WeightsStagingError(f"{weights_path}: truncated STEW2PK1 binary ({file_size} bytes)")
    with weights_path.open("rb") as fh:
        magic = fh.read(8)
        if magic != STE_MAGIC:
            raise WeightsStagingError(f"{weights_path}: bad magic {magic!r}, expected {STE_MAGIC!r}")
        hlen = int.from_bytes(fh.read(8), "little")
        if hlen <= 0 or hlen > 64 * 1024 * 1024 or 16 + hlen > file_size:
            raise WeightsStagingError(f"{weights_path}: invalid header size {hlen}")
        try:
            parsed = cast(object, json.loads(fh.read(hlen).decode("utf-8")))
        except (UnicodeDecodeError, json.JSONDecodeError) as e:
            raise WeightsStagingError(f"{weights_path}: invalid JSON header: {e}") from e
    if not isinstance(parsed, dict):
        raise WeightsStagingError(f"{weights_path}: header must be a JSON object")
    hdr = cast(dict[str, object], parsed)
    if hdr.get("format") != ENCODER_FORMAT:
        raise WeightsStagingError(
            f"{weights_path}: unsupported format {hdr.get('format')!r}, expected {ENCODER_FORMAT!r}"
        )
    embed_obj = hdr.get("embed")
    if not isinstance(embed_obj, dict):
        raise WeightsStagingError(f"{weights_path}: missing 'embed' metadata")
    vocab_size = int(cast(int, cast(dict[str, object], embed_obj).get("vocab_size", 0)))
    if vocab_size <= 0:
        raise WeightsStagingError(f"{weights_path}: invalid vocab_size {vocab_size}")
    _validate_tensor_offsets(weights_path, hdr.get("tensors"), 16 + hlen, file_size)
    return vocab_size


def _validate_tensor_offsets(
    weights_path: Path,
    tensors_obj: object,
    data_start: int,
    file_size: int,
) -> None:
    if not isinstance(tensors_obj, dict) or not tensors_obj:
        raise WeightsStagingError(f"{weights_path}: missing or empty 'tensors' table")
    for name, spec_obj in cast(dict[str, object], tensors_obj).items():
        if not isinstance(spec_obj, dict):
            raise WeightsStagingError(f"{weights_path}: tensor {name!r} spec is not an object")
        spec = cast(dict[str, object], spec_obj)
        itemsize = _DTYPE_BYTES.get(str(spec.get("dtype")))
        shp = spec.get("shape")
        offs = spec.get("offsets")
        if (
            itemsize is None
            or not isinstance(shp, list)
            or not isinstance(offs, list)
            or len(cast(list[object], offs)) != 2
        ):
            raise WeightsStagingError(f"{weights_path}: invalid dtype/shape/offsets on {name!r}")
        dims = [int(cast(int, d)) for d in cast(list[object], shp)]
        b0 = int(cast(int, cast(list[object], offs)[0]))
        b1 = int(cast(int, cast(list[object], offs)[1]))
        if b0 < 0 or b1 < b0 or data_start + b1 > file_size or (b1 - b0) != itemsize * math.prod(dims):
            raise WeightsStagingError(f"{weights_path}: out-of-bounds offsets on {name!r}")


def _read_varint(buf: bytes, pos: int, limit: int) -> tuple[int, int]:
    val = 0
    shift = 0
    while pos < limit:
        b = buf[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if (b & 0x80) == 0:
            return val, pos
        shift += 7
        if shift > 63:
            raise WeightsStagingError("protobuf varint overflow in tokenizer.model")
    raise WeightsStagingError("truncated protobuf varint in tokenizer.model")


def _skip_proto_value(buf: bytes, pos: int, limit: int, wire_type: int) -> int:
    if wire_type == 0:
        _, pos = _read_varint(buf, pos, limit)
        return pos
    if wire_type == 1:
        if pos + 8 > limit:
            raise WeightsStagingError("truncated fixed64 in tokenizer.model")
        return pos + 8
    if wire_type == 2:
        length, pos = _read_varint(buf, pos, limit)
        if pos + length > limit:
            raise WeightsStagingError("truncated length-delimited field in tokenizer.model")
        return pos + length
    if wire_type == 5:
        if pos + 4 > limit:
            raise WeightsStagingError("truncated fixed32 in tokenizer.model")
        return pos + 4
    raise WeightsStagingError(f"unsupported protobuf wire_type {wire_type} in tokenizer.model")


def _read_trainer_model_type(raw: bytes, start: int, end_sub: int) -> int:
    model_type = 1
    sub_p = start
    while sub_p < end_sub:
        stag, sub_p = _read_varint(raw, sub_p, end_sub)
        if (stag >> 3) == 3 and (stag & 0x07) == 0:
            model_type, sub_p = _read_varint(raw, sub_p, end_sub)
        else:
            sub_p = _skip_proto_value(raw, sub_p, end_sub, stag & 0x07)
    return model_type


def inspect_sentencepiece_model(tokenizer_path: Path, max_vocab_size: int) -> tuple[int, int]:
    """Validate SentencePiece ``ModelProto`` wire structure; return ``(piece_count, model_type)``."""
    if not tokenizer_path.is_file():
        raise WeightsStagingError(f"missing tokenizer.model: {tokenizer_path}")
    raw = tokenizer_path.read_bytes()
    if not raw or len(raw) > (1 << 26):
        raise WeightsStagingError(f"{tokenizer_path}: invalid byte size {len(raw)}")
    pos = 0
    limit = len(raw)
    pieces = 0
    model_type = 1
    while pos < limit:
        tag, pos = _read_varint(raw, pos, limit)
        field_num, wire_type = tag >> 3, tag & 0x07
        if field_num == 1 and wire_type == 2:
            length, pos = _read_varint(raw, pos, limit)
            if pos + length > limit:
                raise WeightsStagingError(f"{tokenizer_path}: truncated SentencePiece entry")
            pieces += 1
            pos += length
        elif field_num == 2 and wire_type == 2:
            length, pos = _read_varint(raw, pos, limit)
            if pos + length > limit:
                raise WeightsStagingError(f"{tokenizer_path}: truncated TrainerSpec")
            model_type = _read_trainer_model_type(raw, pos, pos + length)
            pos += length
        else:
            pos = _skip_proto_value(raw, pos, limit, wire_type)
    if pieces <= 0 or pieces > max_vocab_size:
        raise WeightsStagingError(f"{tokenizer_path}: piece count {pieces} out of range (1..{max_vocab_size})")
    if model_type not in (1, 2, 3, 4):
        raise WeightsStagingError(f"{tokenizer_path}: unknown SentencePiece model_type {model_type}")
    return pieces, model_type


def validate_legal_notices(terms_path: Path, notice_path: Path) -> None:
    """Verify mandatory Gemma Terms §3.1/§3.2 notices are present and non-empty."""
    if not terms_path.is_file():
        raise WeightsStagingError(f"missing GEMMA_TERMS_OF_USE.txt: {terms_path}")
    if not notice_path.is_file():
        raise WeightsStagingError(f"missing NOTICE: {notice_path}")
    terms_txt = terms_path.read_text(encoding="utf-8")
    notice_txt = notice_path.read_text(encoding="utf-8")
    if "Gemma Terms of Use" not in terms_txt or "Section 3" not in terms_txt:
        raise WeightsStagingError(f"{terms_path}: missing Gemma Terms of Use Section 3 text")
    if MANDATORY_NOTICE_PHRASE not in notice_txt:
        raise WeightsStagingError(f"{notice_path}: missing mandatory Gemma §3.1 attribution phrase")
    if LICENSE_ID not in notice_txt:
        raise WeightsStagingError(f"{notice_path}: missing {LICENSE_ID} SPDX identifier")


def _validate_cdn_url(url: str | None, *, is_mirror: bool, file_name: str) -> str | None:
    if url is None:
        return None
    cleaned = url.strip()
    if not cleaned:
        return None
    if not cleaned.startswith("https://"):
        raise WeightsStagingError(f"{file_name}: URL {cleaned!r} must use https://")
    if is_mirror and "storage.googleapis.com" in cleaned.lower():
        raise WeightsStagingError(
            f"{file_name}: mirror_url {cleaned!r} must be China-reachable (storage.googleapis.com is GFW-blocked)"
        )
    return cleaned


def _atomic_copy(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists() and dst.resolve() == src.resolve():
        dst.chmod(0o644)
        return
    tmp = dst.with_name(f".{dst.name}.{os.getpid()}-{secrets.token_hex(4)}.tmp")
    try:
        shutil.copyfile(src, tmp)
        tmp.chmod(0o644)
        tmp.replace(dst)
    finally:
        tmp.unlink(missing_ok=True)


def stage_weights_bundle(  # noqa: PLR0913
    *,
    weights_src: Path,
    tokenizer_src: Path,
    out_dir: Path,
    version: str = "1.0.0",
    terms_src: Path | None = None,
    notice_src: Path | None = None,
    base_url: str | None = None,
    mirror_base_url: str | None = None,
    l0_legal_cleared: bool = False,
) -> dict[str, object]:
    """Validate and atomically stage all 4 encoder files + deterministic ``manifest.json`` in ``out_dir``."""
    eff_terms = terms_src if terms_src is not None else default_terms_path()
    eff_notice = notice_src if notice_src is not None else default_notice_path()

    vocab_size = inspect_ste_weights(weights_src)
    inspect_sentencepiece_model(tokenizer_src, max_vocab_size=vocab_size)
    validate_legal_notices(eff_terms, eff_notice)

    sources: tuple[tuple[str, Path], ...] = (
        ("weights.bin", weights_src),
        ("tokenizer.model", tokenizer_src),
        ("GEMMA_TERMS_OF_USE.txt", eff_terms),
        ("NOTICE", eff_notice),
    )

    out_dir.mkdir(parents=True, exist_ok=True)
    records: list[StagedFileRecord] = []
    b_url = base_url.rstrip("/") if base_url else None
    m_url = mirror_base_url.rstrip("/") if mirror_base_url else None

    for rel_name, src_path in sources:
        dst_path = out_dir / rel_name
        _atomic_copy(src_path, dst_path)
        sha, nbytes = sha256_of_file(dst_path)
        f_url = _validate_cdn_url(f"{b_url}/{rel_name}" if b_url else None, is_mirror=False, file_name=rel_name)
        f_mirror = _validate_cdn_url(f"{m_url}/{rel_name}" if m_url else None, is_mirror=True, file_name=rel_name)
        records.append(StagedFileRecord(path=rel_name, sha256=sha, bytes=nbytes, url=f_url, mirror_url=f_mirror))

    manifest: dict[str, object] = {
        "format": MANIFEST_FORMAT,
        "version": version,
        "license": LICENSE_ID,
        "encoder_format": ENCODER_FORMAT,
        "gemma_terms_url": GEMMA_TERMS_URL,
        "prohibited_use_policy_url": PROHIBITED_USE_URL,
        "pypi_upload_gate": "cleared" if l0_legal_cleared else "hold-pending-l0",
        "files": [r.to_dict() for r in records],
    }

    manifest_path = out_dir / "manifest.json"
    tmp_m = manifest_path.with_name(f".manifest.json.{os.getpid()}-{secrets.token_hex(4)}.tmp")
    try:
        tmp_m.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        tmp_m.chmod(0o644)
        tmp_m.replace(manifest_path)
    finally:
        tmp_m.unlink(missing_ok=True)
    return manifest


def _index_manifest_files(manifest_path: Path, files_obj: object) -> dict[str, Mapping[str, object]]:
    if not isinstance(files_obj, list):
        raise WeightsStagingError(f"{manifest_path}: 'files' must be a list")
    by_name: dict[str, Mapping[str, object]] = {}
    for entry_obj in cast(list[object], files_obj):
        if not isinstance(entry_obj, dict):
            raise WeightsStagingError(f"{manifest_path}: file entry must be an object")
        entry = cast(dict[str, object], entry_obj)
        by_name[str(entry.get("path") or "")] = entry
    for req_file in REQUIRED_BUNDLE_FILES:
        if req_file not in by_name:
            raise WeightsStagingError(f"{manifest_path}: missing required file entry {req_file!r}")
    return by_name


def _verify_one_staged_file(bundle_dir: Path, rel: str, entry: Mapping[str, object]) -> None:
    target = bundle_dir / rel
    if not target.is_file():
        raise WeightsStagingError(f"{bundle_dir}: missing staged file {rel!r}")
    sha, nbytes = sha256_of_file(target)
    if entry.get("bytes") != nbytes:
        raise WeightsStagingError(f"{target}: byte length {nbytes} != manifest {entry.get('bytes')}")
    if str(entry.get("sha256") or "").lower() != sha:
        raise WeightsStagingError(f"{target}: sha256 {sha} != manifest {entry.get('sha256')}")
    u_raw = entry.get("url")
    m_raw = entry.get("mirror_url")
    _validate_cdn_url(str(u_raw) if isinstance(u_raw, str) else None, is_mirror=False, file_name=rel)
    _validate_cdn_url(str(m_raw) if isinstance(m_raw, str) else None, is_mirror=True, file_name=rel)


def verify_weights_bundle(bundle_dir: Path) -> dict[str, object]:
    """Verify ``manifest.json``, SHA-256 digests, byte sizes, ``STEW2PK1`` header, and Gemma notices."""
    manifest_path = bundle_dir / "manifest.json"
    if not manifest_path.is_file():
        raise WeightsStagingError(f"{bundle_dir}: missing manifest.json")
    try:
        parsed = cast(object, json.loads(manifest_path.read_text(encoding="utf-8")))
    except (OSError, ValueError) as e:
        raise WeightsStagingError(f"{manifest_path}: invalid JSON: {e}") from e
    if not isinstance(parsed, dict):
        raise WeightsStagingError(f"{manifest_path}: manifest must be a JSON object")
    doc = cast(dict[str, object], parsed)
    if doc.get("format") != MANIFEST_FORMAT:
        raise WeightsStagingError(f"{manifest_path}: unexpected format {doc.get('format')!r}")
    if doc.get("license") != LICENSE_ID:
        raise WeightsStagingError(f"{manifest_path}: license must be {LICENSE_ID!r}")
    if doc.get("encoder_format") != ENCODER_FORMAT:
        raise WeightsStagingError(f"{manifest_path}: encoder_format must be {ENCODER_FORMAT!r}")

    by_name = _index_manifest_files(manifest_path, doc.get("files"))
    for rel, entry in by_name.items():
        _verify_one_staged_file(bundle_dir, rel, entry)

    vocab_size = inspect_ste_weights(bundle_dir / "weights.bin")
    pieces, model_type = inspect_sentencepiece_model(bundle_dir / "tokenizer.model", max_vocab_size=vocab_size)
    validate_legal_notices(bundle_dir / "GEMMA_TERMS_OF_USE.txt", bundle_dir / "NOTICE")
    return {
        "ok": True,
        "bundle_dir": str(bundle_dir),
        "vocab_size": vocab_size,
        "tokenizer_pieces": pieces,
        "tokenizer_model_type": model_type,
        "files_verified": len(by_name),
    }


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="comfy-search-weights", description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_stage = sub.add_parser("stage", help="validate and stage weights.bin + tokenizer.model + notices + manifest.json")
    p_stage.add_argument("--weights", type=Path, required=True, help="explicit path to STEW2PK1 weights.bin")
    p_stage.add_argument("--tokenizer", type=Path, required=True, help="explicit path to SentencePiece tokenizer.model")
    p_stage.add_argument("--out-dir", type=Path, required=True, help="destination directory for staged bundle")
    p_stage.add_argument("--version", type=str, default="1.0.0")
    p_stage.add_argument("--terms", type=Path, default=None)
    p_stage.add_argument("--notice", type=Path, default=None)
    p_stage.add_argument("--base-url", type=str, default=None, help="optional R2 CDN base https:// URL")
    p_stage.add_argument("--mirror-base-url", type=str, default=None, help="optional China-reachable mirror base URL")
    p_stage.add_argument("--confirm-l0-legal-signoff", action="store_true")

    p_ver = sub.add_parser("verify", help="verify a staged weights directory against its manifest.json")
    p_ver.add_argument("bundle_dir", type=Path)
    return ap


class _CliArgs(Protocol):
    cmd: str
    weights: Path
    tokenizer: Path
    out_dir: Path
    version: str
    terms: Path | None
    notice: Path | None
    base_url: str | None
    mirror_base_url: str | None
    confirm_l0_legal_signoff: bool
    bundle_dir: Path


def main(argv: Sequence[str] | None = None) -> int:
    raw_args = build_parser().parse_args(list(argv) if argv is not None else None)
    args = cast(_CliArgs, cast(object, raw_args))
    try:
        if args.cmd == "stage":
            manifest = stage_weights_bundle(
                weights_src=args.weights,
                tokenizer_src=args.tokenizer,
                out_dir=args.out_dir,
                version=args.version,
                terms_src=args.terms,
                notice_src=args.notice,
                base_url=args.base_url,
                mirror_base_url=args.mirror_base_url,
                l0_legal_cleared=args.confirm_l0_legal_signoff,
            )
            print(json.dumps(manifest, indent=2))
            return 0
        rep = verify_weights_bundle(args.bundle_dir)
        print(json.dumps(rep, indent=2))
        return 0
    except WeightsStagingError as e:
        sys.stderr.write(f"comfy-search-weights error: {e}\n")
        return 1


if __name__ == "__main__":
    sys.exit(main())
