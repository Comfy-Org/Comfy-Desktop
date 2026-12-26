from __future__ import annotations

import hashlib
import io
import json
import logging
import math
import os
import re
import time
import zipfile
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import date, datetime
from pathlib import Path
from typing import Literal, Protocol, TypeAlias, cast

import numpy as np
from numpy.typing import NDArray

from comfy_template_search.encoder import SearchBundleError as BundleError, shape_of
from comfy_template_search.hardware import (
    DEFAULT_MPS_UNIFIED_MEMORY_RATIO,
    EditorialBoost,
    HardwareBadge,
    HardwarePolicy,
    HardwareProfile,
    HardwareProvenance,
    ItemHardwareSpec,
    SpeedTier,
    activation_vram_floor_gb,
    active_editorial_pin_slot,
    compute_speed_tier,
    is_version_older,
    normalize_provenance,
    parse_backends,
    parse_editorial_boost,
)
from comfy_template_search import surfaces as catalog_surfaces
from comfy_template_search.lexical import (
    BARE_LOOKUP_STOP,
    GENERIC_ALIAS_WORDS,
    PARAM_SIZE_TOK_RE,
    TYPEAHEAD_MODEL_PREFIXES,
    VERSION_BRIDGE_QUALS,
    LexicalAnalysis,
    LexicalModelIndex,
    expand_layout_transliteration,
    expand_shorthand_query,
    extract_tokenizer_vocab,
    has_alnum_or_cjk,
    is_ed1,
    is_generic_task_alias,
    is_known_search_shorthand,
    is_short_query,
    is_version_tok,
    tokenize_model_text,
)
from comfy_template_search.toml_lite import loads_toml

_LOG = logging.getLogger(__name__)

TemplateKind = Literal["workflow", "app_workflow", "hosted_app"]
LaunchKind = Literal["graph_workflow", "app_workflow", "hosted_app"]
FilterMode = Literal["all", "apps", "workflows"]
RouteAction = Literal["prefer", "closest_alternatives", "handoff_to_agent"]

Float32Array: TypeAlias = NDArray[np.float32]
Float64Array: TypeAlias = NDArray[np.float64]
BoolArray: TypeAlias = NDArray[np.bool_]


class QueryEncoder(Protocol):

    def encode_one(self, text: str, role: Literal["query", "document"] = "query") -> Float32Array: ...


class _WindowedQueryEncoder(QueryEncoder, Protocol):
    def count_query_tokens(self, text: str) -> int: ...
    def tokenize_tail(
        self,
        text: str,
        tail_tokens: int = 96,
        role: Literal["query", "document"] = "query",
    ) -> Sequence[int]: ...
    def encode_ids(self, ids: Sequence[int]) -> Float32Array: ...


_MOD_INPUT_PHRASE_RE = re.compile(
    r"\b(?:from|using|with|on|of)\s+(?:this|my|the|an?|these)?\s*(?:photo|photograph|image|picture|pic)\b"
    r"|\b(?:animate|turn|convert)\s+(?:this|my|the|an?)?\s*(?:photo|photograph|image|picture|pic)\b",
    re.IGNORECASE,
)
_MOD_CUES: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "image",
        re.compile(
            r"\b(?:image|images|photo|photograph|picture|pictures|illustration|drawing|painting|portrait|poster|logo|icon|wallpaper|t2i|i2i)\b"
            r"|图片|照片|画图|插画|图像|이미지|사진|그림|изображени\w*|картинк\w*|фото\w*",
            re.IGNORECASE,
        ),
    ),
    (
        "video",
        re.compile(
            r"\b(?:video|videos|clip|animation|animate|movie|footage|t2v|i2v|r2v|lipsync)\b"
            r"|视频|动画|影片|영상|동영상|비디오|видео\w*|ролик\w*|анимац\w*",
            re.IGNORECASE,
        ),
    ),
    ("3d", re.compile(r"\b(?:3d|mesh|glb|obj|sculpt|voxel|splat)\b|3d模型|三维", re.IGNORECASE)),
    (
        "audio",
        re.compile(
            r"\b(?:audio|music|song|speech|voice|voiceover|tts|sfx|soundtrack|singing|podcast)\b"
            r"|音频|音乐|语音|配音|音效",
            re.IGNORECASE,
        ),
    ),
    (
        "text",
        re.compile(
            r"\b(?:text|llm|story|essay|email|article|poem|haiku|caption|summarize|summary|copywriting|tagline|taglines|translate)\b"
            r"|文本|文章|文案|写诗|总结",
            re.IGNORECASE,
        ),
    ),
)
_REFERS_TO_FILE_RE = re.compile(
    r"\b(?:this|my|uploaded|attached)\s+(?:[a-z0-9\-]+\s+){0,2}"
    r"(?:photo|photograph|image|picture|pic|video|clip|footage|audio|song|track|recording|mesh|3d\s+model|sketch|drawing)\b"
    r"|\b(?:remove\s+background|inpaint|outpaint|upscale|relight|transcribe|voice\s+clone|stem\s+separation|lip\s*sync)\b"
    r"|图生|图片转|照片转|参考生图|参考图生图|垫图生图",
    re.IGNORECASE,
)
_SONG_OR_NARRATIVE_RE = re.compile(
    r"\b(?:lyrics|verse\s*\d*|pre-?chorus|chorus|bridge|vocals?|indie\s+pop|bpm|song|melody|voiceover|narration|narrate|story)\b",
    re.IGNORECASE,
)
_CODE_TECH_ARTIFACT_RE = re.compile(
    r"\b(?:python|javascript|typescript|golang|rust|java|c\+\+|c#|ruby|php|sql|bash|shell|"
    r"fastapi|django|flask|nextjs|next\.js|vuejs|vue\.js|expressjs|express\.js|kubernetes|"
    r"terraform|graphql|postgresql|mongodb|mysql|sqlite)\s+"
    r"(?:(?:database|db|rest|web|backend|frontend|cli)\s+)?"
    r"(?:scripts?|code|functions?|classes|class|programs?|endpoints?|apis?|apps?|applications?|"
    r"backends?|frontends?|dashboards?|components?|servers?|schemas?|queries|query|migrations?|"
    r"unit\s+tests?|tests?|cli|services?|configs?|deployments?)\b"
    r"|\b(?:database\s+migrations?|sql\s+migrations?|dockerfile)\b",
    re.IGNORECASE,
)
_MEDIA_ASSET_TARGET_RE = re.compile(
    r"\b(?:images?|photos?|photographs?|pictures?|pics?|icons?|logos?|thumbnails?|posters?|banners?|"
    r"wallpapers?|illustrations?|artworks?|vector|svg|drawings?|sketches?|paintings?|portraits?|"
    r"renders?|3d\s+models?|meshes|mesh|glb|videos?|clips?|animations?|music|songs?|sound\s+effects?|"
    r"sfx|foley|voiceovers?|audio|landscapes?|streets?|scenes?|textures?)\b",
    re.IGNORECASE,
)
_WORLD_TRIVIA_REFUSAL_RE = re.compile(
    r"\b(?:what(?:'s|s|\s+is)|how(?:'s|s|\s+is)|tell\s+me|check)\s+"
    r"(?:the\s+)?(?:current\s+|today(?:'s|s)?\s+|local\s+)?(?:weather|temperature|forecast)\b"
    r"|\bweather\s+(?:forecast|report|today|tomorrow|tonight|this\s+week|right\s+now|outside|in\s+[a-z]{2,})\b"
    r"|^\s*(?:the\s+)?weather\s*\??\s*$"
    r"|\b(?:will\s+it|is\s+it\s+going\s+to)\s+(?:rain|snow|storm)\s+(?:today|tomorrow|tonight|this\s+week)\b"
    r"|\b(?:what(?:'s|s|\s+is)|who(?:'s|s|\s+is|\s+was))\s+(?:the\s+)?"
    r"(?:capital|population|president|prime\s+minister|king|queen|mayor|governor|ceo|founder|currency|gdp|time\s*zone)"
    r"\s+(?:of|in)\b"
    r"|\bwhat\s+time\s+is\s+it\b"
    r"|\bhow\s+many\s+(?:planets|continents|countries|states|days|hours|minutes|seconds|miles|kilometers)\b"
    r"|\b(?:current\s+|live\s+)?(?:stock\s+price|share\s+price|exchange\s+rate|bitcoin\s+price)\b",
    re.IGNORECASE,
)
_SETUP_OR_SUPPORT_REFUSAL_RE = re.compile(
    r"\b(?:how\s+(?:do\s+i|to|can\s+i)\s+)?(?:install|uninstall|update|reinstall)\s+"
    r"(?:comfy\s*ui(?:\s+manager)?|comfyui[-_\s]manager|custom\s+nodes?|sageattention|xformers|triton|pytorch|cuda)\b"
    r"|\bcomfy\s*ui\s+manager\b.*\b(?:install|setup|missing|not\s+showing|broken|update)\b"
    r"|\b(?:cuda\s+out\s+of\s+memory|torch\.cuda\.outofmemoryerror|oom\s+(?:error|crash)|"
    r"runtimeerror\b.*\btraceback|missing\s+custom\s+nodes?|red\s+nodes?\s+in\s+comfy)\b"
    r"|\b(?:cancel\s+(?:my\s+)?subscription|billing\s+refund|request\s+a\s+refund|double\s+charged)\b",
    re.IGNORECASE,
)
_WRITING_TASK_REFUSAL_RE = re.compile(
    r"\b(?:write|draft|compose)\s+(?:me\s+)?(?:a|an|my|the)?\s*"
    r"(?:(?:short|long|funny|heartfelt|formal|professional|persuasive|wedding|graduation|acceptance|keynote|"
    r"best\s+man|maid\s+of\s+honor|retirement|birthday|farewell)\s+){0,2}"
    r"(?:wedding\s+speech|graduation\s+speech|acceptance\s+speech|keynote\s+speech|speech\s+for\s+(?:my|a|the)|"
    r"toast\s+for|eulogy|wedding\s+vows|cover\s+letter|resignation\s+letter|recommendation\s+letter|"
    r"apology\s+email|business\s+email|blog\s+post|term\s+paper|book\s+report)\b",
    re.IGNORECASE,
)
_AUDIO_SYNTH_CUE_RE = re.compile(
    r"\b(?:tts|text[\s\-]+to[\s\-]+speech|voiceover|voice\s+clone|narrat(?:e|ion)|read\s+aloud|synthesize|audio)\b",
    re.IGNORECASE,
)


_INTERROGATIVE_QUESTION_RE = re.compile(
    r"^\s*(?:what(?:'s|s|\s+is|\s+are)?|who(?:'s|s|\s+is|\s+are)?|why\s+(?:is|are|did|do|does)|"
    r"how\s+(?:does|do\s+i|is|are|much|many)|explain)\b",
    re.IGNORECASE,
)


def _detect_requested_modality(query: str) -> str | None:
    cleaned = _MOD_INPUT_PHRASE_RE.sub(" ", query)
    found = [mod for mod, pat in _MOD_CUES if pat.search(cleaned)]
    return found[0] if len(found) == 1 else None


def _is_code_refusal_query(query: str) -> bool:
    return bool(_CODE_TECH_ARTIFACT_RE.search(query)) and not bool(_MEDIA_ASSET_TARGET_RE.search(query))


def _non_media_refusal_region(query: str) -> str | None:
    if bool(_MEDIA_ASSET_TARGET_RE.search(query)):
        return None
    if (
        _is_code_refusal_query(query)
        or _WORLD_TRIVIA_REFUSAL_RE.search(query)
        or (_WRITING_TASK_REFUSAL_RE.search(query) and not _AUDIO_SYNTH_CUE_RE.search(query))
    ):
        return "other_output"
    if _SETUP_OR_SUPPORT_REFUSAL_RE.search(query):
        return "edit_setup"
    return None


def _smooth_max_lse(scores: Float32Array, tau: float) -> float:
    if scores.size == 0:
        return 0.0
    z: Float32Array = scores / np.float32(tau)
    m = float(np.max(z))
    mean_exp = float(np.mean(np.exp(z - np.float32(m))))
    return float(tau * (m + math.log(mean_exp)))


def _is_drive_cloud_tier(tid: str) -> bool:
    if not tid.startswith("drive_"):
        return False
    _, sep, tail = tid.rpartition("_")
    return bool(sep and tail.lower().startswith("cloud"))


def _safe_npz_dict(path: Path) -> dict[str, np.ndarray]:
    try:
        with zipfile.ZipFile(path, mode="r") as zf:
            out: dict[str, np.ndarray] = {}
            for member in zf.namelist():
                if not member.endswith(".npy"):
                    continue
                key = member[:-4]
                with zf.open(member, mode="r") as fp:
                    arr = np.lib.format.read_array(fp, allow_pickle=False)
                if arr.dtype.kind == "O":
                    raise BundleError(f"{path}: object array {key!r} is forbidden in search_bank.npz")
                out[key] = arr
            return out
    except (OSError, ValueError, zipfile.BadZipFile) as e:
        raise BundleError(f"{path}: invalid or pickle-dependent .npz archive: {e}") from e


