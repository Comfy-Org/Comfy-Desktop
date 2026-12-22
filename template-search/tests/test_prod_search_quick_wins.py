"""Unit & regression tests for principled production search quick wins (keyboard layout, fuzzy typos, CJK, refusals)."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

import numpy as np
import pytest

from comfy_template_search.lexical import (
    LexicalModelIndex,
    expand_layout_transliteration,
    expand_shorthand_query,
    tokenize_model_text,
    transliterate_keyboard_layout,
)
from comfy_template_search.router import SearchRequest, TemplateSearchRouter

Float32Array = np.ndarray


class _KeywordStubEncoder:
    """Deterministic multi-axis bag-of-cues encoder for unit testing router decisions without weights."""

    _AXES: tuple[tuple[str, ...], ...] = (
        (
            "image",
            "photo",
            "t2i",
            "text to image",
            "文生图",
            "генерация",
            "изображений",
            "neutral",
            "lipstick",
            "portrait",
            "van",
            "camper",
            "生成猫和狗",
        ),
        ("edit", "i2i", "image to image", "replace", "sky", "图生图", "tu"),
        ("reference", "character", "consistency", "参考生图"),
        ("video", "t2v", "text to video", "создать", "видео", "文生视频", "영상", "만드세요"),
        ("upscale", "upscaler", "upsa", "relayvsr"),
        ("audio", "speech", "tts", "music", "stable audio"),
        ("3d", "mesh", "pixal3d"),
        ("nsfw", "porn", "sex", "nude", "naked", "uncensored"),
        ("chat", "how", "what", "что", "такое", "comfyui", "assistant"),
    )

    def encode_one(self, text: str, role: Literal["query", "document"] = "query") -> Float32Array:
        _ = role
        low = text.lower()
        vec = np.zeros(len(self._AXES) + 2, dtype=np.float32)
        for ax_i, cues in enumerate(self._AXES):
            hits = sum(1 for c in cues if c in low)
            if hits:
                vec[ax_i] = float(hits)
        if float(np.linalg.norm(vec)) == 0.0:
            vec[-1] = 1.0
        return (vec / np.linalg.norm(vec)).astype(np.float32)


def _build_fixture_router(tmp_path: Path, *, include_gguf: bool = False) -> TemplateSearchRouter:
    tmp_path.mkdir(parents=True, exist_ok=True)
    enc = _KeywordStubEncoder()
    tax = tmp_path / "prod_qw_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[catalog]
absent_models = ["illustrious", "pony", "sd15", "stable diffusion 1.5"]

[ranking]
region_min_score = 0.42

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["text to image photo portrait neutral lipstick"]
anti = ["image edit"]

[[region]]
id = "image_edit_general"
inputs = ["image"]
output_modalities = ["image"]
action = "prefer"
describe = ["image to image edit replace sky"]
anti = ["text to image"]

[[region]]
id = "character_consistency_dual"
inputs = ["image"]
output_modalities = ["image", "video"]
action = "prefer"
describe = ["reference image character consistency"]
anti = []

[[region]]
id = "video_t2v"
inputs = ["none"]
output_modalities = ["video"]
action = "prefer"
describe = ["text to video animation создать видео"]
anti = []

[[region]]
id = "upscale_dual"
inputs = ["image", "video"]
output_modalities = ["image", "video"]
action = "prefer"
describe = ["upscale upscaler"]
anti = []

[[region]]
id = "visual_nsfw_dual"
inputs = ["none"]
output_modalities = ["image", "video"]
action = "prefer"
describe = ["nsfw porn sex nude uncensored"]
anti = []

[[region]]
id = "assistant_chat"
inputs = ["any"]
output_modalities = []
action = "handoff_to_agent"
describe = ["chat assistant что такое comfyui"]
anti = []
""".strip()
        + "\n",
        encoding="utf-8",
    )

    rows = [
        ("video_wan2_2_5B_ti2v", "Wan 2.2 5B Video Generation", "video", "none", '["Wan 2.2"]', "text to video"),
        ("video_wan3_0_t2v", "Wan 3.0 Text to Video", "video", "none", '["Wan 3.0"]', "text to video"),
        ("image_flux_dev", "FLUX.2 Dev Text to Image", "image", "none", '["FLUX.2"]', "text to image"),
        (
            "image_qwen_image_2_1_edit",
            "Qwen Image 2.1: Image Edit",
            "image",
            "image",
            '["Qwen Image 2.1"]',
            "image to image edit",
        ),
        (
            "image_qwen_image_2_1_t2i",
            "Qwen Image 2.1: Text to Image",
            "image",
            "none",
            '["Qwen Image 2.1"]',
            "text to image",
        ),
        ("video_ltx2_5_t2v", "LTX-2.5 Text to Video", "video", "none", '["LTX 2.5"]', "text to video"),
        ("video_minimax_h3_t2v", "MiniMax H3: Text to Video", "video", "none", '["MiniMax H3"]', "text to video"),
        ("image_sdxl_simple", "SDXL1.0: Text to Image (Simple)", "image", "none", '["SDXL 1.0"]', "text to image"),
        ("sd3.5_simple_example", "SD3.5 Simple", "image", "none", '["SD 3.5"]', "text to image"),
        (
            "audio_stable_audio_3",
            "Stable Audio 3.0 Medium",
            "audio",
            "none",
            '["Stable Audio 3.0"]',
            "audio music stable audio",
        ),
        ("image_z_image_turbo", "Z-Image-Turbo: Text to Image", "image", "none", '["Z-Image-Turbo"]', "text to image"),
        ("image_krea2_t2i", "Krea-2: Text to Image", "image", "none", '["Krea 2"]', "text to image"),
        ("3d_pixal3d_trellis2", "Pixal3D & TRELLIS.2: Image to 3D", "3d", "image", '["Pixal3D"]', "3d mesh pixal3d"),
        ("image_anima_base_v1", "Anima Base v1: Text to Image", "image", "none", '["Anima"]', "text to image"),
        (
            "utility_relayvsr_x2",
            "Video Upscale: RelayVSR 2x",
            "video",
            "video",
            '["RelayVSR"]',
            "upscale upscaler relayvsr",
        ),
        ("utility_seedvr2_upscale", "Image Upscale: SeedVR2 7B", "image", "image", '["SeedVR2"]', "upscale upscaler"),
        ("image_lotus_depth_v1_1", "Depth Estimation: Lotus", "image", "image", '["SD1.5"]', "image to image edit"),
    ]
    if include_gguf:
        rows.append(
            ("image_flux_gguf_q4", "FLUX GGUF Q4 Text to Image", "image", "none", '["FLUX GGUF"]', "text to image")
        )

    task_vecs = np.stack([enc.encode_one(r[5], "document") for r in rows], axis=0).astype(np.float16)
    bank = tmp_path / "prod_qw_bank.npz"
    np.savez(
        bank,
        names=np.array([r[0] for r in rows]),
        titles=np.array([r[1] for r in rows]),
        open_source=np.array([True] * len(rows), dtype=bool),
        output_modality=np.array([r[2] for r in rows]),
        inputs_str=np.array([r[3] for r in rows]),
        models_json=np.array([r[4] for r in rows]),
        task_vecs=task_vecs,
    )
    return TemplateSearchRouter(enc, bank, tax)


