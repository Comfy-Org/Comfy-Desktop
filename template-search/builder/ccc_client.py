"""CCC Live HTTP fetcher, offline fixture/overlay loader, and ``STEW2PK1`` card mapper (Wave 2 ``S2``).

Fetches public Comfy Content Catalog (CCC) Live surfaces:
- ``GET /api/v1/catalog/public-authority``
- ``GET /api/v1/catalog/templates?surface={local_templates,cloud_templates}&view=full&locale={en,zh}``
- ``GET /api/v1/catalog/items?type=workflow`` (optional authored-field & surface enrichment)
- ``GET /api/v1/catalog/items?type=app&surface=desktop_starters`` and/or ``GET /apps/apps.json``

or loads a deterministic offline JSON fixture (+ optional early-A/B metadata overlay), applies
``taxonomy.toml`` ``[catalog]`` visibility/version/alias rules, excludes ``search_visibility == "hidden"``
and web-only ``hub`` items, and maps every active workflow and Desktop Starter App onto canonical
``CatalogCard`` records for ``builder.build_search_data``.
"""

from __future__ import annotations

import hashlib
import http.client
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal, cast

_TS_ROOT = Path(__file__).resolve().parents[1]
_CTS_SRC = _TS_ROOT / "src"
if _CTS_SRC.is_dir() and str(_CTS_SRC) not in sys.path:
    sys.path.insert(0, str(_CTS_SRC))

from comfy_template_search.hardware import HardwareProvenance, normalize_provenance, parse_backends  # noqa: E402
from comfy_template_search.toml_lite import loads_toml  # noqa: E402

SearchVisibility = Literal["normal", "name_only", "hidden"]

SEARCHABLE_SURFACES: frozenset[str] = frozenset({"local_templates", "cloud_templates", "desktop_starters"})
TEMPLATE_SURFACES: tuple[str, ...] = ("local_templates", "cloud_templates")
KNOWN_FILE_MODALITIES: frozenset[str] = frozenset({"image", "video", "audio", "3d", "mask"})
VALID_OUTPUT_TYPES: frozenset[str] = frozenset({"image", "video", "audio", "3d", "text", "vector", "mixed"})
HEX16_RE = re.compile(r"^[0-9a-f]{16}$")
HEX_ANY_RE = re.compile(r"^[0-9a-f]{8,64}$")
HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
_BRAND_TOKEN_SPLIT_RE = re.compile(r"[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*")
_GENERIC_VERSION_TOKEN_RE = re.compile(r"^v?\d+$", re.IGNORECASE)

# --- RC-01 / RC-03: output-modality & required-input inference from template ids -------------------------
# The CCC template ``mediaType`` describes the card PREVIEW asset (``.webp`` -> ``"image"``), never the
# workflow output, so it must not feed ``output_type``.  These tables drive ``infer_output_type`` and
# ``infer_input_files`` when CCC carries no explicit ``outputType`` / ``inputModalities``.
_OUTPUT_TYPE_SYNONYMS: Mapping[str, str] = {
    "llm": "text",
    "svg": "vector",
    "mesh": "3d",
    "model3d": "3d",
}
_NAME_SUFFIX_RE = re.compile(r"\.(?:app|json)$")
_NAME_SPLIT_RE = re.compile(r"[^a-z0-9]+")
_TRAILING_DIGITS_RE = re.compile(r"\d+$")
_COMPACT_TASK_RE = re.compile(r"^([a-z]+)2([a-z]+)$")
_CANONICAL_FILE_ORDER: tuple[str, ...] = ("image", "video", "audio", "3d", "mask")
_OUTPUT_PRIORITY: tuple[str, ...] = ("video", "3d", "vector", "audio", "text", "image")
_OUTPUT_PREFIXES: Mapping[str, str] = {"video": "video", "audio": "audio", "3d": "3d", "llm": "text"}
_COMPACT_TARGET_OUTPUT: Mapping[str, str] = {
    "v": "video",
    "va": "video",
    "video": "video",
    "i": "image",
    "img": "image",
    "image": "image",
    "a": "audio",
    "m": "audio",
    "s": "audio",
    "audio": "audio",
    "music": "audio",
    "speech": "audio",
    "t": "text",
    "text": "text",
    "model": "3d",
    "mesh": "3d",
    "uv": "3d",
    "svg": "vector",
    "vector": "vector",
}
_COMPACT_SOURCE_FILES: Mapping[str, tuple[str, ...]] = {
    "t": (),
    "txt": (),
    "text": (),
    "s": ("image", "audio"),
    "fl": ("image", "image"),
    "flf": ("image", "image"),
    "mv": ("image",),
    "ref": ("image",),
    "img": ("image",),
    "image": ("image",),
    "vid": ("video",),
    "video": ("video",),
    "audio": ("audio",),
    "speech": ("audio",),
    "music": ("audio",),
    "model": ("3d",),
    "mesh": ("3d",),
}
_COMPACT_SOURCE_LETTERS: Mapping[str, tuple[str, ...]] = {
    "t": (),
    "i": ("image",),
    "r": ("image",),
    "v": ("video",),
    "a": ("audio",),
    "m": ("audio",),
}
_PHRASE_TARGET_OUTPUT: Mapping[str, str] = {
    "video": "video",
    "videos": "video",
    "image": "image",
    "images": "image",
    "img": "image",
    "real": "image",
    "realism": "image",
    "audio": "audio",
    "speech": "audio",
    "voice": "audio",
    "sound": "audio",
    "music": "audio",
    "song": "audio",
    "dialogue": "audio",
    "text": "text",
    "svg": "vector",
    "vector": "vector",
    "model": "3d",
    "mesh": "3d",
    "3d": "3d",
    "splat": "3d",
    "gaussian": "3d",
    "uv": "3d",
}
_PHRASE_SOURCE_FILES: Mapping[str, tuple[str, ...]] = {
    "text": (),
    "prompt": (),
    "image": ("image",),
    "images": ("image", "image"),
    "img": ("image",),
    "photo": ("image",),
    "picture": ("image",),
    "illustration": ("image",),
    "reference": ("image",),
    "ref": ("image",),
    "panorama": ("image",),
    "control": ("image",),
    "depth": ("image",),
    "sketch": ("image",),
    "pose": ("image",),
    "mv": ("image",),
    "multiview": ("image",),
    "video": ("video",),
    "audio": ("audio",),
    "speech": ("audio",),
    "voice": ("audio",),
    "sound": ("audio",),
    "music": ("audio",),
    "model": ("3d",),
    "mesh": ("3d",),
}
_TEXT_OUTPUT_PHRASES: tuple[str, ...] = ("text gen", "text generation")
_VIDEO_OUTPUT_PHRASES: tuple[str, ...] = ("frame interpolation", "lip sync")
_OUTPUT_TASK_TOKENS: Mapping[str, str] = {
    **dict.fromkeys(
        ("talking", "lipsync", "infinitetalk", "animate", "motion", "liveportrait", "rife", "vsr", "flshvsr"),
        "video",
    ),
    **dict.fromkeys(
        ("tts", "sfx", "foley", "music", "song", "vc", "instrumentals", "vocals", "dialogue", "dialog", "voiceover"),
        "audio",
    ),
    **dict.fromkeys(("llm", "textgen", "stt", "transcribe", "transcription", "caption", "captioning", "vlm"), "text"),
    **dict.fromkeys(("3d", "mesh", "glb", "splat", "gaussian", "retopo", "uv", "topology"), "3d"),
    **dict.fromkeys(("svg", "vector"), "vector"),
}
_OUTPUT_3D_SUFFIXES: tuple[str, ...] = ("3d", "splat")
_OUTPUT_3D_PREFIXES: tuple[str, ...] = ("meshy", "tripo", "hunyuan3d")
_GENERIC_OUTPUT_WORDS: Mapping[str, str] = {
    **dict.fromkeys(("video", "videos", "vid"), "video"),
    **dict.fromkeys(("audio", "speech", "voice", "sound"), "audio"),
    **dict.fromkeys(("image", "images", "img", "photo", "picture"), "image"),
}
_ALWAYS_AUDIO_INPUT_WORDS: frozenset[str] = frozenset({"stt", "transcribe", "transcription", "vc"})
_TALKING_WORDS: frozenset[str] = frozenset({"talking", "lipsync", "lip", "infinitetalk"})
_MESH_INPUT_WORDS: frozenset[str] = frozenset({"retopo", "retopology", "uv", "topology", "part", "texture", "rig"})
_CAPTION_WORDS: frozenset[str] = frozenset({"caption", "captioning", "vlm"})
_TWO_IMAGE_WORDS: frozenset[str] = frozenset({"vto", "vton", "tryon"})
_ANIMATE_WORDS: frozenset[str] = frozenset({"animate", "motion", "liveportrait"})
_FIXED_IMAGE_INPUT_WORDS: frozenset[str] = frozenset({"reference", "ref", "multiview", "turnaround"})
_VIDEO_TO_AUDIO_WORDS: frozenset[str] = frozenset({"foley", "v2a", "v2m"})
_AUDIO_EDIT_WORDS: frozenset[str] = frozenset({
    "separation",
    "isolation",
    "stem",
    "stems",
    "cover",
    "edit",
    "editing",
    "remix",
    "extend",
    "inpaint",
    "repaint",
    "denoise",
    "enhance",
    "clone",
    "cloning",
})
_EDIT_LIKE_WORDS: frozenset[str] = frozenset({
    "albedo",
    "background",
    "birefnet",
    "canny",
    "colorize",
    "continuation",
    "control",
    "controlnet",
    "cutout",
    "depth",
    "edit",
    "editing",
    "enhance",
    "enhancer",
    "erase",
    "eraser",
    "estimation",
    "expand",
    "extend",
    "extension",
    "fix",
    "flshvsr",
    "genfill",
    "gimm",
    "green",
    "increase",
    "inpaint",
    "inpainting",
    "interpolation",
    "layer",
    "layered",
    "lineart",
    "matte",
    "matting",
    "normal",
    "normals",
    "outpaint",
    "outpainting",
    "pose",
    "recast",
    "reframe",
    "relight",
    "relighting",
    "removal",
    "remove",
    "replace",
    "replacement",
    "resolution",
    "restoration",
    "restore",
    "restyle",
    "rife",
    "rmbg",
    "sam",
    "segment",
    "segmentation",
    "separation",
    "skin",
    "style",
    "swap",
    "transfer",
    "upscale",
    "upscaler",
    "upscaling",
    "vsr",
})

