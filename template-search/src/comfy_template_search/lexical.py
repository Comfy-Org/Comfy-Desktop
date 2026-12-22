"""Lexical model-name matcher, context guards, CJK & typo resolution."""

from __future__ import annotations

import contextlib
import re
import unicodedata
import weakref
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Protocol, TypeAlias, cast

import numpy as np
from numpy.typing import NDArray

Float32Array: TypeAlias = NDArray[np.float32]


def _ws(s: str) -> frozenset[str]:
    return frozenset(s.split())


class _SpPieceReader(Protocol):
    def get_piece_size(self) -> int: ...
    def id_to_piece(self, piece_id: int) -> str: ...


GENERIC_LEX_STOP: frozenset[str] = _ws(
    "image images img photo picture video clip audio music sound voice speech text txt gen generate generation "
    "model models template templates workflow 3d 2d svg vector glb mesh pbr t2i i2i t2v i2v r2v flf2v ia2v t2a "
    "t2m tts sfx vto edit editing relight upscale upscaler remove background bg product scene character style "
    "anime portrait logo poster icon lineart mask inpaint inpainting outpaint reframe extend swap caption "
    "prompt reverse chat llm ai api pro turbo flash base mini max lite ultra fast int8 fp8 fp16 bf16 dev plus "
    "draft medium large small xl hd 4k 2k 1080p 720p single multi view multiview first last frame reference "
    "control motion design clone cloning lipsync lip sync talking head avatar custom node comfyui comfy open "
    "source with from and the for your this into new one two all click to of in on by or at an as is it be "
    "utility preview example none lora distilled alpha beta version full v1 v2 v3 v4 v5 1 2 3 4 5 0"
)

PROTECTED_ALNUM: frozenset[str] = _ws(
    "t2i i2i t2v i2v r2v flf2v ia2v t2a t2m 3d 2d 4k 2k 1080p 720p int8 fp8 fp16 bf16"
)


def _wordset(raw: str) -> frozenset[str]:
    return frozenset(raw.split())


AMBIGUOUS_SINGLE_MODEL_WORDS: frozenset[str] = _wordset(
    "ace adapter alpha anima animate anything ati aurora banana base beta blue body box breeze capybara cat "
    "chatter chroma clean color crystal decision depth edit fast film fire fish flex flow gummy happy horse "
    "idol imagine infinite jev layered lens light live long mage magic mai marigold ming mini moss muse nano "
    "newbie normal nvidia omni one ood ovis patina pid pixel plus pony pro quiver real red reimagine sam seed "
    "sort stability stable step style super switch sync talk turbo two ultra uni void wan zero"
)

UNAMBIGUOUS_AI_BRAND_ROOTS: frozenset[str] = _ws(
    "bria chatgpt claude ernie flux gemini gemma google gpt hunyuan ideogram kimi klein kling kontext krea ltx "
    "magi magnific meshy minimax openai qwen recraft rife rodin sdxl seedance seedream tencent trellis tripo "
    "vidu"
)

SHORT_FLAGSHIP_ROOTS: frozenset[str] = _ws("kling flux qwen gemma rodin pika topaz ltx krea tripo meshy vidu sdxl wan")

SHORT_TYPO_MOD_CUES: frozenset[str] = _ws(
    "image img images photo picture video clip audio music speech voice 3d mesh glb text llm edit t2i i2i t2v "
    "i2v r2v v2v flf2v upscale model workflow gen"
)

VERSION_BRIDGE_QUALS: frozenset[str] = _ws(
    "v pro turbo mini ultra max flash dev klein imagine ray gen xl lite plus omni niji air o h q p k"
)

STRICT_ROOT_ENTITY_NEXT: frozenset[str] = _ws("model models workflow workflows template templates lora checkpoint ai")

TOOL_PREPS: frozenset[str] = _ws("use using run running try trying via with by from")

BARE_LOOKUP_STOP: frozenset[str] = _ws(
    "a an the to of in on for with by from at as into is are was were be been do does did can could would "
    "should how what why when where who which my your this that these those it its and or not no use using run "
    "running make create generate fix debug help download install error broken failed"
)

ED1_HOMOGRAPH_BLOCK: frozenset[str] = _ws(
    "context minimal minima switch clause clauses warm warn wand want ward ware warp wart wary wash wasp sol "
    "topaz runway queen keen king cling fling sling"
)

_WAN_ADJ_PRECEDE_DETS: frozenset[str] = _ws(
    "a an the her his its my our their this that very so too quite rather slightly somewhat pale faint dim "
    "weak sickly tired weary gaunt hollow look looks looking looked seem seems seemed feel feels felt appear "
    "appears"
)
_WAN_ADJ_COLLOCATIONS: frozenset[str] = _ws(
    "light sunlight moonlight daylight morning evening afternoon dawn dusk twilight autumn winter glow sun "
    "moon sky rays beams gleam shimmer haze mist fog face smile grin expression look eyes lips cheeks skin "
    "complexion visage pallor countenance figure woman man girl boy child ghost apparition phantom pale faint "
    "dim weak feeble tired weary frail gaunt hollow haggard sickly ghostly spectral bloodless ashen pallid "
    "pasty colorless colourless"
)
_WAN_EXPLICIT_MODEL_NEXT: frozenset[str] = _ws(
    "model models workflow workflows template lora checkpoint image images video videos clip clips vid t2v i2v "
    "v2v r2v flf2v s2v ti2v t2i i2i img2vid txt2vid vid2vid txt2img vace animate lipsync scail ati "
    "infinitetalk wanx turbo pro flash"
)
_FLUX_EXPLICIT_NEXT: frozenset[str] = _ws(
    "dev pro schnell klein kontext redux fill canny depth ultra max image images video videos edit t2i i2i t2v "
    "i2v vto lora model models workflow workflows template templates checkpoint ai fp8 int8 bf16 base "
    "distilled bboxes kv"
)
_FLUX_NOUN_PREV: frozenset[str] = _ws(
    "a an the steady constant continuous high low net total magnetic electric solar heat thermal light energy "
    "water radiant luminous neutron proton mass volume cash data"
)
_PIKA_EXPLICIT_NEXT: frozenset[str] = _ws(
    "h3 flex music sfx sound audio video videos clip clips t2v i2v r2v fl2va ref2va lipsync model models "
    "workflow workflows template templates ai effect effects turbo pro ultra"
)
_PIKA_ANIMAL_CUES: frozenset[str] = _ws(
    "sitting eating foraging running hopping calling perched hiding sleeping alpine mountain wildlife animal "
    "mammal rabbit hare rodent burrow wildflowers rocks meadow hay cute tiny furry little wild"
)

# Explicit CJK flagship brand -> canonical model root aliases
CJK_BRAND_ALIASES: tuple[tuple[str, str], ...] = (
    ("可灵", "kling"),
    ("通义万相", "wan"),
    ("万相", "wan"),
    ("通义千问", "qwen"),
    ("千问", "qwen"),
    ("混元", "hunyuan"),
    ("即梦", "seedream"),
    ("海螺", "minimax"),
    ("迷你", "minimax"),
    ("生数", "vidu"),
    ("纳米香蕉", "nano banana"),
)

# Exact single-character Chinese IME slips (only applied when the entire query is that character).
_SINGLE_CHAR_IME_ALIASES: dict[str, str] = {
    "还": "h3",
    "和": "h3",
}

# Unambiguous high-frequency model slips/shorthands that may be polluted by subword tokenizer vocab.
_UNAMBIGUOUS_BRAND_SLIPS: dict[str, tuple[str, ...]] = {
    "qianwen": ("qwen",),
    "wam": ("wan",),
    "wab": ("wan",),
    "wn": ("wan",),
    "qe": ("qwen",),
    "sdl": ("sdxl",),
    "sdc": ("sdxl",),
    "sx": ("sdxl",),
    "ltc": ("ltx",),
    "lx": ("ltx",),
    "kra": ("krea",),
    "kear": ("krea",),
    "minni": ("minimax",),
    "vsr": ("relayvsr",),
}
_MULTI_BRAND_SLIPS: dict[str, tuple[str, str]] = {
    "zi": ("z", "image"),
    "zim": ("z", "image"),
    "zima": ("z", "image"),
}