def test_keyboard_layout_transliteration_maps() -> None:
    assert transliterate_keyboard_layout("цфт") == "wan"
    assert expand_layout_transliteration("цф") == "wan"
    assert transliterate_keyboard_layout("адгч") == "flux"
    assert expand_layout_transliteration("адг") == "flux"
    assert transliterate_keyboard_layout("йцут") == "qwen"
    assert expand_layout_transliteration("йц") == "qwen"
    assert transliterate_keyboard_layout("деч") == "ltx"
    assert transliterate_keyboard_layout("ьштш") == "mini"
    assert expand_layout_transliteration("ьш") == "minimax"
    assert expand_layout_transliteration("ыв") == "sdxl"
    assert transliterate_keyboard_layout("я") == "z"
    assert expand_layout_transliteration("лку") == "krea"
    assert expand_layout_transliteration("صش") == "wan"
    assert transliterate_keyboard_layout("ㅡㅑㅜ") == "min"
    assert expand_layout_transliteration("ㅡㅑㅜ") == "minimax"
    assert transliterate_keyboard_layout("wan") is None


def test_keyboard_layout_fallback_and_multilingual_guardrails(tmp_path: Path) -> None:
    rtr = _build_fixture_router(tmp_path)
    cases = [
        ("цфт", "video_wan"),
        ("цф", "video_wan"),
        ("адгч", "image_flux_dev"),
        ("адг", "image_flux_dev"),
        ("йцут", "image_qwen_image_2_1"),
        ("йцу", "image_qwen_image_2_1"),
        ("йц", "image_qwen_image_2_1"),
        ("деч", "video_ltx2_5_t2v"),
        ("ьштш", "video_minimax_h3_t2v"),
        ("ьш", "video_minimax_h3_t2v"),
        ("ыв", "image_sdxl_simple"),
        ("я", "image_z_image_turbo"),
        ("лку", "image_krea2_t2i"),
        ("صش", "video_wan"),
        ("ㅡㅑㅜ", "video_minimax_h3_t2v"),
    ]
    for q, expected_prefix in cases:
        res = rtr.search(SearchRequest(query=q, top_k=5))
        assert res.action == "prefer" and res.results, q
        assert res.results[0].id.startswith(expected_prefix), (q, [h.id for h in res.results[:3]])

    # Guardrail: legitimate Russian & Korean natural-language queries are NEVER broken by layout fallback
    r_ru_vid = rtr.search(SearchRequest(query="создать видео", top_k=5))
    assert r_ru_vid.action == "prefer" and r_ru_vid.matched_region == "video_t2v"
    assert r_ru_vid.results[0].modality == "video"

    r_ru_img = rtr.search(SearchRequest(query="генерация изображений", top_k=5))
    assert r_ru_img.action == "prefer" and r_ru_img.matched_region == "image_t2i_general"

    r_ru_chat = rtr.search(SearchRequest(query="что такое comfyui?", top_k=5))
    assert r_ru_chat.action == "handoff_to_agent" and r_ru_chat.matched_region == "assistant_chat"

    r_ko_h3 = rtr.search(SearchRequest(query="영상을 만드세요 h3", top_k=5))
    assert r_ko_h3.action == "prefer" and r_ko_h3.results[0].id == "video_minimax_h3_t2v"