PROTECTED_TASK_WORDS: frozenset[str] = frozenset({
    "2d",
    "2k",
    "3d",
    "4k",
    "720p",
    "1080p",
    "a",
    "albedo",
    "alpha",
    "an",
    "and",
    "animate",
    "animation",
    "app",
    "audio",
    "avatar",
    "background",
    "base",
    "bf16",
    "bg",
    "by",
    "canny",
    "caption",
    "captioning",
    "character",
    "clip",
    "clips",
    "clone",
    "cloning",
    "cloud",
    "control",
    "controlnet",
    "create",
    "creative",
    "cutout",
    "denoise",
    "depth",
    "dev",
    "dialogue",
    "draft",
    "edit",
    "editing",
    "editor",
    "enhance",
    "extend",
    "face",
    "fast",
    "flash",
    "flf2v",
    "for",
    "fp16",
    "fp8",
    "from",
    "generate",
    "generation",
    "generator",
    "gguf",
    "glb",
    "hd",
    "i2i",
    "i2v",
    "ia2v",
    "image",
    "images",
    "img",
    "in",
    "inpaint",
    "inpainting",
    "instant",
    "int8",
    "large",
    "light",
    "lipsync",
    "lite",
    "llm",
    "local",
    "lora",
    "mask",
    "matting",
    "max",
    "medium",
    "mesh",
    "micro",
    "mini",
    "motion",
    "mp3",
    "mp4",
    "multiview",
    "music",
    "narration",
    "normal",
    "of",
    "on",
    "open",
    "outpaint",
    "outpainting",
    "photo",
    "photos",
    "picture",
    "pictures",
    "plus",
    "png",
    "portrait",
    "pose",
    "preview",
    "pro",
    "product",
    "q4",
    "q8",
    "r2v",
    "reframe",
    "relight",
    "relighting",
    "removal",
    "remove",
    "remover",
    "replace",
    "restoration",
    "restore",
    "restyle",
    "scene",
    "segment",
    "segmentation",
    "separate",
    "separation",
    "sfx",
    "small",
    "song",
    "songs",
    "sound",
    "sounds",
    "source",
    "speech",
    "starter",
    "stem",
    "stt",
    "style",
    "svg",
    "swap",
    "sync",
    "t2a",
    "t2i",
    "t2m",
    "t2v",
    "talking",
    "template",
    "text",
    "the",
    "to",
    "transcribe",
    "transcription",
    "transfer",
    "translate",
    "translation",
    "transparent",
    "tts",
    "turbo",
    "ultra",
    "upscale",
    "upscaler",
    "upscaling",
    "v2v",
    "vector",
    "video",
    "videos",
    "vlm",
    "vocal",
    "vocals",
    "voice",
    "voiceover",
    "wav",
    "webp",
    "with",
    "workflow",
    "xl",
    "xxl",
})

MAX_HTTP_RESPONSE_BYTES = 32 * 1024 * 1024
DEFAULT_HTTP_TIMEOUT_S = 30.0


class CCCClientError(RuntimeError):
    """Raised when CCC HTTP fetching, fixture parsing, or card mapping fails validation."""


@dataclass(frozen=True)
class HardwareMetadata:
    """Simplified ``C1`` hardware specification ``{ resident_gb, vram_bound, provenance }``."""

    resident_gb: float = 0.0
    vram_bound: bool = False
    provenance: HardwareProvenance = "unknown"
    supported_backends: tuple[str, ...] = ()
    min_comfyui_version: str = ""

    def to_dict(self) -> dict[str, object]:
        out: dict[str, object] = {
            "resident_gb": self.resident_gb,
            "vram_bound": self.vram_bound,
            "provenance": self.provenance,
        }
        if self.supported_backends:
            out["supported_backends"] = list(self.supported_backends)
        if self.min_comfyui_version:
            out["min_comfyui_version"] = self.min_comfyui_version
        return out


HardwareSpec = HardwareMetadata


@dataclass(frozen=True)
class CatalogCard:
    """Normalized searchable workflow or Desktop Starter App card ready for ``STEW2PK1`` encoding."""

    raw_name: str
    resource_uid: str
    template_name: str
    template_kind: str
    is_app: bool
    workflow_uid: str
    title: str
    description: str
    date: str
    open_source: bool
    output_type: str
    input_modalities: tuple[str, ...]
    inputs_str: str
    search_visibility: SearchVisibility
    task_category: str
    aliases: tuple[str, ...]
    sample_searches: tuple[str, ...]
    models: tuple[str, ...]
    supported_versions: tuple[str, ...]
    tags: tuple[str, ...]
    requires_hf_auth: bool
    hardware: HardwareMetadata
    editorial_boost_json: str
    content_hash: str
    workflow_sha256: str
    available_surfaces: tuple[str, ...]
    task_text: str
    name_text: str
    embed_fingerprint: str = ""
    min_comfyui_version: str = ""
    prompt_target: Mapping[str, object] | None = None
    size_bytes: int | None = None
    graph_input_modalities: tuple[str, ...] = ()


def _empty_str_map() -> dict[str, str]:
    return {}


@dataclass(frozen=True)
class TaxonomyConfig:
    """Parsed ``taxonomy.toml`` ``[catalog]`` rules and ``[[region]]`` ``H4`` anchor texts."""

    raw_bytes: bytes
    sha256: str
    doc: Mapping[str, object]
    hidden_ids: frozenset[str]
    name_only_ids: frozenset[str]
    supported_versions: Mapping[str, tuple[str, ...]]
    aliases: Mapping[str, tuple[str, ...]]
    proto_anchors: tuple[str, ...]
    agent_anchors: tuple[tuple[str, str], ...]
    region_phrases: tuple[tuple[str, tuple[str, ...], tuple[str, ...]], ...] = ()
    modality_overrides: Mapping[str, str] = field(default_factory=_empty_str_map)


@dataclass(frozen=True)
class CatalogSnapshot:
    """Deterministic CCC catalog snapshot with active allowlists and excluded hidden/hub audit sets."""

    snapshot_id: str
    live_rev: int
    authority_token: str | None
    cards: tuple[CatalogCard, ...]
    active_uids: frozenset[str]
    active_names: frozenset[str]
    hidden_uids: frozenset[str]
    hidden_names: frozenset[str]
    hub_only_uids: frozenset[str]
    hub_only_names: frozenset[str]
    overlay_sha256: str | None = None


@dataclass
class _RawCatalogPayloads:
    authority: Mapping[str, object] | None
    templates_by_locale: dict[str, dict[str, dict[str, object]]]
    template_surfaces: dict[str, set[str]]
    templates_snapshot_id: str | None
    workflow_items: list[Mapping[str, object]]
    app_items: list[Mapping[str, object]]
    apps_json: list[Mapping[str, object]]


def _as_str_tuple(val: object) -> tuple[str, ...]:
    if isinstance(val, str):
        s = val.strip()
        return (s,) if s else ()
    if isinstance(val, Sequence) and not isinstance(val, (bytes, bytearray)):
        out: list[str] = []
        for item in val:
            s = str(item).strip() if item is not None else ""
            if s and s not in out:
                out.append(s)
        return tuple(out)
    return ()


def _dedup_strs(*groups: Sequence[str]) -> tuple[str, ...]:
    seen: dict[str, None] = {}
    for grp in groups:
        for raw in grp:
            s = raw.strip()
            if s and s not in seen:
                seen[s] = None
    return tuple(seen)


def _str_or_empty(val: object) -> str:
    if val is None:
        return ""
    return str(val).strip()


def _first_non_empty(*vals: object) -> str:
    for v in vals:
        s = _str_or_empty(v)
        if s:
            return s
    return ""


def _first_non_none_bool(*vals: object, default: bool) -> bool:
    for v in vals:
        if isinstance(v, bool):
            return v
    return default


def _first_positive_bytes(*vals: object) -> int | None:
    for v in vals:
        if isinstance(v, bool):
            continue
        if isinstance(v, (int, float)) and v > 0:
            return int(v)
    return None


def _parse_str_map_of_tuples(raw: object) -> dict[str, tuple[str, ...]]:
    if not isinstance(raw, Mapping):
        return {}
    out: dict[str, tuple[str, ...]] = {}
    for k, v in cast(Mapping[object, object], raw).items():
        ks = _str_or_empty(k)
        if ks:
            out[ks] = _as_str_tuple(v)
    return out


def _parse_str_map_of_strs(raw: object) -> dict[str, str]:
    if not isinstance(raw, Mapping):
        return {}
    out: dict[str, str] = {}
    for k, v in cast(Mapping[object, object], raw).items():
        ks = _str_or_empty(k)
        vs = _str_or_empty(v).lower()
        if ks and vs:
            out[ks] = vs
    return out