_RU_TO_QWERTY: dict[str, str] = {
    "й": "q", "ц": "w", "у": "e", "к": "r", "е": "t", "н": "y", "г": "u", "ш": "i", "щ": "o", "з": "p",
    "ф": "a", "ы": "s", "в": "d", "а": "f", "п": "g", "р": "h", "о": "j", "л": "k", "д": "l",
    "я": "z", "ч": "x", "с": "c", "м": "v", "и": "b", "т": "n", "ь": "m",
    "х": "[", "ъ": "]", "ж": ";", "э": "'", "б": ",", "ю": ".", "ё": "`",
}
_AR_TO_QWERTY: dict[str, str] = {
    "ض": "q", "ص": "w", "ث": "e", "ق": "r", "ف": "t", "غ": "y", "ع": "u", "ه": "i", "خ": "o", "ح": "p",
    "ش": "a", "س": "s", "ي": "d", "ب": "f", "ل": "g", "ا": "h", "ت": "j", "ن": "k", "م": "l",
    "ئ": "z", "ء": "x", "ؤ": "c", "ر": "v", "ى": "n", "ة": "m",
    "ج": "[", "د": "]", "ك": ";", "ط": "'", "و": ",", "ز": ".", "ظ": "/", "ذ": "`",
}
_KO_JAMO_TO_QWERTY: dict[str, str] = {
    "ㅂ": "q", "ㅃ": "q", "ㅈ": "w", "ㅉ": "w", "ㄷ": "e", "ㄸ": "e", "ㄱ": "r", "ㄲ": "r", "ㅅ": "t", "ㅆ": "t",
    "ㅛ": "y", "ㅕ": "u", "ㅑ": "i", "ㅐ": "o", "ㅒ": "o", "ㅔ": "p", "ㅖ": "p",
    "ㅁ": "a", "ㄴ": "s", "ㅇ": "d", "ㄹ": "f", "ㅎ": "g", "ㅗ": "h", "ㅓ": "j", "ㅏ": "k", "ㅣ": "l",
    "ㅋ": "z", "ㅌ": "x", "ㅊ": "c", "ㅍ": "v", "ㅠ": "b", "ㅜ": "n", "ㅡ": "m",
    "ㅘ": "hk", "ㅙ": "ho", "ㅚ": "hl", "ㅝ": "nj", "ㅞ": "np", "ㅟ": "nl", "ㅢ": "ml",
    "ㄳ": "rt", "ㄵ": "sw", "ㄶ": "sg", "ㄺ": "fr", "ㄻ": "fa", "ㄼ": "fq", "ㄽ": "ft", "ㄾ": "fx",
    "ㄿ": "fv", "ㅀ": "fg", "ㅄ": "qt",
}
_KO_CHO: tuple[str, ...] = (
    "ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ",
)
_KO_JUNG: tuple[str, ...] = (
    "ㅏ", "ㅐ", "ㅑ", "ㅒ", "ㅓ", "ㅔ", "ㅕ", "ㅖ", "ㅗ", "ㅘ", "ㅙ", "ㅚ", "ㅛ", "ㅜ", "ㅝ", "ㅞ", "ㅟ",
    "ㅠ", "ㅡ", "ㅢ", "ㅣ",
)
_KO_JONG: tuple[str, ...] = (
    "", "ㄱ", "ㄲ", "ㄳ", "ㄴ", "ㄵ", "ㄶ", "ㄷ", "ㄹ", "ㄺ", "ㄻ", "ㄼ", "ㄽ", "ㄾ", "ㄿ", "ㅀ", "ㅁ", "ㅂ", "ㅄ",
    "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ",
)
_LAYOUT_PREFIX_TO_BRAND: dict[str, str] = {
    "wa": "wan",
    "qw": "qwen",
    "mi": "minimax",
    "min": "minimax",
    "flu": "flux",
    "kre": "krea",
    "lt": "ltx",
    "sd": "sdxl",
}

_COMPACT_TWO_DIGIT_VER_ROOTS: frozenset[str] = _ws(
    "ideogram kling ltx meshy nb recraft sd seedance seedream tripo veo wan"
)

_COMPACT_MOD_SUFFIXES: tuple[str, ...] = ("video", "image", "audio", "music", "edit", "3d")
_VER_RE = re.compile(r"^v?\d+(?:\.\d+)*$")
PARAM_SIZE_TOK_RE = re.compile(r"^\d+(?:\.\d+)?b$")
_SP_VOCAB_CACHE: weakref.WeakKeyDictionary[object, frozenset[str]] = weakref.WeakKeyDictionary()

# Generic task / UI vocabulary: a catalog alias made ONLY of these words (e.g. "Lip Sync", "Depth Map",
# "Image Upscale", "Voiceover", "Camera Control") describes a task, never a model brand, so it must never
# trigger a ``+2.0`` named-model override.
GENERIC_ALIAS_WORDS: frozenset[str] = GENERIC_LEX_STOP | _wordset(
    "a albedo angle angles any art aspect background basic blur body camera cast change cinematic clean clothes "
    "color colorize colour consistent controlnet convert create cut cutout deblur denoise depth detail dialog "
    "dialogue effect effects emoji enhance enhancer erase eraser estimation expand expression face faces fashion "
    "fix frames gaussian green hair headshot human humans interpolation keyframe keyframes light lighting line "
    "lyrics map maps material matting meme noise normal normals object off old out outfit outpainting over pbr "
    "people person photo photoreal photorealistic photos photoshoot pose quality ratio real realistic removal "
    "remover repair replace replacement resolution restoration restore restyle restyler screen segment "
    "segmentation separate separation sharpen sheet shoot shot sketch slow song speech splat splatting sprite "
    "stem stems sticker subject super surface talk text texture transcribe transcription transfer try turnaround "
    "turntable views virtual vocal vocals voiceover voice vton"
)

# Shorthand, acronym, quantization-jargon, and well-known external model tokens that users type as real
# requests: none of these may ever be hard-refused as ``bad_input`` / ``not_a_request``.
KNOWN_SEARCH_SHORTHANDS: frozenset[str] = _ws(
    "ace bgm bg cn controlnet cosmos ctrlnet dalle esrgan f5 faceswap flf2v fp16 fp8 gguf h3 hailuo i2i i2v "
    "ia2v illustrious inapint inpaint instantid int8 ipadapter ipadaptor kear kra lora ltc lx midjourney mimax "
    "mini minma minni mj nano nb2 nf4 noobai nsfw nunchaku outpaint pony pulid qe qianwen r2v reactor rife rm "
    "rmbg runway s2v sd sdc sdl sdxl seed sfx sora stt suno supir svd sx t2a t2i t2m t2v tts tu udio uncensored "
    "upsa upscaler v2v veo vfx vsr vto vton wab wam wen wn xl yue z zi zim zima zimage"
)

# Common-word typeahead prefixes of catalog model families ("mini" -> MiniMax, "seed" -> Seedance/Seedream,
# "nano" -> Nano Banana, "ace" -> ACE-Step) that are allowed to resolve as lone-token family lookups.
TYPEAHEAD_MODEL_PREFIXES: frozenset[str] = frozenset({"ace", "mini", "nano", "seed", "sd", "z"})

_FLUX_AI_CONTEXT: frozenset[str] = GENERIC_LEX_STOP | frozenset({
    "checkpoint",
    "comfyui",
    "dev",
    "fill",
    "kontext",
    "klein",
    "redux",
    "schnell",
    "workflow",
})
_ERNIE_NON_MODEL_CUES: frozenset[str] = frozenset({"bert", "sesame", "muppet", "muppets", "elmo", "street"})
_KLEIN_NON_MODEL_CUES: frozenset[str] = frozenset({"blue", "bottle", "yves", "calvin", "naomi"})


def is_generic_task_alias(alias: str) -> bool:
    """True iff ``alias`` is made only of generic task / UI words (never a model brand)."""
    toks = tokenize_model_text(alias)
    return bool(toks) and all(t in GENERIC_ALIAS_WORDS or is_version_tok(t) for t in toks)


# Short creative shorthands/typos expanded for the semantic query embedding only (lexical matching keeps the raw query).
SHORTHAND_EXPANSIONS: dict[str, str] = {
    "bg": "background",
    "bgm": "background music",
    "ctrlnet": "controlnet",
    "hailuo": "minimax text to video",
    "i2i": "image to image edit",
    "i2v": "image to video",
    "img2img": "image to image edit",
    "inapint": "inpaint",
    "ipadaptor": "ipadapter",
    "nb2": "nano banana 2",
    "nb2.1": "nano banana 2.1",
    "outapint": "outpaint",
    "rm": "remove",
    "rmbg": "remove background",
    "s2v": "sound to video talking avatar",
    "sfx": "sound effects",
    "sora": "text to video",
    "stt": "speech to text transcription",
    "suno": "music song generation",
    "t2i": "text to image",
    "t2v": "text to video",
    "tts": "text to speech",
    "udio": "music song generation",
    "upsa": "upscale upscaler",
    "v2v": "video to video edit",
    "veo": "text to video",
    "vto": "virtual try on clothes",
    "vton": "virtual try on clothes",
}

_CJK_SHORTHAND_EXPANSIONS: tuple[tuple[str, str], ...] = (
    ("以图生图", "image to image edit i2i"),
    ("图生图", "image to image edit i2i"),
    ("参考图生图", "reference image edit character consistency"),
    ("参考生图", "reference image edit character consistency"),
    ("文生图", "text to image t2i"),
    ("文生视频", "text to video t2v"),
    ("图生视频", "image to video i2v"),
)


def expand_shorthand_query(query: str, *, max_words: int = 4) -> str:
    """Expand short shorthand queries (``"tts"`` -> ``"tts text to speech"``) for the semantic embedding."""
    s = query.strip()
    if not s:
        return query
    if s.lower() == "tu":
        return f"{s} image to image edit i2i"
    words = s.split()
    if len(words) > max_words:
        return query
    out: list[str] = []
    changed = False
    for w in words:
        key = w.lower().strip(".,!?")
        exp = SHORTHAND_EXPANSIONS.get(key)
        out.append(f"{w} {exp}" if exp else w)
        changed = changed or exp is not None
    joined = " ".join(out)
    for phrase, exp in _CJK_SHORTHAND_EXPANSIONS:
        if phrase in s:
            joined = f"{joined} {exp}"
            changed = True
            break
    return joined if changed else query