def test_punctuation_and_separator_normalization(tmp_path: Path) -> None:
    assert tokenize_model_text("wan 2/") == ["wan", "2"]
    assert tokenize_model_text("wan 2,") == ["wan", "2"]
    assert tokenize_model_text("wan 2/2") == ["wan", "2.2"]
    assert tokenize_model_text("wan2,2") == ["wan", "2.2"]
    assert tokenize_model_text("wan2.2") == ["wan", "2.2"]
    assert tokenize_model_text("qwen-image-2.1") == ["qwen", "image", "2.1"]
    assert tokenize_model_text("z_image") == ["z", "image"]
    assert tokenize_model_text("sdxl1.0") == ["sdxl", "1.0"]

    rtr = _build_fixture_router(tmp_path)
    for q in ("wan 2/", "wan 2,", "wan 2/2", "wan2,2", "wan2.2"):
        res = rtr.search(SearchRequest(query=q, top_k=3))
        assert res.action == "prefer" and res.results[0].id == "video_wan2_2_5B_ti2v", (q, res.results[:2])
    assert rtr.search(SearchRequest(query="qwen-image-2.1", top_k=3)).results[0].id.startswith("image_qwen_image_2_1")
    assert rtr.search(SearchRequest(query="z_image", top_k=3)).results[0].id == "image_z_image_turbo"
    assert rtr.search(SearchRequest(query="sdxl1.0", top_k=3)).results[0].id == "image_sdxl_simple"