def load_taxonomy_config(taxonomy_path: Path) -> TaxonomyConfig:
    """Read and parse public ``taxonomy.toml`` into deterministic catalog rules and anchors."""
    if not taxonomy_path.is_file():
        raise CCCClientError(f"missing taxonomy.toml: {taxonomy_path}")
    raw_bytes = taxonomy_path.read_bytes()
    sha256 = hashlib.sha256(raw_bytes).hexdigest()
    try:
        doc = loads_toml(raw_bytes.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as e:
        raise CCCClientError(f"{taxonomy_path}: invalid TOML: {e}") from e

    cat_raw = doc.get("catalog")
    cat: Mapping[str, object] = cast(Mapping[str, object], cat_raw) if isinstance(cat_raw, Mapping) else {}
    hidden_ids = frozenset(_as_str_tuple(cat.get("hide")))
    name_only_ids = frozenset(_as_str_tuple(cat.get("name_only")))
    sv_map = _parse_str_map_of_tuples(cat.get("supported_versions"))
    al_map = _parse_str_map_of_tuples(cat.get("aliases"))
    mod_ov_map = _parse_str_map_of_strs(cat.get("modality_overrides"))

    proto_anchors: list[str] = []
    agent_anchors: list[tuple[str, str]] = []
    region_phrases: list[tuple[str, tuple[str, ...], tuple[str, ...]]] = []
    reg_raw = doc.get("region")
    if reg_raw is None:
        reg_raw = doc.get("category")
    if isinstance(reg_raw, list):
        for entry in cast(list[object], reg_raw):
            if not isinstance(entry, Mapping):
                continue
            reg = cast(Mapping[str, object], entry)
            act = _str_or_empty(reg.get("action")) or "prefer"
            rid = _str_or_empty(reg.get("id")) or "region"
            descs = _as_str_tuple(reg.get("describe"))
            antis = _as_str_tuple(reg.get("anti"))
            region_phrases.append((rid, descs, antis))
            if act == "prefer":
                proto_anchors.extend(descs)
            elif act in ("handoff_to_agent", "closest_alternatives"):
                agent_key = "community_model" if act == "closest_alternatives" else rid
                for d_txt in descs:
                    agent_anchors.append((agent_key, d_txt))

    return TaxonomyConfig(
        raw_bytes=raw_bytes,
        sha256=sha256,
        doc=doc,
        hidden_ids=hidden_ids,
        name_only_ids=name_only_ids,
        supported_versions=sv_map,
        aliases=al_map,
        proto_anchors=tuple(proto_anchors),
        agent_anchors=tuple(agent_anchors),
        region_phrases=tuple(region_phrases),
        modality_overrides=mod_ov_map,
    )


def _normalize_output_type_token(cand: object) -> str | None:
    c = _str_or_empty(cand).lower()
    if c in VALID_OUTPUT_TYPES:
        return c
    return _OUTPUT_TYPE_SYNONYMS.get(c)


def _name_tokens(text: str) -> tuple[str, ...]:
    """Lower-cased alphanumeric tokens of a template id / category / tag (``.app``/``.json`` suffix stripped)."""
    s = _NAME_SUFFIX_RE.sub("", text.strip().lower())
    return tuple(t for t in _NAME_SPLIT_RE.split(s) if t)


def _strip_digits(tok: str) -> str:
    stripped = _TRAILING_DIGITS_RE.sub("", tok)
    return stripped or tok


def _compact_task(tok: str) -> tuple[str, str] | None:
    """Split a compact ``<src>2<dst>`` task token (``i2v``, ``flf2v``, ``ta2a``, ``text2music``, ``model2uv``)."""
    m = _COMPACT_TASK_RE.match(tok)
    if m is None:
        return None
    src, dst = m.group(1), m.group(2)
    if dst not in _COMPACT_TARGET_OUTPUT or _compact_sources(src) is None:
        return None
    return src, dst


def _compact_sources(src: str) -> tuple[str, ...] | None:
    if src in _COMPACT_SOURCE_FILES:
        return _COMPACT_SOURCE_FILES[src]
    files: list[str] = []
    for ch in src:
        if ch not in _COMPACT_SOURCE_LETTERS:
            return None
        files.extend(_COMPACT_SOURCE_LETTERS[ch])
    return tuple(files)


def _to_phrase(toks: Sequence[str]) -> tuple[str, str] | None:
    """Last ``<src> to <dst>`` (or ``<src> 2 <dst>``) phrase whose target is a known output word."""
    found: tuple[str, str] | None = None
    for idx in range(1, len(toks) - 1):
        if toks[idx] not in ("to", "2"):
            continue
        dst = toks[idx + 1]
        if toks[idx] == "2" and dst not in _PHRASE_TARGET_OUTPUT:
            continue
        found = (toks[idx - 1], dst)
    return found


def _strong_token_output(tok: str) -> str | None:
    if tok in _OUTPUT_TASK_TOKENS:
        return _OUTPUT_TASK_TOKENS[tok]
    compact = _compact_task(tok)
    if compact is not None:
        return _COMPACT_TARGET_OUTPUT[compact[1]]
    if tok.endswith(_OUTPUT_3D_SUFFIXES) or tok.startswith(_OUTPUT_3D_PREFIXES):
        return "3d"
    return None


def _best_by_priority(found: Sequence[str]) -> str | None:
    for mod in _OUTPUT_PRIORITY:
        if mod in found:
            return mod
    return None


def _infer_output_from_tokens(toks: Sequence[str], *, use_prefix: bool, strong_image: bool) -> str | None:
    """Template-name rules: prefix -> ``X to Y`` phrase -> task tokens -> generic modality words."""
    if not toks:
        return None
    if use_prefix and toks[0] in _OUTPUT_PREFIXES:
        return _OUTPUT_PREFIXES[toks[0]]
    phrase = _to_phrase(toks)
    if phrase is not None and phrase[1] in _PHRASE_TARGET_OUTPUT:
        return _PHRASE_TARGET_OUTPUT[phrase[1]]
    joined = " ".join(toks)
    if any(f" {p} " in f" {joined} " for p in _TEXT_OUTPUT_PHRASES):
        return "text"
    if any(f" {p} " in f" {joined} " for p in _VIDEO_OUTPUT_PHRASES):
        return "video"
    strong = _best_by_priority([o for o in (_strong_token_output(t) for t in toks) if o is not None])
    if strong is not None:
        return strong
    generic = _best_by_priority([_GENERIC_OUTPUT_WORDS.get(_strip_digits(t), "") for t in toks])
    if generic == "image" and not strong_image:
        return None
    return generic


def infer_output_type(
    raw_name: str,
    *,
    explicit: Sequence[object] = (),
    task_category: str = "",
    category_type: object = None,
    tags: Sequence[str] = (),
) -> str:
    """Infer a card's generated ``output_type`` (``image``/``video``/``audio``/``3d``/``text``/``vector``/``mixed``).

    Precedence: explicit CCC output fields (``outputType``/``output_type``/``io.outputs[].mediaType``) ->
    template-name/prefix rules -> ``task_category`` / ``template_category.type`` / ``tags`` -> ``"image"``.
    A template's thumbnail/preview ``mediaType`` is deliberately NOT an input here: a ``.webp`` preview says
    nothing about what the workflow generates (``RC-01``).
    """
    for cand in explicit:
        norm = _normalize_output_type_token(cand)
        if norm is not None:
            return norm
    by_name = _infer_output_from_tokens(_name_tokens(raw_name), use_prefix=True, strong_image=False)
    if by_name is not None:
        return by_name
    by_cat = _infer_output_from_tokens(_name_tokens(task_category), use_prefix=True, strong_image=True)
    if by_cat is not None:
        return by_cat
    cat_norm = _normalize_output_type_token(category_type)
    if cat_norm is not None:
        return cat_norm
    tag_outs = [
        o
        for o in (_infer_output_from_tokens(_name_tokens(t), use_prefix=False, strong_image=True) for t in tags)
        if o is not None
    ]
    return _best_by_priority(tag_outs) or "image"


def _phrase_source_files(src: str, prev: str) -> tuple[str, ...] | None:
    if src == "end" and prev == "start":
        return ("image", "image")
    if src == "image" and prev == "multi":
        return ("image", "image")
    return _PHRASE_SOURCE_FILES.get(src)


def _infer_inputs_from_tokens(toks: Sequence[str], output_type: str) -> tuple[str, ...] | None:  # noqa: C901, PLR0911, PLR0912
    """Required file inputs implied by a template id, or ``None`` when the name carries no input signal."""
    if not toks:
        return None
    tokset = {_strip_digits(t) for t in toks} | set(toks)
    joined = f" {' '.join(toks)} "
    for idx in range(1, len(toks) - 1):
        if toks[idx] in ("to", "2") and toks[idx + 1] in _PHRASE_TARGET_OUTPUT:
            src_files = _phrase_source_files(toks[idx - 1], toks[idx - 2] if idx >= 2 else "")
            if src_files is not None:
                return src_files
    for tok in toks:
        compact = _compact_task(tok)
        if compact is not None:
            srcs = _compact_sources(compact[0])
            if srcs is not None:
                return srcs
    if tokset & _ALWAYS_AUDIO_INPUT_WORDS or " voice conversion " in joined:
        return ("audio",)
    if tokset & _TALKING_WORDS:
        return ("video", "audio") if "video" in toks[1:] and output_type == "video" else ("image", "audio")
    if output_type == "3d":
        if tokset & _MESH_INPUT_WORDS:
            return ("3d",)
        if "text" in tokset:
            return ()
        return ("image",)
    if output_type == "text":
        return ("image",) if tokset & _CAPTION_WORDS else ()
    if tokset & _TWO_IMAGE_WORDS:
        return ("image", "image")
    if output_type == "video" and tokset & _ANIMATE_WORDS:
        return ("image", "video")
    if tokset & _FIXED_IMAGE_INPUT_WORDS:
        return ("image",)
    if output_type == "audio":
        if tokset & _VIDEO_TO_AUDIO_WORDS:
            return ("video",)
        if tokset & _AUDIO_EDIT_WORDS:
            return ("audio",)
        return ()
    if tokset & _EDIT_LIKE_WORDS:
        return ("video",) if output_type == "video" else ("image",)
    return None


_GRAPH_LOAD_NODE_MODALITIES: Mapping[str, str] = {
    "LoadImage": "image",
    "LoadImageMask": "image",
    "LoadVideo": "video",
    "VHS_LoadVideo": "video",
    "LoadAudio": "audio",
    "VHS_LoadAudio": "audio",
    "Load3D": "3d",
}


def extract_graph_input_modalities(graph: object) -> tuple[str, ...]:
    """Return canonical input modalities required by active (non-muted/non-bypassed) ``Load*`` nodes in a graph."""
    if not isinstance(graph, Mapping):
        return ()
    nodes = cast(Mapping[str, object], graph).get("nodes")
    if not isinstance(nodes, list):
        return ()
    found: list[str] = []
    for node_obj in cast(list[object], nodes):
        if not isinstance(node_obj, Mapping):
            continue
        node = cast(Mapping[str, object], node_obj)
        mode = node.get("mode", 0)
        if mode not in (0, None):
            continue
        ntype = _str_or_empty(node.get("type"))
        mod = _GRAPH_LOAD_NODE_MODALITIES.get(ntype)
        if mod is not None:
            found.append(mod)
    return tuple(found)


_TITLE_ONLY_IMAGE_INPUT_WORDS: frozenset[str] = frozenset({"relight", "relighting", "inpaint", "outpaint", "upscale"})
_TITLE_ONLY_AUDIO_INPUT_PHRASES: tuple[str, ...] = ("speech to text", "transcribe", "transcription")


def infer_input_files(
    raw_name: str,
    output_type: str,
    *,
    task_category: str = "",
    title: str = "",
) -> tuple[str, ...]:
    """Infer required file inputs (``("image",)``, ``("image", "audio")``, ``("image", "image")``, ...) by name."""
    by_name = _infer_inputs_from_tokens(_name_tokens(raw_name), output_type)
    if by_name is not None:
        return by_name
    by_cat = _infer_inputs_from_tokens(_name_tokens(task_category), output_type)
    if by_cat is not None:
        return by_cat
    if title:
        low_t = title.lower()
        if any(p in low_t for p in _TITLE_ONLY_AUDIO_INPUT_PHRASES):
            return ("audio",)
        t_toks = set(_name_tokens(title))
        if t_toks & _TITLE_ONLY_IMAGE_INPUT_WORDS:
            return ("video",) if output_type == "video" else ("image",)
    return ()


def _canonical_modalities(files: Sequence[str]) -> tuple[str, ...]:
    present = {f.strip().lower() for f in files}
    return tuple(m for m in _CANONICAL_FILE_ORDER if m in present)


def format_inputs_sig(files: Sequence[str]) -> str:
    """Canonical file-input signature matching ``comfy_template_search.router``."""
    if not files:
        return "none"
    counts: dict[str, int] = {}
    for raw_f in files:
        k = raw_f.strip().lower()
        if k:
            counts[k] = counts.get(k, 0) + 1
    parts: list[str] = []
    for key, plural in (
        ("image", "images"),
        ("video", "videos"),
        ("audio", "audio clips"),
        ("3d", "3d models"),
        ("mask", "masks"),
    ):
        cnt = counts.get(key, 0)
        if cnt == 1:
            parts.append(key)
        elif cnt >= 2:
            parts.append(f"{cnt} {plural}")
    return ", ".join(parts) if parts else "none"


def _io_port_media_types(io_block: object, key: Literal["inputs", "outputs"]) -> tuple[str, ...]:
    """Lower-cased ``mediaType`` of every ``io.<key>[]`` port (workflow I/O ports, NOT the card preview)."""
    if not isinstance(io_block, Mapping):
        return ()
    ports = cast(Mapping[str, object], io_block).get(key)
    if not isinstance(ports, list):
        return ()
    out: list[str] = []
    for port_obj in cast(list[object], ports):
        if isinstance(port_obj, Mapping):
            mt = _str_or_empty(cast(Mapping[str, object], port_obj).get("mediaType")).lower()
            if mt:
                out.append(mt)
    return tuple(out)


def _derive_modalities_and_inputs_sig(  # noqa: PLR0913
    raw_modalities: object,
    io_block: object,
    *,
    raw_name: str = "",
    output_type: str = "image",
    task_category: str = "",
    title: str = "",
    graph_input_modalities: Sequence[str] = (),
) -> tuple[tuple[str, ...], str]:
    """``(input_modalities, inputs_str)``: explicit CCC ``inputModalities`` -> ``io.inputs`` -> graph -> name."""
    mods = tuple(s.lower() for s in _as_str_tuple(raw_modalities))
    if mods:
        files = [m for m in mods if m in KNOWN_FILE_MODALITIES]
        if not files and graph_input_modalities:
            g_files = [m for m in graph_input_modalities if m in KNOWN_FILE_MODALITIES]
            return _dedup_strs(mods, _canonical_modalities(g_files)), format_inputs_sig(g_files)
        return mods, format_inputs_sig(files)
    extracted = [mt for mt in _io_port_media_types(io_block, "inputs") if mt in KNOWN_FILE_MODALITIES]
    if extracted:
        return tuple(dict.fromkeys(extracted)), format_inputs_sig(extracted)
    if graph_input_modalities:
        g_files = [m for m in graph_input_modalities if m in KNOWN_FILE_MODALITIES]
        if g_files:
            return _canonical_modalities(g_files), format_inputs_sig(g_files)
    inferred = infer_input_files(raw_name, output_type, task_category=task_category, title=title)
    return _canonical_modalities(inferred), format_inputs_sig(inferred)


def _bucket_resident_gb(est_weight_gb: float) -> float:
    if est_weight_gb >= 42.0:
        return 42.0
    if est_weight_gb >= 30.0:
        return 34.0
    if est_weight_gb >= 20.0:
        return 22.0
    if est_weight_gb >= 12.0:
        return 16.0
    if est_weight_gb <= 5.0:
        return 8.0
    return 10.0


def _parse_hardware(*candidates: object) -> HardwareMetadata:
    for cand in candidates:
        if not isinstance(cand, Mapping):
            continue
        hw = cast(Mapping[str, object], cand)
        res_raw = hw.get("resident_gb", hw.get("residentGb"))
        res_gb = (
            max(0.0, float(res_raw)) if isinstance(res_raw, (int, float)) and not isinstance(res_raw, bool) else 0.0
        )
        vb_raw = hw.get("vram_bound", hw.get("vramBound", False))
        vram_bound = bool(vb_raw) if isinstance(vb_raw, bool) else False
        prov_raw = _first_non_empty(hw.get("provenance"), hw.get("hardware_provenance"), "unknown")
        sup_b = parse_backends(hw.get("supported_backends", hw.get("supportedBackends")))
        min_cv = _first_non_empty(hw.get("min_comfyui_version"), hw.get("minComfyuiVersion"))
        return HardwareMetadata(
            resident_gb=res_gb,
            vram_bound=vram_bound,
            provenance=normalize_provenance(prov_raw),
            supported_backends=sup_b,
            min_comfyui_version=min_cv,
        )
    return HardwareMetadata()


def _is_drive_cloud_name(raw_name: str) -> bool:
    if not raw_name.startswith("drive_"):
        return False
    _, sep, tail = raw_name.rpartition("_")
    return bool(sep and tail.lower().startswith("cloud"))


def estimate_hardware_metadata(
    existing: HardwareMetadata,
    *,
    raw_name: str,
    open_source: bool,
    vram_bytes: int | None = None,
    size_bytes: int | None = None,
) -> HardwareMetadata:
    """Backfill deterministic estimated ``resident_gb`` when authored ``hardware`` is absent or ``unknown``.

    Formula:
    1. Never overwrite ``provenance == "measured"`` (or populated ``resident_gb > 0``).
    2. Omit for Cloud partner / API-only items (``not open_source``, ``api_*``, or ``drive_*_cloud*``).
    3. Estimate ``resident_gb`` from ``size`` bytes (or legacy ``vram`` bytes) via the bucketed combined-memory curve,
       setting ``vram_bound = False`` and ``provenance = "estimated"``.
    """
    if existing.provenance == "measured":
        return existing
    if existing.resident_gb > 0.0:
        return existing
    if not open_source or raw_name.startswith("api_") or _is_drive_cloud_name(raw_name):
        return existing

    est_w = 0.0
    if size_bytes is not None and size_bytes > 0:
        est_w = size_bytes / (1024.0**3)
    elif vram_bytes is not None and vram_bytes > 0:
        est_w = vram_bytes / (1024.0**3)
    if est_w > 0.0:
        return HardwareMetadata(
            resident_gb=_bucket_resident_gb(est_w),
            vram_bound=False,
            provenance="estimated",
            supported_backends=existing.supported_backends,
            min_comfyui_version=existing.min_comfyui_version,
        )
    return existing


def _serialize_editorial_boost(*candidates: object) -> str:
    for cand in candidates:
        if isinstance(cand, Mapping) and cand:
            return json.dumps(dict(cast(Mapping[str, object], cand)), sort_keys=True, separators=(",", ":"))
        if isinstance(cand, str) and cand.strip():
            try:
                parsed = cast(object, json.loads(cand))
                if isinstance(parsed, Mapping) and parsed:
                    return json.dumps(dict(cast(Mapping[str, object], parsed)), sort_keys=True, separators=(",", ":"))
            except ValueError:
                continue
    return ""


def _normalize_workflow_sha256(*candidates: object) -> str:
    for cand in candidates:
        s = _str_or_empty(cand).lower()
        if HEX64_RE.match(s):
            return s
    return ""


EMBED_SCHEMA_VERSION = "embed-v1"


def compute_embed_fingerprint(task_text: str, name_text: str) -> str:
    """Deterministic fingerprint over normalized embedding inputs only (never overridden by upstream content_hash)."""
    norm_task = " ".join(task_text.split())
    norm_name = " ".join(name_text.split())
    payload = f"{EMBED_SCHEMA_VERSION}\0{norm_task}\0{norm_name}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:32]


def _compute_content_hash(
    explicit_candidates: Sequence[object],
    fingerprint_payload: Mapping[str, object],
) -> str:
    for cand in explicit_candidates:
        s = _str_or_empty(cand).lower()
        if HEX_ANY_RE.match(s):
            return s
    canonical = json.dumps(dict(fingerprint_payload), ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


def _load_overlay_map(overlay_path: Path | None) -> tuple[dict[str, Mapping[str, object]], str | None]:
    if overlay_path is None:
        return {}, None
    if not overlay_path.is_file():
        raise CCCClientError(f"missing overlay file: {overlay_path}")
    raw = overlay_path.read_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    try:
        if overlay_path.suffix.lower() == ".toml":
            parsed: object = loads_toml(raw.decode("utf-8"))
        else:
            parsed = cast(object, json.loads(raw.decode("utf-8")))
    except (UnicodeDecodeError, ValueError) as e:
        raise CCCClientError(f"{overlay_path}: invalid overlay file: {e}") from e

    if not isinstance(parsed, Mapping):
        raise CCCClientError(f"{overlay_path}: overlay root must be a mapping")
    root = cast(Mapping[str, object], parsed)
    cards_sec = root.get("cards", root.get("items", root))
    if not isinstance(cards_sec, Mapping):
        raise CCCClientError(f"{overlay_path}: overlay 'cards' section must be a mapping")
    out: dict[str, Mapping[str, object]] = {}
    for k, v in cast(Mapping[str, object], cards_sec).items():
        if isinstance(v, Mapping):
            out[k.strip()] = cast(Mapping[str, object], v)
    return out, sha


def _lookup_overlay(
    overlay_map: Mapping[str, Mapping[str, object]],
    *keys: str,
) -> Mapping[str, object]:
    for key in keys:
        if key and key in overlay_map:
            return overlay_map[key]
    return {}


def _is_app_identifier(raw_name: str, tname: str, raw_kind: str, is_app_flag: bool) -> bool:
    return (
        is_app_flag
        or raw_kind in ("hosted_app", "app", "app_workflow")
        or raw_name.endswith(".app")
        or tname.endswith(".app")
        or raw_name.startswith("app:")
    )


_APP_SAMPLE_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("upscal", ("upscale image 2k", "upscale 4k photo", "enhance image resolution")),
    ("relight", ("relight portrait", "change photo lighting")),
    ("portrait light", ("relight portrait", "change photo lighting")),
    ("illustration to realism", ("illustration to realism", "make drawing realistic photo")),
    ("gummy", ("gummy style", "candy animal illustration")),
    ("illustration lora", ("illustration style art", "stylized drawing")),
    ("vton", ("virtual try on", "try on clothes", "fashion shoot")),
    ("try on", ("virtual try on", "try on clothes")),
    ("fashion", ("fashion shoot", "virtual try on", "change clothes")),
    ("liveportrait", ("animate facial expression", "make photo talk", "face animation")),
    ("face swap", ("face swap", "swap faces in photo")),
    ("remove background", ("remove background", "transparent background cutout")),
)


def _synthesize_app_sample_searches(
    title: str,
    desc: str,
    task_cat: str,
    out_type: str,
) -> tuple[str, ...]:
    """Synthesize clean descriptive ``sample_searches`` for Apps that lack explicit ones (#794)."""
    hay = f"{title} {desc} {task_cat}".lower()
    matched = [p for needle, phrases in _APP_SAMPLE_RULES if needle in hay for p in phrases]
    clean_title = re.sub(r"\s*[:|\-–—]\s*", " ", title).strip().lower()
    tc_phrase = task_cat.replace("_", " ").strip().lower()
    first_sent = re.split(r"[.!?]\s+", desc.strip(), maxsplit=1)[0].strip() if desc.strip() else ""
    extras = [
        clean_title,
        tc_phrase,
        first_sent if 8 <= len(first_sent) <= 96 else "",
    ]
    out = _dedup_strs(matched, [e for e in extras if e])
    return out[:6] if out else ((f"generate {out_type}",) if out_type else ())


def _resolve_visibility(
    raw_vis: str,
    taxonomy: TaxonomyConfig,
    *lookup_keys: str,
    is_app: bool = False,
) -> SearchVisibility:
    norm = raw_vis.strip().lower()
    if norm == "hidden" or any(k and k in taxonomy.hidden_ids for k in lookup_keys):
        return "hidden"
    if is_app:
        return "normal"
    if norm == "name_only" or any(k and k in taxonomy.name_only_ids for k in lookup_keys):
        return "name_only"
    return "normal"


def _extract_models(doc: Mapping[str, object], tmpl: Mapping[str, object], ov: Mapping[str, object]) -> tuple[str, ...]:
    if "models" in ov:
        return _as_str_tuple(ov.get("models"))
    found: list[str] = []
    labels = doc.get("model_labels")
    if isinstance(labels, list):
        for lbl_obj in cast(list[object], labels):
            if isinstance(lbl_obj, Mapping):
                lbl = cast(Mapping[str, object], lbl_obj)
                dn = _first_non_empty(lbl.get("display_name"), lbl.get("name"))
                if dn and dn not in found:
                    found.append(dn)
    for m in _as_str_tuple(doc.get("models")) + _as_str_tuple(tmpl.get("models")):
        if m not in found:
            found.append(m)
    return tuple(found)


def _extract_scrub_brand_tokens(
    models: Sequence[str],
    supported_versions: Sequence[str],
    aliases: Sequence[str],
) -> tuple[str, ...]:
    tokens: set[str] = set()
    for term in (*models, *supported_versions, *aliases):
        for match in _BRAND_TOKEN_SPLIT_RE.finditer(term):
            low = match.group(0).lower()
            if len(low) < 2 or low in PROTECTED_TASK_WORDS or _GENERIC_VERSION_TOKEN_RE.match(low):
                continue
            tokens.add(low)
    return tuple(sorted(tokens, key=lambda s: (-len(s), s)))


def scrub_model_terms_from_task_text(
    parts: Sequence[str],
    *,
    models: Sequence[str],
    supported_versions: Sequence[str] = (),
    aliases: Sequence[str] = (),
    fallback: str = "",
) -> str:
    """Scrub a template's own model/brand names out of ``task_text`` while preserving task words & subjects."""
    scrub_toks = _extract_scrub_brand_tokens(models, supported_versions, aliases)
    brand_re = (
        re.compile(
            r"(?<![A-Za-z0-9])(?:" + "|".join(re.escape(t) for t in scrub_toks) + r")(?![A-Za-z0-9])",
            re.IGNORECASE,
        )
        if scrub_toks
        else None
    )
    cleaned_parts: list[str] = []
    for raw_p in parts:
        p = raw_p.strip()
        if not p:
            continue
        if brand_re is not None:
            p = brand_re.sub(" ", p)
            p = re.sub(r"\(\s*\)|\[\s*\]", " ", p)
            p = re.sub(r"\s+", " ", p).strip(" \t\r\n:,-–—/")
        if p:
            cleaned_parts.append(p)
    joined = " | ".join(cleaned_parts)
    return joined if joined else fallback


def _localized_extra_terms(
    uid: str,
    primary_title: str,
    primary_desc: str,
    templates_by_locale: Mapping[str, Mapping[str, Mapping[str, object]]],
) -> tuple[str, ...]:
    extras: list[str] = []
    for loc in sorted(templates_by_locale):
        if loc == "en":
            continue
        loc_tmpl = templates_by_locale[loc].get(uid)
        if loc_tmpl is None:
            continue
        for field_val, base_val in (
            (_str_or_empty(loc_tmpl.get("title")), primary_title),
            (_str_or_empty(loc_tmpl.get("description")), primary_desc),
        ):
            if field_val and field_val != base_val and field_val not in extras:
                extras.append(field_val)
        for s in _as_str_tuple(loc_tmpl.get("sampleSearches")) + _as_str_tuple(loc_tmpl.get("aliases")):
            if s not in extras:
                extras.append(s)
    return tuple(extras)


def _http_get_json(
    url: str,
    *,
    timeout_s: float = DEFAULT_HTTP_TIMEOUT_S,
    allow_404: bool = False,
) -> tuple[object | None, Mapping[str, str]]:
    parsed_u = urllib.parse.urlsplit(url)
    if parsed_u.scheme not in ("http", "https") or not parsed_u.netloc:
        raise CCCClientError(f"unsupported CCC URL {url!r}")
    req = urllib.request.Request(url, headers={"Accept": "application/json"}, method="GET")
    try:
        with cast(http.client.HTTPResponse, urllib.request.urlopen(req, timeout=timeout_s)) as resp:
            hdrs = {k.lower(): v for k, v in resp.getheaders()}
            chunks: list[bytes] = []
            total = 0
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_HTTP_RESPONSE_BYTES:
                    raise CCCClientError(f"{url}: response exceeded {MAX_HTTP_RESPONSE_BYTES} bytes")
                chunks.append(chunk)
            raw = b"".join(chunks)
    except urllib.error.HTTPError as e:
        if allow_404 and e.code in (400, 401, 403, 404):
            return None, {}
        raise CCCClientError(f"GET {url} failed with HTTP {e.code}") from e
    except urllib.error.URLError as e:
        raise CCCClientError(f"GET {url} network error: {e}") from e

    try:
        return cast(object, json.loads(raw.decode("utf-8"))), hdrs
    except (UnicodeDecodeError, ValueError) as e:
        raise CCCClientError(f"GET {url} returned invalid JSON: {e}") from e


def _extract_page_items(url: str, payload: object) -> tuple[list[Mapping[str, object]], str | None]:
    if not isinstance(payload, Mapping):
        raise CCCClientError(f"{url}: expected JSON object page")
    page = cast(Mapping[str, object], payload)
    raw_list = page.get("items")
    found = _as_mapping_list(raw_list)
    next_cur = _str_or_empty(page.get("next_cursor")) if bool(page.get("has_more")) else ""
    return found, (next_cur if next_cur else None)


def _fetch_paginated_items(
    base_url: str,
    kind: str,
    *,
    surface: str | None = None,
    timeout_s: float = DEFAULT_HTTP_TIMEOUT_S,
    optional: bool = False,
) -> list[Mapping[str, object]]:
    items: list[Mapping[str, object]] = []
    cursor: str | None = None
    seen_cursors: set[str] = set()
    while True:
        params: dict[str, str] = {"type": kind, "limit": "100"}
        if surface is not None:
            params["surface"] = surface
        if cursor is not None:
            params["cursor"] = cursor
        url = f"{base_url}/api/v1/catalog/items?{urllib.parse.urlencode(params)}"
        payload, _ = _http_get_json(url, timeout_s=timeout_s, allow_404=optional and cursor is None)
        if payload is None:
            return []
        page_items, next_cur = _extract_page_items(url, payload)
        items.extend(page_items)
        if next_cur is None:
            break
        if next_cur in seen_cursors:
            raise CCCClientError(f"{url}: pagination cursor loop on {next_cur!r}")
        seen_cursors.add(next_cur)
        cursor = next_cur
    return items


def _register_view_full_template(
    tmpl_obj: Mapping[str, object],
    surface: str,
    locale_bucket: dict[str, dict[str, object]],
    template_surfaces: dict[str, set[str]],
) -> None:
    tmpl = dict(tmpl_obj)
    uid = _first_non_empty(tmpl.get("uid"), tmpl.get("resource_uid"))
    tname = _first_non_empty(tmpl.get("name"), tmpl.get("template_name"))
    key = uid or tname
    if not key:
        return
    if not uid:
        tmpl["uid"] = key
    locale_bucket.setdefault(key, tmpl)
    template_surfaces.setdefault(key, set()).add(surface)


def _collect_templates_from_view_full(
    payload: object,
    surface: str,
    locale_bucket: dict[str, dict[str, object]],
    template_surfaces: dict[str, set[str]],
) -> str | None:
    snap_id: str | None = None
    cats_raw: object = payload
    if isinstance(payload, Mapping):
        p_map = cast(Mapping[str, object], payload)
        snap_id = _str_or_empty(p_map.get("snapshot_id")) or None
        cats_raw = p_map.get("categories")
    for cat in _as_mapping_list(cats_raw):
        for tmpl in _as_mapping_list(cat.get("templates")):
            _register_view_full_template(tmpl, surface, locale_bucket, template_surfaces)
    return snap_id


def _build_workflow_cards(
    raw: _RawCatalogPayloads,
    taxonomy: TaxonomyConfig,
    overlay_map: Mapping[str, Mapping[str, object]],
) -> tuple[
    list[CatalogCard],
    set[str],
    set[str],
    set[str],
    set[str],
    set[str],
    set[str],
]:
    en_tmpls = raw.templates_by_locale.get("en", {})
    wf_item_by_uid: dict[str, Mapping[str, object]] = {}
    inactive_uids: set[str] = set()
    for item in raw.workflow_items:
        uid = _str_or_empty(item.get("uid"))
        if not uid:
            continue
        if item.get("deleted") is True or item.get("enabled") is False:
            inactive_uids.add(uid)
            continue
        wf_item_by_uid[uid] = item

    all_uids = sorted((set(en_tmpls) | set(wf_item_by_uid)) - inactive_uids)
    cards: list[CatalogCard] = []
    active_uids: set[str] = set()
    active_names: set[str] = set()
    hidden_uids: set[str] = set()
    hidden_names: set[str] = set()
    hub_only_uids: set[str] = set()
    hub_only_names: set[str] = set()

    for uid in all_uids:
        tmpl = en_tmpls.get(uid, {})
        item = wf_item_by_uid.get(uid, {})
        data_raw = item.get("data")
        doc: Mapping[str, object] = cast(Mapping[str, object], data_raw) if isinstance(data_raw, Mapping) else {}

        tname = _first_non_empty(doc.get("template_name"), tmpl.get("name"), tmpl.get("template_name"))
        raw_name = tname if tname else f"wf:{uid}"
        ov = _lookup_overlay(overlay_map, uid, raw_name, tname)

        active_uids.add(uid)
        active_names.add(raw_name)
        if tname:
            active_names.add(tname)

        surfaces_set = set(raw.template_surfaces.get(uid, set()))
        surfaces_set.update(_as_str_tuple(ov.get("available_surfaces", doc.get("available_surfaces"))))
        surfaces_set.update(_as_str_tuple(tmpl.get("availableSurfaces")))
        if not (surfaces_set & SEARCHABLE_SURFACES):
            hub_only_uids.add(uid)
            hub_only_names.add(raw_name)
            continue

        is_app_flag = _first_non_none_bool(ov.get("is_app"), doc.get("is_app"), tmpl.get("isApp"), default=False)
        raw_kind_hint = _first_non_empty(ov.get("template_kind"), doc.get("template_kind"), tmpl.get("templateKind"))
        is_app_item = _is_app_identifier(raw_name, tname, raw_kind_hint, is_app_flag)
        raw_vis = _first_non_empty(
            ov.get("search_visibility"),
            doc.get("search_visibility"),
            tmpl.get("searchVisibility"),
            tmpl.get("search_visibility"),
            "generic",
        )
        vis = _resolve_visibility(raw_vis, taxonomy, uid, raw_name, tname, is_app=is_app_item)
        if vis == "hidden":
            hidden_uids.add(uid)
            hidden_names.add(raw_name)
            continue

        cards.append(
            _map_one_workflow_card(
                uid=uid,
                raw_name=raw_name,
                tname=tname,
                vis=vis,
                surfaces=tuple(sorted(surfaces_set)),
                doc=doc,
                tmpl=tmpl,
                ov=ov,
                taxonomy=taxonomy,
                templates_by_locale=raw.templates_by_locale,
            )
        )
    return cards, active_uids, active_names, hidden_uids, hidden_names, hub_only_uids, hub_only_names


def _map_one_workflow_card(  # noqa: PLR0913
    *,
    uid: str,
    raw_name: str,
    tname: str,
    vis: SearchVisibility,
    surfaces: tuple[str, ...],
    doc: Mapping[str, object],
    tmpl: Mapping[str, object],
    ov: Mapping[str, object],
    taxonomy: TaxonomyConfig,
    templates_by_locale: Mapping[str, Mapping[str, Mapping[str, object]]],
) -> CatalogCard:
    title = _first_non_empty(ov.get("title"), doc.get("title"), tmpl.get("title"), raw_name)
    desc = _first_non_empty(ov.get("description"), doc.get("description"), tmpl.get("description"))
    date_s = _first_non_empty(ov.get("date"), doc.get("date"), tmpl.get("date"))
    models = _extract_models(doc, tmpl, ov)
    sv = _dedup_strs(
        _as_str_tuple(ov.get("supported_versions")),
        _as_str_tuple(doc.get("supported_versions", tmpl.get("supportedVersions"))),
        taxonomy.supported_versions.get(raw_name, ()),
        taxonomy.supported_versions.get(tname, ()),
    )
    aliases = _dedup_strs(
        _as_str_tuple(ov.get("aliases")),
        _as_str_tuple(doc.get("aliases")),
        _as_str_tuple(tmpl.get("aliases")),
        taxonomy.aliases.get(raw_name, ()),
        taxonomy.aliases.get(tname, ()),
    )
    samples = _dedup_strs(
        _as_str_tuple(ov.get("sample_searches")),
        _as_str_tuple(doc.get("sample_searches")),
        _as_str_tuple(tmpl.get("sampleSearches", tmpl.get("sample_searches"))),
    )
    tags = _dedup_strs(
        _as_str_tuple(ov.get("tags")),
        _as_str_tuple(doc.get("tags")),
        _as_str_tuple(tmpl.get("tags")),
    )
    task_cat = _first_non_empty(
        ov.get("task_category"),
        doc.get("task_category"),
        tmpl.get("taskCategory", tmpl.get("task_category")),
    )
    tcat_obj = doc.get("template_category")
    tcat_type = cast(Mapping[str, object], tcat_obj).get("type") if isinstance(tcat_obj, Mapping) else None
    # RC-01: ``tmpl["mediaType"]`` is the preview-thumbnail format and is intentionally NOT consulted.
    mod_override = taxonomy.modality_overrides.get(raw_name) or taxonomy.modality_overrides.get(tname)
    out_type = infer_output_type(
        raw_name,
        explicit=(
            mod_override,
            ov.get("output_type"),
            doc.get("output_type"),
            tmpl.get("outputType", tmpl.get("output_type")),
            *_io_port_media_types(doc.get("io"), "outputs"),
        ),
        task_category=task_cat,
        category_type=tcat_type,
        tags=tags,
    )
    graph_obj = ov.get("workflow") or ov.get("graph") or doc.get("workflow") or doc.get("graph") or tmpl.get("workflow")
    graph_inputs = extract_graph_input_modalities(graph_obj)
    in_mods, in_str = _derive_modalities_and_inputs_sig(
        ov.get(
            "input_modalities", doc.get("input_modalities", tmpl.get("inputModalities", tmpl.get("input_modalities")))
        ),
        doc.get("io"),
        raw_name=raw_name,
        output_type=out_type,
        task_category=task_cat,
        title=title,
        graph_input_modalities=graph_inputs,
    )
    parsed_hw = _parse_hardware(ov.get("hardware"), doc.get("hardware"), tmpl.get("hardware"))
    is_app_flag = _first_non_none_bool(ov.get("is_app"), doc.get("is_app"), tmpl.get("isApp"), default=False)
    raw_kind = _first_non_empty(ov.get("template_kind"), doc.get("template_kind"), tmpl.get("templateKind"))
    is_app_wf = _is_app_identifier(raw_name, tname, raw_kind, is_app_flag)
    tkind = (
        "app_workflow" if is_app_wf else (raw_kind if raw_kind in ("workflow", "tutorial", "node_demo") else "workflow")
    )
    if is_app_wf and not samples:
        samples = _synthesize_app_sample_searches(title, desc, task_cat, out_type)
    open_src = _first_non_none_bool(
        ov.get("open_source"),
        doc.get("open_source"),
        tmpl.get("openSource"),
        tmpl.get("open_source"),
        default=not (raw_name.startswith("api_") or _is_drive_cloud_name(raw_name)),
    )
    size_bytes = _first_positive_bytes(ov.get("size"), doc.get("size"), tmpl.get("size"))
    hw = estimate_hardware_metadata(
        parsed_hw,
        raw_name=raw_name,
        open_source=open_src,
        vram_bytes=_first_positive_bytes(ov.get("vram"), doc.get("vram"), tmpl.get("vram")),
        size_bytes=size_bytes,
    )
    req_hf = _first_non_none_bool(
        ov.get("requires_hf_auth"),
        doc.get("requires_hf_auth"),
        tmpl.get("requiresHfAuth"),
        tmpl.get("requires_hf_auth"),
        default=False,
    )
    eb_json = _serialize_editorial_boost(
        ov.get("editorial_boost"),
        doc.get("editorial_boost"),
        tmpl.get("editorialBoost", tmpl.get("editorial_boost")),
    )
    wf_sha = _normalize_workflow_sha256(
        ov.get("workflow_sha256"),
        tmpl.get("workflowSha256", tmpl.get("workflow_sha256")),
        doc.get("workflow_sha256"),
    )
    loc_extras = _localized_extra_terms(uid, title, desc, templates_by_locale)

    task_parts = [
        p
        for p in (
            title,
            desc,
            *loc_extras,
            " ".join(samples),
            " ".join(aliases),
            " ".join(tags),
            task_cat.replace("_", " "),
        )
        if p
    ]
    name_parts = [
        p
        for p in (
            title,
            raw_name.replace("_", " ").replace("-", " "),
            " ".join(models),
            " ".join(sv),
            " ".join(aliases),
        )
        if p
    ]
    task_text = scrub_model_terms_from_task_text(
        task_parts,
        models=models,
        supported_versions=sv,
        aliases=aliases,
        fallback=out_type,
    )
    name_text = " | ".join(name_parts)
    chash = _compute_content_hash(
        (ov.get("content_hash"), doc.get("content_hash"), tmpl.get("contentHash", tmpl.get("content_hash"))),
        {
            "uid": uid,
            "raw_name": raw_name,
            "kind": tkind,
            "vis": vis,
            "open_source": open_src,
            "requires_hf_auth": req_hf,
            "output_type": out_type,
            "inputs_str": in_str,
            "hardware": hw.to_dict(),
            "workflow_sha256": wf_sha,
            "task_text": task_text,
            "name_text": name_text,
        },
    )
    min_cv = _first_non_empty(
        ov.get("min_comfyui_version"),
        doc.get("min_comfyui_version"),
        tmpl.get("min_comfyui_version"),
        tmpl.get("comfyuiVersion"),
        tmpl.get("comfyui_version"),
        hw.min_comfyui_version,
    )
    pt_raw = (
        ov.get("prompt_target") or doc.get("prompt_target") or tmpl.get("prompt_target") or tmpl.get("promptTarget")
    )
    pt_val = dict(cast(Mapping[str, object], pt_raw)) if isinstance(pt_raw, Mapping) else None
    return CatalogCard(
        raw_name=raw_name,
        resource_uid=uid,
        template_name=tname,
        template_kind=tkind,
        is_app=is_app_wf,
        workflow_uid="",
        title=title,
        description=desc,
        date=date_s,
        open_source=open_src,
        output_type=out_type,
        input_modalities=in_mods,
        inputs_str=in_str,
        search_visibility=vis,
        task_category=task_cat,
        aliases=aliases,
        sample_searches=samples,
        models=models,
        supported_versions=sv,
        tags=tags,
        requires_hf_auth=req_hf,
        hardware=hw,
        editorial_boost_json=eb_json,
        content_hash=chash,
        workflow_sha256=wf_sha,
        available_surfaces=surfaces,
        task_text=task_text,
        name_text=name_text,
        embed_fingerprint=compute_embed_fingerprint(task_text, name_text),
        min_comfyui_version=min_cv,
        prompt_target=pt_val,
        size_bytes=size_bytes,
        graph_input_modalities=graph_inputs,
    )


def _normalize_app_slug(raw_slug: str) -> str:
    return raw_slug.strip().removeprefix("/hub/apps/").removeprefix("app:").strip("/")


def _merge_app_records(
    app_items: Sequence[Mapping[str, object]],
    apps_json: Sequence[Mapping[str, object]],
) -> tuple[list[tuple[str, str, dict[str, object], dict[str, object], bool]], set[str]]:
    by_uid: dict[str, tuple[str, dict[str, object], dict[str, object], bool]] = {}
    slug_to_uid: dict[str, str] = {}
    inactive_uids: set[str] = set()

    for item in app_items:
        uid = _str_or_empty(item.get("uid"))
        if item.get("deleted") is True or item.get("enabled") is False:
            if uid:
                inactive_uids.add(uid)
            continue
        data_raw = item.get("data")
        doc = dict(cast(Mapping[str, object], data_raw)) if isinstance(data_raw, Mapping) else {}
        slug = _normalize_app_slug(_first_non_empty(doc.get("slug"), item.get("slug")))
        eff_uid = uid or (f"app:{slug}" if slug else "")
        if not eff_uid or not slug:
            continue
        by_uid[eff_uid] = (slug, doc, {}, True)
        slug_to_uid[slug] = eff_uid

    for app_entry in apps_json:
        slug = _normalize_app_slug(_first_non_empty(app_entry.get("id"), app_entry.get("slug")))
        uid = _first_non_empty(app_entry.get("uid"), slug_to_uid.get(slug, ""))
        eff_uid = uid or (f"app:{slug}" if slug else "")
        if not eff_uid or not slug or eff_uid in inactive_uids:
            continue
        if eff_uid in by_uid:
            prev_slug, prev_doc, _, _ = by_uid[eff_uid]
            by_uid[eff_uid] = (prev_slug or slug, prev_doc, dict(app_entry), True)
        else:
            by_uid[eff_uid] = (slug, {}, dict(app_entry), True)

    merged = [
        (uid, rec[0], rec[1], rec[2], rec[3])
        for uid, rec in sorted(by_uid.items(), key=lambda kv: (kv[1][0], kv[0]))
        if uid not in inactive_uids
    ]
    return merged, inactive_uids


def _build_app_cards(
    raw: _RawCatalogPayloads,
    taxonomy: TaxonomyConfig,
    overlay_map: Mapping[str, Mapping[str, object]],
    seen_uids: set[str],
) -> tuple[
    list[CatalogCard],
    set[str],
    set[str],
    set[str],
    set[str],
    set[str],
    set[str],
]:
    merged_apps, _ = _merge_app_records(raw.app_items, raw.apps_json)
    cards: list[CatalogCard] = []
    active_uids: set[str] = set()
    active_names: set[str] = set()
    hidden_uids: set[str] = set()
    hidden_names: set[str] = set()
    hub_only_uids: set[str] = set()
    hub_only_names: set[str] = set()

    for uid, slug, doc, app_json, from_desktop_endpoint in merged_apps:
        if uid in seen_uids:
            continue
        raw_name = f"app:{slug}"
        ov = _lookup_overlay(overlay_map, uid, raw_name, slug)
        active_uids.add(uid)
        active_names.add(raw_name)
        active_names.add(slug)

        explicit_surfaces = _as_str_tuple(ov.get("available_surfaces", doc.get("available_surfaces")))
        surfaces_set: set[str]
        if explicit_surfaces:
            surfaces_set = set(explicit_surfaces)
        elif from_desktop_endpoint:
            surfaces_set = {"desktop_starters"}
        else:
            surfaces_set = set()

        if not (surfaces_set & SEARCHABLE_SURFACES):
            hub_only_uids.add(uid)
            hub_only_names.add(raw_name)
            continue

        raw_vis = _first_non_empty(
            ov.get("search_visibility"),
            doc.get("search_visibility"),
            app_json.get("search_visibility"),
            "generic",
        )
        vis = _resolve_visibility(raw_vis, taxonomy, uid, raw_name, slug, is_app=True)
        if vis == "hidden":
            hidden_uids.add(uid)
            hidden_names.add(raw_name)
            continue

        cards.append(
            _map_one_app_card(
                uid=uid,
                slug=slug,
                raw_name=raw_name,
                vis=vis,
                surfaces=tuple(sorted(surfaces_set)),
                doc=doc,
                app_json=app_json,
                ov=ov,
                taxonomy=taxonomy,
            )
        )
    return cards, active_uids, active_names, hidden_uids, hidden_names, hub_only_uids, hub_only_names


def _map_one_app_card(  # noqa: PLR0913
    *,
    uid: str,
    slug: str,
    raw_name: str,
    vis: SearchVisibility,
    surfaces: tuple[str, ...],
    doc: Mapping[str, object],
    app_json: Mapping[str, object],
    ov: Mapping[str, object],
    taxonomy: TaxonomyConfig,
) -> CatalogCard:
    title = _first_non_empty(ov.get("title"), doc.get("title"), app_json.get("title"), slug)
    desc = _first_non_empty(
        ov.get("description"), doc.get("description"), app_json.get("blurb"), app_json.get("description")
    )
    date_s = _first_non_empty(ov.get("date"), doc.get("date"), app_json.get("date"))
    aliases = _dedup_strs(
        _as_str_tuple(ov.get("aliases")),
        _as_str_tuple(doc.get("aliases")),
        _as_str_tuple(app_json.get("aliases")),
        taxonomy.aliases.get(raw_name, ()),
        taxonomy.aliases.get(slug, ()),
    )
    samples = _dedup_strs(
        _as_str_tuple(ov.get("sample_searches")),
        _as_str_tuple(doc.get("sample_searches")),
        _as_str_tuple(app_json.get("sample_searches")),
    )
    tags = _dedup_strs(
        _as_str_tuple(ov.get("tags")),
        _as_str_tuple(doc.get("tags")),
        _as_str_tuple(app_json.get("tags")),
    )
    models = _extract_models(doc, app_json, ov)
    sv = _dedup_strs(
        _as_str_tuple(ov.get("supported_versions")),
        taxonomy.supported_versions.get(raw_name, ()),
        taxonomy.supported_versions.get(slug, ()),
    )
    task_cat = _first_non_empty(ov.get("task_category"), doc.get("task_category"), app_json.get("task_category"))
    mod_override_app = taxonomy.modality_overrides.get(raw_name) or taxonomy.modality_overrides.get(slug)
    out_type = infer_output_type(
        raw_name,
        explicit=(mod_override_app, ov.get("output_type"), doc.get("output_type"), app_json.get("output_type")),
        task_category=task_cat,
        tags=tags,
    )
    if not samples:
        samples = _synthesize_app_sample_searches(title, desc, task_cat, out_type)
    graph_app = ov.get("workflow") or ov.get("graph") or doc.get("workflow") or doc.get("graph")
    graph_inputs_app = extract_graph_input_modalities(graph_app)
    in_mods, in_str = _derive_modalities_and_inputs_sig(
        ov.get("input_modalities", doc.get("input_modalities", app_json.get("input_modalities"))),
        None,
        raw_name=raw_name,
        output_type=out_type,
        task_category=task_cat,
        title=title,
        graph_input_modalities=graph_inputs_app,
    )
    parsed_hw = _parse_hardware(ov.get("hardware"), doc.get("hardware"), app_json.get("hardware"))
    wf_uid = _first_non_empty(ov.get("workflow_uid"), doc.get("workflow_uid"), app_json.get("workflow_uid"))
    tname = _first_non_empty(ov.get("template_name"), doc.get("template_name"), app_json.get("template_name"))
    if tname in (slug, raw_name):
        tname = ""
    open_src = _first_non_none_bool(
        ov.get("open_source"),
        doc.get("open_source"),
        app_json.get("open_source"),
        app_json.get("openSource"),
        default=True,
    )
    size_bytes_app = _first_positive_bytes(ov.get("size"), doc.get("size"), app_json.get("size"))
    hw = estimate_hardware_metadata(
        parsed_hw,
        raw_name=raw_name,
        open_source=open_src,
        vram_bytes=_first_positive_bytes(ov.get("vram"), doc.get("vram"), app_json.get("vram")),
        size_bytes=size_bytes_app,
    )
    req_hf = _first_non_none_bool(
        ov.get("requires_hf_auth"),
        doc.get("requires_hf_auth"),
        app_json.get("requires_hf_auth"),
        app_json.get("requiresHfAuth"),
        default=False,
    )
    eb_json = _serialize_editorial_boost(
        ov.get("editorial_boost"), doc.get("editorial_boost"), app_json.get("editorial_boost")
    )
    wf_sha = _normalize_workflow_sha256(
        ov.get("workflow_sha256"), doc.get("workflow_sha256"), app_json.get("workflow_sha256")
    )

    task_parts = [
        p
        for p in (
            title,
            desc,
            " ".join(samples),
            " ".join(aliases),
            " ".join(tags),
            task_cat.replace("_", " "),
        )
        if p
    ]
    name_parts = [
        p
        for p in (
            title,
            slug.replace("-", " ").replace("_", " "),
            " ".join(models),
            " ".join(sv),
            " ".join(aliases),
        )
        if p
    ]
    task_text = scrub_model_terms_from_task_text(
        task_parts,
        models=models,
        supported_versions=sv,
        aliases=aliases,
        fallback=out_type,
    )
    name_text = " | ".join(name_parts)
    chash = _compute_content_hash(
        (ov.get("content_hash"), doc.get("content_hash"), app_json.get("content_hash")),
        {
            "uid": uid,
            "raw_name": raw_name,
            "kind": "app",
            "vis": vis,
            "open_source": open_src,
            "requires_hf_auth": req_hf,
            "output_type": out_type,
            "inputs_str": in_str,
            "hardware": hw.to_dict(),
            "workflow_uid": wf_uid,
            "workflow_sha256": wf_sha,
            "task_text": task_text,
            "name_text": name_text,
        },
    )
    min_cv_app = _first_non_empty(
        ov.get("min_comfyui_version"),
        doc.get("min_comfyui_version"),
        app_json.get("min_comfyui_version"),
        app_json.get("comfyuiVersion"),
        hw.min_comfyui_version,
    )
    pt_app_raw = ov.get("prompt_target") or doc.get("prompt_target") or app_json.get("prompt_target")
    pt_app = dict(cast(Mapping[str, object], pt_app_raw)) if isinstance(pt_app_raw, Mapping) else None
    return CatalogCard(
        raw_name=raw_name,
        resource_uid=uid,
        template_name=tname,
        template_kind="app",
        is_app=True,
        workflow_uid=wf_uid,
        title=title,
        description=desc,
        date=date_s,
        open_source=open_src,
        output_type=out_type,
        input_modalities=in_mods,
        inputs_str=in_str,
        search_visibility=vis,
        task_category=task_cat,
        aliases=aliases,
        sample_searches=samples,
        models=models,
        supported_versions=sv,
        tags=tags,
        requires_hf_auth=req_hf,
        hardware=hw,
        editorial_boost_json=eb_json,
        content_hash=chash,
        workflow_sha256=wf_sha,
        available_surfaces=surfaces,
        task_text=task_text,
        name_text=name_text,
        embed_fingerprint=compute_embed_fingerprint(task_text, name_text),
        min_comfyui_version=min_cv_app,
        prompt_target=pt_app,
        size_bytes=size_bytes_app,
        graph_input_modalities=graph_inputs_app,
    )


def _derive_snapshot_id(
    *,
    explicit_snapshot_id: str | None,
    authority_token: str | None,
    templates_snapshot_id: str | None,
    overlay_sha256: str | None,
    cards: Sequence[CatalogCard],
) -> str:
    if explicit_snapshot_id is not None:
        cleaned = explicit_snapshot_id.strip().lower()
        if not HEX16_RE.match(cleaned):
            raise CCCClientError(f"snapshot_id {explicit_snapshot_id!r} must be 16 lowercase hex chars")
        return cleaned

    base_hex = ""
    if authority_token and len(authority_token) >= 16 and HEX_ANY_RE.match(authority_token[:16].lower()):
        base_hex = authority_token[:16].lower()
    elif (
        templates_snapshot_id
        and len(templates_snapshot_id) >= 16
        and HEX_ANY_RE.match(templates_snapshot_id[:16].lower())
    ):
        base_hex = templates_snapshot_id[:16].lower()

    if base_hex and overlay_sha256 is None:
        return base_hex

    h = hashlib.sha256()
    if base_hex:
        h.update(f"base:{base_hex}\n".encode())
    if overlay_sha256:
        h.update(f"overlay:{overlay_sha256}\n".encode())
    for card in cards:
        h.update(f"{card.resource_uid}:{card.raw_name}:{card.content_hash}:{card.workflow_sha256}\n".encode())
    return h.hexdigest()[:16]


def _assemble_snapshot(
    raw: _RawCatalogPayloads,
    taxonomy: TaxonomyConfig,
    *,
    overlay_path: Path | None = None,
    explicit_snapshot_id: str | None = None,
) -> CatalogSnapshot:
    overlay_map, overlay_sha = _load_overlay_map(overlay_path)

    wf_cards, wf_act_u, wf_act_n, wf_hid_u, wf_hid_n, wf_hub_u, wf_hub_n = _build_workflow_cards(
        raw, taxonomy, overlay_map
    )
    seen_wf_uids = set(wf_act_u)
    app_cards, app_act_u, app_act_n, app_hid_u, app_hid_n, app_hub_u, app_hub_n = _build_app_cards(
        raw, taxonomy, overlay_map, seen_wf_uids
    )

    sorted_wf = sorted(wf_cards, key=lambda c: (c.raw_name, c.resource_uid))
    sorted_apps = sorted(app_cards, key=lambda c: (c.raw_name, c.resource_uid))
    all_cards = tuple(sorted_wf + sorted_apps)
    if not all_cards:
        raise CCCClientError("catalog snapshot yielded 0 searchable workflow or App cards")

    auth_tok: str | None = None
    live_rev = 0
    if raw.authority is not None:
        tok_s = _str_or_empty(raw.authority.get("token")).lower()
        if tok_s:
            auth_tok = tok_s
        rev_raw = raw.authority.get("revision_id")
        if isinstance(rev_raw, int) and rev_raw >= 0:
            live_rev = rev_raw

    snap_id = _derive_snapshot_id(
        explicit_snapshot_id=explicit_snapshot_id,
        authority_token=auth_tok,
        templates_snapshot_id=raw.templates_snapshot_id,
        overlay_sha256=overlay_sha,
        cards=all_cards,
    )
    return CatalogSnapshot(
        snapshot_id=snap_id,
        live_rev=live_rev,
        authority_token=auth_tok,
        cards=all_cards,
        active_uids=frozenset(wf_act_u | app_act_u),
        active_names=frozenset(wf_act_n | app_act_n),
        hidden_uids=frozenset(wf_hid_u | app_hid_u),
        hidden_names=frozenset(wf_hid_n | app_hid_n),
        hub_only_uids=frozenset(wf_hub_u | app_hub_u),
        hub_only_names=frozenset(wf_hub_n | app_hub_n),
        overlay_sha256=overlay_sha,
    )


def fetch_ccc_snapshot(  # noqa: PLR0913
    ccc_base_url: str,
    taxonomy: TaxonomyConfig,
    *,
    locales: Sequence[str] = ("en", "zh"),
    overlay_path: Path | None = None,
    snapshot_id: str | None = None,
    timeout_s: float = DEFAULT_HTTP_TIMEOUT_S,
) -> CatalogSnapshot:
    """Fetch live CCC workflows and Desktop Starter Apps and map onto sorted ``CatalogCard``s."""
    base = ccc_base_url.strip().rstrip("/")
    if not base:
        raise CCCClientError("ccc_base_url must be non-empty")

    auth_obj, _ = _http_get_json(f"{base}/api/v1/catalog/public-authority", timeout_s=timeout_s, allow_404=True)
    authority = cast(Mapping[str, object], auth_obj) if isinstance(auth_obj, Mapping) else None

    eff_locales = tuple(dict.fromkeys(["en", *(loc.strip() for loc in locales if loc.strip())]))
    templates_by_locale: dict[str, dict[str, dict[str, object]]] = {loc: {} for loc in eff_locales}
    template_surfaces: dict[str, set[str]] = {}
    templates_snapshot_id: str | None = None

    for surface in TEMPLATE_SURFACES:
        for loc in eff_locales:
            q = urllib.parse.urlencode({"surface": surface, "view": "full", "locale": loc})
            url = f"{base}/api/v1/catalog/templates?{q}"
            payload, hdrs = _http_get_json(url, timeout_s=timeout_s, allow_404=(loc != "en"))
            if payload is None:
                continue
            sid = _collect_templates_from_view_full(
                payload,
                surface,
                templates_by_locale[loc],
                template_surfaces,
            )
            hdr_sid = _str_or_empty(hdrs.get("x-catalog-snapshot"))
            if templates_snapshot_id is None:
                templates_snapshot_id = sid or (hdr_sid if hdr_sid else None)

    wf_items = _fetch_paginated_items(base, "workflow", timeout_s=timeout_s, optional=True)
    app_items = _fetch_paginated_items(base, "app", surface="desktop_starters", timeout_s=timeout_s, optional=True)

    apps_json_payload, _ = _http_get_json(f"{base}/apps/apps.json", timeout_s=timeout_s, allow_404=True)
    apps_json = _as_mapping_list(apps_json_payload)

    raw = _RawCatalogPayloads(
        authority=authority,
        templates_by_locale=templates_by_locale,
        template_surfaces=template_surfaces,
        templates_snapshot_id=templates_snapshot_id,
        workflow_items=wf_items,
        app_items=app_items,
        apps_json=apps_json,
    )
    return _assemble_snapshot(
        raw,
        taxonomy,
        overlay_path=overlay_path,
        explicit_snapshot_id=snapshot_id,
    )


def _as_mapping_list(val: object) -> list[Mapping[str, object]]:
    if not isinstance(val, list):
        return []
    return [cast(Mapping[str, object], x) for x in cast(list[object], val) if isinstance(x, Mapping)]


def _collect_fixture_templates(
    doc: Mapping[str, object],
    templates_by_locale: dict[str, dict[str, dict[str, object]]],
    template_surfaces: dict[str, set[str]],
    initial_snapshot_id: str | None,
) -> str | None:
    snap_id = initial_snapshot_id
    raw_templates = doc.get("templates")
    if isinstance(raw_templates, Mapping):
        for surf, surf_payload in cast(Mapping[str, object], raw_templates).items():
            sid = _collect_templates_from_view_full(
                surf_payload,
                surf,
                templates_by_locale["en"],
                template_surfaces,
            )
            if snap_id is None and sid:
                snap_id = sid
    elif isinstance(raw_templates, list):
        for tmpl in _as_mapping_list(doc.get("templates")):
            t_copy = dict(tmpl)
            uid = _first_non_empty(
                t_copy.get("uid"),
                t_copy.get("resource_uid"),
                t_copy.get("name"),
                t_copy.get("template_name"),
            )
            if not uid:
                continue
            t_copy.setdefault("uid", uid)
            templates_by_locale["en"][uid] = t_copy
            raw_surfs = t_copy.get("available_surfaces", t_copy.get("availableSurfaces"))
            surfs = _as_str_tuple(raw_surfs) or ("local_templates",)
            template_surfaces.setdefault(uid, set()).update(surfs)

    zh_templates = doc.get("templates_zh")
    if isinstance(zh_templates, Mapping):
        templates_by_locale["zh"] = {}
        for surf, surf_payload in cast(Mapping[str, object], zh_templates).items():
            _collect_templates_from_view_full(surf_payload, surf, templates_by_locale["zh"], template_surfaces)
    return snap_id


def load_fixture_snapshot(
    fixture_path: Path,
    taxonomy: TaxonomyConfig,
    *,
    overlay_path: Path | None = None,
    snapshot_id: str | None = None,
) -> CatalogSnapshot:
    """Load an offline CCC catalog fixture JSON and map onto sorted ``CatalogCard``s."""
    if not fixture_path.is_file():
        raise CCCClientError(f"missing CCC fixture file: {fixture_path}")
    try:
        parsed = cast(object, json.loads(fixture_path.read_text(encoding="utf-8")))
    except (OSError, ValueError) as e:
        raise CCCClientError(f"{fixture_path}: invalid JSON fixture: {e}") from e
    if not isinstance(parsed, Mapping):
        raise CCCClientError(f"{fixture_path}: fixture root must be a JSON object")
    doc = cast(Mapping[str, object], parsed)

    auth_raw = doc.get("authority")
    authority: dict[str, object] = dict(cast(Mapping[str, object], auth_raw)) if isinstance(auth_raw, Mapping) else {}
    if "live_rev" in doc and "revision_id" not in authority:
        authority["revision_id"] = doc["live_rev"]
    if "authority_token" in doc and "token" not in authority:
        authority["token"] = doc["authority_token"]

    templates_by_locale: dict[str, dict[str, dict[str, object]]] = {"en": {}}
    template_surfaces: dict[str, set[str]] = {}
    templates_snapshot_id = _collect_fixture_templates(
        doc,
        templates_by_locale,
        template_surfaces,
        _str_or_empty(doc.get("snapshot_id")) or None,
    )

    raw = _RawCatalogPayloads(
        authority=authority if authority else None,
        templates_by_locale=templates_by_locale,
        template_surfaces=template_surfaces,
        templates_snapshot_id=templates_snapshot_id,
        workflow_items=_as_mapping_list(doc.get("workflow_items", doc.get("workflows"))),
        app_items=_as_mapping_list(doc.get("app_items")),
        apps_json=_as_mapping_list(doc.get("apps")),
    )
    return _assemble_snapshot(
        raw,
        taxonomy,
        overlay_path=overlay_path,
        explicit_snapshot_id=snapshot_id,
    )