def transliterate_keyboard_layout(text: str) -> str | None:
    """Transliterate mistyped Russian ЙЦУКЕН, Arabic 101-key, or Korean 2-bulsik text to QWERTY."""
    s = text.strip()
    if not s:
        return None
    out: list[str] = []
    converted = False
    for ch in s:
        lo = ch.lower()
        code = ord(ch)
        if lo in _RU_TO_QWERTY:
            out.append(_RU_TO_QWERTY[lo])
            converted = True
        elif lo in _AR_TO_QWERTY:
            out.append(_AR_TO_QWERTY[lo])
            converted = True
        elif ch in _KO_JAMO_TO_QWERTY:
            out.append(_KO_JAMO_TO_QWERTY[ch])
            converted = True
        elif 0xAC00 <= code <= 0xD7A3:
            idx = code - 0xAC00
            cho = _KO_CHO[idx // 588]
            jung = _KO_JUNG[(idx % 588) // 28]
            jong = _KO_JONG[idx % 28]
            out.append(_KO_JAMO_TO_QWERTY[cho])
            out.append(_KO_JAMO_TO_QWERTY[jung])
            if jong:
                out.append(_KO_JAMO_TO_QWERTY[jong])
            converted = True
        else:
            out.append(ch)
    if not converted:
        return None
    res = "".join(out).strip()
    return res if any(c.isascii() and c.isalpha() for c in res) else None


def expand_layout_transliteration(text: str) -> str | None:
    """Transliterate a mistyped non-Latin query and expand unambiguous 2-3 char brand prefixes."""
    raw = transliterate_keyboard_layout(text)
    if raw is None:
        return None
    parts = raw.split()
    if not parts or len(parts) > 2:
        return raw
    mapped = [_LAYOUT_PREFIX_TO_BRAND.get(p.lower(), p) for p in parts]
    return " ".join(mapped)


def is_known_search_shorthand(tok: str) -> bool:
    """True iff ``tok`` is a known creative shorthand / acronym / external model token."""
    return tok in KNOWN_SEARCH_SHORTHANDS or tok in PROTECTED_ALNUM or bool(PARAM_SIZE_TOK_RE.match(tok))


def is_cjk_char(ch: str) -> bool:
    code = ord(ch)
    return 0x4E00 <= code <= 0x9FFF or 0x3400 <= code <= 0x4DBF or 0x3040 <= code <= 0x30FF or 0xAC00 <= code <= 0xD7AF


def has_alnum_or_cjk(text: str) -> bool:
    return any(ch.isalpha() or is_cjk_char(ch) for ch in text)


def is_short_query(
    text: str,
    *,
    cjk_short_chars: int = 6,
    latin_short_words: int = 3,
    merge_dotted_versions: bool = True,
) -> bool:
    """Count CJK characters and Latin words separately so CJK sentences are never miscounted as 1 word."""
    s = text.strip()
    if not s:
        return True
    cjk_count = sum(1 for ch in s if is_cjk_char(ch))
    non_cjk = "".join(" " if is_cjk_char(ch) else ch for ch in s)
    if merge_dotted_versions:
        latin_words = [w.strip(".") for w in re.split(r"[\s,;:!?/()]+|(?<!\d)\.(?!\d)", non_cjk) if w.strip(".")]
    else:
        latin_words = [w for w in re.split(r"[\s.,;:!?/()]+", non_cjk) if w]
    return cjk_count <= cjk_short_chars and len(latin_words) <= latin_short_words


def is_version_tok(tok: str) -> bool:
    return bool(_VER_RE.match(tok))


def _append_cjk_brand_aliases(raw: str, merged: list[str]) -> list[str]:
    raw_strip = raw.strip()
    ime_alias = _SINGLE_CHAR_IME_ALIASES.get(raw_strip)
    if ime_alias is not None and not merged:
        merged.append(ime_alias)
        return merged
    for cjk_phrase, root_alias in CJK_BRAND_ALIASES:
        if cjk_phrase not in raw:
            continue
        alias_toks = root_alias.split()
        if len(alias_toks) == 1:
            if alias_toks[0] not in merged:
                merged.append(alias_toks[0])
        else:
            merged.extend(alias_toks)
    return merged


def _split_alnum_model_tok(w: str) -> tuple[str, ...]:
    if w in PROTECTED_ALNUM or is_version_tok(w) or PARAM_SIZE_TOK_RE.match(w):
        return (w,)
    if w.endswith("3d") and len(w) > 3 and w[:-2].isalpha():
        return (w[:-2], "3d")
    m = re.match(r"^([a-z]{2,})(\d+(?:\.\d+)*)$", w)
    if m:
        root_part, ver_part = m.group(1), m.group(2)
        if (
            len(ver_part) == 2
            and ver_part.isdigit()
            and ver_part[0] != "0"
            and root_part in _COMPACT_TWO_DIGIT_VER_ROOTS
        ):
            ver_part = f"{ver_part[0]}.{ver_part[1]}"
        return (root_part, ver_part)
    return (w,)


def tokenize_model_text(raw: str) -> list[str]:
    """Normalize model/query text into clean tokens preserving ``t2v``/``3d``/``2.2``/``5b``."""
    norm = "".join(ch for ch in unicodedata.normalize("NFKD", raw) if unicodedata.category(ch) != "Mn")
    s = re.sub(r"(?<=\d)[/,](?=\d)", ".", norm.lower())
    s = re.sub(r"[_\-/\[\]():,;]+", " ", s).strip()
    s = re.sub(r"([a-z])\.(\d)", r"\1 \2", s)
    out: list[str] = []
    for match in re.finditer(r"[a-z0-9.]+", s):
        w = match.group(0).strip(".")
        if w:
            out.extend(_split_alnum_model_tok(w))
    return _append_cjk_brand_aliases(raw, _merge_minor_version_tokens(out))


def _is_short_digit_pair(a: str, b: str) -> bool:
    return a.isdigit() and b.isdigit() and len(a) <= 2 and len(b) <= 2


def _merge_minor_version_tokens(tokens: Sequence[str]) -> list[str]:
    merged: list[str] = []
    idx = 0
    n = len(tokens)
    while idx < n:
        if idx + 2 < n and tokens[idx].isalpha() and _is_short_digit_pair(tokens[idx + 1], tokens[idx + 2]):
            merged.extend((tokens[idx], f"{tokens[idx + 1]}.{tokens[idx + 2]}"))
            idx += 3
        else:
            merged.append(tokens[idx])
            idx += 1
    return merged


def is_flux_model_mention(toks: Sequence[str], pos: int) -> bool:
    """True iff ``toks[pos]`` ('flux') refers to FLUX rather than English physics/flow noun 'flux'."""
    n_t = len(toks)
    if n_t == 1:
        return True
    prev_tok = toks[pos - 1] if pos > 0 else ""
    next_tok = toks[pos + 1] if pos + 1 < n_t else ""
    if is_version_tok(next_tok) or next_tok in _FLUX_EXPLICIT_NEXT:
        return True
    if next_tok in VERSION_BRIDGE_QUALS and pos + 2 < n_t and is_version_tok(toks[pos + 2]):
        return True
    if next_tok == "of":
        return False
    if prev_tok in _FLUX_NOUN_PREV or (prev_tok == "in" and next_tok in ("", "and", "or", "state")):
        return False
    if (
        next_tok
        and next_tok.isalpha()
        and next_tok not in _FLUX_AI_CONTEXT
        and not any(t in _FLUX_AI_CONTEXT or is_version_tok(t) for i, t in enumerate(toks) if i != pos)
    ):
        # "flux capacitor", "flux density": a plain noun right after 'flux' with zero AI/task context.
        return False
    if prev_tok in TOOL_PREPS:
        return True
    return pos == 0 or prev_tok not in ("a", "an", "the")


def is_ernie_model_mention(toks: Sequence[str], pos: int) -> bool:
    """True iff ``toks[pos]`` ('ernie') refers to ERNIE rather than a person / Sesame Street character."""
    next_tok = toks[pos + 1] if pos + 1 < len(toks) else ""
    return not (any(t in _ERNIE_NON_MODEL_CUES for t in toks) or next_tok in ("and", "&"))


def is_klein_model_mention(toks: Sequence[str], pos: int) -> bool:
    """True iff ``toks[pos]`` ('klein') refers to FLUX Klein rather than Yves Klein blue / a surname."""
    prev_tok = toks[pos - 1] if pos > 0 else ""
    next_tok = toks[pos + 1] if pos + 1 < len(toks) else ""
    return not (next_tok in _KLEIN_NON_MODEL_CUES or prev_tok in _KLEIN_NON_MODEL_CUES)


def is_pika_model_mention(toks: Sequence[str], pos: int) -> bool:
    """True iff ``toks[pos]`` ('pika') refers to Pika rather than the alpine mammal pika."""
    n_t = len(toks)
    if n_t == 1:
        return True
    prev_tok = toks[pos - 1] if pos > 0 else ""
    next_tok = toks[pos + 1] if pos + 1 < n_t else ""
    if is_version_tok(next_tok) or next_tok in _PIKA_EXPLICIT_NEXT:
        return True
    if next_tok in VERSION_BRIDGE_QUALS and pos + 2 < n_t and is_version_tok(toks[pos + 2]):
        return True
    if prev_tok in _WAN_ADJ_PRECEDE_DETS or any(t in _PIKA_ANIMAL_CUES for t in toks):
        return False
    return prev_tok in TOOL_PREPS or pos == 0


def is_wan_model_mention(toks: Sequence[str], pos: int) -> bool:
    """True iff ``toks[pos]`` ('wan'/'wanx') refers to the Wan model rather than English adjective 'wan'."""
    tk = toks[pos]
    if tk == "wanx":
        return True
    if tk != "wan":
        return False
    n_t = len(toks)
    if n_t == 1:
        return True
    prev_tok = toks[pos - 1] if pos > 0 else ""
    next_tok = toks[pos + 1] if pos + 1 < n_t else ""
    poetic_img = next_tok in ("image", "images") and prev_tok in ("a", "an", "her", "his", "its", "my", "our", "their")
    if is_version_tok(next_tok) or (next_tok in _WAN_EXPLICIT_MODEL_NEXT and not poetic_img):
        return True
    if prev_tok in _WAN_ADJ_PRECEDE_DETS:
        return False
    if prev_tok in TOOL_PREPS and next_tok not in _WAN_ADJ_COLLOCATIONS:
        return True
    if prev_tok in ("in", "on") and (pos == n_t - 1 or next_tok in ("for", "to", "with", "at")):
        return True
    return pos == 0 and next_tok not in _WAN_ADJ_COLLOCATIONS


_HUMO_SPANISH_CUES: frozenset[str] = _wordset(
    "blanco ceniza chimenea cigarro cocina con de del denso el en fuego gris invierno la las los negro niebla "
    "nube olor para por sale sin sube tabaco un una volcan"
)
_HUMO_EXPLICIT_CONTEXT: frozenset[str] = _wordset(
    "ai audio avatar checkpoint comfy comfyui gen generate generation i2v lipsync lora model models s2v t2v "
    "template templates video videos workflow workflows"
)


def is_humo_model_mention(toks: Sequence[str], pos: int) -> bool:
    """True iff ``toks[pos]`` ('humo') refers to the HuMo model rather than Spanish 'humo' (smoke)."""
    n_t = len(toks)
    if n_t == 1:
        return True
    if any(t in _HUMO_SPANISH_CUES for t in toks):
        return False
    prev_tok = toks[pos - 1] if pos > 0 else ""
    next_tok = toks[pos + 1] if pos + 1 < n_t else ""
    if n_t == 2:
        other = next_tok if pos == 0 else prev_tok
        return (
            other in _HUMO_EXPLICIT_CONTEXT
            or other in TOOL_PREPS
            or is_version_tok(other)
            or bool(PARAM_SIZE_TOK_RE.match(other))
        )
    if (
        next_tok in _HUMO_EXPLICIT_CONTEXT
        or prev_tok in _HUMO_EXPLICIT_CONTEXT
        or prev_tok in TOOL_PREPS
        or is_version_tok(next_tok)
        or bool(PARAM_SIZE_TOK_RE.match(next_tok))
    ):
        return True
    return any(t in {"comfyui", "comfy", "workflow", "checkpoint", "lora"} for t in toks)


_CONTEXT_GUARDS: dict[str, Callable[[Sequence[str], int], bool]] = {
    "flux": is_flux_model_mention,
    "pika": is_pika_model_mention,
    "ernie": is_ernie_model_mention,
    "klein": is_klein_model_mention,
    "humo": is_humo_model_mention,
}


def is_ed1(a: str, b: str) -> bool:
    """True iff ``a`` and ``b`` differ by 1 edit (single sub/ins/del or adjacent transposition)."""
    la, lb = len(a), len(b)
    if abs(la - lb) > 1 or a == b:
        return False
    if la == lb:
        diffs = [i for i in range(la) if a[i] != b[i]]
        if len(diffs) == 1:
            return True
        return (
            len(diffs) == 2 and diffs[1] == diffs[0] + 1 and a[diffs[0]] == b[diffs[1]] and a[diffs[1]] == b[diffs[0]]
        )
    if la > lb:
        a, b = b, a
        la, lb = lb, la
    i = j = 0
    skipped = False
    while i < la and j < lb:
        if a[i] == b[j]:
            i += 1
            j += 1
        elif not skipped:
            skipped = True
            j += 1
        else:
            return False
    return True


def damerau_ed_le_2(a: str, b: str) -> bool:
    la, lb = len(a), len(b)
    if abs(la - lb) > 2:
        return False
    prev2 = [0] * (lb + 1)
    prev1 = list(range(lb + 1))
    for i in range(1, la + 1):
        curr = [i] + [0] * lb
        ai = a[i - 1]
        for j in range(1, lb + 1):
            cost = 0 if ai == b[j - 1] else 1
            best = min(prev1[j] + 1, curr[j - 1] + 1, prev1[j - 1] + cost)
            if i > 1 and j > 1 and ai == b[j - 2] and a[i - 2] == b[j - 1]:
                best = min(best, prev2[j - 2] + 1)
            curr[j] = best
        prev2, prev1 = prev1, curr
    return prev1[lb] <= 2


def extract_tokenizer_vocab(enc: object) -> frozenset[str]:
    """Extract lowercase whole-word ASCII alpha vocabulary from a SentencePiece processor."""
    sp_obj = cast(object, getattr(enc, "sp", None))
    if sp_obj is None or not hasattr(sp_obj, "get_piece_size") or not hasattr(sp_obj, "id_to_piece"):
        return frozenset()
    sp = cast(_SpPieceReader, sp_obj)
    cached: frozenset[str] | None = None
    weak_ok = True
    try:
        cached = _SP_VOCAB_CACHE.get(sp_obj)
    except TypeError:
        weak_ok = False
    if cached is not None:
        return cached
    words: set[str] = set()
    try:
        n = int(sp.get_piece_size())
        for i in range(n):
            piece = str(sp.id_to_piece(i))
            word = piece[1:] if piece.startswith("▁") else piece
            if len(word) >= 3 and word.isascii() and word.isalpha():
                words.add(word.lower())
    except (OSError, ValueError, RuntimeError):
        return frozenset()
    res = frozenset(words)
    if weak_ok:
        with contextlib.suppress(TypeError):
            _SP_VOCAB_CACHE[sp_obj] = res
    return res


def _add_ver_variants(ver_g: set[tuple[str, ...]], prefix: tuple[str, ...], ver: str) -> None:
    v_clean = ver[1:] if ver.startswith("v") and len(ver) > 1 and ver[1].isdigit() else ver
    ver_g.add((*prefix, v_clean))
    if ver != v_clean:
        ver_g.add((*prefix, ver))
    if v_clean.endswith(".0"):
        ver_g.add((*prefix, v_clean[:-2]))


@dataclass
class _GramBuckets:
    ver_g: set[tuple[str, ...]] = field(default_factory=set)
    multi_g: set[tuple[str, ...]] = field(default_factory=set)
    roots: set[str] = field(default_factory=set)
    exact_only: set[str] = field(default_factory=set)
    lone_only: set[str] = field(default_factory=set)


def _extract_source_grams(toks: Sequence[str], *, is_from_models: bool, buckets: _GramBuckets) -> None:
    sig_idx = [k for k, t in enumerate(toks) if t not in GENERIC_ALIAS_WORDS and not is_version_tok(t) and len(t) >= 2]
    if len(toks) >= 2 and toks[0] in ("z", "p") and toks[1] in ("image", "video", "h"):
        buckets.multi_g.add((toks[0], toks[1]))
        if len(toks) >= 3 and toks[2] not in GENERIC_LEX_STOP:
            buckets.multi_g.add((toks[0], toks[1], toks[2]))
    if not sig_idx:
        return
    if is_from_models and 2 <= len(toks) <= 4:
        _add_full_phrase_gram(toks, buckets.ver_g, buckets.multi_g)
    for k in sig_idx:
        _add_adjacent_token_grams(toks, k, is_from_models=is_from_models, buckets=buckets)
        _add_root_token(toks, k, is_from_models=is_from_models, buckets=buckets)
    if ("hunyuan", "3d") in buckets.multi_g or ("hy", "3d") in buckets.multi_g:
        buckets.multi_g.add(("hunyuan", "3d"))
        buckets.multi_g.add(("hy", "3d"))
    for g in list(buckets.ver_g):
        if len(g) >= 3 and g[0] == "nano" and g[1] == "banana":
            buckets.ver_g.add(("nb", *g[2:]))
            if len(g) >= 4 and g[2] in VERSION_BRIDGE_QUALS and is_version_tok(g[3]):
                buckets.ver_g.add(("nb", g[3]))


def _add_full_phrase_gram(
    toks: Sequence[str],
    ver_g: set[tuple[str, ...]],
    multi_g: set[tuple[str, ...]],
) -> None:
    if all(t in GENERIC_ALIAS_WORDS or is_version_tok(t) for t in toks):
        return
    if any(is_version_tok(t) for t in toks):
        ver_g.add(tuple(toks))
        stripped = tuple(t[1:] if (t.startswith("v") and is_version_tok(t)) else t for t in toks)
        ver_g.add(stripped)
        if stripped[-1].endswith(".0"):
            ver_g.add((*stripped[:-1], stripped[-1][:-2]))
    else:
        multi_g.add(tuple(toks))


_QUALIFIER_NEXT: frozenset[str] = _ws(
    "3d image video audio edit kontext klein dev turbo omni pro vace scail animate ati"
)
_SUBSERIES_NEXT: frozenset[str] = frozenset({"o1", "o3", "k3", "q1", "q2", "q3", "q4", "h3", "p1", "p2", "u1.6"})


def _add_version_next_grams(
    toks: Sequence[str],
    k: int,
    *,
    is_from_models: bool,
    buckets: _GramBuckets,
) -> None:
    tk, nxt = toks[k], toks[k + 1]
    if is_from_models or tk in buckets.roots or tk not in AMBIGUOUS_SINGLE_MODEL_WORDS:
        _add_ver_variants(buckets.ver_g, (tk,), nxt)
    if k + 2 < len(toks) and toks[k + 2] in _QUALIFIER_NEXT:
        buckets.multi_g.add((tk, toks[k + 2]))


def _add_adjacent_token_grams(
    toks: Sequence[str],
    k: int,
    *,
    is_from_models: bool,
    buckets: _GramBuckets,
) -> None:
    if k + 1 >= len(toks):
        return
    tk, nxt = toks[k], toks[k + 1]
    if is_version_tok(nxt):
        _add_version_next_grams(toks, k, is_from_models=is_from_models, buckets=buckets)
    elif nxt in _QUALIFIER_NEXT:
        if is_from_models or (tk in buckets.roots and (k == 0 or nxt not in ("3d", "image", "video", "audio"))):
            buckets.multi_g.add((tk, nxt))
        if k + 2 < len(toks) and is_version_tok(toks[k + 2]):
            _add_ver_variants(buckets.ver_g, (tk, nxt), toks[k + 2])
    elif nxt in _SUBSERIES_NEXT:
        buckets.ver_g.add((tk, nxt))
    elif nxt not in GENERIC_LEX_STOP and len(nxt) >= 2 and is_from_models:
        buckets.multi_g.add((tk, nxt))
        if k + 2 < len(toks) and is_version_tok(toks[k + 2]):
            _add_ver_variants(buckets.ver_g, (tk, nxt), toks[k + 2])


def _is_lone_brand_word(toks: Sequence[str], k: int) -> bool:
    return k == 0 and len(toks[0]) >= 4 and all(t in GENERIC_LEX_STOP or is_version_tok(t) for t in toks[1:])


def _is_alpha_pair_gram(g: tuple[str, ...]) -> bool:
    return len(g) == 2 and all(t.isalpha() and len(t) >= 3 for t in g)


def _add_root_token(
    toks: Sequence[str],
    k: int,
    *,
    is_from_models: bool,
    buckets: _GramBuckets,
) -> None:
    if not is_from_models:
        return
    tk = toks[k]
    if tk in GENERIC_ALIAS_WORDS:
        return
    if len(tk) >= 3 and tk.isalpha():
        _add_alpha_root(toks, k, buckets)
    elif tk in ("sd", "hy", "bfl", "gpt", "sam", "ltx", "svd", "vto"):
        if tk not in ("sd", "hy", "vto", "sam"):
            buckets.roots.add(tk)
        elif k + 1 < len(toks) and (is_version_tok(toks[k + 1]) or toks[k + 1] == "3d"):
            if is_version_tok(toks[k + 1]):
                _add_ver_variants(buckets.ver_g, (tk,), toks[k + 1])
            else:
                buckets.multi_g.add((tk, toks[k + 1]))


def _add_alpha_root(toks: Sequence[str], k: int, buckets: _GramBuckets) -> None:
    tk = toks[k]
    if tk == "wan":
        buckets.exact_only.add("wan")
    elif tk not in AMBIGUOUS_SINGLE_MODEL_WORDS:
        buckets.roots.add(tk)
    elif len(toks) == 1:
        buckets.exact_only.add(tk)
    elif _is_lone_brand_word(toks, k):
        # "MOSS-Image", "Marigold v2": the ambiguous word IS the brand, so a lone "moss" query may match.
        buckets.lone_only.add(tk)


def build_template_model_grams(
    title: str,
    models: Sequence[str],
) -> tuple[set[tuple[str, ...]], set[tuple[str, ...]], set[str], set[str]]:
    """Extract ``(versioned_grams, multi_grams, root_tokens, exact_only_tokens)`` for one template."""
    buckets = _GramBuckets()
    clean_models = [m.strip() for m in models if m and m.strip().lower() != "none" and not is_generic_task_alias(m)]
    sources = list(clean_models)
    title_head = title.split(":", 1)[0].strip()
    if clean_models and title_head and not is_generic_task_alias(title_head):
        sources.append(title_head)

    for src_idx, src in enumerate(sources):
        toks = tokenize_model_text(src)
        if toks:
            _extract_source_grams(toks, is_from_models=src_idx < len(clean_models), buckets=buckets)
    return buckets.ver_g, buckets.multi_g, buckets.roots, buckets.exact_only


def build_template_lone_tokens(models: Sequence[str]) -> set[str]:
    """Ambiguous dictionary-word brands (``"moss"`` from ``"MOSS-Image"``) that match only as a lone query token."""
    buckets = _GramBuckets()
    for m in models:
        if m and m.strip().lower() != "none" and not is_generic_task_alias(m):
            toks = tokenize_model_text(m)
            if toks:
                _extract_source_grams(toks, is_from_models=True, buckets=buckets)
    return buckets.lone_only


def reg_carried_version(
    vers: dict[str, set[str]],
    majs: dict[str, set[int]],
    root_k: str,
    ver_tok: str,
) -> None:
    vc = ver_tok[1:] if ver_tok.startswith("v") and len(ver_tok) > 1 and ver_tok[1].isdigit() else ver_tok
    m_num = re.match(r"^(?:[a-z])?(\d+(?:\.\d+)?)$", vc)
    if not m_num:
        return
    num_s = m_num.group(1)
    maj = int(num_s.split(".", 1)[0])
    if 1 <= maj <= 99:
        vers.setdefault(root_k, set()).add(num_s)
        majs.setdefault(root_k, set()).add(maj)


@dataclass
class LexicalAnalysis:
    scores: Float32Array
    uncarried_version: bool
    brand_salad: bool
    matched_roots: set[str]
    uncarried_roots: set[str]
    matched_positions: set[int]


@dataclass
class LexicalModelIndex:
    """Fast inverted index over catalog model n-grams with typo, version, and dictionary guards."""

    names: list[str]
    name_to_idx: dict[str, int]
    vocab_words: frozenset[str] = frozenset()
    ver_gram_to_tmpls: dict[tuple[str, ...], list[int]] = field(default_factory=dict)
    multi_gram_to_tmpls: dict[tuple[str, ...], list[int]] = field(default_factory=dict)
    root_tok_to_tmpls: dict[str, list[int]] = field(default_factory=dict)
    exact_tok_to_tmpls: dict[str, list[int]] = field(default_factory=dict)
    single_token_model_roots: set[str] = field(default_factory=set)
    lone_tok_to_tmpls: dict[str, list[int]] = field(default_factory=dict)
    root_carried_versions: dict[str, set[str]] = field(default_factory=dict)
    root_carried_majors: dict[str, set[int]] = field(default_factory=dict)
    tmpl_param_sizes: tuple[frozenset[str], ...] = ()
    _long_roots: tuple[str, ...] = ()
    _short_flagship_roots: tuple[str, ...] = ()
    _concat_multi_to_gram: dict[str, tuple[str, ...]] = field(default_factory=dict)
    _two_word_multi_grams: tuple[tuple[str, str], ...] = ()
    _major_ver_gram_to_tmpls: dict[tuple[str, ...], list[int]] = field(default_factory=dict)

    @classmethod
    def build(  # noqa: PLR0913
        cls,
        names: Sequence[str],
        titles: Sequence[str],
        models_list: Sequence[Sequence[str]],
        vocab_words: frozenset[str] | None = None,
        *,
        supported_versions: Sequence[Sequence[str]] = (),
        aliases: Sequence[Sequence[str]] = (),
    ) -> LexicalModelIndex:
        name_list = list(names)
        idx_obj = cls(
            names=name_list,
            name_to_idx={nm: i for i, nm in enumerate(name_list)},
            vocab_words=vocab_words if vocab_words is not None else frozenset(),
        )
        for i, nm in enumerate(name_list):
            idx_obj._index_row(i, nm, titles[i], models_list[i])
            sv_i = supported_versions[i] if i < len(supported_versions) else ()
            al_i = [a for a in (aliases[i] if i < len(aliases) else ()) if not is_generic_task_alias(a)]
            if sv_i or al_i:
                idx_obj.apply_extras(i, titles[i], models_list[i], sv_i, al_i)
        idx_obj.tmpl_param_sizes = tuple(
            frozenset(
                t
                for t in tokenize_model_text(f"{name_list[i]} {titles[i]} {' '.join(models_list[i])}")
                if PARAM_SIZE_TOK_RE.match(t)
            )
            for i in range(len(name_list))
        )
        idx_obj.finalize()
        return idx_obj

    def _index_row(self, i: int, nm: str, title: str, models: Sequence[str]) -> None:
        for ms in models:
            ms_toks = tokenize_model_text(ms)
            if len(ms_toks) == 1 and ms_toks[0].isalpha() and len(ms_toks[0]) >= 3:
                self.single_token_model_roots.add(ms_toks[0])
        ver_g, multi_g, roots, exact_only = build_template_model_grams(title, models)
        for g in ver_g:
            self.ver_gram_to_tmpls.setdefault(g, []).append(i)
            for part in g[1:]:
                reg_carried_version(self.root_carried_versions, self.root_carried_majors, g[0], part)
        for g in multi_g:
            self.multi_gram_to_tmpls.setdefault(g, []).append(i)
        for tk in roots:
            self.root_tok_to_tmpls.setdefault(tk, []).append(i)
        for tk in exact_only:
            self.exact_tok_to_tmpls.setdefault(tk, []).append(i)
        for tk in build_template_lone_tokens(models):
            self._add_tok_idx(self.lone_tok_to_tmpls, tk, i)
        if roots or "wan" in exact_only:
            self._scan_row_versions(roots | ({"wan"} & exact_only), nm, title, models)

    def _scan_row_versions(self, roots: set[str], nm: str, title: str, models: Sequence[str]) -> None:
        src_toks = tokenize_model_text(" ".join(models) + " " + title.split(":", 1)[0] + " " + nm)
        for pos, tok in enumerate(src_toks):
            if tok not in roots:
                continue
            for look in range(pos + 1, min(len(src_toks), pos + 4)):
                lt = src_toks[look]
                if is_version_tok(lt) or re.match(r"^[ohqpkv]\d+(?:\.\d+)?$", lt):
                    reg_carried_version(self.root_carried_versions, self.root_carried_majors, tok, lt)
                    break
                if lt not in VERSION_BRIDGE_QUALS and lt not in ("3d", "image", "video", "audio", "music", "edit"):
                    break

    def _add_gram_idx(self, table: dict[tuple[str, ...], list[int]], key: tuple[str, ...], idx: int) -> None:
        lst = table.setdefault(key, [])
        if idx not in lst:
            lst.append(idx)

    def _add_tok_idx(self, table: dict[str, list[int]], key: str, idx: int) -> None:
        lst = table.setdefault(key, [])
        if idx not in lst:
            lst.append(idx)

    def apply_extras(
        self,
        idx: int,
        title: str,
        models: Sequence[str],
        versions: Sequence[str],
        aliases: Sequence[str],
    ) -> None:
        _, base_multi, base_roots, base_exact = build_template_model_grams(title, models)
        roots = set(base_roots) | set(base_exact)
        if not roots:
            roots = self._fallback_roots(models)
        multi_prefixes = [mg for mg in sorted(base_multi) if 2 <= len(mg) <= 3]
        for ver in versions:
            self._register_declared_version(idx, ver, roots, multi_prefixes)
        if aliases:
            self._register_declared_aliases(idx, aliases)

    @staticmethod
    def _fallback_roots(models: Sequence[str]) -> set[str]:
        for m in models:
            m_toks = [t for t in tokenize_model_text(m) if t.isalpha() and len(t) >= 3]
            if m_toks:
                return {m_toks[0]}
        return set()

    def _register_declared_aliases(self, idx: int, aliases: Sequence[str]) -> None:
        for al in aliases:
            al_toks = tokenize_model_text(al)
            if len(al_toks) == 1 and al_toks[0].isalpha() and len(al_toks[0]) >= 3:
                self.single_token_model_roots.add(al_toks[0])
        a_ver, a_multi, a_roots, a_exact = build_template_model_grams("", list(aliases))
        for g in a_ver:
            self._add_gram_idx(self.ver_gram_to_tmpls, g, idx)
            for part in g[1:]:
                reg_carried_version(self.root_carried_versions, self.root_carried_majors, g[0], part)
        for g in a_multi:
            self._add_gram_idx(self.multi_gram_to_tmpls, g, idx)
        for tk in a_roots:
            self._add_tok_idx(self.root_tok_to_tmpls, tk, idx)
        for tk in a_exact:
            self._add_tok_idx(self.exact_tok_to_tmpls, tk, idx)

    def _register_declared_version(
        self,
        idx: int,
        ver: str,
        roots: set[str],
        multi_prefixes: Sequence[tuple[str, ...]],
    ) -> None:
        m_sub = re.match(r"^([vohqpk])?(\d+(?:\.\d+)*)$", ver.strip().lower().replace(" ", ""))
        if not m_sub:
            return
        sub_let, num_part = m_sub.group(1), m_sub.group(2)
        variants = [num_part]
        if num_part.endswith(".0"):
            variants.append(num_part[:-2])
        if sub_let and sub_let != "v":
            variants.append(f"{sub_let}{num_part}")
        for r in sorted(roots):
            for vv in variants:
                self._add_gram_idx(self.ver_gram_to_tmpls, (r, vv), idx)
            reg_carried_version(self.root_carried_versions, self.root_carried_majors, r, num_part)
        for mg in multi_prefixes:
            for vv in variants:
                self._add_gram_idx(self.ver_gram_to_tmpls, (*mg, vv), idx)

    def finalize(self) -> None:
        all_roots = set(self.root_tok_to_tmpls) | ({"wan"} & set(self.exact_tok_to_tmpls))
        self._long_roots = tuple(sorted(r for r in self.root_tok_to_tmpls if len(r) >= 6))
        self._short_flagship_roots = tuple(sorted(r for r in SHORT_FLAGSHIP_ROOTS if r in all_roots))
        self._concat_multi_to_gram = {}
        for g in sorted(self.multi_gram_to_tmpls):
            short_head_ok = g[0] in ("z", "p") and len(g) == 2 and g[1].isalpha() and len(g[1]) >= 3
            if not (short_head_ok or _is_alpha_pair_gram(g)):
                continue
            if g[0] in GENERIC_LEX_STOP and g[1] in GENERIC_LEX_STOP:
                continue
            joined = g[0] + g[1]
            if self._concat_joined_ok(joined, allow_vocab=short_head_ok):
                self._concat_multi_to_gram.setdefault(joined, g)
        self._two_word_multi_grams = tuple(
            sorted(g for g in self.multi_gram_to_tmpls if len(g) == 2 and g[0].isalpha() and g[1].isalpha())
        )
        maj_map: dict[tuple[str, ...], list[int]] = {}
        for g, idxs in self.ver_gram_to_tmpls.items():
            if len(g) >= 2 and "." in g[-1]:
                maj = g[-1].split(".", 1)[0]
                if maj.isdigit():
                    bucket = maj_map.setdefault((*g[:-1], maj), [])
                    for idx in idxs:
                        if idx not in bucket:
                            bucket.append(idx)
        self._major_ver_gram_to_tmpls = maj_map

    def _concat_joined_ok(self, joined: str, *, allow_vocab: bool) -> bool:
        if len(joined) < 6 or joined in self.root_tok_to_tmpls:
            return False
        if joined in GENERIC_LEX_STOP or joined in ED1_HOMOGRAPH_BLOCK:
            return False
        return allow_vocab or joined not in self.vocab_words

    def is_known_vocab_word(self, tk: str) -> bool:
        if tk in ED1_HOMOGRAPH_BLOCK or tk in GENERIC_LEX_STOP or tk in AMBIGUOUS_SINGLE_MODEL_WORDS:
            return True
        if self.vocab_words:
            if tk in self.vocab_words:
                return True
            if tk.endswith("s") and not tk.endswith("ss") and len(tk) >= 4 and tk[:-1] in self.vocab_words:
                return True
            if tk.endswith(("ed", "es")) and len(tk) >= 5 and tk[:-2] in self.vocab_words:
                return True
            if tk.endswith("d") and not tk.endswith("dd") and len(tk) >= 5 and tk[:-1] in self.vocab_words:
                return True
        return tk.endswith("s") and not tk.endswith("ss") and len(tk) <= 6 and tk[:-1] in self.root_tok_to_tmpls

    def resolve_ed1_root(self, tk: str, toks: Sequence[str] = (), pos: int = -1) -> str | None:
        if (
            len(tk) < 3
            or not tk.isalpha()
            or tk in self.root_tok_to_tmpls
            or tk in self.exact_tok_to_tmpls
            or self.is_known_vocab_word(tk)
        ):
            return None
        if len(tk) >= 5:
            hits = [r for r in self._long_roots if is_ed1(tk, r)]
            if len(hits) == 1:
                return hits[0]
            hits2_gen = [
                r for r in self._long_roots if len(r) >= 6 and tk[0] == r[0] and damerau_ed_le_2(tk, r)
            ]
            if len(hits2_gen) == 1:
                return hits2_gen[0]
        if len(tk) >= 6:
            sk = "".join(ch for ch in tk if ch not in "aeiou")
            hits2 = [
                r
                for r in self._long_roots
                if len(r) >= 7
                and tk[0] == r[0]
                and tk[-1] == r[-1]
                and "".join(ch for ch in r if ch not in "aeiou") == sk
                and damerau_ed_le_2(tk, r)
            ]
            if len(hits2) == 1:
                return hits2[0]
        if not self._has_short_typo_context(toks, pos):
            return None
        short_hits = [r for r in self._short_flagship_roots if is_ed1(tk, r) and (len(r) > 3 or tk[0] == r[0])]
        return short_hits[0] if len(short_hits) == 1 else None

    @staticmethod
    def _has_short_typo_context(toks: Sequence[str], pos: int) -> bool:
        if toks and len(toks) <= 2:
            return True
        if not toks or pos < 0:
            return False
        for j in range(max(0, pos - 1), min(len(toks), pos + 3)):
            if j == pos:
                continue
            nt = toks[j]
            if is_version_tok(nt) or nt in VERSION_BRIDGE_QUALS or nt in SHORT_TYPO_MOD_CUES:
                return True
        return False

    def resolve_compact_brand_mod(self, tk: str) -> str | None:
        """Resolve concatenated ``<root><modality>`` tokens such as ``'ltxvideo'`` or ``'fluximage'``."""
        if len(tk) < 6 or not tk.isalpha() or self.is_known_vocab_word(tk):
            return None
        for suf in _COMPACT_MOD_SUFFIXES:
            if tk.endswith(suf) and len(tk) > len(suf) + 2:
                stem = tk[: -len(suf)]
                if stem in self.root_tok_to_tmpls or (stem == "wan" and "wan" in self.exact_tok_to_tmpls):
                    return stem
        return None

    def resolve_concat_multi(self, tk: str) -> tuple[str, ...] | None:
        cgram = self._concat_multi_to_gram.get(tk)
        if cgram is not None:
            return cgram
        if len(tk) >= 7 and tk.isalpha() and not self.is_known_vocab_word(tk):
            hits = [g for joined, g in self._concat_multi_to_gram.items() if len(joined) >= 7 and is_ed1(tk, joined)]
            if len(hits) == 1:
                return hits[0]
        return None

    def resolve_multi_ed1(self, t0: str, t1: str) -> tuple[str, str] | None:
        if not (t0.isalpha() and t1.isalpha()):
            return None
        hits: list[tuple[str, str]] = []
        for g0, g1 in self._two_word_multi_grams:
            first_match = t0 == g0 and len(g1) >= 4 and not self.is_known_vocab_word(t1) and is_ed1(t1, g1)
            second_match = t1 == g1 and len(g0) >= 4 and not self.is_known_vocab_word(t0) and is_ed1(t0, g0)
            if first_match or second_match:
                hits.append((g0, g1))
        return hits[0] if len(hits) == 1 else None

    def is_version_carried(self, root_k: str, ver_tok: str, *, strict_minor: bool = True) -> bool:
        vc = ver_tok[1:] if ver_tok.startswith("v") and len(ver_tok) > 1 and ver_tok[1].isdigit() else ver_tok
        if not re.match(r"^\d+(?:\.\d+)*$", vc):
            return True
        parts = vc.split(".")
        maj = int(parts[0])
        if maj < 1 or maj > 99:
            return True
        carried_vers = self.root_carried_versions.get(root_k, set())
        carried_majs = self.root_carried_majors.get(root_k, set())
        has_nonzero_minor = len(parts) >= 2 and any(int(p) != 0 for p in parts[1:])
        if strict_minor and has_nonzero_minor:
            if (root_k, vc) in self.ver_gram_to_tmpls:
                return True
            return vc in carried_vers or any(cv.startswith(vc + ".") for cv in carried_vers)
        if (root_k, vc) in self.ver_gram_to_tmpls or (root_k, f"{maj}") in self.ver_gram_to_tmpls:
            return True
        return maj in carried_majs

    def is_corroborated_root(
        self,
        tk: str,
        toks: Sequence[str],
        pos: int,
        *,
        context_guard: bool = True,
    ) -> bool:
        """Guard English/Spanish dictionary words ('sol', 'topaz', 'runway', 'flux', 'pika') from hijacking prose."""
        guard = _CONTEXT_GUARDS.get(tk)
        if context_guard and guard is not None and not guard(toks, pos):
            return False
        if tk in UNAMBIGUOUS_AI_BRAND_ROOTS or not self.is_known_vocab_word(tk):
            return True
        if tk not in self.single_token_model_roots:
            return False
        return self._has_root_context(toks, pos)

    @staticmethod
    def _has_root_context(toks: Sequence[str], pos: int) -> bool:
        n_t = len(toks)
        if n_t == 1:
            return True
        prev_tok = toks[pos - 1] if pos > 0 else ""
        next_tok = toks[pos + 1] if pos + 1 < n_t else ""
        if n_t == 2:
            other = next_tok if pos == 0 else prev_tok
            return is_version_tok(other) or other in VERSION_BRIDGE_QUALS or other in SHORT_TYPO_MOD_CUES
        if is_version_tok(next_tok):
            return True
        if next_tok in VERSION_BRIDGE_QUALS and pos + 2 < n_t and is_version_tok(toks[pos + 2]):
            return True
        if next_tok in STRICT_ROOT_ENTITY_NEXT or prev_tok in TOOL_PREPS:
            return True
        return pos == 0 and next_tok in SHORT_TYPO_MOD_CUES

    def analyze(
        self,
        query: str,
        *,
        strict_model_guard: bool = True,
        context_guard: bool = True,
    ) -> LexicalAnalysis:
        scores = np.zeros(len(self.names), dtype=np.float32)
        q_strip = query.strip()
        if q_strip in self.name_to_idx:
            scores[self.name_to_idx[q_strip]] = 1.00
            return LexicalAnalysis(scores, False, False, {q_strip}, set(), {0})

        toks = tokenize_model_text(query)
        if not toks:
            return LexicalAnalysis(scores, False, False, set(), set(), set())

        uncarried_roots = self._detect_uncarried_roots(
            toks, strict_model_guard=strict_model_guard, context_guard=context_guard
        )
        matched_roots: set[str] = set()
        matched_positions: set[int] = set()

        if self._score_sd_family_fallback(toks, scores, uncarried_roots, matched_roots, matched_positions):
            return LexicalAnalysis(
                scores=scores,
                uncarried_version=bool(uncarried_roots),
                brand_salad=False,
                matched_roots=matched_roots,
                uncarried_roots=uncarried_roots,
                matched_positions=matched_positions,
            )

        self._score_single_tokens(
            toks,
            scores,
            uncarried_roots=uncarried_roots,
            matched_roots=matched_roots,
            matched_positions=matched_positions,
            strict_model_guard=strict_model_guard,
            context_guard=context_guard,
        )
        self._score_ngrams(
            toks,
            scores,
            uncarried_roots=uncarried_roots,
            matched_roots=matched_roots,
            matched_positions=matched_positions,
        )
        if len(toks) == 1 and not bool(np.any(scores > 0.0)) and toks[0] not in uncarried_roots:
            self._score_lone_family_token(toks[0], scores, matched_roots, matched_positions)

        dedup_roots = set(matched_roots)
        for vendor, child in (
            ("google", "gemini"),
            ("google", "gemma"),
            ("bytedance", "seedream"),
            ("bytedance", "seedance"),
            ("openai", "gpt"),
            ("openai", "chatgpt"),
            ("tencent", "hunyuan"),
            ("lightricks", "ltx"),
        ):
            if vendor in dedup_roots and child in dedup_roots:
                dedup_roots.discard(vendor)
        brand_salad = len(dedup_roots) >= 3
        if brand_salad:
            scores.fill(0.0)
        return LexicalAnalysis(
            scores=scores,
            uncarried_version=bool(uncarried_roots),
            brand_salad=brand_salad,
            matched_roots=dedup_roots,
            uncarried_roots=uncarried_roots,
            matched_positions=matched_positions,
        )

    def _detect_uncarried_roots(
        self,
        toks: Sequence[str],
        *,
        strict_model_guard: bool,
        context_guard: bool,
    ) -> set[str]:
        uncarried: set[str] = set()
        n_t = len(toks)
        for pos, tk in enumerate(toks):
            ver_root = self._candidate_version_root(
                tk, toks, pos, strict_model_guard=strict_model_guard, context_guard=context_guard
            )
            if ver_root is None:
                continue
            start_look = pos + 2 if (tk == "stable" and pos + 1 < n_t and toks[pos + 1] == "diffusion") else pos + 1
            for look in range(start_look, min(n_t, start_look + 3)):
                lt = toks[look]
                if is_version_tok(lt):
                    if not self.is_version_carried(ver_root, lt, strict_minor=strict_model_guard):
                        uncarried.add(ver_root)
                    break
                if lt not in VERSION_BRIDGE_QUALS:
                    break
        return uncarried

    def lone_family_rows(self, tk: str) -> list[int]:
        """Rows reachable from a lone typeahead / family / version-code token (``"z"``, ``"h3"``, ``"2511"``)."""
        if tk in GENERIC_LEX_STOP and tk not in TYPEAHEAD_MODEL_PREFIXES:
            return []
        rows = self._version_code_rows(tk)
        typeahead_ok = tk in TYPEAHEAD_MODEL_PREFIXES or not self.is_known_vocab_word(tk)
        if not rows and (len(tk) <= 2 or typeahead_ok) and not is_version_tok(tk):
            rows = self._family_head_rows(tk)
        if not rows and len(tk) >= 3 and tk.isalpha() and typeahead_ok:
            rows = self._root_prefix_rows(tk)
        return sorted(rows)

    def _version_code_rows(self, tk: str) -> set[int]:
        if not ((is_version_tok(tk) and len(tk.lstrip("v")) >= 3) or tk in _SUBSERIES_NEXT):
            return set()
        return {i for g, idxs in self.ver_gram_to_tmpls.items() if g[-1] == tk for i in idxs}

    def _score_sd_family_fallback(
        self,
        toks: Sequence[str],
        scores: Float32Array,
        uncarried_roots: set[str],
        matched_roots: set[str],
        matched_positions: set[int],
    ) -> bool:
        """Map ``stable diffusion`` / lone ``stable`` / ``sd1.5`` / ``sd1`` / lone ``xl`` to carried SDXL/SD3.5 rows."""
        sdxl_rows = self.root_tok_to_tmpls.get("sdxl", [])
        if not sdxl_rows:
            return False
        is_sd_phrase = toks[:2] == ["stable", "diffusion"] and (
            len(toks) == 2 or toks[2] in ("1", "1.5", "xl", "model", "workflow", "template", "image", "t2i", "simple")
        )
        is_legacy_sd1 = len(toks) >= 2 and toks[0] == "sd" and toks[1] in ("1", "1.5") and (
            len(toks) == 2 or all(t in GENERIC_LEX_STOP or t in ("simple", "checkpoint") for t in toks[2:])
        )
        is_lone_alias = len(toks) == 1 and toks[0] in ("stable", "xl")
        if not (is_sd_phrase or is_legacy_sd1 or is_lone_alias):
            return False
        uncarried_roots.discard("sd")
        matched_roots.add("sdxl")
        matched_positions.update(range(min(len(toks), 2)))
        self._bump(scores, sdxl_rows, 0.86)
        sd35_rows = self.ver_gram_to_tmpls.get(("sd", "3.5"), [])
        if sd35_rows:
            self._bump(scores, sd35_rows, 0.82)
        return True

    def _family_head_rows(self, tk: str) -> set[int]:
        rows: set[int] = set()
        for table in (self.multi_gram_to_tmpls, self.ver_gram_to_tmpls):
            rows.update(i for g, idxs in table.items() if g[0] == tk for i in idxs)
        if tk == "sd" and "sdxl" in self.root_tok_to_tmpls:
            rows.update(self.root_tok_to_tmpls["sdxl"])
        return rows

    def _root_prefix_rows(self, tk: str) -> set[int]:
        return {
            i
            for root, idxs in self.root_tok_to_tmpls.items()
            if len(root) > len(tk) and root.startswith(tk)
            for i in idxs
        }

    def _score_lone_family_token(
        self,
        tk: str,
        scores: Float32Array,
        matched_roots: set[str],
        matched_positions: set[int],
    ) -> None:
        rows = self.lone_family_rows(tk)
        if rows:
            matched_roots.add(tk)
            matched_positions.add(0)
            self._bump(scores, rows, 0.75)

    def _candidate_version_root(
        self,
        tk: str,
        toks: Sequence[str],
        pos: int,
        *,
        strict_model_guard: bool,
        context_guard: bool,
    ) -> str | None:
        if tk == "stable" and pos + 1 < len(toks) and toks[pos + 1] == "diffusion":
            return "sd"
        if tk in self.root_tok_to_tmpls or tk in self.exact_tok_to_tmpls or tk == "sd":
            if (
                strict_model_guard
                and tk in self.root_tok_to_tmpls
                and not self.is_corroborated_root(tk, toks, pos, context_guard=context_guard)
            ):
                return None
            return tk
        if tk == "wanx":
            return "wan"
        return self.resolve_ed1_root(tk, toks, pos)

    def _score_single_tokens(  # noqa: PLR0913
        self,
        toks: Sequence[str],
        scores: Float32Array,
        *,
        uncarried_roots: set[str],
        matched_roots: set[str],
        matched_positions: set[int],
        strict_model_guard: bool,
        context_guard: bool,
    ) -> None:
        if len(toks) == 1 and toks[0] in self.exact_tok_to_tmpls and toks[0] not in uncarried_roots:
            matched_roots.add(toks[0])
            matched_positions.add(0)
            self._bump(scores, self.exact_tok_to_tmpls[toks[0]], 0.80)
        if len(toks) == 1 and toks[0] in self.lone_tok_to_tmpls:
            matched_roots.add(toks[0])
            matched_positions.add(0)
            self._bump(scores, self.lone_tok_to_tmpls[toks[0]], 0.80)

        if "wan" not in uncarried_roots and "wan" in self.exact_tok_to_tmpls:
            for pos in range(len(toks)):
                if is_wan_model_mention(toks, pos):
                    matched_roots.add("wan")
                    matched_positions.add(pos)
                    self._bump(scores, self.exact_tok_to_tmpls["wan"], 0.80)

        for pos, tk in enumerate(toks):
            if tk in self.root_tok_to_tmpls and tk not in uncarried_roots:
                if strict_model_guard and not self.is_corroborated_root(tk, toks, pos, context_guard=context_guard):
                    continue
                matched_roots.add(tk)
                matched_positions.add(pos)
                self._bump(scores, self.root_tok_to_tmpls[tk], 0.80)

        for pos, tk in enumerate(toks):
            self._score_concat_or_typo_token(
                pos,
                tk,
                toks,
                scores,
                uncarried_roots=uncarried_roots,
                matched_roots=matched_roots,
                matched_positions=matched_positions,
            )

    def _score_concat_or_typo_token(  # noqa: PLR0913
        self,
        pos: int,
        tk: str,
        toks: Sequence[str],
        scores: Float32Array,
        *,
        uncarried_roots: set[str],
        matched_roots: set[str],
        matched_positions: set[int],
    ) -> None:
        cgram = self.resolve_concat_multi(tk)
        if cgram is not None and cgram[0] not in uncarried_roots:
            matched_roots.add(cgram[0])
            matched_positions.add(pos)
            self._bump(scores, self.multi_gram_to_tmpls[cgram], 0.88)
            self._bump_trailing_version(cgram, toks, pos + 1, scores, 0.95)
            return

        compact_root = self.resolve_compact_brand_mod(tk)
        if compact_root is not None and compact_root not in uncarried_roots:
            matched_roots.add(compact_root)
            matched_positions.add(pos)
            rows = self.root_tok_to_tmpls.get(compact_root) or self.exact_tok_to_tmpls.get(compact_root, [])
            self._bump(scores, rows, 0.85)
            return

        if pos in matched_positions:
            return
        if self._score_brand_slip_token(
            pos,
            tk,
            toks,
            scores,
            uncarried_roots=uncarried_roots,
            matched_roots=matched_roots,
            matched_positions=matched_positions,
        ):
            return
        ed1_root = self.resolve_ed1_root(tk, toks, pos)
        if ed1_root is not None and ed1_root not in uncarried_roots:
            matched_roots.add(ed1_root)
            matched_positions.add(pos)
            rows = self.root_tok_to_tmpls.get(ed1_root) or self.exact_tok_to_tmpls.get(ed1_root, [])
            self._bump(scores, rows, 0.78)
            for span in (2, 3):
                if pos + span <= len(toks):
                    self._bump_ed1_span((ed1_root, *toks[pos + 1 : pos + span]), scores)

    def _score_brand_slip_token(  # noqa: PLR0913
        self,
        pos: int,
        tk: str,
        toks: Sequence[str],
        scores: Float32Array,
        *,
        uncarried_roots: set[str],
        matched_roots: set[str],
        matched_positions: set[int],
    ) -> bool:
        if not tk.isalpha():
            return False
        m_slip = _MULTI_BRAND_SLIPS.get(tk)
        if (
            m_slip is not None
            and m_slip in self.multi_gram_to_tmpls
            and m_slip[0] not in uncarried_roots
            and self._has_short_typo_context(toks, pos)
        ):
            matched_roots.add(m_slip[0])
            matched_positions.add(pos)
            self._bump(scores, self.multi_gram_to_tmpls[m_slip], 0.85)
            self._bump_trailing_version(m_slip, toks, pos + 1, scores, 0.95)
            return True
        if tk == "van" and "wan" in self.exact_tok_to_tmpls and "wan" not in uncarried_roots:
            nxt = toks[pos + 1] if pos + 1 < len(toks) else ""
            if len(toks) == 1 or is_version_tok(nxt) or nxt in _WAN_EXPLICIT_MODEL_NEXT:
                matched_roots.add("wan")
                matched_positions.add(pos)
                self._bump(scores, self.exact_tok_to_tmpls["wan"], 0.78)
                for span in (2, 3):
                    if pos + span <= len(toks):
                        self._bump_ed1_span(("wan", *toks[pos + 1 : pos + span]), scores)
                return True
        if tk == "wen" and self._has_short_typo_context(toks, pos):
            nxt = toks[pos + 1] if pos + 1 < len(toks) else ""
            targets: tuple[str, ...]
            if is_version_tok(nxt) and nxt.startswith("2.") and nxt != "2.1":
                targets = ("wan",)
            elif nxt in ("image", "edit", "t2i", "i2i"):
                targets = ("qwen",)
            else:
                targets = ("wan", "qwen")
            hit_any = False
            for tgt in targets:
                if tgt in uncarried_roots:
                    continue
                rows = self.root_tok_to_tmpls.get(tgt) or self.exact_tok_to_tmpls.get(tgt, [])
                if rows:
                    matched_roots.add(tgt)
                    matched_positions.add(pos)
                    self._bump(scores, rows, 0.78)
                    hit_any = True
            return hit_any
        slips = _UNAMBIGUOUS_BRAND_SLIPS.get(tk)
        if slips is None or not (len(tk) >= 5 or self._has_short_typo_context(toks, pos)):
            return False
        hit_any = False
        for tgt in slips:
            if tgt in uncarried_roots:
                continue
            rows = self.root_tok_to_tmpls.get(tgt) or self.exact_tok_to_tmpls.get(tgt, [])
            if not rows:
                continue
            matched_roots.add(tgt)
            matched_positions.add(pos)
            self._bump(scores, rows, 0.80 if len(tk) >= 5 else 0.78)
            for span in (2, 3):
                if pos + span <= len(toks):
                    self._bump_ed1_span((tgt, *toks[pos + 1 : pos + span]), scores)
            hit_any = True
        return hit_any

    def _bump_ed1_span(self, vgram: tuple[str, ...], scores: Float32Array) -> None:
        vgram_nv = tuple(t[1:] if (t.startswith("v") and len(t) > 1 and t[1].isdigit()) else t for t in vgram)
        for cand in (vgram, vgram_nv):
            if cand in self.ver_gram_to_tmpls:
                self._bump(scores, self.ver_gram_to_tmpls[cand], 0.95)
            if cand in self.multi_gram_to_tmpls:
                self._bump(scores, self.multi_gram_to_tmpls[cand], 0.88)

    def _bump_trailing_version(
        self,
        prefix: tuple[str, ...],
        toks: Sequence[str],
        next_pos: int,
        scores: Float32Array,
        tier: float,
    ) -> None:
        if next_pos >= len(toks):
            return
        nxt = toks[next_pos]
        nxt_nv = nxt[1:] if (nxt.startswith("v") and len(nxt) > 1 and nxt[1].isdigit()) else nxt
        for cand in ((*prefix, nxt), (*prefix, nxt_nv)):
            if cand in self.ver_gram_to_tmpls:
                self._bump(scores, self.ver_gram_to_tmpls[cand], tier)

    def _score_ngrams(
        self,
        toks: Sequence[str],
        scores: Float32Array,
        *,
        uncarried_roots: set[str],
        matched_roots: set[str],
        matched_positions: set[int],
    ) -> None:
        n_t = len(toks)
        for span in (2, 3, 4):
            if n_t < span:
                break
            for start in range(n_t - span + 1):
                gram = tuple(toks[start : start + span])
                if gram[0] in uncarried_roots:
                    continue
                self._score_one_ngram(
                    gram,
                    toks,
                    start=start,
                    span=span,
                    scores=scores,
                    uncarried_roots=uncarried_roots,
                    matched_roots=matched_roots,
                    matched_positions=matched_positions,
                )

    def _score_one_ngram(  # noqa: PLR0913
        self,
        gram: tuple[str, ...],
        toks: Sequence[str],
        *,
        start: int,
        span: int,
        scores: Float32Array,
        uncarried_roots: set[str],
        matched_roots: set[str],
        matched_positions: set[int],
    ) -> None:
        if gram in self.multi_gram_to_tmpls:
            matched_roots.add(gram[0])
            matched_positions.update(range(start, start + span))
            self._bump(scores, self.multi_gram_to_tmpls[gram], 0.90)
        elif gram == ("pixel", "3d") and ("pixal", "3d") in self.multi_gram_to_tmpls:
            matched_roots.add("pixal")
            matched_positions.update((start, start + 1))
            self._bump(scores, self.multi_gram_to_tmpls[("pixal", "3d")], 0.92)
        elif span == 2:
            m_ed1 = self.resolve_multi_ed1(gram[0], gram[1])
            if m_ed1 is not None and m_ed1[0] not in uncarried_roots:
                matched_roots.add(m_ed1[0])
                matched_positions.update((start, start + 1))
                self._bump(scores, self.multi_gram_to_tmpls[m_ed1], 0.88)
                self._bump_trailing_version(m_ed1, toks, start + 2, scores, 0.95)
        if gram in self.ver_gram_to_tmpls:
            matched_roots.add(gram[0])
            matched_positions.update(range(start, start + span))
            self._bump(scores, self.ver_gram_to_tmpls[gram], 1.00)
        if gram in self._major_ver_gram_to_tmpls:
            matched_roots.add(gram[0])
            matched_positions.update(range(start, start + span))
            self._bump(scores, self._major_ver_gram_to_tmpls[gram], 0.94)
        if any(t.startswith("v") and len(t) > 1 and t[1].isdigit() for t in gram):
            gram_nv = tuple(t[1:] if (t.startswith("v") and len(t) > 1 and t[1].isdigit()) else t for t in gram)
            if gram_nv in self.ver_gram_to_tmpls:
                matched_roots.add(gram_nv[0])
                matched_positions.update(range(start, start + span))
                self._bump(scores, self.ver_gram_to_tmpls[gram_nv], 1.00)
            if gram_nv in self._major_ver_gram_to_tmpls:
                matched_roots.add(gram_nv[0])
                matched_positions.update(range(start, start + span))
                self._bump(scores, self._major_ver_gram_to_tmpls[gram_nv], 0.94)

    @staticmethod
    def _bump(scores: Float32Array, rows: Sequence[int], val: float) -> None:
        for idx in rows:
            if scores.item(idx) < val:
                scores[idx] = np.float32(val)