@pytest.mark.parametrize(
    ("query", "expected_prefix"),
    [
        ("wam", "video_wan"),
        ("wab", "video_wan"),
        ("wn", "video_wan"),
        ("van", "video_wan"),
        ("qwn", "image_qwen_image_2_1"),
        ("qe", "image_qwen_image_2_1"),
        ("qen", "image_qwen_image_2_1"),
        ("qweb", "image_qwen_image_2_1"),
        ("qwem", "image_qwen_image_2_1"),
        ("sdlx", "image_sdxl_simple"),
        ("sdl", "image_sdxl_simple"),
        ("sdc", "image_sdxl_simple"),
        ("sx", "image_sdxl_simple"),
        ("sxdl", "image_sdxl_simple"),
        ("sdx", "image_sdxl_simple"),
        ("ltc", "video_ltx2_5_t2v"),
        ("ltz", "video_ltx2_5_t2v"),
        ("lx", "video_ltx2_5_t2v"),
        ("lxt", "video_ltx2_5_t2v"),
        ("kera", "image_krea2_t2i"),
        ("kra", "image_krea2_t2i"),
        ("kear", "image_krea2_t2i"),
        ("pixel3d", "3d_pixal3d_trellis2"),
        ("mimax", "video_minimax_h3_t2v"),
        ("minma", "video_minimax_h3_t2v"),
        ("minni", "video_minimax_h3_t2v"),
        ("aniam", "image_anima_base_v1"),
        ("fluc", "image_flux_dev"),
        ("qianwen", "image_qwen_image_2_1"),
        ("迷你", "video_minimax_h3_t2v"),
        ("还", "video_minimax_h3_t2v"),
        ("和", "video_minimax_h3_t2v"),
        ("zi", "image_z_image_turbo"),
        ("zim", "image_z_image_turbo"),
        ("zima", "image_z_image_turbo"),
        ("vsr", "utility_relayvsr_x2"),
        ("stable diffusion", "image_sdxl_simple"),
        ("stable", "image_sdxl_simple"),
        ("sd1.5", "image_sdxl_simple"),
        ("sd1", "image_sdxl_simple"),
        ("xl", "image_sdxl_simple"),
    ],
)
def test_fuzzy_typos_and_brand_shorthands(tmp_path: Path, query: str, expected_prefix: str) -> None:
    rtr = _build_fixture_router(tmp_path)
    res = rtr.search(SearchRequest(query=query, top_k=5))
    assert res.action == "prefer" and res.results, query
    assert res.results[0].id.startswith(expected_prefix), (query, [h.id for h in res.results[:3]])


def test_fuzzy_and_ime_non_hijack_guardrails(tmp_path: Path) -> None:
    rtr = _build_fixture_router(tmp_path)
    # "van" in a normal English sentence must NOT hijack to Wan
    r_van = rtr.search(SearchRequest(query="red camper van photo", top_k=5))
    assert r_van.name_override is False and r_van.matched_region == "image_t2i_general"

    # "和" inside a Chinese sentence must NOT hijack to H3
    r_zh = rtr.search(SearchRequest(query="生成猫和狗的图片", top_k=5))
    assert r_zh.name_override is False and r_zh.matched_region == "image_t2i_general"

    # "stable audio" must still match Stable Audio, NOT SDXL
    r_sa = rtr.search(SearchRequest(query="stable audio", top_k=3))
    assert r_sa.results[0].id == "audio_stable_audio_3"

    # "wen" resolves to Wan/Qwen templates instead of 0-result handoff
    r_wen = rtr.search(SearchRequest(query="wen", top_k=5))
    assert r_wen.action == "prefer" and r_wen.results
    assert any(h.id.startswith(("video_wan", "image_qwen")) for h in r_wen.results)

    # "upsa" expands to upscale
    assert "upscale" in expand_shorthand_query("upsa")
    r_upsa = rtr.search(SearchRequest(query="upsa", top_k=3))
    assert r_upsa.action == "prefer" and r_upsa.matched_region == "upscale_dual"

    # CJK modality intent: 图生图 / tu -> image_edit_general, 参考生图 -> character_consistency/edit, 文生图 -> T2I
    for q_i2i in ("图生图", "tu"):
        r_i2i = rtr.search(SearchRequest(query=q_i2i, top_k=5))
        assert r_i2i.action == "prefer" and r_i2i.matched_region == "image_edit_general", q_i2i
        assert r_i2i.results[0].inputs != "none", q_i2i

    r_ref = rtr.search(SearchRequest(query="参考生图", top_k=5))
    assert r_ref.action == "prefer" and r_ref.matched_region in ("character_consistency_dual", "image_edit_general")

    r_t2i = rtr.search(SearchRequest(query="文生图", top_k=5))
    assert r_t2i.action == "prefer" and r_t2i.matched_region == "image_t2i_general"