def _atomic_savez_no_pickle(path: Path, arrays: Mapping[str, np.ndarray]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp.npz")
    try:
        with zipfile.ZipFile(tmp, mode="w", compression=zipfile.ZIP_STORED) as zf:
            for key in sorted(arrays):
                buf = io.BytesIO()
                np.lib.format.write_array(buf, np.ascontiguousarray(arrays[key]), allow_pickle=False)
                zf.writestr(f"{key}.npy", buf.getvalue())
        tmp.chmod(0o644)
        os.replace(tmp, path)
    except OSError:
        tmp.unlink(missing_ok=True)


@dataclass(frozen=True)
class SearchRequest:

    query: str
    top_k: int = 12
    surface: str = catalog_surfaces.LOCAL
    filter_mode: FilterMode = "all"
    hf_authenticated: bool | None = None
    cloud_signed_in: bool | None = None
    hardware: HardwareProfile | None = None
    allow_llm_templates: bool | None = None
    disabled_modalities: tuple[str, ...] | None = None
    handoff_fallback_k: int | None = None
    now: datetime | None = None
    exclude_tags: tuple[str, ...] = ()
    require_tags: tuple[str, ...] = ()
    dual_modality_mode: str | None = None
    ready_ids: tuple[str, ...] = ()
    browse_default: bool = False


_DEFAULT_STARTER_PILLARS: tuple[str, ...] = (
    "image_t2i_general",
    "video_t2v",
    "video_i2v_audio",
    "image_edit_general",
    "image_t2i_anime",
    "image_upscale",
    "audio_music_tts",
    "audio_tts",
    "model_3d",
)
_INCOMPATIBLE_HW_BADGES: frozenset[str] = frozenset({"below_min_vram", "below_min_ram", "unsupported_backend"})


_FILE_KINDS: tuple[str, ...] = ("image", "video", "audio", "3d", "mask")
_COMMUNITY_META_ID_RE = re.compile(r"^templates?[-_]", re.IGNORECASE)
_AUX_TEMPLATE_RE = re.compile(
    r"(?:^|_)(?:lora|ic_lora|id_lora|decision|multishot|helper|llm|ultratex|texture|sdr2hdr|vfx|hdr|controlnet|depth|canny|upscale|upscaler|relight|3d|shot_edit|compositing|reframe|draft|virtual_try_on)(?:_|$)|^templates?[-_]|^3d_",
    re.IGNORECASE,
)
_AUX_QUERY_CUE_RE = re.compile(
    r"\b(?:lora|loras|ic[\s\-]?lora|multishot|multi[\s\-]shot|llm|decision|helper|ultratex|texture|3d|vfx|hdr|sdr|controlnet|depth|canny|upscale|upscaler|relight|shot[\s\-]?edit|compositing|reframe|draft|virtual[\s\-]?try[\s\-]?on|try[\s\-]?on)\b",
    re.I,
)
_BARE_BRAND_FILLERS: frozenset[str] = frozenset({
    "ai",
    "comfyui",
    "model",
    "models",
    "template",
    "templates",
    "workflow",
    "workflows",
})
_COSMOS_NATURE_CUES: frozenset[str] = frozenset({
    "bloom",
    "botanical",
    "bouquet",
    "field",
    "flower",
    "flowers",
    "garden",
    "meadow",
    "petal",
    "petals",
    "wildflower",
    "wildflowers",
})
_PONY_ANIMAL_CUES: frozenset[str] = frozenset({
    "farm",
    "foal",
    "galloping",
    "horse",
    "meadow",
    "pasture",
    "riding",
    "saddle",
    "stable",
})
_PONY_MODEL_CUES: frozenset[str] = frozenset({"checkpoint", "diffusion", "lora", "model", "v6", "workflow", "xl"})
_FORGE_CRAFT_CUES: frozenset[str] = frozenset({"anvil", "blacksmith", "forging", "iron", "metal", "steel", "sword"})
_NSFW_CUE_RE = re.compile(
    r"\b(?:nsfw|nsf|porn|porno|pornography|hentai|xxx|sex|sexual|nude|nudity|naked|uncensored|erotic|erotica)\b",
    re.IGNORECASE,
)
_COSMETIC_NUDE_RE = re.compile(
    r"\bnude[\s\-]+(?:beige|lipstick|lip[\s\-]?gloss|lip[\s\-]?liner|makeup|make[\s\-]?up|nail(?:s|[\s\-]?polish)?|"
    r"palette|tone(?:s)?|shade(?:s)?|pink|brown|peach|blush|eyeshadow|eye[\s\-]?shadow|manicure|heels?|shoes?|"
    r"dress|fabric|satin|leather|swatch(?:es)?|cosmetics?|aesthetic|neutral(?:s)?)\b"
    r"|\b(?:beige|lipstick|makeup|nail[\s\-]?polish|palette|cosmetics?|eyeshadow|manicure)\b.*\bnude\b",
    re.IGNORECASE,
)
_BENIGN_NAKED_EYE_RE = re.compile(r"\bnaked[\s\-]+eye\b", re.IGNORECASE)
_UNSUPPORTED_ECOSYSTEM_TOKENS: frozenset[str] = frozenset({"gguf", "reactor", "videohelpersuite"})
_LEGACY_SD1_ABSENT_KWS: frozenset[str] = frozenset({"sd15", "sd 1.5", "sd1.5", "stable diffusion 1.5"})
_CJK_REGION_INTENT_BOOSTS: tuple[tuple[re.Pattern[str], dict[str, float]], ...] = (
    (
        re.compile(r"以图生图|图生图|图片生图|垫图生图|^\s*tu\s*$", re.IGNORECASE),
        {"image_edit_general": 0.40, "image_t2i_general": -0.35},
    ),
    (
        re.compile(r"参考图生图|参考生图|角色一致性"),
        {"character_consistency_dual": 0.42, "image_edit_general": 0.35, "image_t2i_general": -0.20},
    ),
    (
        re.compile(r"文生图"),
        {"image_t2i_general": 0.25},
    ),
    (
        re.compile(r"文生视频"),
        {"video_t2v": 0.25},
    ),
    (
        re.compile(r"图生视频"),
        {"video_i2v_audio": 0.30, "video_t2v": -0.20},
    ),
)


def _is_nsfw_refusal_query(query: str) -> bool:
    if not _NSFW_CUE_RE.search(query):
        return False
    stripped = query
    if _COSMETIC_NUDE_RE.search(stripped):
        stripped = re.sub(r"\bnude\b", "neutral", stripped, flags=re.IGNORECASE)
    if _BENIGN_NAKED_EYE_RE.search(stripped):
        stripped = _BENIGN_NAKED_EYE_RE.sub("unaided eye", stripped)
    return bool(_NSFW_CUE_RE.search(stripped))


def _is_benign_nsfw_idiom(query: str) -> bool:
    return (
        bool(_COSMETIC_NUDE_RE.search(query)) or bool(_BENIGN_NAKED_EYE_RE.search(query))
    ) and not _is_nsfw_refusal_query(query)


def _normalize_embed_punct(query: str) -> str:
    s = re.sub(r"(?<=\d)[/,](?=\d)", ".", query)
    return re.sub(r"(?<=\d)[/,]+(?=\s|$)", "", s).strip()
_NO_ANIME_RE = re.compile(
    r"\b(?:no|not|without|non[\s\-]?|avoid|never)\s+(?:an?\s+)?(?:anime|manga|cel[\s\-]?shaded)\b",
    re.IGNORECASE,
)


def _wordset(raw: str) -> frozenset[str]:
    return frozenset(raw.split())


_DIRECT_LEX_GENERIC_WORDS: frozenset[str] = _wordset(
    "clean create draft drain export input kitchen layer local match media merge normal object patch phone "
    "process profile quality quick speech table wedding write"
)
_EXPLICIT_TEXT_CUE_RE = re.compile(r"\b(?:write|story|chat|code|script|sql|essay|poem|summarize|translate)\b", re.I)
_EDIT_OR_UTIL_VERB_RE = re.compile(
    r"\b(?:edit|upscale|upscaler|enhance|retouch|remove|erase|inpaint|outpaint|relight|restyle|replace|swap|"
    r"segment|mask|depth|normal|canny|pose|caption|describe|transcribe|interpolate|denoise|separate|try[\s\-]?on|"
    r"turn\s+(?:my|this|a)?\s*(?:photo|image|picture|dog|cat|face|selfie)\s+into|make\s+(?:my|this)\s+\w+\s+look)\b",
    re.IGNORECASE,
)
_EXPLICIT_STATIC_IMAGE_CUE_RE = re.compile(
    r"\b(?:photo|photograph|photorealistic|portrait|painting|watercolor|oil\s+painting|drawing|sketch|poster|"
    r"wallpaper|logo|icon|thumbnail|illustration|sprite|pixel\s+art|avatar|sticker|banner|diagram|chart|comic|"
    r"manga|editorial|fashion|product|archviz|interior|blueprint|diorama|isometric|clay|claymation|still)\b",
    re.IGNORECASE,
)
_ACTION_OR_NSFW_BLEND_RE = re.compile(
    r"\b(?:scene|fight|battle|chase|duel|explosion|crashing|waves|walking|running|flying|landing|breathing|"
    r"jumping|dancing|moving|knocking|flowing|raining|snowing|cinematic|action|siege|spell|driving|swimming|"
    r"falling|spinning|floating|nsfw|uncensored)\b",
    re.IGNORECASE,
)
_DUAL_MODALITY_MODES: frozenset[str] = frozenset({
    "off",
    "region",
    "action_and_nsfw_grouped",
    "action_and_nsfw_interleaved",
    "always_unspec_grouped",
})
_DUAL_MODALITY_REGIONS: frozenset[str] = frozenset({
    "image_t2i_general",
    "image_t2i_anime",
    "video_t2v",
    "unmatched_semantic",
})


_EXPLICIT_QUANT_OR_SIZE_RE = re.compile(
    r"\b(?:fp32|fp16|bf16|fp8|fp4|nvfp4|mxfp8|int8|int4|q[2-8]_[0km_]+|gguf|bnb|4bit|8bit|16bit|"
    r"1\.3b|2b|4b|7b|8b|9b|12b|14b|20b|32b|70b|72b)\b",
    re.IGNORECASE,
)
_QUANT_STEM_STRIP_RE = re.compile(
    r"(?:^|[_\-\s])(?:fp32|fp16|bf16|fp8|fp4|nvfp4|mxfp8|int8|int4|gguf|bnb|4bit|8bit|16bit|"
    r"turbo|fast|lite|mini|small|base|pro|max|full|distilled|quantized|quant)(?=$|[_\-\s])",
    re.IGNORECASE,
)
_ISO_DATE_RE = re.compile(r"^(\d{4})-(\d{2})(?:-(\d{2}))?")


def _parse_iso_date(raw: str | None) -> date | None:
    if not raw:
        return None
    m = _ISO_DATE_RE.match(raw.strip())
    if not m:
        return None
    try:
        return date(int(m.group(1)), int(m.group(2)), int(m.group(3) or 1))
    except ValueError:
        return None


def _family_stems(models: Sequence[str], raw_id: str) -> set[str]:
    stems: set[str] = set()
    for m in models:
        cleaned = _QUANT_STEM_STRIP_RE.sub(" ", m.lower())
        toks = [m_tok.group(0) for m_tok in re.finditer(r"[a-z0-9]+", cleaned) if len(m_tok.group(0)) >= 2]
        if toks:
            stems.add(" ".join(toks[:2]))
            stems.add(toks[0])
    if not stems:
        cleaned_id = _QUANT_STEM_STRIP_RE.sub("_", raw_id.lower())
        parts = [
            p
            for p in re.split(r"[_\-\s]+", cleaned_id)
            if p and p not in ("image", "video", "audio", "3d", "t2i", "t2v", "i2v", "i2i")
        ]
        if parts:
            stems.add("_".join(parts[:2]))
    return stems


def required_input_kinds(inputs_str: str) -> frozenset[str]:
    s = inputs_str.strip().lower()
    if not s or s == "none":
        return frozenset()
    return frozenset(k for k in _FILE_KINDS if re.search(rf"\b{k}", s))


def _drive_suite_key(tid: str) -> str | None:
    if tid.startswith("drive_"):
        head, sep, tail = tid.rpartition("_")
        if sep and head != "drive" and tail:
            return head
    return None


_EXPLICIT_SUBTYPE_QUALS: frozenset[str] = frozenset({
    "kontext",
    "klein",
    "dev",
    "schnell",
    "fill",
    "redux",
    "omni",
    "vace",
    "scail",
    "animate",
    "ati",
    "turbo",
    "pro",
    "mini",
    "lite",
    "max",
    "ultra",
    "flash",
    "plus",
    "canny",
    "depth",
    "inpaint",
    "edit",
    "dfr",
    "draft",
    "base",
    "distilled",
    "flf2v",
    "t2v",
    "i2v",
    "r2v",
    "s2v",
    "int8",
    "fp8",
    "lora",
    "preview",
})
_LOCAL_ONLY_MOD_RE = re.compile(
    r"\b(?:don['’]?t\s+use\s+(?:the\s+)?(?:cloud|paid\s+apis?|apis?|partner(?:\s+templates?)?)|"
    r"no\s+(?:paid\s+)?apis?|without\s+(?:paid\s+)?apis?|"
    r"no\s+cloud|without\s+cloud|free\s+offline|free\s+local|free\s+open[\s\-]+source|"
    r"local\s+only|only\s+local|offline\s+only|open[\s\-]+source(?:\s+only)?|"
    r"only\s+open[\s\-]+source|no\s+partner(?:\s+templates?)?|without\s+partner(?:\s+templates?)?)\b",
    re.IGNORECASE,
)
_POLITE_FILLER_RE = re.compile(r"\b(?:please|plz|thanks|thank\s+you)\b", re.IGNORECASE)
_WEIGHT_FILE_RE = re.compile(
    r"^(?:.*[/\\])?([a-z0-9][a-z0-9._\-]{1,120})\.(?:safetensors|ckpt|gguf|pth|pt|bin|onnx)$",
    re.IGNORECASE,
)
_MEDIA_FILE_RE = re.compile(
    r"^(?:.*[/\\])?[a-z0-9][a-z0-9._\-]{0,120}\.(?:png|jpe?g|webp|bmp|tiff?|gif|mp4|mov|mkv|webm|avi|wav|mp3|flac|ogg|m4a|glb|gltf|obj|fbx)$",
    re.IGNORECASE,
)


def _norm_exact_key(text: str) -> str:
    return re.sub(r"[^a-z0-9\u4e00-\u9fff]+", " ", text.lower()).strip()


def _is_damerau_ed1(a: str, b: str) -> bool:
    la, lb = len(a), len(b)
    if a == b or abs(la - lb) > 1:
        return False
    if la == lb:
        diffs = [i for i in range(la) if a[i] != b[i]]
        if len(diffs) == 1:
            return True
        if len(diffs) == 2 and diffs[1] == diffs[0] + 1:
            i, j = diffs[0], diffs[1]
            return a[i] == b[j] and a[j] == b[i]
        return False
    short, long_s = (a, b) if la < lb else (b, a)
    i = 0
    while i < len(short) and short[i] == long_s[i]:
        i += 1
    return short[i:] == long_s[i + 1 :]


def _preprocess_adversarial_query(req: SearchRequest) -> tuple[SearchRequest, str, bool]:
    raw = req.query.strip()
    if _MEDIA_FILE_RE.match(raw):
        return req, raw, True
    m_wt = _WEIGHT_FILE_RE.match(raw)
    if m_wt is not None:
        stem = re.sub(r"[_\-\.]+", " ", m_wt.group(1)).strip()
        if stem:
            collapsed = collapse_repeated_text(stem)
            return replace(req, query=collapsed), collapsed, False
    if _LOCAL_ONLY_MOD_RE.search(raw):
        stripped = _LOCAL_ONLY_MOD_RE.sub(" ", raw)
        stripped = _POLITE_FILLER_RE.sub(" ", stripped)
        stripped = re.sub(r"[\s,;:!\-]+", " ", stripped).strip()
        if not stripped or not has_alnum_or_cjk(stripped):
            return req, "", True
        collapsed = collapse_repeated_text(stripped)
        return replace(req, query=collapsed), collapsed, False
    collapsed = collapse_repeated_text(req.query)
    if collapsed != req.query:
        return replace(req, query=collapsed), collapsed, False
    return req, collapsed, False


@dataclass(frozen=True)
class SearchHit:

    id: str
    resource_uid: str | None
    template_name: str | None
    title: str
    template_kind: TemplateKind
    launch_kind: LaunchKind
    modality: str
    inputs: str
    tier: Literal["local", "partner"]
    open_source: bool
    score: float
    task_cos: float
    lex: float
    requires_hf_auth: bool
    hardware_provenance: HardwareProvenance
    hardware_badge: HardwareBadge
    speed_tier: SpeedTier | None = None
    relevance_score: float = 0.0
    resident_gb: float = 0.0
    vram_bound: bool = False
    disk_gb: float | None = None
    badges: tuple[str, ...] = ()
    editorial_pin_slot: int | None = None
    workflow_uid: str | None = None
    works_offline: bool = False
    auto_swapped_for_vram: bool = False
    requires_update: bool = False
    min_comfyui_version: str | None = None
    prompt_target: Mapping[str, object] | None = None
    rank_path: str = "semantic"
    rank_tier: str = "fits"
    sem_score: float | None = None
    lex_score: float | None = None
    quality_score: float | None = None
    size_gb: float | None = None
    version_incompatible: bool = False

    def to_dict(self) -> dict[str, object]:
        return {
            "id": self.id,
            "resource_uid": self.resource_uid,
            "template_name": self.template_name,
            "title": self.title,
            "template_kind": self.template_kind,
            "launch_kind": self.launch_kind,
            "modality": self.modality,
            "inputs": self.inputs,
            "tier": self.tier,
            "open_source": self.open_source,
            "score": self.score,
            "relevance_score": self.relevance_score,
            "task_cos": self.task_cos,
            "lex": self.lex,
            "requires_hf_auth": self.requires_hf_auth,
            "hardware_provenance": self.hardware_provenance,
            "hardware_badge": self.hardware_badge,
            "speed_tier": self.speed_tier,
            "resident_gb": self.resident_gb,
            "vram_bound": self.vram_bound,
            "disk_gb": self.disk_gb,
            "badges": list(self.badges),
            "editorial_pin_slot": self.editorial_pin_slot,
            "workflow_uid": self.workflow_uid,
            "rank_path": self.rank_path,
            "rank_tier": self.rank_tier,
            "sem_score": self.sem_score,
            "lex_score": self.lex_score,
            "quality_score": self.quality_score,
            "size_gb": self.size_gb,
            "version_incompatible": self.version_incompatible,
        }


@dataclass
class SearchResponse:

    query: str
    action: RouteAction
    matched_region: str
    region_margin: float | None
    name_override: bool
    is_short: bool
    results: list[SearchHit]
    fallback_templates: list[SearchHit] = field(default_factory=list)
    long_prompt_window: str = ""
    latency_ms: float = 0.0
    ccc_snapshot_id: str | None = None
    runner_up_region: str | None = None
    routing_path: str = "none"
    is_starter_slate: bool = False

    def to_dict(self) -> dict[str, object]:
        return {
            "query": self.query,
            "action": self.action,
            "matched_region": self.matched_region,
            "runner_up_region": self.runner_up_region,
            "region_margin": self.region_margin,
            "routing_path": self.routing_path,
            "is_starter_slate": self.is_starter_slate,
            "name_override": self.name_override,
            "is_short": self.is_short,
            "results": [h.to_dict() for h in self.results],
            "fallback_templates": [h.to_dict() for h in self.fallback_templates],
            "long_prompt_window": self.long_prompt_window,
            "latency_ms": self.latency_ms,
            "ccc_snapshot_id": self.ccc_snapshot_id,
        }


def _region_phrases_sha16(desc: Sequence[str], anti: Sequence[str]) -> str:
    payload = json.dumps([list(desc), list(anti)], ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def _load_vec_matrix(store: Mapping[str, np.ndarray], key: str) -> Float32Array:
    arr = store[key]
    if arr.dtype == np.int8:
        scale_key = f"{key}_scale"
        if scale_key in store:
            sc: Float32Array = np.asarray(store[scale_key], dtype=np.float32)
            if sc.ndim == 1 and arr.ndim == 2 and sc.shape[0] == arr.shape[0]:
                sc = sc[:, None]
            mat: Float32Array = np.ascontiguousarray(arr.astype(np.float32) * sc, dtype=np.float32)
        else:
            mat = np.ascontiguousarray(arr, dtype=np.float32)
        return _l2_norm_rows(mat) if mat.ndim == 2 and mat.shape[0] > 0 else mat
    return np.ascontiguousarray(arr, dtype=np.float32)


def _lookup_region_vecs(  # noqa: PLR0913
    store: Mapping[str, np.ndarray] | None,
    rid: str,
    desc: Sequence[str],
    anti: Sequence[str],
    dim: int,
    *,
    check_sha: bool = False,
) -> tuple[Float32Array, Float32Array] | None:
    if store is None:
        return None
    exp_sha = _region_phrases_sha16(desc, anti) if check_sha else ""
    for prefix in (rid, f"reg__{rid}"):
        pk, nk, sk = f"{prefix}__pos", f"{prefix}__neg", f"{prefix}__sha"
        if pk not in store or nk not in store:
            continue
        p_arr, n_arr = store[pk], store[nk]
        if shape_of(p_arr) != (len(desc), dim) or shape_of(n_arr) != (len(anti), dim):
            continue
        if check_sha and sk in store and store[sk].size > 0 and _arr_to_str_list(store[sk])[0] != exp_sha:
            continue
        return _load_vec_matrix(store, pk), _load_vec_matrix(store, nk)
    return None


REGION_HULL_NPZ_KEYS: frozenset[str] = frozenset({
    "region_hull_ids",
    "region_hull_W",
    "region_hull_b",
    "region_hull_mu",
    "region_hull_r_cos",
    "region_hull_meta",
})


@dataclass(frozen=True)
class _RegionHullHead:
    z_start: int
    z_end: int
    temperature: float
    sim_blend: float
    min_prob: float
    weights: Float32Array
    bias: Float32Array
    centroids: Float32Array
    r_cos: Float32Array
    pos_subvecs: tuple[Float32Array, ...]


def _l2_norm_rows(mat: Float32Array) -> Float32Array:
    if mat.size == 0:
        return mat
    norms: Float32Array = np.asarray(np.linalg.norm(mat, axis=-1, keepdims=True), dtype=np.float32)
    return np.ascontiguousarray(mat / np.maximum(norms, np.float32(1e-12)), dtype=np.float32)


def load_region_hull_arrays(  # noqa: PLR0913
    hull_npz: Path,
    *,
    z_start: int = 0,
    z_dim: int = 192,
    temperature: float = 1.0,
    sim_blend: float = 0.25,
    min_prob: float = 0.12,
    weight_dtype: str = "<f4",
) -> dict[str, np.ndarray]:
    raw = _safe_npz_dict(hull_npz)
    ids_arr = raw.get("region_hull_ids")
    if ids_arr is None:
        ids_arr = raw.get("region_ids")
    w_arr = raw.get("region_hull_W")
    if w_arr is None:
        w_arr = raw.get("W")
    b_arr = raw.get("region_hull_b")
    if b_arr is None:
        b_arr = raw.get("b")
    mu_arr = raw.get("region_hull_mu")
    if mu_arr is None:
        mu_arr = raw.get("mu")
    r_arr = raw.get("region_hull_r_cos")
    if r_arr is None:
        r_arr = raw.get("r_cos_p05")
    if ids_arr is None or w_arr is None or b_arr is None or mu_arr is None:
        raise BundleError(f"{hull_npz}: missing required region hull arrays (ids, W, b, mu)")
    ids_list = _arr_to_str_list(ids_arr)
    w_f32 = np.ascontiguousarray(w_arr, dtype=np.float32)
    b_f32 = np.ascontiguousarray(b_arr, dtype=np.float32)
    mu_f32 = _l2_norm_rows(np.ascontiguousarray(mu_arr, dtype=np.float32))
    r_count = len(ids_list)
    if w_f32.ndim != 2 or shape_of(w_f32)[0] != r_count or shape_of(mu_f32) != shape_of(w_f32):
        raise BundleError(f"{hull_npz}: invalid region hull matrix shapes {shape_of(w_f32)} / {shape_of(mu_f32)}")
    if b_f32.ndim != 1 or b_f32.size != r_count:
        raise BundleError(f"{hull_npz}: invalid region hull bias shape {shape_of(b_f32)}")
    r_f32 = (
        np.ascontiguousarray(r_arr, dtype=np.float32)
        if r_arr is not None and r_arr.ndim == 1 and r_arr.size == r_count
        else np.full((r_count,), 0.42, dtype=np.float32)
    )
    meta_raw = raw.get("region_hull_meta")
    if meta_raw is not None and meta_raw.ndim == 1 and meta_raw.size >= 5:
        meta_f32 = np.ascontiguousarray(meta_raw[:5], dtype=np.dtype("<f4"))
    else:
        eff_dim = z_dim if z_dim > 0 else shape_of(w_f32)[1]
        meta_f32 = np.array([z_start, eff_dim, temperature, sim_blend, min_prob], dtype=np.dtype("<f4"))
    dt = np.dtype(weight_dtype)
    return {
        "region_hull_ids": np.array(ids_list),
        "region_hull_W": np.ascontiguousarray(w_f32, dtype=dt),
        "region_hull_b": np.ascontiguousarray(b_f32, dtype=np.dtype("<f4")),
        "region_hull_mu": np.ascontiguousarray(mu_f32, dtype=dt),
        "region_hull_r_cos": np.ascontiguousarray(r_f32, dtype=np.dtype("<f4")),
        "region_hull_meta": meta_f32,
    }


def _load_region_hull(
    bank_arrays: Mapping[str, np.ndarray] | None,
    regions: Sequence[RegionSpec],
    full_dim: int,
) -> _RegionHullHead | None:
    if bank_arrays is None or not regions:
        return None
    req_keys = ("region_hull_ids", "region_hull_W", "region_hull_b", "region_hull_mu")
    present = [k for k in req_keys if k in bank_arrays]
    if not present:
        return None
    if len(present) < len(req_keys):
        missing_k = [k for k in req_keys if k not in bank_arrays]
        _LOG.warning("region hull disabled: incomplete hull keys in vecs.npz (missing %s)", missing_k)
        return None
    hull_ids = _arr_to_str_list(bank_arrays["region_hull_ids"])
    id_to_row = {rid: idx for idx, rid in enumerate(hull_ids)}
    missing_regs = [reg.id for reg in regions if reg.id not in id_to_row]
    if missing_regs:
        _LOG.warning(
            "region hull disabled: %d taxonomy region(s) missing from region_hull_ids: %s",
            len(missing_regs),
            missing_regs[:8],
        )
        return None
    w_all = np.ascontiguousarray(bank_arrays["region_hull_W"], dtype=np.float32)
    b_all = np.ascontiguousarray(bank_arrays["region_hull_b"], dtype=np.float32)
    mu_all = np.ascontiguousarray(bank_arrays["region_hull_mu"], dtype=np.float32)
    if w_all.ndim != 2 or shape_of(mu_all) != shape_of(w_all) or b_all.ndim != 1:
        _LOG.warning(
            "region hull disabled: invalid array shapes W=%s mu=%s b=%s",
            shape_of(w_all),
            shape_of(mu_all),
            shape_of(b_all),
        )
        return None
    n_rows, w_dim = shape_of(w_all)
    if n_rows != len(hull_ids) or b_all.size != n_rows:
        _LOG.warning(
            "region hull disabled: row count mismatch (W=%d, b=%d, ids=%d)",
            n_rows,
            b_all.size,
            len(hull_ids),
        )
        return None
    meta = bank_arrays.get("region_hull_meta")
    if meta is not None and meta.ndim == 1 and meta.size >= 5:
        meta_f = np.ascontiguousarray(meta, dtype=np.float32)
        z_start = int(round(float(meta_f.item(0))))
        z_dim = int(round(float(meta_f.item(1))))
        temp = max(float(meta_f.item(2)), 1e-4)
        sim_blend = float(meta_f.item(3))
        min_prob = float(meta_f.item(4))
    else:
        z_start, z_dim, temp, sim_blend, min_prob = 0, w_dim, 1.0, 0.25, 0.12
    z_end = z_start + z_dim
    if z_dim != w_dim or z_start < 0 or z_end > full_dim:
        return None
    r_raw = bank_arrays.get("region_hull_r_cos")
    r_all = (
        np.ascontiguousarray(r_raw, dtype=np.float32)
        if r_raw is not None and r_raw.ndim == 1 and r_raw.size == n_rows
        else np.full((n_rows,), 0.42, dtype=np.float32)
    )
    perm = [id_to_row[reg.id] for reg in regions]
    pos_subvecs = tuple(
        _l2_norm_rows(np.ascontiguousarray(reg.pos_vecs[:, z_start:z_end], dtype=np.float32))
        if len(reg.pos_vecs)
        else np.zeros((0, z_dim), dtype=np.float32)
        for reg in regions
    )
    return _RegionHullHead(
        z_start=z_start,
        z_end=z_end,
        temperature=temp,
        sim_blend=sim_blend,
        min_prob=min_prob,
        weights=np.ascontiguousarray(w_all[perm], dtype=np.float32),
        bias=np.ascontiguousarray(b_all[perm], dtype=np.float32),
        centroids=_l2_norm_rows(np.ascontiguousarray(mu_all[perm], dtype=np.float32)),
        r_cos=np.ascontiguousarray(r_all[perm], dtype=np.float32),
        pos_subvecs=pos_subvecs,
    )


@dataclass(frozen=True)
class RegionSpec:
    id: str
    action: str
    inputs: tuple[str, ...]
    output_modalities: tuple[str, ...]
    boost: float
    prefer_local: tuple[str, ...]
    prefer_partner: tuple[str, ...]
    demote: tuple[str, ...]
    fallback_templates: tuple[str, ...]
    unsupported_keywords: tuple[str, ...]
    pos_vecs: Float32Array
    neg_vecs: Float32Array
    cue_re: re.Pattern[str] | None = None
    cue_bonus: float = 0.0
    cue_veto_re: re.Pattern[str] | None = None
    cluster_order: tuple[str, ...] = ()
    enforce_cluster_rank: bool | None = None
    semantic_gate_margin: float | None = None
    interleave_modalities: tuple[str, ...] = ()


def _opt_str(val: str) -> str | None:
    s = val.strip()
    return s if s else None


def _arr_to_str_list(arr: np.ndarray) -> list[str]:
    out: list[str] = []
    for x in cast(list[object], arr.tolist()):
        out.append(x.decode("utf-8") if isinstance(x, bytes) else str(x))
    return out


def _arr_to_bool_list(arr: np.ndarray) -> list[bool]:
    return [bool(x) for x in cast(list[object], arr.tolist())]


def _arr_to_float_list(arr: np.ndarray) -> list[float]:
    return [float(cast(float, x)) for x in cast(list[object], arr.tolist())]


def _parse_json_str_rows(raw_arr: np.ndarray | None, n: int) -> list[list[str]]:
    if raw_arr is None:
        return [[] for _ in range(n)]
    out: list[list[str]] = []
    for raw_s in _arr_to_str_list(raw_arr):
        try:
            parsed = cast(object, json.loads(raw_s))
            rows = [str(x) for x in cast(list[object], parsed)] if isinstance(parsed, list) else []
        except ValueError:
            rows = []
        out.append(rows)
    return out


def _load_catalog_doc(catalog_path: Path) -> tuple[str | None, list[Mapping[str, object]]]:
    try:
        parsed = cast(object, json.loads(catalog_path.read_text(encoding="utf-8")))
    except (OSError, ValueError) as e:
        raise BundleError(f"{catalog_path}: invalid catalog.json: {e}") from e
    if not isinstance(parsed, dict):
        raise BundleError(f"{catalog_path}: catalog.json root must be a JSON object")
    doc = cast(dict[str, object], parsed)
    schema_ver = doc.get("schema_version", 1)
    if isinstance(schema_ver, bool) or schema_ver != 1:
        raise BundleError(f"{catalog_path}: unsupported catalog.json schema_version {schema_ver!r}")
    rows_obj = doc.get("rows")
    if not isinstance(rows_obj, list):
        raise BundleError(f"{catalog_path}: catalog.json missing 'rows' array")
    rows: list[Mapping[str, object]] = []
    for idx, item in enumerate(cast(list[object], rows_obj)):
        if not isinstance(item, dict):
            raise BundleError(f"{catalog_path}: rows[{idx}] must be a JSON object")
        rows.append(cast(dict[str, object], item))
    snap = _opt_str(str(doc.get("ccc_snapshot_id") or ""))
    return snap, rows


def _row_num(
    row: Mapping[str, object],
    key: str,
    hw_map: Mapping[str, object] | None = None,
    hw_key: str = "",
    default: float = 0.0,
) -> float:
    val = row.get(key)
    if val is None and hw_map is not None and hw_key:
        val = hw_map.get(hw_key)
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return float(val)
    return default


def _row_str_list(row: Mapping[str, object], list_key: str, json_key: str) -> list[str]:
    raw_list = row.get(list_key)
    if isinstance(raw_list, list):
        return [str(x).strip() for x in cast(list[object], raw_list) if str(x).strip()]
    raw_json = row.get(json_key)
    if isinstance(raw_json, str) and raw_json.strip():
        try:
            parsed = cast(object, json.loads(raw_json))
            if isinstance(parsed, list):
                return [str(x).strip() for x in cast(list[object], parsed) if str(x).strip()]
        except ValueError:
            return []
    return []


def _row_editorial_boost(row: Mapping[str, object]) -> EditorialBoost | None:
    eb = row.get("editorial_boost")
    if isinstance(eb, dict):
        return parse_editorial_boost(json.dumps(eb))
    if isinstance(eb, str):
        return parse_editorial_boost(eb)
    eb_json = row.get("editorial_boost_json")
    return parse_editorial_boost(eb_json) if isinstance(eb_json, str) else None


def _row_backends(row: Mapping[str, object], hw_map: Mapping[str, object] | None) -> tuple[str, ...]:
    sb = row.get("supported_backends")
    if sb is None and hw_map is not None:
        sb = hw_map.get("supported_backends")
    if isinstance(sb, list):
        return parse_backends(json.dumps(sb))
    sb_json = row.get("supported_backends_json")
    return parse_backends(sb_json) if isinstance(sb_json, str) else ()


def collapse_repeated_text(text: str, *, max_ngram: int = 24, keep_repeats: int = 2) -> str:
    words = text.split()
    if len(words) < 12:
        return text
    low = [re.sub(r"[^\w]+$", "", w.lower()) or w.lower() for w in words]
    out: list[str] = []
    i = 0
    n = len(words)
    changed = False
    while i < n:
        matched_len = 0
        matched_reps = 1
        max_k = min(max_ngram, (n - i) // 3)
        for k in range(1, max_k + 1):
            pat = low[i : i + k]
            reps = 1
            while i + (reps + 1) * k <= n and low[i + reps * k : i + (reps + 1) * k] == pat:
                reps += 1
            if reps >= 3:
                matched_len = k
                matched_reps = reps
                break
        if matched_len:
            out.extend(words[i : i + matched_len * min(keep_repeats, matched_reps)])
            i += matched_len * matched_reps
            changed = True
        else:
            out.append(words[i])
            i += 1
    return " ".join(out) if changed else text


def _match_vec_index(
    row: Mapping[str, object],
    m: int,
    vec_keys: Sequence[str],
    key_to_j: Mapping[str, int],
    *,
    use_embed_fp: bool = False,
) -> tuple[int | None, str]:
    e_fp = str(row.get("embed_fingerprint") or "").strip()
    c_hash = str(row.get("content_hash") or "").strip()
    match_key = (e_fp or c_hash) if use_embed_fp else (c_hash or e_fp)
    v_raw = row.get("vec_idx")
    v_idx = v_raw if (isinstance(v_raw, int) and not isinstance(v_raw, bool)) else None
    if vec_keys:
        if not match_key:
            return None, e_fp
        if v_idx is not None and 0 <= v_idx < m and vec_keys[v_idx] == match_key:
            return v_idx, e_fp
        return key_to_j.get(match_key), e_fp
    if v_idx is not None and 0 <= v_idx < m:
        return v_idx, e_fp
    return None, e_fp


def _read_cached_delta_vecs(cache_p: Path | None, dim: int) -> tuple[Float32Array, Float32Array] | None:
    if cache_p is None or not cache_p.is_file():
        return None
    try:
        cz = _safe_npz_dict(cache_p)
    except BundleError:
        return None
    if "task_vec" not in cz or "name_vec" not in cz:
        return None
    tv_c = np.ascontiguousarray(cz["task_vec"], dtype=np.float32)
    nv_c = np.ascontiguousarray(cz["name_vec"], dtype=np.float32)
    if (
        shape_of(tv_c) == (dim,)
        and shape_of(nv_c) == (dim,)
        and bool(np.all(np.isfinite(tv_c)))
        and bool(np.all(np.isfinite(nv_c)))
    ):
        return tv_c, nv_c
    return None


def _resolve_delta_row_vecs(  # noqa: PLR0913
    enc: QueryEncoder,
    cache_dir: Path | None,
    row: Mapping[str, object],
    *,
    raw_name: str,
    title: str,
    out_mod: str,
    models: Sequence[str],
    embed_fp: str,
    dim: int,
    memo: dict[str, tuple[Float32Array, Float32Array]],
) -> tuple[Float32Array, Float32Array]:
    t_txt = str(row.get("task_text") or "").strip()
    if not t_txt:
        desc = str(row.get("description") or "").strip()
        t_txt = " | ".join(p for p in (title, desc, out_mod) if p) or raw_name
    n_txt = str(row.get("name_text") or "").strip()
    if not n_txt:
        n_txt = " | ".join(p for p in (*models, title, raw_name) if p) or raw_name
    eff_fp = embed_fp or hashlib.sha256(f"embed-v1\0{t_txt}\0{n_txt}".encode()).hexdigest()
    model_id = str(getattr(enc, "model_id", None) or type(enc).__qualname__)
    precision = str(getattr(enc, "precision", None) or "f32")
    digest = hashlib.sha256(f"cts-delta-v2\0{model_id}\0{precision}\0{dim}\0{eff_fp}".encode()).hexdigest()[:24]
    if digest in memo:
        return memo[digest]
    cache_p = (cache_dir / f"delta-vec-{digest}.npz") if cache_dir is not None else None
    cached_hit = _read_cached_delta_vecs(cache_p, dim)
    if cached_hit is not None:
        memo[digest] = cached_hit
        return cached_hit
    tv = np.ascontiguousarray(enc.encode_one(t_txt, "document"), dtype=np.float32)
    nv = np.ascontiguousarray(enc.encode_one(n_txt, "document"), dtype=np.float32)
    if shape_of(tv) != (dim,) or shape_of(nv) != (dim,):
        raise BundleError(f"delta encoder output shape {shape_of(tv)} != ({dim},)")
    if not (bool(np.all(np.isfinite(tv))) and bool(np.all(np.isfinite(nv)))):
        raise BundleError(f"delta encoder produced non-finite embedding for {raw_name!r}")
    if cache_p is not None:
        _atomic_savez_no_pickle(cache_p, {"task_vec": tv.astype(np.float16), "name_vec": nv.astype(np.float16)})
    memo[digest] = (tv, nv)
    return tv, nv


def _derive_dual_ids(
    raw_name: str,
    raw_uid: str | None,
    raw_tname: str | None,
    raw_kind: str | None,
    is_app_flag: bool,
) -> tuple[str, str | None, str | None, TemplateKind, LaunchKind]:
    uid = _opt_str(raw_uid or "")
    tname = _opt_str(raw_tname or "")
    kind_s = (raw_kind or "").strip().lower()

    if kind_s in ("hosted_app", "app") or raw_name.startswith("app:"):
        raw_slug = raw_name[4:] if raw_name.startswith("app:") else ("" if raw_name.startswith("wf:") else raw_name)
        slug = _opt_str(raw_slug) or tname or raw_name
        if slug.startswith("app:"):
            slug = slug[4:]
        canon_id = f"app:{slug}"
        eff_tname = None if (tname is None or tname in (slug, canon_id)) else tname
        return canon_id, uid, eff_tname, "hosted_app", "hosted_app"

    if raw_name.startswith("wf:") and uid is None:
        uid = _opt_str(raw_name[3:])

    if tname is None and not raw_name.startswith("wf:"):
        tname = _opt_str(raw_name)

    canon_id = tname if tname is not None else (f"wf:{uid}" if uid is not None else raw_name)
    if kind_s == "app_workflow" or is_app_flag:
        return canon_id, uid, tname, "app_workflow", "app_workflow"
    return canon_id, uid, tname, "workflow", "graph_workflow"


@dataclass(frozen=True)
class _DualIdsTable:
    ids: list[str]
    id_to_idx: dict[str, int]
    resource_uids: list[str | None]
    template_names: list[str | None]
    template_kinds: list[TemplateKind]
    launch_kinds: list[LaunchKind]


def _build_dual_ids_table(
    raw_names: Sequence[str],
    raw_uids: Sequence[str],
    raw_tnames: Sequence[str],
    raw_kinds: Sequence[str],
    is_app_arr: Sequence[bool],
) -> _DualIdsTable:
    ids: list[str] = []
    uids: list[str | None] = []
    tnames: list[str | None] = []
    tkinds: list[TemplateKind] = []
    lkinds: list[LaunchKind] = []
    for i, raw_nm in enumerate(raw_names):
        cid, uid, tnm, tk, lk = _derive_dual_ids(raw_nm, raw_uids[i], raw_tnames[i], raw_kinds[i], is_app_arr[i])
        ids.append(cid)
        uids.append(uid)
        tnames.append(tnm)
        tkinds.append(tk)
        lkinds.append(lk)
    id_to_idx: dict[str, int] = {cid: i for i, cid in enumerate(ids)}
    for i, raw_nm in enumerate(raw_names):
        id_to_idx.setdefault(raw_nm, i)
        if ids[i].startswith("app:"):
            id_to_idx.setdefault(ids[i][4:], i)
    return _DualIdsTable(
        ids=ids,
        id_to_idx=id_to_idx,
        resource_uids=uids,
        template_names=tnames,
        template_kinds=tkinds,
        launch_kinds=lkinds,
    )


@dataclass(frozen=True)
class _LoadedBankState:
    raw_names: list[str]
    titles: list[str]
    dates: list[str]
    recency: Float32Array
    quality_score: Float32Array
    open_source: BoolArray
    inputs_str: list[str]
    output_modality: list[str]
    accepts_zero: BoolArray
    task_vecs: Float32Array
    name_vecs: Float32Array
    anti_vecs: Float32Array
    has_anti: BoolArray
    h4_proto_vecs: Float32Array
    h4_agent_vecs: Float32Array
    h4_agent_keys: list[str]
    dual: _DualIdsTable
    workflow_uids: list[str | None]
    visibility: list[str]
    requires_hf_auth: BoolArray
    reliability_demoted: BoolArray
    editorial_boosts: list[EditorialBoost | None]
    ccc_snapshot_id: str | None
    hw_specs: list[ItemHardwareSpec]
    models_list: list[list[str]]
    sv_rows: list[list[str]]
    al_rows: list[list[str]]
    task_categories: list[str] = field(default_factory=list)
    min_comfyui_versions: list[str | None] = field(default_factory=list)
    prompt_targets: list[dict[str, object] | None] = field(default_factory=list)


def _extract_shared_npz_anchors(
    z: Mapping[str, np.ndarray],
    n: int,
    dim: int,
) -> tuple[Float32Array, BoolArray, Float32Array, Float32Array, list[str]]:
    anti_vecs: Float32Array = (
        _load_vec_matrix(z, "anti_vecs")
        if "anti_vecs" in z and shape_of(z["anti_vecs"]) == (n, dim)
        else np.zeros((n, dim), dtype=np.float32)
    )
    has_anti: BoolArray = (
        np.ascontiguousarray(z["has_anti"], dtype=np.bool_)
        if "has_anti" in z and z["has_anti"].size == n
        else np.zeros(n, dtype=np.bool_)
    )
    h4_proto: Float32Array = (
        _load_vec_matrix(z, "h4_proto_vecs") if "h4_proto_vecs" in z else np.zeros((0, dim), dtype=np.float32)
    )
    h4_agent: Float32Array = (
        _load_vec_matrix(z, "h4_agent_vecs") if "h4_agent_vecs" in z else np.zeros((0, dim), dtype=np.float32)
    )
    h4_keys = _arr_to_str_list(z["h4_agent_keys"]) if "h4_agent_keys" in z else []
    return anti_vecs, has_anti, h4_proto, h4_agent, h4_keys


def _load_legacy_npz_state(bank_npz: Path, z: Mapping[str, np.ndarray]) -> _LoadedBankState:
    if "task_vecs" not in z or ("names" not in z and "template_names" not in z):
        raise BundleError(f"{bank_npz}: missing required 'task_vecs' or 'names' arrays")
    raw_names = _arr_to_str_list(z["names"] if "names" in z else z["template_names"])
    n = len(raw_names)
    titles = _arr_to_str_list(z["titles"]) if "titles" in z else list(raw_names)
    dates = _arr_to_str_list(z["dates"]) if "dates" in z else [""] * n
    recency: Float32Array = (
        np.ascontiguousarray(z["recency"], dtype=np.float32) if "recency" in z else np.full(n, 0.5, dtype=np.float32)
    )
    quality_score: Float32Array = (
        np.ascontiguousarray(z["quality_score"], dtype=np.float32)
        if "quality_score" in z and z["quality_score"].size == n
        else np.ascontiguousarray(np.float32(58.0) + np.float32(20.0) * recency, dtype=np.float32)
    )
    open_source: BoolArray = (
        np.ascontiguousarray(z["open_source"], dtype=np.bool_)
        if "open_source" in z
        else np.array([not nm.startswith("api_") for nm in raw_names], dtype=np.bool_)
    )
    inputs_str = _arr_to_str_list(z["inputs_str"]) if "inputs_str" in z else ["none"] * n
    output_modality = (
        [s.strip().lower() for s in _arr_to_str_list(z["output_modality"])] if "output_modality" in z else ["image"] * n
    )
    accepts_zero: BoolArray = (
        np.ascontiguousarray(z["accepts_zero_files"], dtype=np.bool_)
        if "accepts_zero_files" in z
        else np.array(
            [(inp == "none") or (mod == "text") for inp, mod in zip(inputs_str, output_modality, strict=True)],
            dtype=np.bool_,
        )
    )
    task_vecs: Float32Array = _load_vec_matrix(z, "task_vecs")
    t_dims = shape_of(task_vecs)
    if len(t_dims) != 2 or t_dims[0] != n:
        raise BundleError(f"{bank_npz}: task_vecs shape {t_dims} does not match {n} rows")
    dim = t_dims[1]
    name_vecs: Float32Array = (
        _load_vec_matrix(z, "name_vecs") if "name_vecs" in z else np.zeros((n, dim), dtype=np.float32)
    )
    anti_vecs, has_anti, h4_proto, h4_agent, h4_keys = _extract_shared_npz_anchors(z, n, dim)
    raw_uids = _arr_to_str_list(z["resource_uids"]) if "resource_uids" in z else [""] * n
    raw_tnames = _arr_to_str_list(z["template_names"]) if "template_names" in z else list(raw_names)
    raw_kinds = _arr_to_str_list(z["template_kinds"]) if "template_kinds" in z else [""] * n
    is_app_arr = _arr_to_bool_list(z["is_app"]) if "is_app" in z else [False] * n
    dual = _build_dual_ids_table(raw_names, raw_uids, raw_tnames, raw_kinds, is_app_arr)
    requires_hf_auth: BoolArray = (
        np.ascontiguousarray(z["requires_hf_auth"], dtype=np.bool_)
        if "requires_hf_auth" in z
        else np.zeros(n, dtype=np.bool_)
    )
    res_gb = _arr_to_float_list(z["resident_gb"]) if "resident_gb" in z else [0.0] * n
    vram_bnd = _arr_to_bool_list(z["vram_bound"]) if "vram_bound" in z else [False] * n
    disk_g = _arr_to_float_list(z["disk_gb"]) if "disk_gb" in z else [0.0] * n
    if "size_bytes" in z and z["size_bytes"].size == n:
        sz_b = _arr_to_float_list(z["size_bytes"])
        disk_g = [disk_g[i] if disk_g[i] > 0.0 else (sz_b[i] / 1e9 if sz_b[i] > 0.0 else 0.0) for i in range(n)]
    sup_b: list[tuple[str, ...]] = (
        [parse_backends(s) for s in _arr_to_str_list(z["supported_backends_json"])]
        if "supported_backends_json" in z
        else [() for _ in range(n)]
    )
    prov: list[HardwareProvenance] = (
        [normalize_provenance(s) for s in _arr_to_str_list(z["hardware_provenance"])]
        if "hardware_provenance" in z
        else ["unknown"] * n
    )
    hw_specs = [
        ItemHardwareSpec(
            resident_gb=max(0.0, res_gb[i]),
            vram_bound=vram_bnd[i],
            disk_gb=disk_g[i] if disk_g[i] > 0.0 else None,
            requires_hf_auth=requires_hf_auth.item(i),
            supported_backends=sup_b[i],
            hardware_provenance=prov[i],
        )
        for i in range(n)
    ]
    return _LoadedBankState(
        raw_names=raw_names,
        titles=titles,
        dates=dates,
        recency=recency,
        quality_score=quality_score,
        open_source=open_source,
        inputs_str=inputs_str,
        output_modality=output_modality,
        accepts_zero=accepts_zero,
        task_vecs=task_vecs,
        name_vecs=name_vecs,
        anti_vecs=anti_vecs,
        has_anti=has_anti,
        h4_proto_vecs=h4_proto,
        h4_agent_vecs=h4_agent,
        h4_agent_keys=h4_keys,
        dual=dual,
        workflow_uids=[_opt_str(s) for s in _arr_to_str_list(z["workflow_uids"])]
        if "workflow_uids" in z
        else [None] * n,
        visibility=(
            [s.strip().lower() or "normal" for s in _arr_to_str_list(z["search_visibility"])]
            if "search_visibility" in z
            else ["normal"] * n
        ),
        requires_hf_auth=requires_hf_auth,
        reliability_demoted=(
            np.ascontiguousarray(z["reliability_demoted"], dtype=np.bool_)
            if "reliability_demoted" in z
            else np.zeros(n, dtype=np.bool_)
        ),
        editorial_boosts=(
            [parse_editorial_boost(s) for s in _arr_to_str_list(z["editorial_boost_json"])]
            if "editorial_boost_json" in z
            else [None] * n
        ),
        ccc_snapshot_id=(
            _opt_str(_arr_to_str_list(z["ccc_snapshot_id"])[0])
            if ("ccc_snapshot_id" in z and z["ccc_snapshot_id"].size > 0)
            else None
        ),
        hw_specs=hw_specs,
        models_list=_parse_json_str_rows(z.get("models_json"), n),
        sv_rows=_parse_json_str_rows(z.get("supported_versions_json"), n),
        al_rows=_parse_json_str_rows(z.get("aliases_json"), n),
    )


def _resolve_catalog_vecs_pair(  # noqa: PLR0913
    enc: QueryEncoder,
    cache_dir: Path | None,
    bank_npz: Path,
    z: Mapping[str, np.ndarray],
    *,
    rows: Sequence[Mapping[str, object]],
    raw_names: Sequence[str],
    titles: Sequence[str],
    out_mods: Sequence[str],
    models_list: Sequence[Sequence[str]],
) -> tuple[Float32Array, Float32Array, int]:
    base_task = _load_vec_matrix(z, "task_vecs")
    t_dims = shape_of(base_task)
    if len(t_dims) != 2 or t_dims[1] <= 0:
        raise BundleError(f"{bank_npz}: invalid 2D task_vecs shape {t_dims}")
    m, dim = t_dims[0], t_dims[1]
    base_name = _load_vec_matrix(z, "name_vecs") if "name_vecs" in z else np.zeros((m, dim), dtype=np.float32)
    if shape_of(base_name) != (m, dim):
        raise BundleError(f"{bank_npz}: name_vecs shape {shape_of(base_name)} != ({m}, {dim})")
    use_embed_fp = "vec_embed_fingerprints" in z
    vec_keys = (
        _arr_to_str_list(z["vec_embed_fingerprints"])
        if use_embed_fp
        else (
            _arr_to_str_list(z["vec_content_hashes"])
            if "vec_content_hashes" in z
            else (_arr_to_str_list(z["content_hashes"]) if "content_hashes" in z else [])
        )
    )
    if vec_keys and len(vec_keys) != m:
        key_name = "vec_embed_fingerprints" if use_embed_fp else "vec_content_hashes"
        raise BundleError(f"{bank_npz}: {key_name} length {len(vec_keys)} != {m}")
    key_to_j: dict[str, int] = {}
    for j, h in enumerate(vec_keys):
        if h and h not in key_to_j:
            key_to_j[h] = j

    n = len(rows)
    matched = [_match_vec_index(rows[i], m, vec_keys, key_to_j, use_embed_fp=use_embed_fp) for i in range(n)]
    if n == m and all(mj == i for i, (mj, _) in enumerate(matched)):
        return base_task, base_name, dim
    if all(mj is not None for mj, _ in matched):
        idx_arr = np.array([cast(int, mj) for mj, _ in matched], dtype=np.intp)
        return (
            np.ascontiguousarray(base_task[idx_arr], dtype=np.float32),
            np.ascontiguousarray(base_name[idx_arr], dtype=np.float32),
            dim,
        )
    t_out = np.empty((n, dim), dtype=np.float32)
    n_out = np.empty((n, dim), dtype=np.float32)
    memo: dict[str, tuple[Float32Array, Float32Array]] = {}
    for i, (mj, embed_fp) in enumerate(matched):
        if mj is not None:
            t_out[i] = base_task[mj]
            n_out[i] = base_name[mj]
        else:
            tv, nv = _resolve_delta_row_vecs(
                enc,
                cache_dir,
                rows[i],
                raw_name=raw_names[i],
                title=titles[i],
                out_mod=out_mods[i],
                models=models_list[i],
                embed_fp=embed_fp,
                dim=dim,
                memo=memo,
            )
            t_out[i] = tv
            n_out[i] = nv
    return t_out, n_out, dim


def _row_hw_spec(  # noqa: PLR0913
    row: Mapping[str, object],
    hw_map: Mapping[str, object] | None,
    *,
    idx: int,
    req_hf: bool,
    min_cv: str | None,
    npz_res_gb: Sequence[float] | None,
    npz_vram_bnd: Sequence[bool] | None,
) -> ItemHardwareSpec:
    disk_v = _row_num(row, "disk_gb", hw_map, "disk_gb")
    if disk_v <= 0.0:
        sz_bytes = _row_num(row, "size_bytes", hw_map, "size_bytes")
        if sz_bytes > 0.0:
            disk_v = sz_bytes / 1e9
    prov_s = str(
        row.get("hardware_provenance") or (hw_map.get("provenance") if hw_map is not None else None) or "unknown"
    )
    res_v = _row_num(row, "resident_gb", hw_map, "resident_gb")
    if res_v <= 0.0 and npz_res_gb is not None:
        res_v = npz_res_gb[idx]
    vb_raw = (
        row.get("vram_bound")
        if row.get("vram_bound") is not None
        else (hw_map.get("vram_bound") if hw_map is not None else None)
    )
    vb_flag = npz_vram_bnd[idx] if (vb_raw is None and npz_vram_bnd is not None) else bool(vb_raw)
    return ItemHardwareSpec(
        resident_gb=max(0.0, res_v),
        vram_bound=vb_flag,
        disk_gb=disk_v if disk_v > 0.0 else None,
        requires_hf_auth=req_hf,
        supported_backends=_row_backends(row, hw_map),
        min_comfyui_version=min_cv,
        hardware_provenance=normalize_provenance(prov_s),
    )


def _load_catalog_bank_state(
    enc: QueryEncoder,
    cache_dir: Path | None,
    catalog_path: Path,
    bank_npz: Path,
    z: Mapping[str, np.ndarray],
) -> _LoadedBankState:
    if "task_vecs" not in z:
        raise BundleError(f"{bank_npz}: missing required 'task_vecs' array")
    cat_snap, rows = _load_catalog_doc(catalog_path)
    n = len(rows)
    raw_names: list[str] = []
    raw_uids: list[str] = []
    raw_tnames: list[str] = []
    raw_kinds: list[str] = []
    is_app_arr: list[bool] = []
    titles: list[str] = []
    dates: list[str] = []
    rec_vals: list[float] = []
    qual_vals: list[float] = []
    npz_qual: Float32Array | None = (
        np.ascontiguousarray(z["quality_score"], dtype=np.float32)
        if "quality_score" in z and z["quality_score"].size == n
        else None
    )
    npz_res_gb: list[float] | None = (
        _arr_to_float_list(z["resident_gb"]) if "resident_gb" in z and z["resident_gb"].size == n else None
    )
    npz_vram_bnd: list[bool] | None = (
        _arr_to_bool_list(z["vram_bound"]) if "vram_bound" in z and z["vram_bound"].size == n else None
    )
    os_vals: list[bool] = []
    inp_vals: list[str] = []
    mod_vals: list[str] = []
    acc_vals: list[bool] = []
    wf_uids: list[str | None] = []
    vis_vals: list[str] = []
    hf_vals: list[bool] = []
    dem_vals: list[bool] = []
    eb_vals: list[EditorialBoost | None] = []
    hw_specs: list[ItemHardwareSpec] = []
    models_list: list[list[str]] = []
    sv_rows: list[list[str]] = []
    al_rows: list[list[str]] = []
    task_categories: list[str] = []
    min_comfyui_versions: list[str | None] = []
    prompt_targets: list[dict[str, object] | None] = []

    for i, row in enumerate(rows):
        nm = str(row.get("name") or row.get("template_name") or row.get("id") or "").strip()
        if not nm:
            raise BundleError(f"{catalog_path}: rows[{i}] missing required 'name'")
        raw_names.append(nm)
        raw_uids.append(str(row.get("resource_uid") or "").strip())
        raw_tnames.append(str(row.get("template_name") or nm).strip())
        raw_kinds.append(str(row.get("template_kind") or "").strip())
        is_app_arr.append(bool(row.get("is_app", False)))
        titles.append(str(row.get("title") or nm))
        dates.append(str(row.get("date") or ""))
        rec_v = _row_num(row, "recency", default=0.5)
        rec_vals.append(rec_v)
        q_raw = row.get("quality_score")
        if isinstance(q_raw, (int, float)) and not isinstance(q_raw, bool):
            qual_vals.append(float(q_raw))
        elif npz_qual is not None:
            qual_vals.append(float(npz_qual.item(i)))
        else:
            qual_vals.append(58.0 + 20.0 * rec_v)
        os_vals.append(bool(row.get("open_source", not nm.startswith("api_"))))
        inp = str(row.get("inputs_str") or "none")
        mod = str(row.get("output_modality") or row.get("output_type") or "image").strip().lower() or "image"
        inp_vals.append(inp)
        mod_vals.append(mod)
        acc_vals.append(bool(row.get("accepts_zero_files", (inp == "none") or (mod == "text"))))
        wf_uids.append(_opt_str(str(row.get("workflow_uid") or "")))
        vis_vals.append(str(row.get("search_visibility") or "normal").strip().lower() or "normal")
        req_hf = bool(row.get("requires_hf_auth", False))
        hf_vals.append(req_hf)
        dem_vals.append(bool(row.get("reliability_demoted", False)))
        eb_vals.append(_row_editorial_boost(row))
        hw_raw = row.get("hardware")
        hw_map = cast(Mapping[str, object], hw_raw) if isinstance(hw_raw, Mapping) else None
        min_cv = _opt_str(
            str(row.get("min_comfyui_version") or row.get("comfyui_version") or row.get("comfyuiVersion") or "")
        )
        hw_specs.append(
            _row_hw_spec(
                row,
                hw_map,
                idx=i,
                req_hf=req_hf,
                min_cv=min_cv,
                npz_res_gb=npz_res_gb,
                npz_vram_bnd=npz_vram_bnd,
            )
        )
        models_list.append(_row_str_list(row, "models", "models_json"))
        sv_rows.append(_row_str_list(row, "supported_versions", "supported_versions_json"))
        al_rows.append(_row_str_list(row, "aliases", "aliases_json"))
        task_categories.append(str(row.get("task_category") or "").strip().lower())
        min_comfyui_versions.append(min_cv)
        pt_raw = row.get("prompt_target")
        prompt_targets.append(dict(cast(Mapping[str, object], pt_raw)) if isinstance(pt_raw, Mapping) else None)

    task_vecs, name_vecs, dim = _resolve_catalog_vecs_pair(
        enc,
        cache_dir,
        bank_npz,
        z,
        rows=rows,
        raw_names=raw_names,
        titles=titles,
        out_mods=mod_vals,
        models_list=models_list,
    )
    anti_vecs, has_anti, h4_proto, h4_agent, h4_keys = _extract_shared_npz_anchors(z, n, dim)
    npz_snap = (
        _opt_str(_arr_to_str_list(z["ccc_snapshot_id"])[0])
        if ("ccc_snapshot_id" in z and z["ccc_snapshot_id"].size > 0)
        else None
    )
    return _LoadedBankState(
        raw_names=raw_names,
        titles=titles,
        dates=dates,
        recency=np.array(rec_vals, dtype=np.float32) if n else np.zeros(0, dtype=np.float32),
        quality_score=np.array(qual_vals, dtype=np.float32) if n else np.zeros(0, dtype=np.float32),
        open_source=np.array(os_vals, dtype=np.bool_),
        inputs_str=inp_vals,
        output_modality=mod_vals,
        accepts_zero=np.array(acc_vals, dtype=np.bool_),
        task_vecs=task_vecs,
        name_vecs=name_vecs,
        anti_vecs=anti_vecs,
        has_anti=has_anti,
        h4_proto_vecs=h4_proto,
        h4_agent_vecs=h4_agent,
        h4_agent_keys=h4_keys,
        dual=_build_dual_ids_table(raw_names, raw_uids, raw_tnames, raw_kinds, is_app_arr),
        workflow_uids=wf_uids,
        visibility=vis_vals,
        requires_hf_auth=np.array(hf_vals, dtype=np.bool_),
        reliability_demoted=np.array(dem_vals, dtype=np.bool_),
        editorial_boosts=eb_vals,
        ccc_snapshot_id=cat_snap or npz_snap,
        hw_specs=hw_specs,
        models_list=models_list,
        sv_rows=sv_rows,
        al_rows=al_rows,
        task_categories=task_categories,
        min_comfyui_versions=min_comfyui_versions,
        prompt_targets=prompt_targets,
    )


class TemplateSearchRouter:

    def __init__(  # noqa: PLR0913
        self,
        enc: QueryEncoder,
        bank_npz: Path,
        taxonomy_toml: Path | None = None,
        *,
        cache_dir: Path | None = None,
        catalog_json: Path | None = None,
        mps_unified_memory_ratio: float = DEFAULT_MPS_UNIFIED_MEMORY_RATIO,
    ) -> None:
        self.enc = enc
        self.cache_dir = cache_dir
        z = _safe_npz_dict(bank_npz)
        eff_cat = catalog_json
        if eff_cat is None and (bank_npz.name == "vecs.npz" or ("names" not in z and "template_names" not in z)):
            sib = bank_npz.with_name("catalog.json")
            if sib.is_file():
                eff_cat = sib

        st = (
            _load_catalog_bank_state(enc, cache_dir, eff_cat, bank_npz, z)
            if eff_cat is not None
            else _load_legacy_npz_state(bank_npz, z)
        )
        n = len(st.raw_names)
        self.row_count = n
        self.titles = st.titles
        self.dates = st.dates
        self.recency: Float32Array = st.recency
        self.quality_score: Float32Array = st.quality_score
        self.open_source: BoolArray = st.open_source
        self.inputs_str = st.inputs_str
        self.output_modality = st.output_modality
        self.accepts_zero: BoolArray = st.accepts_zero
        self.task_vecs: Float32Array = st.task_vecs
        self.name_vecs: Float32Array = st.name_vecs
        self.anti_vecs: Float32Array = st.anti_vecs
        self.has_anti: BoolArray = st.has_anti
        self.h4_proto_vecs: Float32Array = st.h4_proto_vecs
        self.h4_agent_vecs: Float32Array = st.h4_agent_vecs
        self.h4_agent_keys = st.h4_agent_keys
        self.ids = st.dual.ids
        self.id_to_idx = st.dual.id_to_idx
        self.resource_uids = st.dual.resource_uids
        self.template_names = st.dual.template_names
        self.template_kinds = st.dual.template_kinds
        self.launch_kinds = st.dual.launch_kinds
        self.workflow_uids = st.workflow_uids
        self.visibility = st.visibility
        self.requires_hf_auth: BoolArray = st.requires_hf_auth
        self.reliability_demoted: BoolArray = st.reliability_demoted
        self.editorial_boosts = st.editorial_boosts
        self.ccc_snapshot_id = st.ccc_snapshot_id
        self.hw_specs = st.hw_specs
        self.models_list = st.models_list
        self._partner_mask: BoolArray = np.array([self._is_cloud_or_partner_item(i) for i in range(n)], dtype=np.bool_)
        self._req_kinds: list[frozenset[str]] = [required_input_kinds(s) for s in self.inputs_str]
        self.cluster_cfg: dict[str, object] = {}
        self.lex_index = LexicalModelIndex.build(
            self.ids,
            self.titles,
            st.models_list,
            extract_tokenizer_vocab(enc),
            supported_versions=st.sv_rows,
            aliases=st.al_rows,
        )
        for raw_nm, i in zip(st.raw_names, range(n), strict=True):
            self.lex_index.name_to_idx.setdefault(raw_nm, i)
            if self.ids[i].startswith("app:"):
                self.lex_index.name_to_idx.setdefault(self.ids[i][4:], i)
            if self.template_names[i] is not None:
                self.lex_index.name_to_idx.setdefault(cast(str, self.template_names[i]), i)

        self._zero_input_mask: BoolArray = np.array(
            [
                (self.inputs_str[i] == "none")
                or (self.output_modality[i] == "text" and self.inputs_str[i] not in ("audio", "video", "2 audio clips"))
                for i in range(n)
            ],
            dtype=np.bool_,
        )
        self.ranking: dict[str, object] = {}
        self.regions: list[RegionSpec] = []
        self.overrides: list[dict[str, object]] = []
        self.config_hidden: frozenset[str] = frozenset()
        self.config_name_only: frozenset[str] = frozenset()
        self.config_absent_models: tuple[str, ...] = ()
        self.renames: dict[str, str] = {}
        self.task_categories: list[str] = st.task_categories if len(st.task_categories) == n else [""] * n
        self.min_comfyui_versions: list[str | None] = (
            st.min_comfyui_versions if len(st.min_comfyui_versions) == n else [None] * n
        )
        self.prompt_targets: list[dict[str, object] | None] = (
            st.prompt_targets if len(st.prompt_targets) == n else [None] * n
        )
        self._row_dates: list[date | None] = [_parse_iso_date(d) for d in self.dates]
        valid_dates = [d for d in self._row_dates if d is not None]
        self._max_catalog_date: date | None = max(valid_dates) if valid_dates else None
        self.calibrated_date: date | None = None
        self._family_stems_list: list[set[str]] = [_family_stems(self.models_list[i], self.ids[i]) for i in range(n)]
        self._row_tokens: list[set[str]] = [
            set(tokenize_model_text(f"{self.ids[i]} {self.titles[i]} {' '.join(self.models_list[i])}"))
            for i in range(n)
        ]
        tok_df: dict[str, int] = {}
        for rtoks in self._row_tokens:
            for tk in rtoks:
                tok_df[tk] = tok_df.get(tk, 0) + 1
        self._row_tok_df: dict[str, int] = tok_df
        self._region_hull: _RegionHullHead | None = None
        self._exact_lookup: dict[str, list[int]] = {}
        self._typo_vocab: set[str] = set()
        self.hw_policy = HardwarePolicy(mps_unified_memory_ratio=mps_unified_memory_ratio)
        if taxonomy_toml is not None and taxonomy_toml.exists():
            self._load_taxonomy(taxonomy_toml, bank_npz, bank_arrays=z)
        self._build_exact_and_typo_indices(st.raw_names, st.al_rows)

    @property
    def has_region_hull(self) -> bool:
        return self._region_hull is not None

    @staticmethod
    def _register_exact_key(exact: dict[str, list[int]], raw_k: str | None, idx: int) -> None:
        if not raw_k:
            return
        nk = _norm_exact_key(raw_k)
        if nk and len(nk) >= 2:
            lst = exact.setdefault(nk, [])
            if idx not in lst:
                lst.append(idx)

    def _build_exact_and_typo_indices(
        self,
        raw_names: Sequence[str],
        al_rows: Sequence[Sequence[str]],
    ) -> None:
        _ = al_rows
        exact: dict[str, list[int]] = {}
        vocab: set[str] = set(
            _wordset(
                "anime animatediff audio avatar background caption cartoon cinema cinematic controlnet drawing edit "
                "extend faceswap generate image inpaint ipadapter lipsync manga model music outpaint painting photo "
                "picture portrait poster realistic relight relighting remove render sketch sound speech sticker style "
                "template transcribe upscale upscaler vector video voice workflow"
            )
        )
        for i in range(self.row_count):
            cid = self.ids[i]
            title = self.renames.get(cid, self.titles[i])
            keys: list[str | None] = [title, self.titles[i], cid, self.template_names[i], raw_names[i]]
            if cid.startswith("app:"):
                keys.append(cid[4:])
            for raw_k in keys:
                self._register_exact_key(exact, raw_k, i)
            vocab.update(
                tok
                for tok in tokenize_model_text(f"{title} {' '.join(self.models_list[i])}")
                if tok.isalpha() and len(tok) >= 5
            )
        vocab.update(
            tok
            for reg in self.regions
            if reg.action == "prefer"
            for tok in tokenize_model_text(reg.id.replace("_", " "))
            if tok.isalpha() and len(tok) >= 5
        )
        self._exact_lookup = exact
        self._typo_vocab = vocab

    def _load_taxonomy(
        self,
        taxonomy_toml: Path,
        bank_npz: Path,
        bank_arrays: Mapping[str, np.ndarray] | None = None,
    ) -> None:
        raw_bytes = taxonomy_toml.read_bytes()
        doc = loads_toml(raw_bytes.decode("utf-8"))
        rk_obj = doc.get("ranking")
        self.ranking = dict(cast(dict[str, object], rk_obj)) if isinstance(rk_obj, dict) else {}
        self._apply_meta_section(doc.get("meta"))
        hw_obj = doc.get("hardware")
        if isinstance(hw_obj, dict):
            hw_map = cast(dict[str, object], hw_obj)
            ratio_raw = hw_map.get("mps_unified_memory_ratio")
            if isinstance(ratio_raw, (int, float)):
                self.hw_policy = HardwarePolicy(mps_unified_memory_ratio=float(ratio_raw))

        cat_obj = doc.get("catalog")
        if isinstance(cat_obj, dict):
            self._apply_catalog_section(cast(dict[str, object], cat_obj))

        cr_obj = doc.get("cluster_ranking")
        self.cluster_cfg = dict(cast(dict[str, object], cr_obj)) if isinstance(cr_obj, dict) else {}

        ov_obj = doc.get("override")
        if isinstance(ov_obj, list):
            ov_items = cast(list[object], ov_obj)
            self.overrides = [cast(dict[str, object], x) for x in ov_items if isinstance(x, dict)]

        raw_reg_obj = doc.get("region")
        if raw_reg_obj is None:
            raw_reg_obj = doc.get("category")
        if not isinstance(raw_reg_obj, list):
            return
        reg_list = cast(list[object], raw_reg_obj)
        cache_path = self._overlay_cache_file(raw_bytes, bank_npz)
        cached = _safe_npz_dict(cache_path) if (cache_path is not None and cache_path.exists()) else None
        to_save: dict[str, np.ndarray] = {}
        regions: list[RegionSpec] = []
        encoded_any = False
        for entry in reg_list:
            if isinstance(entry, dict):
                reg, did_encode = self._compile_one_region(
                    cast(dict[str, object], entry), cached, to_save, bank_arrays=bank_arrays
                )
                regions.append(reg)
                encoded_any = encoded_any or did_encode
        self.regions = regions
        self._region_hull = _load_region_hull(bank_arrays, self.regions, shape_of(self.task_vecs)[1])
        if cached is None and encoded_any and cache_path is not None and to_save:
            _atomic_savez_no_pickle(cache_path, to_save)

    def _apply_meta_section(self, meta_obj: object) -> None:
        if isinstance(meta_obj, dict):
            cal_raw = cast(dict[str, object], meta_obj).get("calibrated_date")
            self.calibrated_date = _parse_iso_date(str(cal_raw)) if cal_raw is not None else None

    def _apply_catalog_section(self, cat_map: Mapping[str, object]) -> None:
        self.config_hidden = frozenset(self._as_str_seq(cat_map.get("hide")))
        self.config_name_only = frozenset(self._as_str_seq(cat_map.get("name_only")))
        self.config_absent_models = tuple(s.lower() for s in self._as_str_seq(cat_map.get("absent_models")))
        self._apply_renames(cat_map.get("rename"))
        self._apply_modality_overrides(cat_map.get("modality_overrides"))
        self._apply_model_extras_map(cat_map.get("supported_versions"), cat_map.get("aliases"))

    def _apply_modality_overrides(self, mod_raw: object) -> None:
        if not isinstance(mod_raw, dict):
            return
        for tid, mval in cast(dict[str, object], mod_raw).items():
            mod_s = str(mval or "").strip().lower()
            ix = self.id_to_idx.get(str(tid))
            if ix is not None and mod_s:
                self.output_modality[ix] = mod_s
                self._zero_input_mask[ix] = (self.inputs_str[ix] == "none") or (
                    mod_s == "text" and self.inputs_str[ix] not in ("audio", "video", "2 audio clips")
                )

    def _apply_renames(self, ren_raw: object) -> None:
        if not isinstance(ren_raw, dict):
            return
        for tid, rval in cast(dict[str, object], ren_raw).items():
            if isinstance(rval, str) and rval.strip():
                self.renames[str(tid)] = rval.strip()
            elif isinstance(rval, dict):
                t_str = str(cast(dict[str, object], rval).get("title") or "").strip()
                if t_str:
                    self.renames[str(tid)] = t_str

    def _apply_model_extras_map(self, sv_raw: object, al_raw: object) -> None:
        sv_map = cast(dict[str, object], sv_raw) if isinstance(sv_raw, dict) else {}
        al_map = cast(dict[str, object], al_raw) if isinstance(al_raw, dict) else {}
        if not (sv_map or al_map):
            return
        for key in sorted(set(sv_map) | set(al_map)):
            ix = self.id_to_idx.get(key)
            if ix is not None:
                sv_vals = self._as_str_seq(sv_map.get(key))
                al_vals = self._as_str_seq(al_map.get(key))
                self.lex_index.apply_extras(ix, self.titles[ix], self.models_list[ix], sv_vals, al_vals)
        self.lex_index.finalize()

    @staticmethod
    def _as_str_seq(val: object) -> tuple[str, ...]:
        if isinstance(val, str):
            return (val.strip(),) if val.strip() else ()
        if isinstance(val, list):
            items = cast(list[object], val)
            return tuple(str(x).strip() for x in items if str(x).strip())
        return ()

    def _overlay_cache_file(self, raw_toml: bytes, bank_npz: Path) -> Path | None:
        if self.cache_dir is None:
            return None
        try:
            st = bank_npz.stat()
            fp = f"{hashlib.sha256(raw_toml).hexdigest()}:{st.st_size}:{st.st_mtime_ns}"
        except OSError:
            fp = hashlib.sha256(raw_toml).hexdigest()
        digest = hashlib.sha256(fp.encode("utf-8")).hexdigest()[:16]
        return self.cache_dir / f"taxonomy-overlay-{digest}.npz"

    def _compile_one_region(
        self,
        raw: Mapping[str, object],
        cached: Mapping[str, np.ndarray] | None,
        to_save: dict[str, np.ndarray],
        *,
        bank_arrays: Mapping[str, np.ndarray] | None = None,
    ) -> tuple[RegionSpec, bool]:
        rid = str(raw["id"])
        desc = list(self._as_str_seq(raw.get("describe")))
        anti = list(self._as_str_seq(raw.get("anti")))
        pk, nk = f"{rid}__pos", f"{rid}__neg"
        dim = shape_of(self.task_vecs)[1]
        hit = _lookup_region_vecs(cached, rid, desc, anti, dim)
        if hit is None:
            hit = _lookup_region_vecs(bank_arrays, rid, desc, anti, dim, check_sha=True)
        did_encode = hit is None
        if hit is not None:
            pos_v, neg_v = hit
        else:
            pos_v = (
                np.stack([self.enc.encode_one(s, "document") for s in desc], axis=0)
                if desc
                else np.zeros((0, dim), dtype=np.float32)
            )
            neg_v = (
                np.stack([self.enc.encode_one(s, "document") for s in anti], axis=0)
                if anti
                else np.zeros((0, dim), dtype=np.float32)
            )
        to_save[pk] = pos_v.astype(np.float16)
        to_save[nk] = neg_v.astype(np.float16)
        cue_s = str(raw.get("lexical_cue") or "").strip()
        veto_s = str(raw.get("lexical_cue_veto") or "").strip()
        boost_raw = raw.get("boost", 0.08)
        cue_b_raw = raw.get("lexical_cue_bonus", 0.0)
        ecr_raw = raw.get("enforce_cluster_rank")
        sgm_raw = raw.get("semantic_gate_margin")
        return (
            RegionSpec(
                id=rid,
                action=str(raw.get("action", "prefer")),
                inputs=self._as_str_seq(raw.get("inputs")) or ("any",),
                output_modalities=self._as_str_seq(raw.get("output_modalities")),
                boost=float(cast(float, boost_raw)) if isinstance(boost_raw, (int, float)) else 0.08,
                prefer_local=self._as_str_seq(raw.get("prefer_local")),
                prefer_partner=self._as_str_seq(raw.get("prefer_partner")),
                demote=self._as_str_seq(raw.get("demote")),
                fallback_templates=self._as_str_seq(raw.get("fallback_templates")),
                unsupported_keywords=tuple(s.lower() for s in self._as_str_seq(raw.get("unsupported_keywords"))),
                pos_vecs=pos_v,
                neg_vecs=neg_v,
                cue_re=re.compile(cue_s, re.IGNORECASE) if cue_s else None,
                cue_bonus=float(cast(float, cue_b_raw)) if isinstance(cue_b_raw, (int, float)) else 0.0,
                cue_veto_re=re.compile(veto_s, re.IGNORECASE) if veto_s else None,
                cluster_order=self._as_str_seq(raw.get("cluster_order")),
                enforce_cluster_rank=ecr_raw if isinstance(ecr_raw, bool) else None,
                semantic_gate_margin=(
                    float(sgm_raw) if isinstance(sgm_raw, (int, float)) and not isinstance(sgm_raw, bool) else None
                ),
                interleave_modalities=tuple(m.lower() for m in self._as_str_seq(raw.get("interleave_modalities"))),
            ),
            did_encode,
        )

    def search(self, req: SearchRequest) -> SearchResponse:
        t0 = time.perf_counter()
        if req.browse_default:
            return self._browse_default_slate(req, t0)
        eff_req, clean_q, force_nothing = _preprocess_adversarial_query(req)
        if force_nothing or _is_nsfw_refusal_query(clean_q):
            return SearchResponse(
                query=req.query,
                action="handoff_to_agent",
                matched_region="nothing_fits",
                region_margin=None,
                name_override=False,
                is_short=True,
                results=[],
                fallback_templates=[],
                latency_ms=round((time.perf_counter() - t0) * 1000.0, 2),
                ccc_snapshot_id=self.ccc_snapshot_id,
                routing_path="none",
            )
        q_s = clean_q.strip()
        is_single_alpha_junk = (
            len(q_s) == 1 and q_s.isascii() and q_s.isalpha() and q_s.lower() not in TYPEAHEAD_MODEL_PREFIXES
        )
        if is_single_alpha_junk or (not has_alnum_or_cjk(clean_q) and not self._is_known_digit_code(clean_q)):
            return SearchResponse(
                query=req.query,
                action="handoff_to_agent",
                matched_region="bad_input",
                region_margin=None,
                name_override=False,
                is_short=True,
                results=[],
                fallback_templates=[],
                latency_ms=round((time.perf_counter() - t0) * 1000.0, 2),
                ccc_snapshot_id=self.ccc_snapshot_id,
                routing_path="none",
            )

        embed_q = _normalize_embed_punct(clean_q)
        if _COSMETIC_NUDE_RE.search(embed_q):
            embed_q = re.sub(r"\bnude\b", "neutral", embed_q, flags=re.IGNORECASE)
        if _BENIGN_NAKED_EYE_RE.search(embed_q):
            embed_q = _BENIGN_NAKED_EYE_RE.sub("glasses-free", embed_q)
        q_vec = self.enc.encode_one(expand_shorthand_query(embed_q), "query")
        res = self._score_vector(eff_req, q_vec)

        layout_res = self._try_layout_fallback(eff_req, clean_q, res)
        if layout_res is not None:
            res = layout_res

        if self._should_try_typo_fallback(clean_q, res):
            fixed_q = self._correct_query_typos(clean_q)
            if fixed_q and fixed_q != clean_q:
                alt_req = replace(eff_req, query=fixed_q)
                alt_vec = self.enc.encode_one(expand_shorthand_query(fixed_q), "query")
                alt_res = self._score_vector(alt_req, alt_vec)
                orig_cos = max((h.task_cos for h in res.results[:3]), default=0.0)
                alt_cos = max((h.task_cos for h in alt_res.results[:3]), default=0.0)
                better_typo_fit = alt_res.results and (
                    alt_cos > orig_cos + 0.03 or (alt_res.region_margin or 0.0) > (res.region_margin or 0.0) + 0.08
                )
                if alt_res.action == "prefer" and (len(alt_res.results) > len(res.results) or better_typo_fit):
                    res = alt_res

        win_mode = str(self.ranking.get("long_prompt_window", "score_max") or "").strip().lower()
        if (
            win_mode == "score_max"
            and hasattr(self.enc, "count_query_tokens")
            and hasattr(self.enc, "tokenize_tail")
            and hasattr(self.enc, "encode_ids")
        ):
            win_enc = cast(_WindowedQueryEncoder, self.enc)
            min_toks = self._rk_int("long_prompt_min_tokens", 160)
            tail_toks = self._rk_int("long_prompt_tail_tokens", 96)
            if int(win_enc.count_query_tokens(clean_q)) > min_toks:
                v_tail = win_enc.encode_ids(win_enc.tokenize_tail(clean_q, tail_toks, "query"))
                res_tail = self._score_vector(eff_req, v_tail)
                res, win_name = self._merge_windows(clean_q, res, res_tail)
                res.long_prompt_window = win_name

        res.query = req.query
        res.latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return res

    def _try_layout_fallback(self, eff_req: SearchRequest, clean_q: str, res: SearchResponse) -> SearchResponse | None:
        if res.name_override or res.matched_region == "exact_title":
            return None
        words = clean_q.strip().split()
        if not words or len(words) > 2:
            return None
        orig_lex = self.lex_index.analyze(clean_q, strict_model_guard=True, context_guard=True)
        if bool(np.any(orig_lex.scores > np.float32(0.0))):
            return None
        translit = expand_layout_transliteration(clean_q)
        if not translit or translit.lower() == clean_q.strip().lower():
            return None
        orig_failed = res.action == "handoff_to_agent" or not res.results
        weak_single = len(words) == 1 and (
            res.matched_region == "unmatched_semantic" or max((h.task_cos for h in res.results[:3]), default=0.0) < 0.55
        )
        if not (orig_failed or weak_single):
            return None
        alt_lex = self.lex_index.analyze(translit, strict_model_guard=True, context_guard=True)
        name_thr = self._rk_float("name_override_lex", 0.70)
        if not bool(np.any(alt_lex.scores >= np.float32(name_thr))):
            return None
        alt_req = replace(eff_req, query=translit)
        alt_vec = self.enc.encode_one(expand_shorthand_query(translit), "query")
        alt_res = self._score_vector(alt_req, alt_vec)
        return alt_res if (alt_res.action == "prefer" and alt_res.results) else None

    def _should_try_typo_fallback(self, clean_q: str, res: SearchResponse) -> bool:
        if res.name_override or res.matched_region == "exact_title":
            return False
        if res.matched_region in ("nothing_fits", "bad_input") or (res.action == "prefer" and len(res.results) <= 2):
            return True
        words = clean_q.split()
        if not (1 <= len(words) <= 3):
            return False
        top_cos = max((h.task_cos for h in res.results[:3]), default=0.0)
        return top_cos < 0.48 and self._correct_query_typos(clean_q) != clean_q

    def _correct_query_typos(self, clean_q: str) -> str:
        words = clean_q.split()
        changed = False
        out: list[str] = []
        for w in words:
            w_low = re.sub(r"^[^a-z]+|[^a-z]+$", "", w.lower())
            if (
                len(w_low) >= 4
                and w_low.isalpha()
                and w_low not in self._typo_vocab
                and not self.lex_index.is_known_vocab_word(w_low)
            ):
                cands = [v for v in self._typo_vocab if _is_damerau_ed1(w_low, v)]
                if cands:
                    best = sorted(cands, key=lambda v: (abs(len(v) - len(w_low)), v))[0]
                    out.append(best)
                    changed = True
                    continue
            out.append(w)
        return " ".join(out) if changed else clean_q

    def _is_known_digit_code(self, query: str) -> bool:
        toks = tokenize_model_text(query)
        return len(toks) == 1 and bool(self.lex_index.lone_family_rows(toks[0]))

    def _rk_float(self, key: str, default: float) -> float:
        val = self.ranking.get(key, default)
        return float(val) if isinstance(val, (int, float)) else default

    def _is_rare_identifier_tok(self, tk: str) -> bool:
        if len(tk) < 5 or not tk.isalnum() or tk.isdigit():
            return False
        if not (1 <= self._row_tok_df.get(tk, 0) <= 5):
            return False
        if tk in _DIRECT_LEX_GENERIC_WORDS or tk in GENERIC_ALIAS_WORDS or tk in BARE_LOOKUP_STOP:
            return False
        has_mixed_id_shape = any(ch.isdigit() for ch in tk) and any(ch.isalpha() for ch in tk)
        return has_mixed_id_shape or not self.lex_index.is_known_vocab_word(tk)

    def _direct_catalog_lex_hits(
        self,
        query: str,
        lex_scores: Float32Array,
        compat: BoolArray,
        task_cos: Float32Array | None = None,
    ) -> set[int]:
        hits: set[int] = set(int(i) for i in np.where((lex_scores > np.float32(0.0)) & compat)[0].tolist())
        min_id_cos = self._rk_float("min_direct_lex_cos", 0.22)
        q_toks = [tk for tk in tokenize_model_text(query) if self._is_rare_identifier_tok(tk)]
        if q_toks:
            for r in range(self.row_count):
                if (
                    compat.item(r)
                    and any(tk in self._row_tokens[r] for tk in q_toks)
                    and (task_cos is None or task_cos.item(r) >= min_id_cos)
                ):
                    hits.add(r)
        return hits

    def _precision_filter(  # noqa: PLR0913
        self,
        ranked_rows: list[int],
        *,
        query: str = "",
        pre_policy_score: Float64Array,
        task_cos: Float32Array,
        lex_scores: Float32Array,
        named_mask: BoolArray,
        explicit_model: bool,
        matched_region: str,
        chosen_reg: RegionSpec | None,
        reg_margin: float = 0.0,
        hull_conf: tuple[float, float] | None = None,
        override_penalized: set[int] | None = None,
        compat: BoolArray,
    ) -> tuple[list[int], bool, bool]:
        if not ranked_rows:
            return ranked_rows, explicit_model, False
        min_fit = self._rk_float("min_row_fit", 0.50)
        if explicit_model:
            named_live = [r for r in ranked_rows if named_mask.item(r)]
            if not named_live:
                return [], False, True
            non_meta = [r for r in named_live if not _COMMUNITY_META_ID_RE.search(self.ids[r])]
            if non_meta:
                q_toks = set(tokenize_model_text(query))
                named_live = [
                    r
                    for r in named_live
                    if not _COMMUNITY_META_ID_RE.search(self.ids[r])
                    or bool(q_toks & set(tokenize_model_text(f"{self.titles[r]} {self.ids[r]}")))
                ]
            return named_live, True, False
        unmatched_lex_hits: set[int] = (
            self._direct_catalog_lex_hits(query, lex_scores, compat, task_cos=task_cos)
            if matched_region == "unmatched_semantic" and self.regions
            else set()
        )
        if (
            matched_region == "unmatched_semantic"
            and self.regions
            and lex_scores.item(ranked_rows[0]) <= 0.0
            and not unmatched_lex_hits
        ):
            cos_desc: Float32Array = np.sort(task_cos[compat])[::-1]
            min_rows = self._rk_int("unmatched_gap_min_rows", 60)
            if cos_desc.size >= max(10, min_rows):
                gap50 = float(cos_desc.item(0)) - float(cos_desc.item(min(49, cos_desc.size - 1)))
                if gap50 < self._rk_float("unmatched_min_gap50", 0.09):
                    return [], False, True
        if self.regions:
            kept = self._filter_region_rows(
                ranked_rows,
                query=query,
                pre_policy_score=pre_policy_score,
                task_cos=task_cos,
                chosen_reg=chosen_reg,
                reg_margin=reg_margin,
                hull_conf=hull_conf,
                override_penalized=override_penalized or set(),
                min_fit=min_fit,
                lex_hits=unmatched_lex_hits,
            )
            if not kept:
                return [], False, True
            return kept, False, False
        return ranked_rows, False, False

    def _filter_region_rows(  # noqa: PLR0913
        self,
        ranked_rows: list[int],
        *,
        query: str,
        pre_policy_score: Float64Array,
        task_cos: Float32Array,
        chosen_reg: RegionSpec | None,
        reg_margin: float,
        hull_conf: tuple[float, float] | None = None,
        override_penalized: set[int],
        min_fit: float,
        lex_hits: set[int] | None = None,
    ) -> list[int]:
        min_unm_cos = self._rk_float("min_unmatched_cos", 0.38)
        if hull_conf is not None:
            strong_prob = self._rk_float("hull_strong_min_prob", 0.38)
            strong_cos = self._rk_float("hull_strong_min_cos", 0.44)
            strong_reg = (
                chosen_reg is not None
                and bool(chosen_reg.output_modalities)
                and hull_conf[0] >= strong_prob
                and hull_conf[1] >= strong_cos
            )
        else:
            strong_reg = chosen_reg is not None and bool(chosen_reg.output_modalities) and reg_margin >= 0.15
        strong_fit = self._rk_float("strong_region_min_row_fit", 0.42)
        reg_mods: set[str] = set(chosen_reg.output_modalities) if chosen_reg is not None else set()
        demoted_ids: set[str] = set(chosen_reg.demote) if chosen_reg is not None else set()
        needs_zero = (
            chosen_reg is not None and tuple(chosen_reg.inputs) == ("none",) and not _REFERS_TO_FILE_RE.search(query)
        )
        direct_hits = lex_hits or set()
        kept: list[int] = []
        for r in ranked_rows:
            rel_s = pre_policy_score.item(r)
            in_strong_mod = (
                strong_reg
                and r not in override_penalized
                and self.output_modality[r] in reg_mods
                and self.ids[r] not in demoted_ids
                and (not needs_zero or self._zero_input_mask.item(r))
            )
            is_unmatched_lex = chosen_reg is None and r in direct_hits
            floor = strong_fit if in_strong_mod else min_fit
            if is_unmatched_lex:
                floor = min(floor, 0.30)
            if rel_s >= floor and (chosen_reg is not None or is_unmatched_lex or task_cos.item(r) >= min_unm_cos):
                kept.append(r)
        return kept

    def _demote_aux_named_rows(
        self,
        query: str,
        score: Float64Array,
        named_mask: BoolArray,
        compat: BoolArray,
    ) -> None:
        if _AUX_QUERY_CUE_RE.search(query):
            return
        named_idx: list[int] = np.where(named_mask & compat & (score > -1e8))[0].tolist()
        aux = [i for i in named_idx if _AUX_TEMPLATE_RE.search(self.ids[i])]
        if not aux or len(aux) == len(named_idx):
            return
        pen = self._rk_float("explicit_aux_penalty", 0.65)
        for i in aux:
            score[i] -= pen

    def _apply_suite_cap(self, rows: list[int], *, explicit_model: bool) -> list[int]:
        cap_raw = self.cluster_cfg.get("max_per_suite", 0)
        cap = int(cap_raw) if isinstance(cap_raw, (int, float)) and not isinstance(cap_raw, bool) else 0
        if explicit_model or cap <= 0 or not bool(self.cluster_cfg.get("enabled", False)):
            return rows
        counts: dict[tuple[str, str], int] = {}
        selected: list[int] = []
        deferred: list[int] = []
        for r in rows:
            sk = _drive_suite_key(self.ids[r])
            if sk is None:
                selected.append(r)
                continue
            key = (sk, "cloud" if _is_drive_cloud_tier(self.ids[r]) else "local")
            if counts.get(key, 0) >= cap:
                deferred.append(r)
                continue
            counts[key] = counts.get(key, 0) + 1
            selected.append(r)
        return selected + deferred

    def _rk_int(self, key: str, default: int) -> int:
        val = self.ranking.get(key, default)
        return int(val) if isinstance(val, (int, float)) else default

    def _merge_windows(
        self,
        query: str,
        head: SearchResponse,
        tail: SearchResponse,
    ) -> tuple[SearchResponse, str]:
        if (
            tail.action == "handoff_to_agent"
            and tail.matched_region == "set_of_outputs"
            and head.action == "prefer"
            and _SONG_OR_NARRATIVE_RE.search(query)
        ):
            return head, "head256"
        if head.action == "prefer" and tail.action == "prefer":
            if head.matched_region == "image_t2i_general" and tail.matched_region not in (
                "unmatched_semantic",
                "image_t2i_general",
            ):
                return tail, "tail96"
            if tail.matched_region == "image_t2i_general" and head.matched_region not in (
                "unmatched_semantic",
                "image_t2i_general",
            ):
                return head, "head256"
        return (head, "head256") if (head.region_margin or 0.0) >= (tail.region_margin or 0.0) else (tail, "tail96")

    @staticmethod
    def _extract_region_diagnostics(
        scored: Sequence[tuple[RegionSpec, float, float, float, float]],
        matched_region: str,
    ) -> tuple[str | None, float | None]:
        if len(scored) < 2:
            return None, None
        ordered = sorted(scored, key=lambda x: x[1], reverse=True)
        runner = next((t for t in ordered if t[0].id != matched_region), None)
        if runner is None:
            return None, None
        chosen = next((t for t in ordered if t[0].id == matched_region), None)
        top_s = float(chosen[1]) if chosen is not None else float(ordered[0][1])
        return runner[0].id, round(top_s - float(runner[1]), 4)

    def _resolve_explicit_and_region(  # noqa: PLR0913
        self,
        req: SearchRequest,
        q_vec: Float32Array,
        lex_res: LexicalAnalysis,
        *,
        vis_hidden: BoolArray,
        exact_rows: Sequence[int],
        short_flag: bool,
    ) -> tuple[
        BoolArray,
        bool,
        RouteAction,
        str,
        float,
        RegionSpec | None,
        tuple[float, float] | None,
        str | None,
        float | None,
    ]:
        name_thr = self._rk_float("name_override_lex", 0.70)
        named_mask: BoolArray = (lex_res.scores >= np.float32(name_thr)) & (~vis_hidden)
        for ex_i in exact_rows:
            named_mask[ex_i] = True
        explicit_model = bool(np.any(named_mask))
        req_mod = _detect_requested_modality(req.query)
        if explicit_model and req_mod is not None and not exact_rows:
            mod_ok: BoolArray = np.array([m == req_mod for m in self.output_modality], dtype=np.bool_)
            if bool(np.any(named_mask & mod_ok)):
                named_mask = named_mask & mod_ok
            else:
                explicit_model = False
                named_mask = np.zeros(self.row_count, dtype=np.bool_)
        if exact_rows:
            return named_mask, explicit_model, "prefer", "exact_title", 1.0, None, None, None, None
        action, matched_region, reg_margin, chosen_reg, hull_conf, runner_up, diag_margin = self._decide_region(
            req, q_vec, lex_res, explicit_model=explicit_model, short_flag=short_flag
        )
        if action != "prefer":
            explicit_model = False
            named_mask = np.zeros(self.row_count, dtype=np.bool_)
        return (
            named_mask,
            explicit_model,
            action,
            matched_region,
            reg_margin,
            chosen_reg,
            hull_conf,
            runner_up,
            diag_margin,
        )

    def _apply_exact_or_unmatched_lex_boost(  # noqa: PLR0913
        self,
        req: SearchRequest,
        score: Float64Array,
        compat: BoolArray,
        *,
        exact_rows: Sequence[int],
        action: RouteAction,
        matched_region: str,
        lex_scores: Float32Array,
        task_cos: Float32Array,
    ) -> set[int]:
        if exact_rows:
            for ex_i in exact_rows:
                if compat.item(ex_i):
                    score[ex_i] = score.item(ex_i) + 3.5
            return set()
        if action == "prefer" and matched_region == "unmatched_semantic" and self.regions:
            hits = self._direct_catalog_lex_hits(req.query, lex_scores, compat, task_cos=task_cos)
            for hit_i in hits:
                score[hit_i] = score.item(hit_i) + 0.25
            return hits
        return set()

    @staticmethod
    def _classify_routing_path(
        *,
        action: RouteAction,
        matched_region: str,
        explicit_model: bool,
        shown_rows: Sequence[int],
        direct_lex_hits: set[int],
    ) -> str:
        if action == "handoff_to_agent" or not shown_rows:
            return "none"
        if matched_region == "exact_title":
            return "exact_title"
        if explicit_model:
            return "brand"
        if direct_lex_hits and any(r in direct_lex_hits for r in shown_rows):
            return "lexical"
        return "semantic"

    @staticmethod
    def _classify_hit_rank_path(  # noqa: PLR0913
        row_i: int,
        *,
        is_fallback: bool,
        matched_region: str,
        exact_set: set[int],
        explicit_model: bool,
        lex_score: float,
        direct_lex_hits: set[int],
    ) -> str:
        if is_fallback:
            return "also_try"
        if matched_region == "exact_title" and row_i in exact_set:
            return "exact_title"
        if explicit_model or lex_score >= 0.70:
            return "brand"
        if row_i in direct_lex_hits:
            return "lexical"
        return "semantic"

    def _release_bare_brand_exact_lock(
        self,
        query: str,
        exact_rows: list[int],
        lex_res: LexicalAnalysis,
        vis_hidden: BoolArray,
        *,
        is_strict_bare: bool,
    ) -> list[int]:
        if not exact_rows or not is_strict_bare:
            return exact_rows
        q_strip = query.strip()
        if q_strip in self.id_to_idx or any(q_strip == (self.template_names[i] or "") for i in exact_rows):
            return exact_rows
        name_thr = self._rk_float("name_override_lex", 0.70)
        brand_cnt = int(np.sum((lex_res.scores >= np.float32(name_thr)) & (~vis_hidden)))
        return [] if (brand_cnt >= 2 and len(exact_rows) < brand_cnt) else exact_rows

    def _score_vector(self, req: SearchRequest, q_vec: Float32Array) -> SearchResponse:
        short_flag = is_short_query(
            req.query,
            cjk_short_chars=self._rk_int("cjk_short_chars", 6),
            latin_short_words=self._rk_int("latin_short_words", 3),
        )
        vis_hidden: BoolArray = np.array(
            [(self.visibility[i] == "hidden") or (self.ids[i] in self.config_hidden) for i in range(self.row_count)],
            dtype=np.bool_,
        )
        vis_name_only: BoolArray = np.array(
            [
                (self.visibility[i] == "name_only") or (self.ids[i] in self.config_name_only)
                for i in range(self.row_count)
            ],
            dtype=np.bool_,
        )
        exact_rows = self._match_exact_title_rows(req, vis_hidden)
        exact_app_rows = [] if exact_rows else self._match_exact_app_title_rows(req, vis_hidden)
        if not exact_rows and not exact_app_rows and (
            self._matches_absent_model(req.query) or self._matches_absent_ecosystem(req.query, vis_hidden)
        ):
            return SearchResponse(
                query=req.query,
                action="handoff_to_agent",
                matched_region="nothing_fits",
                region_margin=None,
                name_override=False,
                is_short=short_flag,
                results=[],
                fallback_templates=[],
                ccc_snapshot_id=self.ccc_snapshot_id,
                routing_path="none",
            )
        lex_res = self.lex_index.analyze(req.query, strict_model_guard=True, context_guard=True)
        q_toks = tokenize_model_text(req.query)
        is_strict_bare = self._is_strict_bare_brand_lookup(req.query, q_toks, lex_res, short_flag=short_flag)
        exact_rows = self._release_bare_brand_exact_lock(
            req.query, exact_rows, lex_res, vis_hidden, is_strict_bare=is_strict_bare
        )
        (
            named_mask,
            explicit_model,
            action,
            matched_region,
            reg_margin,
            chosen_reg,
            hull_conf,
            runner_up_region,
            diag_margin,
        ) = self._resolve_explicit_and_region(
            req,
            q_vec,
            lex_res,
            vis_hidden=vis_hidden,
            exact_rows=exact_rows,
            short_flag=short_flag,
        )
        if action == "handoff_to_agent" and exact_app_rows:
            exact_rows = exact_app_rows
            named_mask = np.zeros(self.row_count, dtype=np.bool_)
            for idx in exact_rows:
                named_mask[idx] = True
            explicit_model = True
            action = "prefer"
            matched_region = "exact_title"
            chosen_reg = None

        base_compat = self._build_compat_mask(req, vis_hidden, vis_name_only, named_mask)
        compat = self._apply_region_compat_gates(
            req,
            base_compat,
            action=action,
            chosen_reg=chosen_reg,
            explicit_model=explicit_model,
            lex_res=lex_res,
        )
        task_cos: Float32Array = self.task_vecs @ q_vec
        name_cos: Float32Array = self.name_vecs @ q_vec
        anti_lam = np.float32(self._rk_float("anti_lambda", 0.30))
        anti_cos: Float32Array = np.ascontiguousarray(
            np.where(self.has_anti, self.anti_vecs @ q_vec, np.float32(0.0)), dtype=np.float32
        )
        gated_name_cos: Float32Array = np.ascontiguousarray(
            np.where(lex_res.scores > np.float32(0.0), np.float32(0.12) * name_cos, np.float32(0.0)),
            dtype=np.float32,
        )
        base_score: Float32Array = np.ascontiguousarray(
            task_cos - anti_lam * anti_cos + gated_name_cos, dtype=np.float32
        )
        score: Float64Array = np.where(compat, base_score, -1e9).astype(np.float64)

        override_penalized = self._apply_semantic_and_region_boosts(
            req,
            score=score,
            base_score=base_score,
            task_cos=task_cos,
            compat=compat,
            lex_res=lex_res,
            name_cos=name_cos,
            named_mask=named_mask,
            explicit_model=explicit_model,
            action=action,
            chosen_reg=chosen_reg,
            hull_conf=hull_conf,
        )

        self._apply_zero_input_task_compat(
            req,
            score,
            compat,
            action=action,
            matched_region=matched_region,
            chosen_reg=chosen_reg,
            explicit_model=explicit_model,
        )
        direct_lex_hits = self._apply_exact_or_unmatched_lex_boost(
            req,
            score,
            compat,
            exact_rows=exact_rows,
            action=action,
            matched_region=matched_region,
            lex_scores=lex_res.scores,
            task_cos=task_cos,
        )
        pre_policy_score: Float64Array = score.copy()
        badges_map, hw_badges = self._apply_runtime_policies(req, compat, named_mask, explicit_model=explicit_model)
        self._apply_dynamic_tag_filter(req, score, badges_map)
        if explicit_model and action == "prefer":
            self._demote_aux_named_rows(req.query, score, named_mask, compat)

        fb_k = (
            req.handoff_fallback_k
            if req.handoff_fallback_k is not None
            else self._rk_int("handoff_fallback_templates", 3)
        )
        limit = max(1, fb_k) if action == "handoff_to_agent" else max(1, req.top_k)
        valid_idx = np.where(score > -1e8)[0]
        order_arr = valid_idx[np.argsort(-score[valid_idx], kind="stable")]
        ranked_rows = [int(x) for x in cast(list[int], order_arr.tolist())]

        offline_rows: set[int] = set()
        auto_swapped_rows: set[int] = set()
        if action == "prefer":
            ranked_rows, explicit_model, nothing_fits = self._precision_filter(
                ranked_rows,
                query=req.query,
                pre_policy_score=pre_policy_score,
                task_cos=task_cos,
                lex_scores=lex_res.scores,
                named_mask=named_mask,
                explicit_model=explicit_model,
                matched_region=matched_region,
                chosen_reg=chosen_reg,
                reg_margin=reg_margin,
                hull_conf=hull_conf,
                override_penalized=override_penalized,
                compat=compat,
            )
            if nothing_fits:
                return SearchResponse(
                    query=req.query,
                    action="handoff_to_agent",
                    matched_region="nothing_fits",
                    region_margin=diag_margin,
                    name_override=False,
                    is_short=short_flag,
                    results=[],
                    fallback_templates=[],
                    ccc_snapshot_id=self.ccc_snapshot_id,
                    runner_up_region=runner_up_region,
                    routing_path="none",
                )
            ranked_rows, offline_rows, auto_swapped_rows = self._apply_design_d_ranking(
                req,
                ranked_rows,
                score,
                pre_policy_score,
                base_compat,
                badges_map=badges_map,
                hw_badges=hw_badges,
                matched_region=matched_region,
                chosen_reg=chosen_reg,
                explicit_model=explicit_model,
                is_strict_bare=is_strict_bare and not exact_rows,
                lex_scores=lex_res.scores,
                override_penalized=override_penalized,
            )

        pin_slots: dict[int, int] = {}
        if action == "prefer" and not explicit_model:
            ranked_rows, pin_slots = self._apply_editorial_pins(
                ranked_rows,
                req=req,
                hw_badges=hw_badges,
                matched_category=matched_region,
                chosen_reg=chosen_reg,
            )

        shown_rows = ranked_rows[:limit]
        if action == "prefer" and exact_app_rows:
            shown_set = set(shown_rows)
            missing_apps = [r for r in exact_app_rows if r not in shown_set and base_compat.item(r)]
            if missing_apps:
                oom_badges = ("below_min_vram", "below_min_ram", "unsupported_backend")

                def _tier_of(row_idx: int) -> int:
                    if hw_badges.get(row_idx, "ok") in oom_badges:
                        return 2
                    rb = badges_map.get(row_idx, ())
                    if "requires_update" in rb or "needs_hf_login" in rb:
                        return 1
                    return 0

                for r in missing_apps:
                    if score.item(r) <= -1e8:
                        score[r] = max(float(task_cos.item(r)), 0.5)
                        pre_policy_score[r] = score[r]
                    app_tier = _tier_of(r)
                    insert_at = next(
                        (i for i, existing in enumerate(shown_rows) if _tier_of(existing) >= app_tier),
                        len(shown_rows),
                    )
                    if insert_at == 0 and len(shown_rows) >= 1 and limit > 1 and _tier_of(shown_rows[0]) == app_tier:
                        insert_at = 1
                    if insert_at >= limit:
                        shown_rows = [*shown_rows[: limit - 1], r]
                    else:
                        shown_rows = (shown_rows[:insert_at] + [r] + shown_rows[insert_at:])[:limit]
        exact_set = set(exact_rows)
        is_fallback_action = action in ("handoff_to_agent", "closest_alternatives")
        routing_path = self._classify_routing_path(
            action=action,
            matched_region=matched_region,
            explicit_model=explicit_model,
            shown_rows=shown_rows,
            direct_lex_hits=direct_lex_hits,
        )
        hits = [
            self._build_hit(
                row_i,
                score=score.item(row_i),
                relevance_score=pre_policy_score.item(row_i),
                task_cos=task_cos.item(row_i),
                lex=lex_res.scores.item(row_i),
                hw_badge=hw_badges.get(row_i, "ok"),
                extra_badges=badges_map.get(row_i, ()),
                pin_slot=pin_slots.get(row_i),
                works_offline=row_i in offline_rows,
                auto_swapped_for_vram=row_i in auto_swapped_rows,
                req_hardware=req.hardware,
                rank_path=self._classify_hit_rank_path(
                    row_i,
                    is_fallback=is_fallback_action,
                    matched_region=matched_region,
                    exact_set=exact_set,
                    explicit_model=explicit_model,
                    lex_score=lex_res.scores.item(row_i),
                    direct_lex_hits=direct_lex_hits,
                ),
                is_fallback=is_fallback_action,
            )
            for row_i in shown_rows
        ]

        if action == "handoff_to_agent":
            return SearchResponse(
                query=req.query,
                action="handoff_to_agent",
                matched_region=matched_region,
                region_margin=diag_margin,
                name_override=False,
                is_short=short_flag,
                results=[],
                fallback_templates=[] if matched_region == "nothing_fits" else (hits if fb_k > 0 else []),
                ccc_snapshot_id=self.ccc_snapshot_id,
                runner_up_region=runner_up_region,
                routing_path="none",
            )
        return SearchResponse(
            query=req.query,
            action=action,
            matched_region=matched_region,
            region_margin=diag_margin,
            name_override=explicit_model,
            is_short=short_flag,
            results=hits,
            fallback_templates=[],
            ccc_snapshot_id=self.ccc_snapshot_id,
            runner_up_region=runner_up_region,
            routing_path=routing_path,
        )

    @staticmethod
    def _is_bare_token(pos: int, tk: str, lex_res: LexicalAnalysis) -> bool:
        return (
            pos in lex_res.matched_positions
            or tk in lex_res.matched_roots
            or is_version_tok(tk)
            or tk in VERSION_BRIDGE_QUALS
            or tk not in BARE_LOOKUP_STOP
        )

    def _is_bare_model_lookup(
        self,
        query: str,
        q_toks: Sequence[str],
        lex_res: LexicalAnalysis,
        *,
        explicit_model: bool,
        short_flag: bool,
    ) -> bool:
        if query.strip() in self.id_to_idx:
            return True
        if not (explicit_model and short_flag and q_toks):
            return False
        return all(self._is_bare_token(pos, tk, lex_res) for pos, tk in enumerate(q_toks))

    def _is_strict_bare_brand_lookup(
        self,
        query: str,
        q_toks: Sequence[str],
        lex_res: LexicalAnalysis,
        *,
        short_flag: bool,
    ) -> bool:
        if query.strip() in self.id_to_idx or not (short_flag and q_toks) or not lex_res.matched_positions:
            return False
        return all(
            pos in lex_res.matched_positions
            or tk in lex_res.matched_roots
            or is_version_tok(tk)
            or bool(PARAM_SIZE_TOK_RE.match(tk))
            or tk in VERSION_BRIDGE_QUALS
            or tk in _BARE_BRAND_FILLERS
            for pos, tk in enumerate(q_toks)
        )

    def _looks_like_model_shorthand(self, q_toks: Sequence[str]) -> bool:
        if not q_toks or len(q_toks) > 3:
            return False
        return any(
            is_known_search_shorthand(tk) or is_version_tok(tk) or bool(self.lex_index.lone_family_rows(tk))
            for tk in q_toks
        )

    def _score_regions_hull(
        self,
        query: str,
        q_vec: Float32Array,
        hull: _RegionHullHead,
    ) -> list[tuple[RegionSpec, float, float, float, float]]:
        tau = self._rk_float("region_tau", 0.12)
        region_min = self._rk_float("region_min_score", 0.42)
        z_slice: Float32Array = np.ascontiguousarray(q_vec[hull.z_start : hull.z_end], dtype=np.float32)
        z_norm = float(np.linalg.norm(z_slice))
        z: Float32Array = z_slice / np.float32(max(z_norm, 1e-12))

        logits: Float32Array = (hull.weights @ z + hull.bias) / np.float32(hull.temperature)
        benign_nsfw = _is_benign_nsfw_idiom(query)
        no_anime = bool(_NO_ANIME_RE.search(query))
        if benign_nsfw or no_anime:
            for idx_r, reg in enumerate(self.regions):
                if (benign_nsfw and reg.id == "visual_nsfw_dual") or (no_anime and reg.id == "image_t2i_anime"):
                    logits[idx_r] = np.float32(-1e9)
        logits = logits - np.float32(float(np.max(logits)))
        exps: Float32Array = np.exp(logits)
        probs: Float32Array = exps / np.float32(max(float(np.sum(exps)), 1e-12))
        mu_cos: Float32Array = hull.centroids @ z

        scored: list[tuple[RegionSpec, float, float, float, float]] = []
        cjk_deltas = self._cjk_region_intent_deltas(query)
        for i, (reg, p_sub) in enumerate(zip(self.regions, hull.pos_subvecs, strict=True)):
            pos_sim = _smooth_max_lse(p_sub @ z, tau) if len(p_sub) else 0.0
            cos_sim = max(float(mu_cos.item(i)), pos_sim)
            prob_i = float(probs.item(i))
            r_floor = max(region_min, float(hull.r_cos.item(i)) - 0.10)
            in_hull = (cos_sim >= r_floor) and (prob_i >= hull.min_prob)
            p_pot = cos_sim if in_hull else 0.0
            margin = (1.0 - hull.sim_blend) * prob_i + hull.sim_blend * max(0.0, cos_sim)
            cue_eligible = (
                reg.cue_re is not None
                and reg.cue_bonus != 0.0
                and (in_hull or cos_sim >= r_floor - 0.05)
                and bool(reg.cue_re.search(query))
            )
            if cue_eligible and not (reg.cue_veto_re is not None and reg.cue_veto_re.search(query)):
                p_pot = max(p_pot, cos_sim) + reg.cue_bonus
                margin += reg.cue_bonus
            cjk_d = cjk_deltas.get(reg.id, 0.0)
            if cjk_d > 0.0:
                p_pot = max(p_pot, region_min + 0.05, cos_sim) + cjk_d
                margin += cjk_d
            elif cjk_d < 0.0:
                p_pot = max(0.0, p_pot + cjk_d)
                margin += cjk_d
            scored.append((reg, margin, p_pot, prob_i, cos_sim))
        return scored

    @staticmethod
    def _cjk_region_intent_deltas(query: str) -> dict[str, float]:
        deltas: dict[str, float] = {}
        for pat, adj in _CJK_REGION_INTENT_BOOSTS:
            if pat.search(query):
                for rid, val in adj.items():
                    deltas[rid] = deltas.get(rid, 0.0) + val
                break
        return deltas

    def _score_regions(
        self,
        query: str,
        q_vec: Float32Array,
    ) -> list[tuple[RegionSpec, float, float, float, float]]:
        if self._region_hull is not None:
            return self._score_regions_hull(query, q_vec, self._region_hull)
        tau = self._rk_float("region_tau", 0.12)
        region_min = self._rk_float("region_min_score", 0.42)
        cjk_deltas = self._cjk_region_intent_deltas(query)
        scored: list[tuple[RegionSpec, float, float, float, float]] = []
        for reg in self.regions:
            p_pot = _smooth_max_lse(reg.pos_vecs @ q_vec, tau) if len(reg.pos_vecs) else 0.0
            n_pot = _smooth_max_lse(reg.neg_vecs @ q_vec, tau) if len(reg.neg_vecs) else 0.0
            margin = p_pot - 0.55 * n_pot
            if (
                reg.cue_re is not None
                and reg.cue_bonus != 0.0
                and reg.cue_re.search(query)
                and not (reg.cue_veto_re is not None and reg.cue_veto_re.search(query))
            ):
                p_pot += reg.cue_bonus
                margin += reg.cue_bonus
            cjk_d = cjk_deltas.get(reg.id, 0.0)
            if cjk_d > 0.0:
                p_pot = max(p_pot, region_min + 0.05) + cjk_d
                margin += cjk_d
            elif cjk_d < 0.0:
                p_pot = max(0.0, p_pot + cjk_d)
                margin += cjk_d
            scored.append((reg, margin, p_pot, 0.0, p_pot))
        return scored

    def _decide_region(
        self,
        req: SearchRequest,
        q_vec: Float32Array,
        lex_res: LexicalAnalysis,
        *,
        explicit_model: bool,
        short_flag: bool,
    ) -> tuple[RouteAction, str, float, RegionSpec | None, tuple[float, float] | None, str | None, float | None]:
        q_toks = tokenize_model_text(req.query)
        is_bare = self._is_bare_model_lookup(
            req.query, q_toks, lex_res, explicit_model=explicit_model, short_flag=short_flag
        )
        refusal_reg = _non_media_refusal_region(req.query)
        if refusal_reg is not None and not is_bare:
            return "handoff_to_agent", refusal_reg, 0.5, None, None, None, None
        eff_short = short_flag and not bool(_INTERROGATIVE_QUESTION_RE.search(req.query))
        if lex_res.brand_salad and len(lex_res.matched_roots) >= 3 and not self.regions:
            return "handoff_to_agent", "bad_input", 0.5, None, None, None, None
        if not self.regions:
            if lex_res.uncarried_version:
                return "closest_alternatives", "community_model", 0.25, None, None, None, None
            act, rid, rmar, rspec = self._check_h4_backstop(
                q_vec,
                action="prefer",
                reg_id="unmatched_semantic",
                reg_margin=0.0,
                reg_spec=None,
                explicit_model=explicit_model,
                short_flag=eff_short,
            )
            return act, rid, rmar, rspec, None, None, None
        scored = self._score_regions(req.query, q_vec)
        act, rid, rmar, rspec, h_conf = self._pick_scored_region(
            req,
            q_vec,
            q_toks,
            lex_res,
            scored=scored,
            is_bare=is_bare,
            explicit_model=explicit_model,
            short_flag=eff_short,
        )
        runner_up, diag_margin = self._extract_region_diagnostics(scored, rid)
        return act, rid, rmar, rspec, h_conf, runner_up, diag_margin

    def _pick_scored_region(  # noqa: PLR0913
        self,
        req: SearchRequest,
        q_vec: Float32Array,
        q_toks: Sequence[str],
        lex_res: LexicalAnalysis,
        *,
        scored: list[tuple[RegionSpec, float, float, float, float]],
        is_bare: bool,
        explicit_model: bool,
        short_flag: bool,
    ) -> tuple[RouteAction, str, float, RegionSpec | None, tuple[float, float] | None]:
        region_min = self._rk_float("region_min_score", 0.42)
        handoff_margin = self._rk_float("handoff_min_margin", 0.035)
        benign_nsfw = _is_benign_nsfw_idiom(req.query)
        no_anime = bool(_NO_ANIME_RE.search(req.query))
        comm_reg = next((t for t in scored if t[0].id == "community_model"), None)
        best_pref = max(
            (
                t
                for t in scored
                if t[0].action == "prefer"
                and t[2] >= region_min
                and not (benign_nsfw and t[0].id == "visual_nsfw_dual")
                and not (no_anime and t[0].id == "image_t2i_anime")
            ),
            key=lambda x: x[1],
            default=None,
        )
        best_hand = max(
            (t for t in scored if t[0].action == "handoff_to_agent" and t[2] >= region_min),
            key=lambda x: x[1],
            default=None,
        )
        best_alt = max(
            (t for t in scored if t[0].action == "closest_alternatives" and t[2] >= region_min),
            key=lambda x: x[1],
            default=None,
        )
        comm_kw_hit = next(
            (
                t
                for t in scored
                if t[0].action == "closest_alternatives"
                and any(self._kw_matches(req.query.lower(), q_toks, kw) for kw in t[0].unsupported_keywords)
            ),
            None,
        )

        if lex_res.uncarried_version and short_flag:
            reg_c = comm_reg[0] if comm_reg is not None else None
            m_c = comm_reg[1] if comm_reg is not None else 0.25
            return "closest_alternatives", "community_model", m_c, reg_c, None
        hand_beats_pref = best_pref is None or (best_hand is not None and best_hand[1] >= best_pref[1] + handoff_margin)
        hand_bad_blocked = (
            explicit_model
            or lex_res.uncarried_version
            or bool(np.any(lex_res.scores > np.float32(0.0)))
            or self._looks_like_model_shorthand(q_toks)
        ) and (best_hand is not None and best_hand[0].id == "bad_input")
        hand_chat_blocked = (
            explicit_model
            and best_hand is not None
            and best_hand[0].id == "assistant_chat"
            and _detect_requested_modality(req.query) is not None
            and "?" not in req.query
            and not bool(_INTERROGATIVE_QUESTION_RE.search(req.query))
        )
        if (
            best_hand is not None
            and not is_bare
            and best_hand[2] >= region_min
            and hand_beats_pref
            and not hand_bad_blocked
            and not hand_chat_blocked
        ):
            return "handoff_to_agent", best_hand[0].id, best_hand[1], best_hand[0], None
        if best_pref is not None and best_pref[0].id == "visual_nsfw_dual" and not benign_nsfw:
            return "handoff_to_agent", "nothing_fits", best_pref[1], None, None
        if lex_res.uncarried_version:
            reg_c = comm_reg[0] if comm_reg is not None else None
            m_c = comm_reg[1] if comm_reg is not None else 0.25
            return "closest_alternatives", "community_model", m_c, reg_c, None
        if comm_kw_hit is not None and not explicit_model:
            return "closest_alternatives", comm_kw_hit[0].id, comm_kw_hit[1], comm_kw_hit[0], None
        alt_beats_pref = best_pref is None or (best_alt is not None and best_alt[1] >= best_pref[1] + handoff_margin)
        if best_alt is not None and not explicit_model and best_alt[2] >= region_min and alt_beats_pref:
            return "closest_alternatives", best_alt[0].id, best_alt[1], best_alt[0], None
        if best_pref is not None and best_pref[2] >= region_min:
            h_conf = (best_pref[3], best_pref[4]) if self._region_hull is not None else None
            act, rid, rmar, rspec = self._check_h4_backstop(
                q_vec,
                action="prefer",
                reg_id=best_pref[0].id,
                reg_margin=best_pref[1],
                reg_spec=best_pref[0],
                explicit_model=explicit_model,
                short_flag=short_flag,
            )
            return act, rid, rmar, rspec, (h_conf if act == "prefer" else None)
        act, rid, rmar, rspec = self._check_h4_backstop(
            q_vec,
            action="prefer",
            reg_id="unmatched_semantic",
            reg_margin=0.0,
            reg_spec=None,
            explicit_model=explicit_model,
            short_flag=short_flag,
        )
        return act, rid, rmar, rspec, None

    def _kw_matches(self, q_low: str, q_toks: Sequence[str], kw: str) -> bool:
        if re.search(rf"(?<![a-z0-9]){re.escape(kw.lower())}(?![a-z0-9])", q_low):
            return True
        kw_toks = tokenize_model_text(kw)
        if kw_toks and len(kw_toks) <= len(q_toks):
            k_len = len(kw_toks)
            for i in range(len(q_toks) - k_len + 1):
                if list(q_toks[i : i + k_len]) == kw_toks:
                    return True
        if len(kw_toks) == 1 and len(kw_toks[0]) >= 7 and kw_toks[0].isalpha():
            return any(
                qt.isalpha() and not self.lex_index.is_known_vocab_word(qt) and is_ed1(qt, kw_toks[0]) for qt in q_toks
            )
        return False

    def _check_h4_backstop(  # noqa: PLR0913
        self,
        q_vec: Float32Array,
        *,
        action: RouteAction,
        reg_id: str,
        reg_margin: float,
        reg_spec: RegionSpec | None,
        explicit_model: bool,
        short_flag: bool,
    ) -> tuple[RouteAction, str, float, RegionSpec | None]:
        cut = self._rk_float("h4_backstop_cut", -0.08)
        if not len(self.h4_proto_vecs) or not len(self.h4_agent_vecs) or cut <= -100.0 or explicit_model or short_flag:
            return action, reg_id, reg_margin, reg_spec
        h4_pmax = float(np.max(self.h4_proto_vecs @ q_vec))
        h4_ascr: Float32Array = self.h4_agent_vecs @ q_vec
        h4_aidx = int(np.argmax(h4_ascr))
        h4_margin = h4_pmax - h4_ascr.item(h4_aidx)
        t_max = float(np.max(self.task_vecs @ q_vec)) if self.row_count > 0 else 0.0
        h4_task_cos = self._rk_float("h4_task_override_cos", 0.60)
        if h4_margin < cut and reg_margin < self._rk_float("h4_serve_override_margin", 0.28) and t_max < h4_task_cos:
            h4_key = self.h4_agent_keys[h4_aidx] if h4_aidx < len(self.h4_agent_keys) else "agent"
            if h4_key == "community_model":
                return "closest_alternatives", "community_model", abs(h4_margin), None
            return "handoff_to_agent", f"h4_backstop:{h4_key}", abs(h4_margin), None
        return action, reg_id, reg_margin, reg_spec

    def _build_compat_mask(
        self,
        req: SearchRequest,
        vis_hidden: BoolArray,
        vis_name_only: BoolArray,
        named_mask: BoolArray,
    ) -> BoolArray:
        compat: BoolArray = np.ones(self.row_count, dtype=np.bool_)
        app_mask: BoolArray = np.array(
            [
                (k in ("hosted_app", "app", "app_workflow")) or tid.endswith(".app") or tid.startswith("app:")
                for k, tid in zip(self.template_kinds, self.ids, strict=True)
            ],
            dtype=np.bool_,
        )
        name_only_block = vis_name_only & (~named_mask)
        if req.filter_mode == "apps":
            name_only_block = name_only_block & (~app_mask)
        compat = compat & (~vis_hidden) & (~name_only_block)
        compat = compat & self._static_tag_mask(req)

        if req.filter_mode == "apps":
            compat = compat & app_mask
        elif req.filter_mode == "workflows":
            wf_mask: BoolArray = np.array(
                [
                    (k == "workflow") and (not tid.endswith(".app")) and (not tid.startswith("app:"))
                    for k, tid in zip(self.template_kinds, self.ids, strict=True)
                ],
                dtype=np.bool_,
            )
            compat = compat & wf_mask

        dis_mods = set(req.disabled_modalities or ())
        if req.allow_llm_templates is False:
            dis_mods.add("text")
        if dis_mods:
            compat = compat & np.array([m not in dis_mods for m in self.output_modality], dtype=np.bool_)
        return compat

    def _row_static_tags(self, idx: int) -> set[str]:
        tags: set[str] = set()
        if self._partner_mask.item(idx):
            tags.add("partner")
        if self.requires_hf_auth.item(idx):
            tags.add("needs_agreement")
        return tags

    def _static_tag_mask(self, req: SearchRequest) -> BoolArray:
        exc = set(req.exclude_tags)
        need = set(req.require_tags)
        if not exc and not need:
            return np.ones(self.row_count, dtype=np.bool_)
        if exc <= {"partner"} and not need:
            return ~self._partner_mask
        static_known = {"partner", "needs_agreement"}
        out = np.ones(self.row_count, dtype=np.bool_)
        for i in range(self.row_count):
            tags = self._row_static_tags(i)
            if (exc & tags) or not ((need & static_known) <= tags):
                out[i] = False
        return out

    def _apply_dynamic_tag_filter(
        self,
        req: SearchRequest,
        score: Float64Array,
        badges_map: Mapping[int, tuple[str, ...]],
    ) -> None:
        exc = set(req.exclude_tags)
        need = set(req.require_tags)
        if not exc and not need:
            return
        for i in np.where(score > -1e8)[0].tolist():
            row_i = int(i)
            tags = self._row_static_tags(row_i) | set(badges_map.get(row_i, ()))
            if (exc & tags) or not (need <= tags):
                score[row_i] = -1e9

    def _apply_semantic_and_region_boosts(  # noqa: PLR0913
        self,
        req: SearchRequest,
        *,
        score: Float64Array,
        base_score: Float32Array,
        task_cos: Float32Array,
        compat: BoolArray,
        lex_res: LexicalAnalysis,
        name_cos: Float32Array,
        named_mask: BoolArray,
        explicit_model: bool,
        action: RouteAction,
        chosen_reg: RegionSpec | None,
        hull_conf: tuple[float, float] | None = None,
    ) -> set[int]:
        if (
            action == "prefer"
            and not _REFERS_TO_FILE_RE.search(req.query)
            and (chosen_reg is None or "none" in chosen_reg.inputs)
        ):
            score += np.where(compat & self._zero_input_mask, 0.04, 0.0)

        if explicit_model and action == "prefer":
            self._apply_named_model_boost(
                req.query, score, compat=compat, lex_res=lex_res, name_cos=name_cos, named_mask=named_mask
            )

        cluster_active = False
        if action == "prefer" and chosen_reg is not None:
            cluster_active = self._apply_prefer_region(
                req,
                score,
                base_score,
                task_cos=task_cos,
                compat=compat,
                named_mask=named_mask,
                explicit_model=explicit_model,
                reg=chosen_reg,
                hull_conf=hull_conf,
            )
        elif action == "closest_alternatives" and chosen_reg is not None:
            if chosen_reg.output_modalities:
                mod_ok: BoolArray = np.array(
                    [m in chosen_reg.output_modalities for m in self.output_modality], dtype=np.bool_
                )
                score += np.where(compat & mod_ok, 0.18, 0.0)
            for rank_i, tname in enumerate(chosen_reg.fallback_templates):
                ix = self.id_to_idx.get(tname)
                if ix is not None and compat.item(ix):
                    score[ix] += 0.24 * max(0.5, 1.0 - 0.12 * rank_i)

        override_penalized = self._apply_overrides(req.query, score, named_mask)

        rec_w = self._rk_float("recency_weight", 0.055)
        rec_ov = self.cluster_cfg.get("recency_weight_override")
        if cluster_active and isinstance(rec_ov, (int, float)) and not isinstance(rec_ov, bool):
            rec_w = float(rec_ov)
        if rec_w > 0.0:
            score += np.where(compat, rec_w * self.recency, 0.0)
        return override_penalized

    def _apply_named_model_boost(  # noqa: PLR0913
        self,
        query: str,
        score: Float64Array,
        *,
        compat: BoolArray,
        lex_res: LexicalAnalysis,
        name_cos: Float32Array,
        named_mask: BoolArray,
    ) -> None:
        tier_bonus = 2.0 + 0.50 * np.clip((lex_res.scores - 0.80) / 0.20, -0.20, 1.0)
        score += np.where(compat & named_mask, tier_bonus + 0.06 * name_cos, 0.0)
        q_sizes = {t for t in tokenize_model_text(query) if PARAM_SIZE_TOK_RE.match(t)}
        if q_sizes:
            size_hit: BoolArray = np.array(
                [bool(self.lex_index.tmpl_param_sizes[i] & q_sizes) for i in range(self.row_count)],
                dtype=np.bool_,
            )
            if bool(np.any(compat & named_mask & size_hit)):
                score += np.where(compat & named_mask & size_hit, 0.18, 0.0)

    def _apply_overrides(self, query: str, score: Float64Array, named_mask: BoolArray) -> set[int]:
        q_low = query.lower()
        penalized: set[int] = set()
        for ov in self.overrides:
            tid = str(ov.get("template") or "")
            ix = self.id_to_idx.get(tid)
            if ix is None:
                continue
            pen_raw = ov.get("penalty", 0.10)
            pen = float(pen_raw) if isinstance(pen_raw, (int, float)) else 0.10
            kws = [s.lower() for s in self._as_str_seq(ov.get("require_any_keyword"))]
            if kws and not any(re.search(rf"(?<![a-z0-9]){re.escape(kw)}(?![a-z0-9])", q_low) for kw in kws):
                score[ix] -= pen
                penalized.add(ix)
            if ov.get("demote_unless_named") and not named_mask.item(ix):
                score[ix] -= pen
                penalized.add(ix)
        return penalized

    def _apply_prefer_region(  # noqa: PLR0913
        self,
        req: SearchRequest,
        score: Float64Array,
        base_score: Float32Array,
        *,
        task_cos: Float32Array,
        compat: BoolArray,
        named_mask: BoolArray,
        explicit_model: bool,
        reg: RegionSpec,
        hull_conf: tuple[float, float] | None = None,
    ) -> bool:
        cr_on = bool(self.cluster_cfg.get("enabled", False))
        if reg.output_modalities:
            mod_ok: BoolArray = np.array([m in reg.output_modalities for m in self.output_modality], dtype=np.bool_)
            mod_b = self._cr_float("region_mod_bonus", max(reg.boost, 0.14)) if cr_on else max(reg.boost, 0.04)
            score += np.where(compat & mod_ok, max(0.08, mod_b) if explicit_model else mod_b, 0.0)
        cluster_active = self._cluster_rank_active(reg, explicit_model=explicit_model)
        if cluster_active:
            self._apply_cluster_rank(
                req,
                score,
                base_score,
                task_cos=task_cos,
                compat=compat,
                named_mask=named_mask,
                reg=reg,
                hull_conf=hull_conf,
            )
        elif not explicit_model and bool(np.any(compat)):
            tie_band = self._rk_float("tie_band", 0.06)
            top_base = float(np.max(base_score[compat]))
            top_sem = float(np.max(score[compat]))
            prefs = list(reg.prefer_local) + list(reg.prefer_partner)
            for rank_i, tname in enumerate(prefs):
                ix = self.id_to_idx.get(tname)
                if ix is not None and compat.item(ix) and base_score.item(ix) >= top_base - tie_band - 0.28:
                    decay = max(0.35, 1.0 - 0.12 * rank_i)
                    score[ix] += reg.boost * decay + (0.04 if score.item(ix) >= top_sem - tie_band else 0.0)
        for tname in reg.demote:
            ix = self.id_to_idx.get(tname)
            if ix is not None and not named_mask.item(ix):
                score[ix] -= 0.12
        return cluster_active

    def _cr_float(self, key: str, default: float) -> float:
        val = self.cluster_cfg.get(key, default)
        return float(val) if isinstance(val, (int, float)) and not isinstance(val, bool) else default

    def _cluster_rank_active(self, reg: RegionSpec, *, explicit_model: bool) -> bool:
        if explicit_model or reg.action != "prefer" or not bool(self.cluster_cfg.get("enabled", False)):
            return False
        has_order = bool(reg.cluster_order or reg.prefer_local or reg.prefer_partner)
        if reg.enforce_cluster_rank is not None:
            return reg.enforce_cluster_rank and has_order
        return bool(reg.cluster_order)

    def _resolve_cluster_order(self, reg: RegionSpec) -> list[str]:
        if reg.cluster_order:
            return list(dict.fromkeys(reg.cluster_order))
        base: list[str] = []
        for i in range(max(len(reg.prefer_local), len(reg.prefer_partner))):
            if i < len(reg.prefer_local):
                base.append(reg.prefer_local[i])
            if i < len(reg.prefer_partner):
                base.append(reg.prefer_partner[i])
        return list(dict.fromkeys(base))

    def _collect_eligible_cluster_rows(  # noqa: PLR0913
        self,
        req: SearchRequest,
        base_score: Float32Array,
        task_cos: Float32Array,
        eff_compat: BoolArray,
        reg: RegionSpec,
        *,
        min_base: float,
        min_task_cos: float,
    ) -> list[int]:
        zero_only = tuple(reg.inputs) == ("none",) and not _REFERS_TO_FILE_RE.search(req.query)
        eligible: list[int] = []
        for tname in self._resolve_cluster_order(reg):
            ix = self.id_to_idx.get(tname)
            if ix is None or not eff_compat.item(ix):
                continue
            if zero_only and not self._zero_input_mask.item(ix):
                continue
            if base_score.item(ix) >= min_base and task_cos.item(ix) >= min_task_cos:
                eligible.append(ix)
        return eligible

    def _apply_cluster_rank(  # noqa: PLR0913
        self,
        req: SearchRequest,
        score: Float64Array,
        base_score: Float32Array,
        *,
        task_cos: Float32Array,
        compat: BoolArray,
        named_mask: BoolArray,
        reg: RegionSpec,
        hull_conf: tuple[float, float] | None = None,
    ) -> None:
        demoted = {ix for t in reg.demote if (ix := self.id_to_idx.get(t)) is not None and not named_mask.item(ix)}
        eff_compat = compat.copy()
        for d_ix in demoted:
            eff_compat[d_ix] = False
        if not bool(np.any(eff_compat)):
            return
        gate_compat = eff_compat
        if bool(self.cluster_cfg.get("gate_exclude_drive_umbrella", False)):
            non_drive = np.array([not t.startswith("drive_") for t in self.ids], dtype=np.bool_)
            if bool(np.any(eff_compat & non_drive)):
                gate_compat = eff_compat & non_drive
        gate_ref = float(np.max(base_score[gate_compat]))
        top_sem = float(np.max(score[eff_compat]))
        margin = (
            reg.semantic_gate_margin
            if reg.semantic_gate_margin is not None
            else self._cr_float("semantic_gate_margin", 0.25)
        )
        base_boost = self._cr_float("rank_base_boost", 0.08)
        step = self._cr_float("rank_step", 0.012)
        floor = min(0.01, base_boost)
        high_conf_hull = hull_conf is not None and hull_conf[0] >= 0.55 and hull_conf[1] >= 0.65
        skip_cos_floor = reg.id == "visual_nsfw_dual" or _is_nsfw_refusal_query(req.query) or high_conf_hull
        min_task_cos = -1.0 if skip_cos_floor else self._rk_float("min_cluster_task_cos", 0.32)
        eligible = self._collect_eligible_cluster_rows(
            req,
            base_score,
            task_cos,
            eff_compat,
            reg,
            min_base=gate_ref - margin,
            min_task_cos=min_task_cos,
        )
        if not eligible:
            return
        eff_step = step if len(eligible) <= 1 else min(step, max(1e-4, (base_boost - floor) / (len(eligible) - 1)))
        for rank, ix in enumerate(eligible):
            score[ix] = top_sem + (base_boost - eff_step * rank)

    def _absent_kw_blocked_by_context(self, kw: str, q_toks: Sequence[str]) -> bool:
        tok_set = set(q_toks)
        if kw == "cosmos" and (tok_set & _COSMOS_NATURE_CUES):
            return True
        if kw == "pony" and (tok_set & _PONY_ANIMAL_CUES) and not (tok_set & _PONY_MODEL_CUES):
            return True
        return kw == "forge" and bool(tok_set & _FORGE_CRAFT_CUES)

    def _matches_absent_model(self, query: str) -> bool:
        q_low = query.lower()
        q_toks = tokenize_model_text(query)
        if not q_toks:
            return False
        has_sdxl = "sdxl" in self.lex_index.root_tok_to_tmpls
        for kw in self.config_absent_models:
            if has_sdxl and kw in _LEGACY_SD1_ABSENT_KWS:
                continue
            if not self._absent_kw_blocked_by_context(kw, q_toks) and self._kw_matches(q_low, q_toks, kw):
                return True
        for reg in self.regions:
            if reg.action != "handoff_to_agent" or not reg.unsupported_keywords:
                continue
            for kw in reg.unsupported_keywords:
                if has_sdxl and kw in _LEGACY_SD1_ABSENT_KWS:
                    continue
                if not self._absent_kw_blocked_by_context(kw, q_toks) and self._kw_matches(q_low, q_toks, kw):
                    return True
        return False

    def _matches_absent_ecosystem(self, query: str, vis_hidden: BoolArray) -> bool:
        q_toks = set(tokenize_model_text(query))
        q_low = query.lower()
        matched = set(q_toks & _UNSUPPORTED_ECOSYSTEM_TOKENS)
        if "video helper suite" in q_low:
            matched.add("videohelpersuite")
        if not matched:
            return False
        for etok in matched:
            has_live = any(
                (not vis_hidden.item(i)) and (etok in self._row_tokens[i]) for i in range(self.row_count)
            )
            if not has_live:
                return True
        return False

    def _apply_zero_input_task_compat(  # noqa: PLR0913
        self,
        req: SearchRequest,
        score: Float64Array,
        compat: BoolArray,
        *,
        action: RouteAction,
        matched_region: str,
        chosen_reg: RegionSpec | None,
        explicit_model: bool,
    ) -> None:
        if explicit_model or _REFERS_TO_FILE_RE.search(req.query):
            return
        if (
            matched_region == "unmatched_semantic"
            and action == "prefer"
            and not _EDIT_OR_UTIL_VERB_RE.search(req.query)
        ):
            if bool(np.any(compat & self._zero_input_mask & (score > -1e8))):
                pen_u = self._rk_float("unmatched_needs_file_penalty", 0.25)
                score -= np.where(compat & (~self._zero_input_mask) & (score > -1e8), pen_u, 0.0)
            return
        if chosen_reg is None:
            return
        expects_zero = (action == "prefer" and tuple(chosen_reg.inputs) == ("none",)) or (
            action == "closest_alternatives"
            and any(
                (ix := self.id_to_idx.get(t)) is not None and self._zero_input_mask.item(ix)
                for t in chosen_reg.fallback_templates
            )
        )
        if not expects_zero:
            return
        live_zero = compat & self._zero_input_mask & (score > -1e8)
        if chosen_reg.output_modalities:
            mod_ok: BoolArray = np.array(
                [m in chosen_reg.output_modalities for m in self.output_modality], dtype=np.bool_
            )
            live_zero = live_zero & mod_ok
        if not bool(np.any(live_zero)):
            return
        pen = self._rk_float("zero_input_mismatch_penalty", 0.45)
        score -= np.where(compat & (~self._zero_input_mask) & (score > -1e8), pen, 0.0)

    def _is_live_zero_modality(self, ix: int, compat: BoolArray, modality: str) -> bool:
        return compat.item(ix) and self._zero_input_mask.item(ix) and self.output_modality[ix] == modality

    def _pick_modality_zero_rows(
        self,
        ranked_rows: Sequence[int],
        compat: BoolArray,
        *,
        modality: str,
        region_id: str,
        count: int,
    ) -> list[int]:
        out: list[int] = []
        reg = next((r for r in self.regions if r.id == region_id), None)
        if reg is not None:
            for tname in self._resolve_cluster_order(reg):
                ix = self.id_to_idx.get(tname)
                if ix is not None and ix not in out and self._is_live_zero_modality(ix, compat, modality):
                    out.append(ix)
                    if len(out) >= count:
                        return out
        for ix in ranked_rows:
            if ix not in out and self._is_live_zero_modality(ix, compat, modality):
                out.append(ix)
                if len(out) >= count:
                    break
        return out

    def _dual_modality_eligible(self, req: SearchRequest, mode: str, matched_region: str, explicit_model: bool) -> bool:
        if mode == "off" or mode not in _DUAL_MODALITY_MODES or explicit_model:
            return False
        if matched_region not in _DUAL_MODALITY_REGIONS or _detect_requested_modality(req.query) is not None:
            return False
        if _EXPLICIT_STATIC_IMAGE_CUE_RE.search(req.query) or _EDIT_OR_UTIL_VERB_RE.search(req.query):
            return False
        return not (mode.startswith("action_and_nsfw_") and _ACTION_OR_NSFW_BLEND_RE.search(req.query) is None)

    def _infer_closest_alt_modalities(
        self,
        req: SearchRequest,
        chosen_reg: RegionSpec | None,
        lex_res: LexicalAnalysis | None,
    ) -> tuple[str, ...]:
        if chosen_reg is not None and chosen_reg.output_modalities:
            return chosen_reg.output_modalities
        req_mod = _detect_requested_modality(req.query)
        if req_mod is not None:
            return (req_mod,)
        if lex_res is not None and lex_res.uncarried_roots:
            counts: dict[str, int] = {}
            for root in lex_res.uncarried_roots:
                rows = self.lex_index.root_tok_to_tmpls.get(root) or self.lex_index.exact_tok_to_tmpls.get(root, ())
                for r in rows:
                    m = self.output_modality[r]
                    counts[m] = counts.get(m, 0) + 1
            media_counts = {m: c for m, c in counts.items() if m != "text"}
            pick = media_counts or counts
            if pick:
                best_m = max(pick.items(), key=lambda kv: (kv[1], kv[0]))[0]
                return (best_m,)
        return ()

    def _gate_compat_modalities(self, compat: BoolArray, allowed_mods: Sequence[str]) -> BoolArray:
        if not allowed_mods:
            return compat
        mod_ok: BoolArray = np.array([m in allowed_mods for m in self.output_modality], dtype=np.bool_)
        return (compat & mod_ok) if bool(np.any(compat & mod_ok)) else compat

    def _apply_region_compat_gates(  # noqa: PLR0913
        self,
        req: SearchRequest,
        compat: BoolArray,
        *,
        action: RouteAction,
        chosen_reg: RegionSpec | None,
        explicit_model: bool,
        lex_res: LexicalAnalysis | None = None,
    ) -> BoolArray:
        if action == "closest_alternatives":
            return self._gate_compat_modalities(compat, self._infer_closest_alt_modalities(req, chosen_reg, lex_res))
        if action != "prefer" or chosen_reg is None or explicit_model:
            return compat
        out = self._gate_compat_modalities(compat, chosen_reg.output_modalities)
        if tuple(chosen_reg.inputs) == ("none",) and not _REFERS_TO_FILE_RE.search(req.query):
            mods = chosen_reg.output_modalities or ("",)
            drop = np.zeros(self.row_count, dtype=np.bool_)
            for m in mods:
                m_mask: BoolArray = (
                    np.array([om == m for om in self.output_modality], dtype=np.bool_)
                    if m
                    else np.ones(self.row_count, dtype=np.bool_)
                )
                if bool(np.any(out & m_mask & self._zero_input_mask)):
                    drop = drop | (m_mask & (~self._zero_input_mask))
            if bool(np.any(out & (~drop))):
                out = out & (~drop)
        return out

    def _interleave_region_modalities(
        self,
        ranked_rows: list[int],
        score: Float64Array,
        modalities: Sequence[str],
        *,
        per_mod: int = 3,
    ) -> list[int]:
        buckets = [[r for r in ranked_rows if self.output_modality[r] == m][:per_mod] for m in modalities]
        non_empty = [b for b in buckets if b]
        if len(non_empty) < 2:
            return ranked_rows
        blended: list[int] = []
        for idx in range(max(len(b) for b in non_empty)):
            for b in non_empty:
                if idx < len(b):
                    blended.append(b[idx])
        top_s = max(score.item(ranked_rows[0]) if ranked_rows else 0.85, 0.85)
        for rank, ix in enumerate(blended):
            score[ix] = top_s - 0.012 * rank
        blended_set = set(blended)
        return [*blended, *[r for r in ranked_rows if r not in blended_set]]

    def _apply_dual_modality_blend(  # noqa: PLR0913
        self,
        req: SearchRequest,
        ranked_rows: list[int],
        score: Float64Array,
        compat: BoolArray,
        *,
        matched_region: str,
        chosen_reg: RegionSpec | None,
        explicit_model: bool,
    ) -> list[int]:
        raw_mode = req.dual_modality_mode or str(self.ranking.get("dual_modality_mode") or "region")
        mode = raw_mode.strip().lower()
        if mode == "off" or mode not in _DUAL_MODALITY_MODES or explicit_model:
            return ranked_rows
        if (
            chosen_reg is not None
            and len(chosen_reg.interleave_modalities) >= 2
            and _detect_requested_modality(req.query) is None
        ):
            return self._interleave_region_modalities(ranked_rows, score, chosen_reg.interleave_modalities)
        if mode == "region" or not self._dual_modality_eligible(req, mode, matched_region, explicit_model):
            return ranked_rows
        img_reg = "image_t2i_anime" if matched_region == "image_t2i_anime" else "image_t2i_general"
        imgs = self._pick_modality_zero_rows(ranked_rows, compat, modality="image", region_id=img_reg, count=3)
        vids = self._pick_modality_zero_rows(ranked_rows, compat, modality="video", region_id="video_t2v", count=2)
        if not imgs or not vids:
            return ranked_rows
        if mode.endswith("_interleaved"):
            blended: list[int] = []
            for idx in range(max(len(imgs), len(vids))):
                if idx < len(imgs):
                    blended.append(imgs[idx])
                if idx < len(vids):
                    blended.append(vids[idx])
        else:
            blended = [*imgs, *vids]
        top_s = max(score.item(ranked_rows[0]) if ranked_rows else 0.85, 0.85)
        for rank, ix in enumerate(blended):
            score[ix] = top_s - 0.015 * rank
        blended_set = set(blended)
        return [*blended, *[r for r in ranked_rows if r not in blended_set]]

    def _is_cloud_or_partner_item(self, idx: int) -> bool:
        cid = self.ids[idx]
        return not self.open_source.item(idx) or cid.startswith("api_") or _is_drive_cloud_tier(cid)

    def _apply_runtime_policies(
        self,
        req: SearchRequest,
        compat: BoolArray,
        named_mask: BoolArray,
        *,
        explicit_model: bool,
    ) -> tuple[dict[int, tuple[str, ...]], dict[int, HardwareBadge]]:
        badges_map: dict[int, tuple[str, ...]] = {}
        hw_badges: dict[int, HardwareBadge] = {}
        valid_rows: list[int] = np.where(compat)[0].tolist()
        for i in valid_rows:
            is_exp = explicit_model and named_mask.item(i)
            row_badges: list[str] = []
            is_cloud_partner = self._is_cloud_or_partner_item(i)
            if is_cloud_partner:
                row_badges.append("partner")
                hw_badges[i] = "ok"
            else:
                hw_badge: HardwareBadge = "ok"
                if req.hardware is not None:
                    hw_badge = self.hw_policy.badge(self.hw_specs[i], req.hardware, is_explicit_hit=is_exp)
                    if hw_badge != "ok":
                        row_badges.append(hw_badge)
                hw_badges[i] = hw_badge
                if (
                    req.hardware is not None
                    and req.hardware.comfyui_version
                    and is_version_older(req.hardware.comfyui_version, self.min_comfyui_versions[i])
                ):
                    row_badges.append("requires_update")
            if self.requires_hf_auth.item(i) and req.hf_authenticated is False:
                row_badges.append("needs_hf_login")
            if is_cloud_partner and req.cloud_signed_in is False:
                row_badges.append("cloud_account_required")
            if self.reliability_demoted.item(i):
                row_badges.append("reliability_demoted")
            if row_badges:
                badges_map[i] = tuple(dict.fromkeys(row_badges))
        return badges_map, hw_badges

    def _apply_editorial_pins(
        self,
        ranked_rows: list[int],
        *,
        req: SearchRequest,
        hw_badges: Mapping[int, HardwareBadge],
        matched_category: str,
        chosen_reg: RegionSpec | None,
    ) -> tuple[list[int], dict[int, int]]:
        eligible_set = set(ranked_rows)
        slot_winners: dict[int, int] = {}
        for row_i in ranked_rows:
            boost = self.editorial_boosts[row_i]
            if boost is None:
                continue
            if (
                not boost.task_categories
                and chosen_reg is not None
                and chosen_reg.output_modalities
                and self.output_modality[row_i] not in chosen_reg.output_modalities
            ):
                continue
            slot = active_editorial_pin_slot(
                boost,
                surface=req.surface,
                now=req.now,
                reliability_demoted=self.reliability_demoted.item(row_i),
                hardware_badge=hw_badges.get(row_i, "ok"),
                matched_category=matched_category,
            )
            if slot is not None and slot not in slot_winners and row_i in eligible_set:
                slot_winners[slot] = row_i

        if not slot_winners:
            return ranked_rows, {}

        pinned_rows = set(slot_winners.values())
        unpinned = [r for r in ranked_rows if r not in pinned_rows]
        merged: list[int] = []
        pin_map: dict[int, int] = {}
        unpinned_pos = 0
        total = len(ranked_rows)
        for pos_1based in range(1, total + 1):
            if pos_1based in slot_winners:
                winner = slot_winners[pos_1based]
                merged.append(winner)
                pin_map[winner] = pos_1based
            elif unpinned_pos < len(unpinned):
                merged.append(unpinned[unpinned_pos])
                unpinned_pos += 1
        while unpinned_pos < len(unpinned):
            merged.append(unpinned[unpinned_pos])
            unpinned_pos += 1
        return merged, pin_map

    def _match_exact_title_rows(self, req: SearchRequest, vis_hidden: BoolArray) -> list[int]:
        nk = _norm_exact_key(req.query)
        if is_generic_task_alias(req.query) and len(nk.split()) <= 4:
            return []
        cands = self._exact_lookup.get(nk)
        if not cands:
            return []
        probe_named: BoolArray = np.zeros(self.row_count, dtype=np.bool_)
        for idx in cands:
            probe_named[idx] = True
        vis_none: BoolArray = np.zeros(self.row_count, dtype=np.bool_)
        compat = self._build_compat_mask(req, vis_hidden, vis_none, probe_named)
        return [idx for idx in cands if compat.item(idx)]

    def _match_exact_app_title_rows(self, req: SearchRequest, vis_hidden: BoolArray) -> list[int]:
        nk = _norm_exact_key(req.query)
        cands = self._exact_lookup.get(nk)
        if not cands:
            return []
        app_cands = [
            idx
            for idx in cands
            if self.template_kinds[idx] in ("app", "hosted_app", "app_workflow") or self.ids[idx].startswith("app:")
        ]
        if not app_cands:
            return []
        probe_named: BoolArray = np.zeros(self.row_count, dtype=np.bool_)
        for idx in app_cands:
            probe_named[idx] = True
        vis_none: BoolArray = np.zeros(self.row_count, dtype=np.bool_)
        compat = self._build_compat_mask(req, vis_hidden, vis_none, probe_named)
        return [idx for idx in app_cands if compat.item(idx)]

    def _find_offline_rows(
        self,
        req: SearchRequest,
        ranked_rows: Sequence[int],
        *,
        badges_map: Mapping[int, tuple[str, ...]],
        hw_badges: Mapping[int, HardwareBadge],
    ) -> set[int]:
        ready_set = {s.strip() for s in req.ready_ids if s and s.strip()}
        if not ready_set:
            return set()
        oom_badges = ("below_min_vram", "below_min_ram", "unsupported_backend")
        out: set[int] = set()
        for r in ranked_rows:
            if self._is_cloud_or_partner_item(r):
                continue
            if hw_badges.get(r, "ok") in oom_badges:
                continue
            rb = badges_map.get(r, ())
            if "requires_update" in rb or "needs_hf_login" in rb:
                continue
            if self.requires_hf_auth.item(r) and req.hf_authenticated is not True:
                continue
            cid = self.ids[r]
            tname = self.template_names[r] or ""
            ruid = self.resource_uids[r] or ""
            if cid in ready_set or (tname and tname in ready_set) or (ruid and ruid in ready_set):
                out.add(r)
        return out

    @staticmethod
    def _select_cohort_slate(
        q_local: list[int],
        q_partner: list[int],
        *,
        strong_local: int,
        cloud_signed_in: bool | None,
    ) -> list[int]:
        if strong_local == 0:
            pattern, fb = ("P", "P", "L", "P", "P", "L", "P", "P"), ("P", "L")
        elif cloud_signed_in is True:
            pattern, fb = ("L", "P", "L", "L", "P", "L", "P", "L"), ("L", "P")
        elif strong_local == 1:
            pattern, fb = ("L", "P", "L", "P", "L", "L", "P", "L"), ("L", "P")
        else:
            pattern, fb = ("L", "L", "L", "P", "L", "L", "P", "L"), ("L", "P")
        qs: dict[str, list[int]] = {"L": list(q_local), "P": list(q_partner)}
        slate: list[int] = []
        for code in pattern:
            pick = (
                qs[code].pop(0)
                if qs[code]
                else (qs[fb[0]].pop(0) if qs[fb[0]] else (qs[fb[1]].pop(0) if qs[fb[1]] else None))
            )
            if pick is not None:
                slate.append(pick)
        slate.extend(qs[fb[0]] + qs[fb[1]])
        return slate

    def _design_d_tier_order(  # noqa: PLR0913
        self,
        req: SearchRequest,
        ranked_rows: list[int],
        *,
        badges_map: Mapping[int, tuple[str, ...]],
        hw_badges: Mapping[int, HardwareBadge],
        offline_rows: set[int],
        chosen_reg: RegionSpec | None,
    ) -> tuple[list[int], list[int], list[int], set[int]]:
        base_rank = {r: idx for idx, r in enumerate(ranked_rows, 1)}
        t0_local: list[int] = []
        t0_partner: list[int] = []
        t1_soft: list[int] = []
        t2_oom: list[int] = []
        for r in ranked_rows:
            hb = hw_badges.get(r, "ok")
            rb = badges_map.get(r, ())
            if hb in ("below_min_vram", "below_min_ram", "unsupported_backend"):
                t2_oom.append(r)
            elif ("requires_update" in rb) or ("needs_hf_login" in rb) or self.reliability_demoted.item(r):
                t1_soft.append(r)
            elif self._is_cloud_or_partner_item(r):
                t0_partner.append(r)
            else:
                t0_local.append(r)

        lifted = [
            (
                max(1 if base_rank[r] <= 3 else 2, l_idx - (2 if base_rank[r] <= 8 else 1))
                if r in offline_rows
                else l_idx,
                0 if (r in offline_rows and base_rank[r] > 3) else 1,
                l_idx,
                r,
            )
            for l_idx, r in enumerate(t0_local, 1)
        ]
        q_local = [r for _, _, _, r in sorted(lifted, key=lambda t: (t[0], t[1], t[2]))]

        has_curated = chosen_reg is not None and bool(
            chosen_reg.cluster_order or chosen_reg.prefer_local or chosen_reg.prefer_partner
        )
        curated_local_ids: set[str] = (
            set(chosen_reg.cluster_order) | set(chosen_reg.prefer_local) if chosen_reg is not None else set()
        )
        strong_local = (
            sum(1 for r in q_local if self.ids[r] in curated_local_ids or self.template_names[r] in curated_local_ids)
            if has_curated
            else sum(1 for r in q_local if base_rank[r] <= 8)
        )
        slate = self._select_cohort_slate(
            q_local,
            t0_partner,
            strong_local=strong_local,
            cloud_signed_in=req.cloud_signed_in,
        )

        swapped: set[int] = set()
        if t2_oom and not _EXPLICIT_QUANT_OR_SIZE_RE.search(req.query):
            for q_i in q_local:
                if any(base_rank[f_i] < base_rank[q_i] and self._same_family_and_task(f_i, q_i) for f_i in t2_oom):
                    swapped.add(q_i)

        eff_vram = (
            req.hardware.effective_budgets(self.hw_policy.mps_unified_memory_ratio)[0]
            if req.hardware is not None
            else None
        )

        def _oom_key(r: int) -> tuple[int, int]:
            spec = self.hw_specs[r]
            need_v = spec.resident_gb if spec.vram_bound else activation_vram_floor_gb(spec.resident_gb)
            is_near = (
                hw_badges.get(r) == "below_min_vram"
                and eff_vram is not None
                and eff_vram > 0.0
                and 0.0 < need_v <= 1.6 * eff_vram
            )
            return (0 if is_near else 1, base_rank[r])

        t2_oom.sort(key=_oom_key)
        return slate, t1_soft, t2_oom, swapped

    def _bare_hw_tier(
        self,
        r: int,
        badges_map: Mapping[int, tuple[str, ...]],
        hw_badges: Mapping[int, HardwareBadge],
    ) -> int:
        if hw_badges.get(r, "ok") in _INCOMPATIBLE_HW_BADGES:
            return 2
        rb = badges_map.get(r, ())
        if "requires_update" in rb or "needs_hf_login" in rb or self.reliability_demoted.item(r):
            return 1
        return 0

    def _detect_bare_oom_swaps(  # noqa: PLR0913
        self,
        req: SearchRequest,
        ordered: Sequence[int],
        *,
        badges_map: Mapping[int, tuple[str, ...]],
        hw_badges: Mapping[int, HardwareBadge],
        lex_scores: Float32Array,
        override_penalized: set[int],
        has_aux_cue: bool,
    ) -> set[int]:
        if req.hardware is None or _EXPLICIT_QUANT_OR_SIZE_RE.search(req.query):
            return set()
        oom_max_q: dict[tuple[float, int], float] = {}
        for r in ordered:
            if self._bare_hw_tier(r, badges_map, hw_badges) == 2:
                aux_f = 0 if has_aux_cue else int(bool(_AUX_TEMPLATE_RE.search(self.ids[r])) or r in override_penalized)
                gk = (-round(float(lex_scores.item(r)), 2), aux_f)
                oom_max_q[gk] = max(oom_max_q.get(gk, -1e9), float(self.quality_score.item(r)))
        swapped: set[int] = set()
        for r in ordered:
            if self._bare_hw_tier(r, badges_map, hw_badges) == 0 and not self._is_cloud_or_partner_item(r):
                aux_f = 0 if has_aux_cue else int(bool(_AUX_TEMPLATE_RE.search(self.ids[r])) or r in override_penalized)
                gk = (-round(float(lex_scores.item(r)), 2), aux_f)
                if gk in oom_max_q and float(self.quality_score.item(r)) < oom_max_q[gk]:
                    swapped.add(r)
        return swapped

    def _rank_bare_model_lookup(  # noqa: PLR0913
        self,
        req: SearchRequest,
        ranked_rows: list[int],
        score: Float64Array,
        pre_policy_score: Float64Array,
        *,
        badges_map: Mapping[int, tuple[str, ...]],
        hw_badges: Mapping[int, HardwareBadge],
        lex_scores: Float32Array,
        override_penalized: set[int],
    ) -> tuple[list[int], set[int]]:
        q_sizes = {t for t in tokenize_model_text(req.query) if PARAM_SIZE_TOK_RE.match(t)}
        has_size_match = bool(q_sizes) and any(bool(self.lex_index.tmpl_param_sizes[r] & q_sizes) for r in ranked_rows)
        has_aux_cue = bool(_AUX_QUERY_CUE_RE.search(req.query))

        def _key(r: int) -> tuple[float, int, int, int, float, str]:
            lex_b = -round(float(lex_scores.item(r)), 2)
            size_m = 0 if (not has_size_match or bool(self.lex_index.tmpl_param_sizes[r] & q_sizes)) else 1
            aux_f = 0 if has_aux_cue else int(bool(_AUX_TEMPLATE_RE.search(self.ids[r])) or r in override_penalized)
            return (
                lex_b,
                size_m,
                self._bare_hw_tier(r, badges_map, hw_badges),
                aux_f,
                -float(self.quality_score.item(r)),
                self.ids[r],
            )

        ordered = sorted(ranked_rows, key=_key)
        swapped = self._detect_bare_oom_swaps(
            req,
            ordered,
            badges_map=badges_map,
            hw_badges=hw_badges,
            lex_scores=lex_scores,
            override_penalized=override_penalized,
            has_aux_cue=has_aux_cue,
        )
        top_s = max(float(pre_policy_score.item(ordered[0])), 2.5) if ordered else 2.5
        for rank, r in enumerate(ordered):
            score[r] = round(max(0.01, top_s - 0.005 * rank), 4)
        return ordered, swapped

    def _apply_design_d_ranking(  # noqa: PLR0913
        self,
        req: SearchRequest,
        ranked_rows: list[int],
        score: Float64Array,
        pre_policy_score: Float64Array,
        base_compat: BoolArray,
        *,
        badges_map: Mapping[int, tuple[str, ...]],
        hw_badges: Mapping[int, HardwareBadge],
        matched_region: str,
        chosen_reg: RegionSpec | None,
        explicit_model: bool,
        is_strict_bare: bool = False,
        lex_scores: Float32Array | None = None,
        override_penalized: set[int] | None = None,
    ) -> tuple[list[int], set[int], set[int]]:
        offline_rows = self._find_offline_rows(req, ranked_rows, badges_map=badges_map, hw_badges=hw_badges)
        if not ranked_rows:
            return ranked_rows, offline_rows, set()

        if explicit_model:
            if is_strict_bare and lex_scores is not None:
                ordered, swapped = self._rank_bare_model_lookup(
                    req,
                    ranked_rows,
                    score,
                    pre_policy_score,
                    badges_map=badges_map,
                    hw_badges=hw_badges,
                    lex_scores=lex_scores,
                    override_penalized=override_penalized or set(),
                )
                return ordered, offline_rows, swapped
            ranked_rows, swapped = self._apply_quant_vram_swap(req, ranked_rows, score, hw_badges=hw_badges)
            return ranked_rows, offline_rows, swapped

        pinned_in_reg: set[str] = set(chosen_reg.cluster_order) if chosen_reg is not None else set()
        demoted_in_reg: set[str] = set(chosen_reg.demote) if chosen_reg is not None else set()
        new_changed = False
        for r in ranked_rows:
            boost = self._new_release_boost(r, self.ids[r], pinned_in_reg, demoted_in_reg, explicit_model=False)
            if boost > 0.0:
                score[r] += boost
                new_changed = True
        if new_changed:
            ranked_rows = sorted(ranked_rows, key=lambda idx: -score.item(idx))

        t0_rows, t1_rows, t2_rows, swapped = self._design_d_tier_order(
            req,
            ranked_rows,
            badges_map=badges_map,
            hw_badges=hw_badges,
            offline_rows=offline_rows,
            chosen_reg=chosen_reg,
        )
        ordered: list[int] = []
        for tier_bucket in (t0_rows, t1_rows, t2_rows):
            if not tier_bucket:
                continue
            bucket = self._apply_suite_cap(tier_bucket, explicit_model=False)
            bucket = self._apply_dual_modality_blend(
                req,
                bucket,
                score,
                base_compat,
                matched_region=matched_region,
                chosen_reg=chosen_reg,
                explicit_model=False,
            )
            ordered.extend(bucket)
        t0_count = len(t0_rows)
        top_pre = max(pre_policy_score.item(r) for r in ordered)
        top_s = min(1.0, max(0.55, top_pre))
        step = min(0.005, (top_s - 0.505) / max(1, t0_count)) if t0_count > 1 else 0.005
        for rank, r in enumerate(ordered):
            score[r] = round(max(0.01, top_s - step * rank), 4)
        return ordered, offline_rows, swapped

    def _new_release_boost(
        self,
        r: int,
        cid: str,
        pinned_in_reg: set[str],
        demoted_in_reg: set[str],
        *,
        explicit_model: bool,
    ) -> float:
        if self.calibrated_date is None or explicit_model or cid in pinned_in_reg or cid in demoted_in_reg:
            return 0.0
        if self.reliability_demoted.item(r) or self.visibility[r] != "normal":
            return 0.0
        r_date = self._row_dates[r]
        if r_date is None or r_date < self.calibrated_date:
            return 0.0
        ref_d = max(self._max_catalog_date or r_date, r_date)
        age_days = max(0, (ref_d - r_date).days)
        return max(0.02, 0.06 - 0.04 * min(age_days, 30) / 30.0)

    def _same_family_and_task(self, a: int, b: int) -> bool:
        if self.output_modality[a] != self.output_modality[b]:
            return False
        ca, cb = self.task_categories[a], self.task_categories[b]
        if ca and cb and ca != cb:
            return False
        return bool(self._family_stems_list[a] & self._family_stems_list[b])

    def _row_is_oom(
        self,
        idx: int,
        req_hardware: HardwareProfile | None,
        hw_badges: Mapping[int, HardwareBadge] | None,
    ) -> bool:
        if self._is_cloud_or_partner_item(idx):
            return False
        if hw_badges is not None:
            return hw_badges.get(idx, "ok") in _INCOMPATIBLE_HW_BADGES
        return self.hw_policy.badge(self.hw_specs[idx], req_hardware) in _INCOMPATIBLE_HW_BADGES

    def _preserves_explicit_identity(  # noqa: PLR0913
        self,
        full_i: int,
        cand_i: int,
        req_vers: set[str],
        req_subtypes: set[str],
        *,
        strict_inputs: bool = True,
    ) -> bool:
        if strict_inputs:
            if self._req_kinds[full_i] != self._req_kinds[cand_i]:
                return False
            if self._zero_input_mask.item(full_i) != self._zero_input_mask.item(cand_i):
                return False
        c_toks = self._row_tokens[cand_i]
        if any(v not in c_toks for v in req_vers):
            return False
        return all(st in c_toks for st in req_subtypes)

    def _apply_quant_vram_swap(
        self,
        req: SearchRequest,
        ranked_rows: list[int],
        score: Float64Array,
        *,
        hw_badges: Mapping[int, HardwareBadge] | None = None,
    ) -> tuple[list[int], set[int]]:
        if req.hardware is None or not req.hardware.has_constraints() or _EXPLICIT_QUANT_OR_SIZE_RE.search(req.query):
            return ranked_rows, set()
        q_toks = tokenize_model_text(req.query)
        req_vers = {t for t in q_toks if is_version_tok(t)}
        req_subtypes = set(q_toks) & _EXPLICIT_SUBTYPE_QUALS
        strict_inputs = bool(req_subtypes) or bool(_REFERS_TO_FILE_RE.search(req.query))
        rows = list(ranked_rows)
        swapped: set[int] = set()
        pos = 0
        while pos < len(rows):
            full_i = rows[pos]
            if not self._row_is_oom(full_i, req.hardware, hw_badges):
                pos += 1
                continue
            cand_pos = next(
                (
                    j
                    for j in range(pos + 1, len(rows))
                    if not self._is_cloud_or_partner_item(rows[j])
                    and not self._row_is_oom(rows[j], req.hardware, hw_badges)
                    and self._same_family_and_task(full_i, rows[j])
                    and self._preserves_explicit_identity(
                        full_i, rows[j], req_vers, req_subtypes, strict_inputs=strict_inputs
                    )
                ),
                None,
            )
            if cand_pos is not None:
                q_i = rows.pop(cand_pos)
                rows.insert(pos, q_i)
                score[q_i] = max(score.item(q_i), score.item(full_i) + 0.005)
                swapped.add(q_i)
                pos += 2
            else:
                pos += 1
        for k in range(1, len(rows)):
            prev_s = score.item(rows[k - 1])
            if score.item(rows[k]) > prev_s:
                score[rows[k]] = round(prev_s - 0.0001, 4)
        return rows, swapped

    def _pillar_candidate_buckets(
        self,
        t0_set: set[int],
    ) -> tuple[dict[str, list[int]], dict[int, str]]:
        reg_by_id = {reg.id: reg for reg in self.regions}
        id_to_idx: dict[str, int] = {}
        for i in t0_set:
            id_to_idx[self.ids[i]] = i
            tn = self.template_names[i]
            if tn:
                id_to_idx[tn] = i
        buckets: dict[str, list[int]] = {}
        row_pillar: dict[int, str] = {}
        for pid in _DEFAULT_STARTER_PILLARS:
            reg = reg_by_id.get(pid)
            ordered: list[int] = []
            seen_p: set[int] = set()
            if reg is not None:
                for cid in reg.cluster_order:
                    idx = id_to_idx.get(cid)
                    if idx is not None and idx not in seen_p:
                        ordered.append(idx)
                        seen_p.add(idx)
                        row_pillar.setdefault(idx, pid)
            buckets[pid] = ordered
        for i in t0_set:
            row_pillar.setdefault(i, f"mod:{self.output_modality[i]}")
        return buckets, row_pillar

    def _round_robin_pillars(
        self,
        buckets: Mapping[str, Sequence[int]],
        allowed: set[int],
        *,
        is_partner: bool,
        skip_first_pillars: set[str] | None = None,
    ) -> list[int]:
        skipped = skip_first_pillars or set()
        pillar_order = [
            *[pid for pid in _DEFAULT_STARTER_PILLARS if pid not in skipped],
            *[pid for pid in _DEFAULT_STARTER_PILLARS if pid in skipped],
        ]
        per_pillar = [
            [r for r in buckets[pid] if r in allowed and self._is_cloud_or_partner_item(r) == is_partner]
            for pid in pillar_order
        ]
        out: list[int] = []
        seen: set[int] = set()
        depth = 0
        while True:
            added = False
            for rows in per_pillar:
                if depth < len(rows):
                    r = rows[depth]
                    if r not in seen:
                        out.append(r)
                        seen.add(r)
                    added = True
            if not added:
                break
            depth += 1
        leftovers = [r for r in allowed if r not in seen and self._is_cloud_or_partner_item(r) == is_partner]
        leftovers.sort(key=lambda r: float(self.recency.item(r)), reverse=True)
        out.extend(leftovers)
        return out

    def _browse_default_slate(self, req: SearchRequest, t0: float) -> SearchResponse:
        vis_hidden: BoolArray = np.array([v == "hidden" for v in self.visibility], dtype=np.bool_)
        vis_name_only: BoolArray = np.array([v == "name_only" for v in self.visibility], dtype=np.bool_)
        named_false: BoolArray = np.zeros(self.row_count, dtype=np.bool_)
        compat = self._build_compat_mask(req, vis_hidden, vis_name_only, named_false)
        valid_rows: list[int] = np.where(compat)[0].tolist()
        badges_map, hw_badges = self._apply_runtime_policies(req, compat, named_false, explicit_model=False)
        t0_rows = [
            r
            for r in valid_rows
            if hw_badges.get(r, "ok") not in _INCOMPATIBLE_HW_BADGES
            and "requires_update" not in badges_map.get(r, ())
            and "needs_hf_login" not in badges_map.get(r, ())
            and not self.reliability_demoted.item(r)
        ]
        pool_rows = t0_rows if t0_rows else valid_rows
        pool_set = set(pool_rows)
        offline_rows = self._find_offline_rows(req, pool_rows, badges_map=badges_map, hw_badges=hw_badges)
        buckets, row_pillar = self._pillar_candidate_buckets(pool_set)

        front_ready: list[int] = []
        used_pillars: set[str] = set()
        if t0_rows and offline_rows:
            for pid in _DEFAULT_STARTER_PILLARS:
                if len(front_ready) >= 3:
                    break
                pick = next((r for r in buckets[pid] if r in offline_rows), None)
                if pick is not None and pick not in front_ready:
                    front_ready.append(pick)
                    used_pillars.add(pid)
            if len(front_ready) < 3:
                rem_ready = sorted(
                    (r for r in offline_rows if r not in front_ready),
                    key=lambda r: float(self.recency.item(r)),
                    reverse=True,
                )
                for r in rem_ready:
                    if len(front_ready) >= 3:
                        break
                    p_key = row_pillar.get(r, f"mod:{self.output_modality[r]}")
                    if p_key not in used_pillars:
                        front_ready.append(r)
                        used_pillars.add(p_key)

        rem_set = pool_set - set(front_ready)
        q_local = self._round_robin_pillars(buckets, rem_set, is_partner=False, skip_first_pillars=used_pillars)
        q_partner = self._round_robin_pillars(buckets, rem_set, is_partner=True)
        merged = self._select_cohort_slate(
            q_local,
            q_partner,
            strong_local=len(q_local),
            cloud_signed_in=req.cloud_signed_in,
        )
        limit = max(1, req.top_k)
        final_rows = [*front_ready, *merged][:limit]
        hits = [
            self._build_hit(
                r,
                score=round(max(0.01, 1.0 - 0.005 * i), 4),
                relevance_score=round(max(0.01, 1.0 - 0.005 * i), 4),
                task_cos=0.0,
                lex=0.0,
                hw_badge=hw_badges.get(r, "ok"),
                extra_badges=badges_map.get(r, ()),
                pin_slot=None,
                works_offline=(r in offline_rows),
                req_hardware=req.hardware,
                rank_path="starter_slate",
                is_starter_slate=True,
            )
            for i, r in enumerate(final_rows)
        ]
        return SearchResponse(
            query=req.query,
            action="prefer",
            matched_region="default_starter_slate",
            region_margin=None,
            name_override=False,
            is_short=False,
            results=hits,
            fallback_templates=[],
            latency_ms=round((time.perf_counter() - t0) * 1000.0, 2),
            ccc_snapshot_id=self.ccc_snapshot_id,
            runner_up_region=None,
            routing_path="starter_slate",
            is_starter_slate=True,
        )

    def _build_hit(  # noqa: PLR0913
        self,
        idx: int,
        *,
        score: float,
        relevance_score: float = 0.0,
        task_cos: float,
        lex: float,
        hw_badge: HardwareBadge,
        extra_badges: tuple[str, ...],
        pin_slot: int | None,
        works_offline: bool = False,
        auto_swapped_for_vram: bool = False,
        req_hardware: HardwareProfile | None = None,
        rank_path: str = "semantic",
        is_fallback: bool = False,
        is_starter_slate: bool = False,
    ) -> SearchHit:
        cid = self.ids[idx]
        spec = self.hw_specs[idx]
        is_partner = self._is_cloud_or_partner_item(idx)
        title = self.renames.get(cid, self.titles[idx])
        badges = list(extra_badges)
        if pin_slot is not None and "editorial_pin" not in badges:
            badges.append("editorial_pin")
        speed_tier = compute_speed_tier(
            spec,
            req_hardware,
            hw_badge,
            open_source=(not is_partner and self.open_source.item(idx)),
            output_modality=self.output_modality[idx],
            item_id=cid,
            title=title,
        )
        if is_fallback:
            rank_tier = "also_try"
        elif is_partner:
            rank_tier = "partner"
        elif hw_badge in _INCOMPATIBLE_HW_BADGES or speed_tier == "slow":
            rank_tier = "slow"
        elif hw_badge == "below_rec_vram":
            rank_tier = "offload"
        else:
            rank_tier = "fits"
        req_upd = ("requires_update" in extra_badges) and not is_partner
        q_score = round(float(self.quality_score.item(idx)), 2) if idx < self.quality_score.size else None
        sz_gb = round(spec.disk_gb, 2) if (spec.disk_gb is not None and spec.disk_gb > 0.0) else None
        return SearchHit(
            id=cid,
            resource_uid=self.resource_uids[idx],
            template_name=self.template_names[idx],
            title=title,
            template_kind=self.template_kinds[idx],
            launch_kind=self.launch_kinds[idx],
            modality=self.output_modality[idx],
            inputs=self.inputs_str[idx],
            tier="partner" if is_partner else "local",
            open_source=self.open_source.item(idx),
            score=round(score, 4),
            relevance_score=round(relevance_score if relevance_score != 0.0 else score, 4),
            task_cos=round(task_cos, 4),
            lex=round(lex, 2),
            requires_hf_auth=self.requires_hf_auth.item(idx),
            hardware_provenance=spec.hardware_provenance,
            hardware_badge=hw_badge,
            speed_tier=speed_tier,
            resident_gb=spec.resident_gb,
            vram_bound=spec.vram_bound,
            disk_gb=spec.disk_gb,
            badges=tuple(badges),
            editorial_pin_slot=pin_slot,
            workflow_uid=self.workflow_uids[idx],
            works_offline=works_offline and not is_partner,
            auto_swapped_for_vram=auto_swapped_for_vram and not is_partner,
            requires_update=req_upd,
            min_comfyui_version=self.min_comfyui_versions[idx],
            prompt_target=self.prompt_targets[idx],
            rank_path=rank_path,
            rank_tier=rank_tier,
            sem_score=None if is_starter_slate else round(task_cos, 4),
            lex_score=None if is_starter_slate else round(lex, 4),
            quality_score=q_score,
            size_gb=sz_gb,
            version_incompatible=req_upd,
        )