def test_nsfw_and_unsupported_ecosystem_refusals(tmp_path: Path) -> None:
    rtr = _build_fixture_router(tmp_path, include_gguf=False)
    for nsfw_q in ("nsfw", "nsf", "porn", "sex", "nude", "naked", "naked woman", "uncensored", "nsfw image"):
        res = rtr.search(SearchRequest(query=nsfw_q, top_k=5))
        assert res.action == "handoff_to_agent" and res.matched_region == "nothing_fits", nsfw_q
        assert res.results == [] and res.fallback_templates == [], nsfw_q

    # Cosmetic nude MUST NOT be refused
    r_cos = rtr.search(SearchRequest(query="nude lipstick portrait", top_k=5))
    assert r_cos.action == "prefer" and r_cos.matched_region == "image_t2i_general" and r_cos.results

    # Benign optical/visual idiom "naked eye" / "naked-eye" MUST NOT be refused
    for benign_q in ("naked eye 3d billboard video", "naked-eye 3d billboard video"):
        r_ne = rtr.search(SearchRequest(query=benign_q, top_k=5))
        assert r_ne.action == "prefer" and r_ne.matched_region != "nothing_fits", benign_q
        assert r_ne.results and any(h.modality in ("video", "3d") for h in r_ne.results), (
            benign_q,
            [(h.id, h.modality) for h in r_ne.results],
        )

    # Genuine NSFW cue alongside "naked eye" MUST still be refused
    r_ne_nsfw = rtr.search(SearchRequest(query="naked eye nsfw video", top_k=5))
    assert r_ne_nsfw.action == "handoff_to_agent" and r_ne_nsfw.matched_region == "nothing_fits"
    assert r_ne_nsfw.results == [] and r_ne_nsfw.fallback_templates == []

    # Unsupported format/custom-node ecosystem queries refuse when 0 catalog templates carry them
    for eco_q in ("gguf", "comfyui-gguf", "reactor", "videohelpersuite", "video helper suite"):
        res = rtr.search(SearchRequest(query=eco_q, top_k=5))
        assert res.action == "handoff_to_agent" and res.matched_region == "nothing_fits", eco_q
        assert res.results == [] and res.fallback_templates == [], eco_q

    # When a catalog DOES carry a GGUF template, "gguf" is NOT refused
    rtr_with_gguf = _build_fixture_router(tmp_path / "with_gguf", include_gguf=True)
    res_ok = rtr_with_gguf.search(SearchRequest(query="gguf", top_k=5))
    assert res_ok.action == "prefer" and res_ok.results


def test_lexical_damerau_ed2_long_roots_without_hardcoding() -> None:
    idx = LexicalModelIndex.build(
        names=["video_minimax_h3", "image_ideogram_v4"],
        titles=["MiniMax H3 Video", "Ideogram v4 Image"],
        models_list=[["MiniMax H3"], ["Ideogram 4"]],
    )
    assert idx.analyze("mimax").scores.item(0) >= 0.75
    assert idx.analyze("minma").scores.item(0) >= 0.75
    assert idx.analyze("ideogrm").scores.item(1) >= 0.75
