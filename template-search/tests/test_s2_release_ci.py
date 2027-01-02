from __future__ import annotations

import ast
import copy
import json
import re
import struct
import threading
import urllib.parse
import zipfile
from collections.abc import Callable, Generator, Mapping
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Literal, cast, override

import numpy as np
import numpy.typing as npt
import pytest

from builder.build_search_data import (
    FIXED_ZIP_DATETIME,
    UNIX_REGULAR_FILE_ATTR,
    SearchBuildError,
    build_search_data,
    main as build_cli_main,
    validate_c2_search_bundle_manifest,
    write_reproducible_catalog_json,
    write_reproducible_npz,
)
from builder.ccc_client import (
    HardwareMetadata,
    compute_embed_fingerprint,
    estimate_hardware_metadata,
    fetch_ccc_snapshot,
    format_inputs_sig,
    infer_input_files,
    infer_output_type,
    load_fixture_snapshot,
    load_taxonomy_config,
    scrub_model_terms_from_task_text,
)
from comfy_search_weights import stage_weights_bundle
from comfy_template_search import (
    FORMAT_ID as CTS_FORMAT_ID,
    MAGIC as CTS_MAGIC,
    SearchRequest,
    TemplateSearchRouter,
)
from eval.search_ci_gate import (
    DEFAULT_QUALITY_CASES,
    S2_DEMAND_CI_SUITE_PATH,
    SUPPORTED_EVAL_SUITE_SCHEMAS,
    GateCheckFailure,
    QualityCase,
    _load_custom_quality_cases,  # pyright: ignore[reportPrivateUsage]
    main as gate_cli_main,
    run_search_ci_gate,
)

TS_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[2]
Float32Array = npt.NDArray[np.float32]
FAKE_GIT_SHA = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678"


def _unit_vec(dims: Mapping[int, float]) -> Float32Array:
    vec = np.zeros(768, dtype=np.float32)
    for d_idx, weight in dims.items():
        vec[d_idx] = np.float32(weight)
    norm = float(np.linalg.norm(vec))
    return (vec / np.float32(norm)).astype(np.float32) if norm > 0.0 else vec


class _StubSP:
    def __init__(self, vocab: list[str]) -> None:
        self._vocab = vocab

    def get_piece_size(self) -> int:
        return len(self._vocab)

    def id_to_piece(self, idx: int) -> str:
        return self._vocab[idx]


class _SemanticGateStubEncoder:

    def __init__(self) -> None:
        self.sp = _StubSP([
            "▁a",
            "▁the",
            "▁of",
            "▁in",
            "▁sol",
            "▁topaz",
            "▁runway",
            "▁flux",
            "▁pika",
            "▁wan",
            "▁gemstone",
            "▁fashion",
            "▁photo",
            "▁video",
            "▁background",
        ])

    def encode_one(self, text: str, role: Literal["query", "document"] = "query") -> Float32Array:
        _ = role
        ql = text.lower()
        weights: dict[int, float] = {}
        if any(
            k in ql for k in ("remove background", "cut out", "transparent", "birefnet", "去掉背景", "抠图", "去背景")
        ):
            weights[0] = weights.get(0, 0.0) + 2.4
        if any(k in ql for k in ("sql", "database", "migration", "python", "schema", "rest api", "backend")):
            weights[1] = weights.get(1, 0.0) + 2.6
        if any(k in ql for k in ("video", "slow motion", "animate", "t2v", "cinematic", "runway")):
            weights[2] = weights.get(2, 0.0) + 1.5
        if any(k in ql for k in ("photo", "portrait", "gemstone", "paisaje", "landscape", "t2i", "picture")):
            weights[3] = weights.get(3, 0.0) + 1.5
        if "wan" in ql:
            weights[4] = weights.get(4, 0.0) + 0.8
        if not weights:
            weights[3] = 1.0
        return _unit_vec(weights)


def _pb_varint(val: int) -> bytes:
    out = bytearray()
    while True:
        b = val & 0x7F
        val >>= 7
        if val:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def _pb_bytes(fnum: int, payload: bytes) -> bytes:
    return _pb_varint((fnum << 3) | 2) + _pb_varint(len(payload)) + payload


def _pb_int(fnum: int, val: int) -> bytes:
    return _pb_varint((fnum << 3) | 0) + _pb_varint(val)


def _write_mini_bpe_tokenizer(path: Path) -> Path:
    def _piece(txt: str, score: float, ptype: int = 1) -> bytes:
        return _pb_bytes(
            1,
            _pb_bytes(1, txt.encode("utf-8")) + _pb_varint((2 << 3) | 5) + struct.pack("<f", score) + _pb_int(3, ptype),
        )

    pieces = [
        _piece("<pad>", 0.0, 3),
        _piece("<eos>", 0.0, 3),
        _piece("<bos>", 0.0, 3),
        _piece("<unk>", 0.0, 2),
    ]
    tokens = (
        "▁",
        "a",
        "e",
        "i",
        "o",
        "u",
        "t",
        "s",
        "r",
        "n",
        "l",
        "c",
        "p",
        "m",
        "d",
        "g",
        "h",
        "k",
        "v",
        "w",
        "f",
        "b",
        "2",
        "4",
        "1",
        ".",
        ":",
        "|",
        "▁task",
        "▁query",
        "▁photo",
        "▁video",
        "▁remove",
        "▁background",
        "▁wan",
        "▁sql",
    )
    for idx, tok in enumerate(tokens):
        pieces.append(_piece(tok, -float(idx + 1)))
    trainer = _pb_bytes(
        2,
        _pb_int(3, 2) + _pb_int(35, 0) + _pb_int(40, 3) + _pb_int(41, 2) + _pb_int(42, 1) + _pb_int(43, 0),
    )
    normalizer = _pb_bytes(3, _pb_bytes(1, b"identity") + _pb_int(3, 1) + _pb_int(4, 0) + _pb_int(5, 1))
    path.write_bytes(b"".join(pieces) + trainer + normalizer)
    return path


def _write_mini_ste_weights(path: Path, *, vocab_size: int = 64) -> Path:
    rng = np.random.default_rng(29)
    cfg = {
        "hidden_size": 768,
        "num_hidden_layers": 1,
        "num_attention_heads": 3,
        "num_key_value_heads": 1,
        "head_dim": 256,
        "intermediate_size": 256,
        "rms_norm_eps": 1e-6,
        "query_pre_attn_scalar": 256.0,
        "layer_types": ["full_attention"],
        "rope_parameters": {"full_attention": {"rope_theta": 10000.0}},
    }
    n_hot = vocab_size // 2
    n_cold = vocab_size - n_hot
    tensors: list[tuple[str, str, np.ndarray]] = [
        ("embed.hot_ids", "U32", np.arange(0, vocab_size, 2, dtype=np.uint32)),
        ("embed.hot_qs", "U8", rng.integers(0, 256, size=(n_hot, 24, 16), dtype=np.uint8)),
        ("embed.hot_d", "F16", rng.uniform(0.01, 0.05, size=(n_hot, 24)).astype(np.float16)),
        ("embed.cold_vq10", "U8", rng.integers(0, 256, size=(n_cold, 120), dtype=np.uint8)),
        ("embed.cold_scale", "F16", rng.uniform(0.01, 0.05, size=(n_cold,)).astype(np.float16)),
        ("embed.codebook", "F16", (rng.standard_normal((1024, 8)) * 0.1).astype(np.float16)),
        ("embed.signs", "U8", rng.integers(0, 256, size=(96,), dtype=np.uint8)),
    ]
    for name, rows, cols in (
        ("layers.0.self_attn.q_proj.weight", 768, 768),
        ("layers.0.self_attn.k_proj.weight", 256, 768),
        ("layers.0.self_attn.v_proj.weight", 256, 768),
        ("layers.0.self_attn.o_proj.weight", 768, 768),
        ("layers.0.mlp.gate_proj.weight", 256, 768),
        ("layers.0.mlp.up_proj.weight", 256, 768),
        ("layers.0.mlp.down_proj.weight", 768, 256),
        ("dense_2.weight", 256, 768),
        ("dense_3.weight", 768, 256),
    ):
        tensors.append((f"{name}.q2", "U8", rng.integers(0, 256, size=(rows, cols // 4), dtype=np.uint8)))
        tensors.append((f"{name}.s", "F16", rng.uniform(0.01, 0.05, size=(rows, cols // 128)).astype(np.float16)))
    for norm_name, dim in (
        ("layers.0.input_layernorm.weight", 768),
        ("layers.0.post_attention_layernorm.weight", 768),
        ("layers.0.pre_feedforward_layernorm.weight", 768),
        ("layers.0.post_feedforward_layernorm.weight", 768),
        ("layers.0.self_attn.q_norm.weight", 256),
        ("layers.0.self_attn.k_norm.weight", 256),
        ("norm.weight", 768),
    ):
        tensors.append((norm_name, "F16", (rng.standard_normal(dim) * 0.05).astype(np.float16)))

    spec: dict[str, dict[str, object]] = {}
    payload = bytearray()
    for t_name, dt, arr in tensors:
        raw = np.ascontiguousarray(arr).tobytes()
        b0 = len(payload)
        payload.extend(raw)
        spec[t_name] = {"dtype": dt, "shape": list(arr.shape), "offsets": [b0, len(payload)]}
    hdr = json.dumps({
        "format": CTS_FORMAT_ID,
        "config": cfg,
        "embed": {"vocab_size": vocab_size},
        "tensors": spec,
    }).encode("utf-8")
    hdr += b" " * ((-len(hdr)) % 8)
    path.write_bytes(CTS_MAGIC + len(hdr).to_bytes(8, "little") + hdr + bytes(payload))
    return path


def _stage_synthetic_weights(tmp_path: Path) -> Path:
    raw_dir = tmp_path / "raw_enc"
    raw_dir.mkdir(parents=True, exist_ok=True)
    w_src = _write_mini_ste_weights(raw_dir / "weights.bin")
    t_src = _write_mini_bpe_tokenizer(raw_dir / "tokenizer.model")
    staged = tmp_path / "staged_weights"
    stage_weights_bundle(weights_src=w_src, tokenizer_src=t_src, out_dir=staged)
    return staged


def _write_sample_taxonomy(path: Path) -> Path:
    path.write_text(
        """
schema_version = "router-intent/1"

[ranking]
tie_band = 0.06
name_override_cos = 0.72
name_override_lex = 0.70
recency_weight = 0.055
region_tau = 0.12
region_min_score = 0.42
handoff_min_margin = 0.035

[catalog]
hide = ["basic_switch_node", "legacy_broken_template"]
name_only = ["niche_lora_template"]

[catalog.supported_versions]
video_wan2_2_14B_t2v = ["2.2"]

[catalog.aliases]
utility_birefnet_remove_background = ["rmbg", "background cutout"]

[[region]]
id = "image_remove_bg"
inputs = ["image"]
output_modalities = ["image"]
action = "prefer"
boost = 0.08
describe = [
  "Remove background from an image, cut out the subject with transparent alpha",
  "一键抠图去背景 去掉背景",
]
anti = ["write sql database migration python script"]
prefer_local = ["utility_birefnet_remove_background"]

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
boost = 0.08
describe = ["Generate a portrait photo, macro gemstone photo, or landscape picture from text"]
anti = ["remove background", "write sql database migration"]
prefer_local = ["image_qwen_t2i"]

[[region]]
id = "video_t2v"
inputs = ["none"]
output_modalities = ["video"]
action = "prefer"
boost = 0.08
describe = ["Generate a slow motion cinematic video clip from text"]
anti = ["still portrait photo", "write sql database migration"]
prefer_local = ["video_minimax_t2v"]

[[region]]
id = "other_output"
inputs = ["any"]
action = "handoff_to_agent"
describe = ["Write a SQL database migration, Python backend script, or REST API schema"]
anti = ["generate photo or video or remove background"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    return path


def _sample_catalog_payloads() -> dict[str, object]:
    wf_sha_rmbg = "11" * 32
    wf_sha_qwen = "22" * 32
    wf_sha_wan = "33" * 32
    wf_sha_vid = "44" * 32
    wf_sha_niche = "55" * 32
    return {
        "authority": {
            "revision_id": 14,
            "token": "deadbeefcafe1234" + ("00" * 24),
        },
        "templates": {
            "local_templates": {
                "snapshot_id": "deadbeefcafe1234",
                "categories": [
                    {
                        "title": "Image",
                        "templates": [
                            {
                                "uid": "11111111-1111-4111-8111-111111111111",
                                "name": "utility_birefnet_remove_background",
                                "title": "BiRefNet Background Removal",
                                "description": "Cut out subject onto transparent background.",
                                "mediaType": "image",
                                "outputType": "image",
                                "inputModalities": ["image"],
                                "openSource": True,
                                "requiresHfAuth": False,
                                "searchVisibility": "generic",
                                "taskCategory": "image_remove_bg",
                                "models": ["BiRefNet"],
                                "date": "2026-06-01",
                                "workflowSha256": wf_sha_rmbg,
                            },
                            {
                                "uid": "22222222-2222-4222-8222-222222222222",
                                "name": "image_qwen_t2i",
                                "title": "Qwen Image Text to Image",
                                "description": "Photorealistic portrait and landscape photo generation.",
                                "mediaType": "image",
                                "outputType": "image",
                                "inputModalities": ["text"],
                                "openSource": True,
                                "requiresHfAuth": True,
                                "searchVisibility": "generic",
                                "taskCategory": "image_t2i_general",
                                "models": ["Qwen-Image"],
                                "hardware": {"resident_gb": 16, "vram_bound": False, "provenance": "measured"},
                                "date": "2026-08-15",
                                "workflowSha256": wf_sha_qwen,
                            },
                            {
                                "uid": "33333333-3333-4333-8333-333333333333",
                                "name": "video_wan2_2_14B_t2v",
                                "title": "Wan 2.2 14B Text to Video",
                                "description": "Generate video clips with Wan 2.2 14B.",
                                "mediaType": "video",
                                "outputType": "video",
                                "inputModalities": ["text"],
                                "openSource": True,
                                "requiresHfAuth": False,
                                "searchVisibility": "generic",
                                "taskCategory": "video_t2v",
                                "models": ["Wan 2.2 14B"],
                                "hardware": {"resident_gb": 36, "vram_bound": False, "provenance": "estimated"},
                                "date": "2026-05-10",
                                "workflowSha256": wf_sha_wan,
                            },
                            {
                                "uid": "55555555-5555-4555-8555-555555555555",
                                "name": "niche_lora_template",
                                "title": "Niche LoRA Demo",
                                "description": "Specialized LoRA.",
                                "mediaType": "image",
                                "outputType": "image",
                                "openSource": True,
                                "workflowSha256": wf_sha_niche,
                            },
                            {
                                "uid": "66666666-6666-4666-8666-666666666666",
                                "name": "basic_switch_node",
                                "title": "Basic Switch Dev Toy",
                                "description": "Hidden by taxonomy.toml [catalog].hide.",
                                "mediaType": "image",
                                "openSource": True,
                            },
                        ],
                    }
                ],
            },
            "cloud_templates": {
                "snapshot_id": "deadbeefcafe1234",
                "categories": [
                    {
                        "title": "Video",
                        "templates": [
                            {
                                "uid": "44444444-4444-4444-8444-444444444444",
                                "name": "video_minimax_t2v",
                                "title": "MiniMax Cinematic Video",
                                "description": "Slow motion cinematic video clip generation from text.",
                                "mediaType": "video",
                                "outputType": "video",
                                "inputModalities": ["text"],
                                "openSource": False,
                                "requiresHfAuth": False,
                                "searchVisibility": "generic",
                                "taskCategory": "video_t2v",
                                "models": ["MiniMax"],
                                "date": "2026-09-01",
                                "workflowSha256": wf_sha_vid,
                            }
                        ],
                    }
                ],
            },
        },
        "templates_zh": {
            "local_templates": {
                "snapshot_id": "deadbeefcafe1234",
                "categories": [
                    {
                        "title": "图像",
                        "templates": [
                            {
                                "uid": "11111111-1111-4111-8111-111111111111",
                                "name": "utility_birefnet_remove_background",
                                "title": "BiRefNet 一键抠图去掉背景",
                                "description": "自动识别主体并去除背景生成透明图层。",
                            }
                        ],
                    }
                ],
            }
        },
        "workflow_items": [
            {
                "uid": "11111111-1111-4111-8111-111111111111",
                "enabled": True,
                "deleted": False,
                "data": {
                    "template_name": "utility_birefnet_remove_background",
                    "available_surfaces": ["local_templates", "cloud_templates", "hub"],
                    "sample_searches": ["抠图", "remove background"],
                    "aliases": ["birefnet cutout"],
                    "hardware": {"resident_gb": 8, "vram_bound": False, "provenance": "measured"},
                    "output_type": "image",
                    "input_modalities": ["image"],
                },
            },
            {
                "uid": "77777777-7777-4777-8777-777777777777",
                "enabled": True,
                "deleted": False,
                "data": {
                    "template_name": "secret_internal_hidden_wf",
                    "title": "CCC Hidden Workflow",
                    "available_surfaces": ["local_templates", "hub"],
                    "search_visibility": "hidden",
                },
            },
            {
                "uid": "88888888-8888-4888-8888-888888888888",
                "enabled": True,
                "deleted": False,
                "data": {
                    "template_name": "web_hub_only_supir",
                    "title": "Web Hub Only Workflow",
                    "available_surfaces": ["hub"],
                    "search_visibility": "generic",
                },
            },
            {
                "uid": "99999999-9999-4999-8999-999999999999",
                "enabled": False,
                "deleted": True,
                "data": {
                    "template_name": "deleted_legacy_wf",
                    "available_surfaces": ["local_templates"],
                },
            },
        ],
        "app_items": [
            {
                "uid": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                "enabled": True,
                "deleted": False,
                "data": {
                    "slug": "/hub/apps/remove-background",
                    "title": "Remove Background App",
                    "description": "One-click transparent background removal Desktop Starter App.",
                    "template_kind": "app",
                    "available_surfaces": ["desktop_starters"],
                    "open_source": True,
                    "requires_hf_auth": False,
                    "output_type": "image",
                    "input_modalities": ["image"],
                    "task_category": "image_remove_bg",
                    "aliases": ["transparent png app"],
                    "sample_searches": ["去掉背景", "cut out subject"],
                    "hardware": {"resident_gb": 8, "vram_bound": False, "provenance": "measured"},
                },
            },
            {
                "uid": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                "enabled": True,
                "deleted": False,
                "data": {
                    "slug": "/hub/apps/web-only-app",
                    "title": "Web Hub Only App",
                    "available_surfaces": ["hub"],
                    "open_source": False,
                },
            },
        ],
        "apps": [
            {
                "id": "remove-background",
                "uid": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                "title": "Remove Background App",
                "blurb": "One-click transparent background removal Desktop Starter App.",
                "open_source": True,
                "output_type": "image",
                "input_modalities": ["image"],
                "hardware": {"resident_gb": 8, "vram_bound": False, "provenance": "measured"},
            }
        ],
    }


def _route_mock_ccc_get(
    path: str,
    qs: Mapping[str, list[str]],
    fixture_doc: Mapping[str, object],
) -> tuple[int, object, Mapping[str, str] | None]:
    wf_items = cast(list[Mapping[str, object]], fixture_doc["workflow_items"])
    app_items = cast(list[Mapping[str, object]], fixture_doc["app_items"])
    tmpls_en = cast(Mapping[str, object], fixture_doc["templates"])
    tmpls_zh = cast(Mapping[str, object], fixture_doc.get("templates_zh", {}))

    if path == "/api/v1/catalog/public-authority":
        return 200, fixture_doc["authority"], None
    if path == "/api/v1/catalog/templates":
        surf = qs.get("surface", ["local_templates"])[0]
        loc = qs.get("locale", ["en"])[0]
        src = tmpls_zh if (loc == "zh" and surf in tmpls_zh) else tmpls_en
        body = src.get(surf, {"snapshot_id": "deadbeefcafe1234", "categories": []})
        return 200, body, {"X-Catalog-Snapshot": "deadbeefcafe1234"}
    if path == "/api/v1/catalog/items":
        kind = qs.get("type", ["workflow"])[0]
        cur = qs.get("cursor", [""])[0]
        if kind == "workflow":
            page = (
                {"items": wf_items[:2], "has_more": True, "next_cursor": "page2"}
                if not cur
                else {"items": wf_items[2:], "has_more": False, "next_cursor": None}
            )
            return 200, page, None
        if kind == "app":
            return 200, {"items": app_items, "has_more": False, "next_cursor": None}, None
    if path == "/apps/apps.json":
        return 200, fixture_doc["apps"], None
    return 404, {"error": "not_found"}, None


@contextmanager
def _serve_mock_ccc(fixture_doc: Mapping[str, object]) -> Generator[str, None, None]:
    class _Handler(BaseHTTPRequestHandler):
        @override
        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            _ = (format, args)

        def do_GET(self) -> None:  # noqa: N802
            parsed = urllib.parse.urlsplit(self.path)
            qs = urllib.parse.parse_qs(parsed.query)
            code, body, extra_headers = _route_mock_ccc_get(parsed.path, qs, fixture_doc)
            raw = json.dumps(body).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            if extra_headers:
                for hk, hv in extra_headers.items():
                    self.send_header(hk, hv)
            self.end_headers()
            self.wfile.write(raw)

    srv = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    port = srv.server_address[1]
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    try:
        yield f"http://127.0.0.1:{port}"
    finally:
        srv.shutdown()
        srv.server_close()
        th.join(timeout=5)


def test_ccc_live_http_fetcher_pagination_zh_apps_overlay_and_card_mapping(tmp_path: Path) -> None:
    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    taxonomy = load_taxonomy_config(tax_path)
    payloads = _sample_catalog_payloads()

    overlay_path = tmp_path / "overlay.json"
    overlay_path.write_text(
        json.dumps({
            "cards": {
                "video_wan2_2_14B_t2v": {
                    "aliases": ["wan2.2 14b", "wan video"],
                    "sample_searches": ["wan 2.2 14b"],
                }
            }
        }),
        encoding="utf-8",
    )

    with _serve_mock_ccc(payloads) as base_url:
        live_snap = fetch_ccc_snapshot(base_url, taxonomy, locales=("en", "zh"), overlay_path=overlay_path)

    fixture_path = tmp_path / "fixture.json"
    fixture_path.write_text(json.dumps(payloads), encoding="utf-8")
    fix_snap = load_fixture_snapshot(fixture_path, taxonomy, overlay_path=overlay_path)

    assert live_snap.snapshot_id == fix_snap.snapshot_id
    assert len(live_snap.snapshot_id) == 16
    assert [c.raw_name for c in live_snap.cards] == [c.raw_name for c in fix_snap.cards]

    card_by_name = {c.raw_name: c for c in live_snap.cards}
    assert sorted(card_by_name) == [
        "app:remove-background",
        "image_qwen_t2i",
        "niche_lora_template",
        "utility_birefnet_remove_background",
        "video_minimax_t2v",
        "video_wan2_2_14B_t2v",
    ]
    assert "basic_switch_node" not in card_by_name
    assert "secret_internal_hidden_wf" not in card_by_name
    assert "web_hub_only_supir" not in card_by_name
    assert "deleted_legacy_wf" not in card_by_name
    assert "app:web-only-app" not in card_by_name

    assert "basic_switch_node" in live_snap.hidden_names
    assert "secret_internal_hidden_wf" in live_snap.hidden_names
    assert "web_hub_only_supir" in live_snap.hub_only_names
    assert "app:web-only-app" in live_snap.hub_only_names
    assert "99999999-9999-4999-8999-999999999999" not in live_snap.active_uids

    rmbg = card_by_name["utility_birefnet_remove_background"]
    assert rmbg.resource_uid == "11111111-1111-4111-8111-111111111111"
    assert rmbg.template_name == "utility_birefnet_remove_background"
    assert rmbg.template_kind == "workflow"
    assert rmbg.search_visibility == "normal"
    assert rmbg.task_category == "image_remove_bg"
    assert "rmbg" in rmbg.aliases and "birefnet cutout" in rmbg.aliases
    assert rmbg.sample_searches == ("抠图", "remove background")
    assert rmbg.hardware.to_dict() == {"resident_gb": 8.0, "vram_bound": False, "provenance": "measured"}
    assert rmbg.input_modalities == ("image",) and rmbg.inputs_str == "image"
    assert rmbg.workflow_sha256 == "11" * 32
    assert len(rmbg.content_hash) == 16
    assert "一键抠图去掉背景" in rmbg.task_text

    niche = card_by_name["niche_lora_template"]
    assert niche.search_visibility == "name_only"

    wan = card_by_name["video_wan2_2_14B_t2v"]
    assert "2.2" in wan.supported_versions
    assert "wan2.2 14b" in wan.aliases
    assert "wan 2.2 14b" in wan.sample_searches

    app_card = card_by_name["app:remove-background"]
    assert app_card.is_app is True
    assert app_card.template_kind == "app"
    assert app_card.template_name == ""
    assert app_card.open_source is True
    assert app_card.output_type == "image"
    assert app_card.hardware.to_dict() == {"resident_gb": 8.0, "vram_bound": False, "provenance": "measured"}


def test_dual_build_bit_reproducibility_real_packed_ste_encoder_and_zip_headers(tmp_path: Path) -> None:
    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    fixture_path = tmp_path / "fixture.json"
    fixture_path.write_text(json.dumps(_sample_catalog_payloads()), encoding="utf-8")
    weights_dir = _stage_synthetic_weights(tmp_path)

    out_1 = tmp_path / "build_run_1"
    out_2 = tmp_path / "build_run_2"
    cdn_stage = tmp_path / "cdn_stage"

    res_1 = build_search_data(
        out_dir=out_1,
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        weights_dir=weights_dir,
        builder_git_sha=FAKE_GIT_SHA,
        stage_cdn_dir=cdn_stage,
    )
    res_2 = build_search_data(
        out_dir=out_2,
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        weights_dir=weights_dir,
        builder_git_sha=FAKE_GIT_SHA,
    )

    assert res_1.catalog_sha256 == res_2.catalog_sha256
    assert res_1.catalog_path.read_bytes() == res_2.catalog_path.read_bytes()
    assert res_1.vecs_sha256 == res_2.vecs_sha256
    assert res_1.vecs_path.read_bytes() == res_2.vecs_path.read_bytes()
    assert res_1.c2_bundle_path.read_bytes() == res_2.c2_bundle_path.read_bytes()
    assert res_1.release_manifest_path.read_bytes() == res_2.release_manifest_path.read_bytes()

    cat_doc = cast(dict[str, object], json.loads(res_1.catalog_path.read_text(encoding="utf-8")))
    assert cat_doc["schema_version"] == 1
    assert cat_doc["ccc_snapshot_id"] == "deadbeefcafe1234"
    cat_rows = cast(list[dict[str, object]], cat_doc["rows"])
    assert len(cat_rows) == 6
    assert [r["vec_idx"] for r in cat_rows] == list(range(6))
    assert all(isinstance(r["task_text"], str) and isinstance(r["name_text"], str) for r in cat_rows)

    with zipfile.ZipFile(res_1.vecs_path, "r") as zf:
        infos = zf.infolist()
        names = [i.filename for i in infos]
        assert names == sorted(names)
        assert "generated_utc.npy" not in names
        for forbidden_meta in (
            "names.npy",
            "titles.npy",
            "models_json.npy",
            "aliases_json.npy",
            "sample_searches_json.npy",
        ):
            assert forbidden_meta not in names
        for info in infos:
            assert info.date_time == FIXED_ZIP_DATETIME
            assert info.create_system == 3
            assert info.external_attr == UNIX_REGULAR_FILE_ATTR

    out_epoch = tmp_path / "build_epoch"
    res_epoch = build_search_data(
        out_dir=out_epoch,
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        weights_dir=weights_dir,
        builder_git_sha=FAKE_GIT_SHA,
        source_date_epoch=1767323045,
    )
    with zipfile.ZipFile(res_epoch.vecs_path, "r") as zf_ep:
        for info in zf_ep.infolist():
            assert info.date_time == (2026, 1, 2, 3, 4, 4)

    epoch_gate = run_search_ci_gate(
        build_dir=out_epoch,
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        weights_dir=weights_dir,
        encoder=_SemanticGateStubEncoder(),
        source_date_epoch=1767323045,
        quality_cases=(
            QualityCase(
                name="epoch_wan_check",
                query="wan 2.2 14b",
                expected_action="prefer",
                expected_name_override=True,
                top1_substring="wan",
            ),
        ),
    )
    assert epoch_gate.ok is True

    w_sha = str(res_1.release_manifest["weights_sha256"])
    t_sha = str(res_1.release_manifest["tokenizer_sha256"])
    terms_sha = str(res_1.release_manifest["terms_sha256"])
    notice_sha = str(res_1.release_manifest["notice_sha256"])
    v_fname = str(res_1.release_manifest["versioned_vecs_filename"])
    assert (cdn_stage / w_sha / "weights.bin").is_file()
    assert (cdn_stage / t_sha / "tokenizer.model").is_file()
    assert (cdn_stage / terms_sha / "GEMMA_TERMS_OF_USE.txt").is_file()
    assert (cdn_stage / notice_sha / "NOTICE").is_file()
    assert not (cdn_stage / w_sha / "tokenizer.model").exists()
    assert not (cdn_stage / w_sha / "NOTICE").exists()
    assert (cdn_stage / res_1.catalog_sha256 / "catalog.json").is_file()
    assert (cdn_stage / res_1.vecs_sha256 / "vecs.npz").is_file()
    assert (cdn_stage / res_1.vecs_sha256 / v_fname).is_file()
    assert (cdn_stage / res_1.taxonomy_sha256 / "taxonomy.toml").is_file()


def test_dsa14_provenance_manifest_and_lean_c2_bundle_schema_parity(tmp_path: Path) -> None:
    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    fixture_path = tmp_path / "fixture.json"
    fixture_path.write_text(json.dumps(_sample_catalog_payloads()), encoding="utf-8")
    weights_dir = _stage_synthetic_weights(tmp_path)

    res = build_search_data(
        out_dir=tmp_path / "out",
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        weights_dir=weights_dir,
        encoder=_SemanticGateStubEncoder(),
        builder_git_sha=FAKE_GIT_SHA,
        cdn_base_url="https://catalog-assets.comfy.org/search",
        mirror_base_url="https://catalog-assets-cn.comfy.org/search",
    )

    rel = res.release_manifest
    for dsa14_key in (
        "builder_git_sha",
        "model_version",
        "weights_sha256",
        "tokenizer_sha256",
        "taxonomy_sha256",
        "ccc_snapshot_id",
        "card_count",
        "catalog_sha256",
        "catalog_bytes",
        "vecs_sha256",
        "vecs_bytes",
    ):
        assert rel.get(dsa14_key) is not None, dsa14_key
    assert rel["builder_git_sha"] == FAKE_GIT_SHA
    assert rel["card_count"] == 6
    assert rel["workflow_count"] == 5 and rel["app_count"] == 1

    c2 = res.c2_bundle
    assert set(c2.keys()) == {"snapshot_id", "model_version", "files"}
    assert c2["snapshot_id"] == "deadbeefcafe1234"
    assert c2["model_version"] == "v1"
    files = cast(list[dict[str, object]], c2["files"])
    assert [f["path"] for f in files] == [
        "weights.bin",
        "tokenizer.model",
        "catalog.json",
        "vecs.npz",
        "taxonomy.toml",
        "GEMMA_TERMS_OF_USE.txt",
        "NOTICE",
    ]
    for f_entry in files:
        assert set(f_entry.keys()) == {"path", "url", "mirror_url", "sha256", "bytes"}

    c2_no_tax = copy.deepcopy(c2)
    c2_no_tax["files"] = [f for f in cast(list[dict[str, object]], c2_no_tax["files"]) if f["path"] != "taxonomy.toml"]
    validate_c2_search_bundle_manifest(c2_no_tax)

    bad_extra_key = copy.deepcopy(c2)
    bad_extra_key["generated_utc"] = "2026-12-13T00:00:00Z"
    with pytest.raises(SearchBuildError, match="top-level keys"):
        validate_c2_search_bundle_manifest(bad_extra_key)

    mutations: tuple[tuple[Callable[[dict[str, object]], None], str], ...] = (
        (
            lambda d: cast(list[dict[str, object]], d["files"])[0].update({
                "mirror_url": f"https://storage.googleapis.com/comfy/{rel['weights_sha256']}/weights.bin"
            }),
            "disallowed",
        ),
        (
            lambda d: cast(list[dict[str, object]], d["files"])[0].update({
                "url": f"http://catalog-assets.comfy.org/search/{rel['weights_sha256']}/weights.bin"
            }),
            "https://",
        ),
        (
            lambda d: cast(list[dict[str, object]], d["files"])[0].update({
                "mirror_url": str(cast(list[dict[str, object]], d["files"])[0]["url"])
            }),
            "distinct",
        ),
        (
            lambda d: cast(list[dict[str, object]], d["files"])[0].update({
                "url": f"https://catalog-assets.comfy.org/latest/{rel['weights_sha256']}/weights.bin",
                "mirror_url": f"https://catalog-assets-cn.comfy.org/latest/{rel['weights_sha256']}/weights.bin",
            }),
            "mutable",
        ),
        (
            lambda d: cast(list[dict[str, object]], d["files"])[3].update({
                "url": "https://catalog-assets.comfy.org/search/0011223344556677/vecs.npz",
                "mirror_url": "https://catalog-assets-cn.comfy.org/search/0011223344556677/vecs.npz",
            }),
            "prefix of sha256",
        ),
        (
            lambda d: cast(list[dict[str, object]], d["files"])[0].update({
                "url": f"https://100.64.0.42/search/{rel['weights_sha256']}/weights.bin"
            }),
            "disallowed",
        ),
        (
            lambda d: cast(list[dict[str, object]], d["files"])[0].update({"path": "../weights.bin"}),
            "invalid",
        ),
    )
    for bad_url_mutator, err_pat in mutations:
        mutated = copy.deepcopy(c2)
        bad_url_mutator(mutated)
        with pytest.raises(SearchBuildError, match=err_pat):
            validate_c2_search_bundle_manifest(mutated)


def test_track_b_privacy_k_anonymity_and_raw_query_rejection(tmp_path: Path) -> None:
    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    fixture_path = tmp_path / "fixture.json"
    fixture_path.write_text(json.dumps(_sample_catalog_payloads()), encoding="utf-8")
    weights_dir = _stage_synthetic_weights(tmp_path)
    enc = _SemanticGateStubEncoder()

    valid_ranking = tmp_path / "ranking_valid.json"
    valid_ranking.write_text(
        json.dumps({
            "sync_id": "sync-2026-12-13-001",
            "rows": [
                {
                    "workflow_name": "utility_birefnet_remove_background",
                    "unique_users": 50,
                    "local_score": 0.91,
                    "cloud_score": 0.84,
                    "interleaved_score": 0.89,
                    "reliability_demoted": False,
                },
                {
                    "app_slug": "remove-background",
                    "unique_users": 128,
                    "local_score": 0.94,
                    "cloud_score": 0.90,
                    "interleaved_score": 0.93,
                    "reliability_demoted": True,
                },
            ],
        }),
        encoding="utf-8",
    )

    out_ok = tmp_path / "out_ranking_ok"
    res = build_search_data(
        out_dir=out_ok,
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        ranking_export_path=valid_ranking,
        weights_dir=weights_dir,
        encoder=enc,
        builder_git_sha=FAKE_GIT_SHA,
    )
    assert res.release_manifest["ranking_sync_id"] == "sync-2026-12-13-001"
    assert isinstance(res.release_manifest["ranking_export_sha256"], str)

    report = run_search_ci_gate(
        build_dir=out_ok,
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        ranking_export_path=valid_ranking,
        weights_dir=weights_dir,
        encoder=enc,
    )
    assert report.ok is True

    under_50 = tmp_path / "ranking_49.json"
    under_50.write_text(
        json.dumps({
            "sync_id": "sync-bad-k",
            "rows": [{"workflow_name": "image_qwen_t2i", "unique_users": 49, "local_score": 0.8}],
        }),
        encoding="utf-8",
    )
    with pytest.raises(SearchBuildError, match="k-anonymity"):
        build_search_data(
            out_dir=tmp_path / "out_bad_k",
            taxonomy_path=tax_path,
            fixture_path=fixture_path,
            ranking_export_path=under_50,
            weights_dir=weights_dir,
            encoder=enc,
            builder_git_sha=FAKE_GIT_SHA,
        )
    with pytest.raises(GateCheckFailure, match="k-anonymity"):
        run_search_ci_gate(
            build_dir=out_ok,
            taxonomy_path=tax_path,
            fixture_path=fixture_path,
            ranking_export_path=under_50,
            weights_dir=weights_dir,
            encoder=enc,
        )

    for leak_field, leak_val in (
        ("raw_queries", ["portrait of a cat"]),
        ("query_text", "remove background"),
        ("user_ids", ["usr_123"]),
    ):
        leaked = tmp_path / f"ranking_leak_{leak_field}.json"
        leaked.write_text(
            json.dumps({
                "sync_id": "sync-leak",
                "rows": [
                    {
                        "workflow_name": "image_qwen_t2i",
                        "unique_users": 75,
                        leak_field: leak_val,
                    }
                ],
            }),
            encoding="utf-8",
        )
        with pytest.raises(SearchBuildError, match="privacy violation"):
            build_search_data(
                out_dir=tmp_path / f"out_{leak_field}",
                taxonomy_path=tax_path,
                fixture_path=fixture_path,
                ranking_export_path=leaked,
                weights_dir=weights_dir,
                encoder=enc,
                builder_git_sha=FAKE_GIT_SHA,
            )

    with pytest.raises(SearchBuildError, match="generated_utc"):
        write_reproducible_npz(tmp_path / "bad_ts.npz", {"generated_utc": np.array(["2026-12-13"])})
    with pytest.raises(SearchBuildError, match="generated_utc"):
        write_reproducible_catalog_json(tmp_path / "bad_cat.json", {"generated_utc": "2026-12-13", "rows": []})


def test_ci_gate_rejects_hidden_hub_only_orphan_and_unapproved_npz_columns(tmp_path: Path) -> None:
    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    fixture_path = tmp_path / "fixture.json"
    fixture_path.write_text(json.dumps(_sample_catalog_payloads()), encoding="utf-8")
    weights_dir = _stage_synthetic_weights(tmp_path)
    enc = _SemanticGateStubEncoder()

    base_dir = tmp_path / "clean_build"
    build_search_data(
        out_dir=base_dir,
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        weights_dir=weights_dir,
        encoder=enc,
        builder_git_sha=FAKE_GIT_SHA,
    )

    orig_cat = cast(dict[str, object], json.loads((base_dir / "catalog.json").read_text(encoding="utf-8")))
    orig_arrays: dict[str, np.ndarray] = {}
    with zipfile.ZipFile(base_dir / "vecs.npz", "r") as zf_orig:
        for member in zf_orig.namelist():
            if member.endswith(".npy"):
                with zf_orig.open(member, "r") as fp:
                    orig_arrays[member[:-4]] = np.lib.format.read_array(fp, allow_pickle=False)

    def _tamper_and_expect_failure(
        case_dir: Path,
        mutated_cat: dict[str, object],
        mutated_vecs: dict[str, np.ndarray],
        match_pat: str,
    ) -> None:
        case_dir.mkdir(parents=True, exist_ok=True)
        for fname in ("release_manifest.json", "search-bundle.json", "taxonomy.toml"):
            (case_dir / fname).write_bytes((base_dir / fname).read_bytes())
        write_reproducible_catalog_json(case_dir / "catalog.json", mutated_cat)
        write_reproducible_npz(case_dir / "vecs.npz", mutated_vecs)
        with pytest.raises(GateCheckFailure, match=match_pat):
            run_search_ci_gate(
                build_dir=case_dir,
                taxonomy_path=tax_path,
                fixture_path=fixture_path,
                weights_dir=weights_dir,
                encoder=enc,
            )

    cat_a = copy.deepcopy(orig_cat)
    cast(list[dict[str, object]], cat_a["rows"])[0]["search_visibility"] = "hidden"
    _tamper_and_expect_failure(tmp_path / "tamper_vis", cat_a, orig_arrays, "visibility leak")

    cat_b = copy.deepcopy(orig_cat)
    cast(list[dict[str, object]], cat_b["rows"])[0]["name"] = "basic_switch_node"
    cast(list[dict[str, object]], cat_b["rows"])[0]["template_name"] = "basic_switch_node"
    cast(list[dict[str, object]], cat_b["rows"])[0]["resource_uid"] = "66666666-6666-4666-8666-666666666666"
    _tamper_and_expect_failure(tmp_path / "tamper_tax_hide", cat_b, orig_arrays, "visibility leak")

    cat_c = copy.deepcopy(orig_cat)
    cast(list[dict[str, object]], cat_c["rows"])[0]["name"] = "web_hub_only_supir"
    cast(list[dict[str, object]], cat_c["rows"])[0]["template_name"] = "web_hub_only_supir"
    cast(list[dict[str, object]], cat_c["rows"])[0]["resource_uid"] = "88888888-8888-4888-8888-888888888888"
    _tamper_and_expect_failure(tmp_path / "tamper_hub", cat_c, orig_arrays, "surface leak")

    cat_d = copy.deepcopy(orig_cat)
    cast(list[dict[str, object]], cat_d["rows"])[0]["name"] = "deleted_legacy_wf"
    cast(list[dict[str, object]], cat_d["rows"])[0]["template_name"] = "deleted_legacy_wf"
    cast(list[dict[str, object]], cat_d["rows"])[0]["resource_uid"] = "99999999-9999-4999-8999-999999999999"
    _tamper_and_expect_failure(tmp_path / "tamper_orphan", cat_d, orig_arrays, "allowlist violation")

    m_raw_q = {k: v.copy() for k, v in orig_arrays.items()}
    m_raw_q["raw_user_queries"] = np.array(["secret prompt"])
    _tamper_and_expect_failure(tmp_path / "tamper_raw_q", orig_cat, m_raw_q, "privacy violation")

    m_str_meta = {k: v.copy() for k, v in orig_arrays.items()}
    m_str_meta["titles"] = np.array(["padded string metadata"] * 6)
    _tamper_and_expect_failure(tmp_path / "tamper_str_meta", orig_cat, m_str_meta, "unapproved .npz column")


def test_ci_gate_quality_regressions_pass_and_fail_and_cli_verify_reproducible(tmp_path: Path) -> None:
    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    fixture_path = tmp_path / "fixture.json"
    fixture_path.write_text(json.dumps(_sample_catalog_payloads()), encoding="utf-8")
    weights_dir = _stage_synthetic_weights(tmp_path)
    enc = _SemanticGateStubEncoder()

    build_dir = tmp_path / "quality_build"
    build_search_data(
        out_dir=build_dir,
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        weights_dir=weights_dir,
        encoder=enc,
        builder_git_sha=FAKE_GIT_SHA,
    )

    report = run_search_ci_gate(
        build_dir=build_dir,
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        weights_dir=weights_dir,
        encoder=enc,
        verify_reproducible=True,
    )
    assert report.ok is True
    assert report.reproducibility_verified is True
    assert report.quality_cases_passed == len(DEFAULT_QUALITY_CASES) == 8
    weather_rec = report.quality_receipts["non_media_refusal_weather"]
    assert weather_rec["action"] == "handoff_to_agent"
    assert weather_rec["fallback_has_best_match"] is False

    impossible_case = QualityCase(
        name="broken_regression_expectation",
        query="write a sql database migration",
        expected_action="prefer",
        top1_substring="nonexistent_template_xyz",
    )
    with pytest.raises(GateCheckFailure, match="routing quality gate failed"):
        run_search_ci_gate(
            build_dir=build_dir,
            taxonomy_path=tax_path,
            fixture_path=fixture_path,
            weights_dir=weights_dir,
            encoder=enc,
            quality_cases=(impossible_case,),
        )

    cli_build_dir = tmp_path / "cli_build"
    rc_build = build_cli_main([
        "--fixture",
        str(fixture_path),
        "--taxonomy",
        str(tax_path),
        "--weights-dir",
        str(weights_dir),
        "--out-dir",
        str(cli_build_dir),
        "--builder-git-sha",
        FAKE_GIT_SHA,
    ])
    assert rc_build == 0

    suite_path = tmp_path / "mini_suite.json"
    suite_path.write_text(
        json.dumps({
            "min_pass_rate": 1.0,
            "cases": [
                {
                    "name": "exact_wan_lookup",
                    "query": "wan 2.2 14b",
                    "expected_action": "prefer",
                    "expected_name_override": True,
                    "top1_substring": "wan",
                },
                {
                    "name": "sql_code_refusal",
                    "query": "write a sql query",
                    "expected_action": "handoff_to_agent",
                    "require_empty_results": True,
                    "min_fallback_templates": 1,
                },
            ],
        }),
        encoding="utf-8",
    )
    rc_gate = gate_cli_main([
        "--fixture",
        str(fixture_path),
        "--build-dir",
        str(cli_build_dir),
        "--taxonomy",
        str(tax_path),
        "--weights-dir",
        str(weights_dir),
        "--eval-suite",
        str(suite_path),
        "--verify-reproducible",
    ])
    assert rc_gate == 0


def test_dsa11_content_hash_tracks_card_and_workflow_sha256_mutations(tmp_path: Path) -> None:
    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    taxonomy = load_taxonomy_config(tax_path)
    base_doc = _sample_catalog_payloads()

    f1 = tmp_path / "fix1.json"
    f1.write_text(json.dumps(base_doc), encoding="utf-8")
    s1 = load_fixture_snapshot(f1, taxonomy)
    by_name_1 = {c.raw_name: c for c in s1.cards}

    doc_wf_changed = copy.deepcopy(base_doc)
    local_cat = cast(
        list[dict[str, object]],
        cast(dict[str, object], cast(dict[str, object], doc_wf_changed["templates"])["local_templates"])["categories"],
    )
    first_tmpl = cast(list[dict[str, object]], local_cat[0]["templates"])[0]
    first_tmpl["workflowSha256"] = "aa" * 32
    f2 = tmp_path / "fix2.json"
    f2.write_text(json.dumps(doc_wf_changed), encoding="utf-8")
    s2 = load_fixture_snapshot(f2, taxonomy)
    by_name_2 = {c.raw_name: c for c in s2.cards}

    assert by_name_2["utility_birefnet_remove_background"].workflow_sha256 == "aa" * 32
    assert (
        by_name_2["utility_birefnet_remove_background"].content_hash
        != by_name_1["utility_birefnet_remove_background"].content_hash
    )
    assert by_name_2["image_qwen_t2i"].content_hash == by_name_1["image_qwen_t2i"].content_hash
    assert by_name_2["app:remove-background"].content_hash == by_name_1["app:remove-background"].content_hash


def test_cli_nonzero_exit_on_failures_and_py310_ast_compatibility(tmp_path: Path) -> None:
    for pkg_name in ("builder", "eval"):
        for py_file in sorted((TS_ROOT / pkg_name).glob("*.py")):
            ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file), feature_version=(3, 10))

    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    assert (
        build_cli_main([
            "--fixture",
            str(tmp_path / "missing_fixture.json"),
            "--taxonomy",
            str(tax_path),
            "--out-dir",
            str(tmp_path / "out_err"),
        ])
        == 1
    )
    assert (
        gate_cli_main([
            "--fixture",
            str(tmp_path / "missing_fixture.json"),
            "--build-dir",
            str(tmp_path / "missing_build"),
            "--taxonomy",
            str(tax_path),
        ])
        == 1
    )


def test_s2_files_and_workflow_hygiene_zero_private_hosts_or_local_paths() -> None:
    workflow_file = REPO_ROOT / ".github" / "workflows" / "release-search-data.yml"
    assert workflow_file.is_file()
    wf_txt = workflow_file.read_text(encoding="utf-8")
    assert "workflow_dispatch:" in wf_txt
    assert "schedule:" in wf_txt
    assert "--verify-reproducible" in wf_txt
    assert "dry_run" in wf_txt

    banned_patterns = (
        re.compile(r"/" + r"home/[a-zA-Z0-9._-]+"),
        re.compile(r"\.ts" + r"\.net\b", re.IGNORECASE),
        re.compile(r"\b100\.(?:6[5-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b"),
    )
    eval_json_files = sorted((TS_ROOT / "eval").glob("*.json"))
    assert TS_ROOT / "eval" / "s2_top50_demand_ci_suite.json" in eval_json_files
    checked_files = [
        REPO_ROOT / ".github" / "workflows" / "ci.yml",
        workflow_file,
        *sorted((TS_ROOT / "builder").glob("*.py")),
        *sorted((TS_ROOT / "eval").glob("*.py")),
        *eval_json_files,
        Path(__file__),
    ]
    for path in checked_files:
        content = path.read_text(encoding="utf-8")
        for pat in banned_patterns:
            match = pat.search(content)
            assert match is None, f"{path.relative_to(REPO_ROOT)} matched banned pattern {pat.pattern!r}: {match.group(0)!r}"


def test_estimated_vram_backfill_legacy_vram_model_size_measured_preservation_and_partner_skip(
    tmp_path: Path,
) -> None:
    gib = 1024**3
    unknown = HardwareMetadata()

    est_legacy = estimate_hardware_metadata(
        unknown,
        raw_name="flux_legacy_vram_wf",
        open_source=True,
        vram_bytes=12 * gib,
    )
    assert est_legacy == HardwareMetadata(resident_gb=16.0, vram_bound=False, provenance="estimated")

    est_flux = estimate_hardware_metadata(
        unknown,
        raw_name="flux1_krea_dev",
        open_source=True,
        size_bytes=int(20.7 * gib),
    )
    assert est_flux == HardwareMetadata(resident_gb=22.0, vram_bound=False, provenance="estimated")

    est_small = estimate_hardware_metadata(
        unknown,
        raw_name="utility_tiny_rmbg",
        open_source=True,
        size_bytes=int(0.4 * gib),
    )
    assert est_small == HardwareMetadata(resident_gb=8.0, vram_bound=False, provenance="estimated")

    est_huge = estimate_hardware_metadata(
        unknown,
        raw_name="huge_multi_stage_wf",
        open_source=True,
        size_bytes=200 * gib,
    )
    assert est_huge == HardwareMetadata(resident_gb=42.0, vram_bound=False, provenance="estimated")

    measured = HardwareMetadata(resident_gb=24.0, vram_bound=False, provenance="measured")
    assert (
        estimate_hardware_metadata(
            measured,
            raw_name="image_flux2",
            open_source=True,
            vram_bytes=8 * gib,
            size_bytes=69 * gib,
        )
        == measured
    )

    for partner_name, is_open in (("api_kling4_t2v", True), ("partner_closed_t2v", False), ("drive_t2v_cloud", True)):
        assert (
            estimate_hardware_metadata(
                unknown,
                raw_name=partner_name,
                open_source=is_open,
                vram_bytes=16 * gib,
                size_bytes=24 * gib,
            )
            == unknown
        )

    tax = load_taxonomy_config(_write_sample_taxonomy(tmp_path / "taxonomy.toml"))
    fixture_p = tmp_path / "vram_fixture.json"
    fixture_p.write_text(
        json.dumps({
            "snapshot_id": "abcd1234abcd1234",
            "templates": {
                "local_templates": {
                    "snapshot_id": "abcd1234abcd1234",
                    "categories": [
                        {
                            "title": "Video & Image",
                            "templates": [
                                {
                                    "uid": "a0000000-0000-4000-8000-000000000001",
                                    "name": "video_wan2_2_14B_t2v",
                                    "title": "Wan 2.2 14B Text to Video",
                                    "openSource": None,
                                    "size": int(35.42 * gib),
                                },
                                {
                                    "uid": "a0000000-0000-4000-8000-000000000002",
                                    "name": "api_partner_cloud_video",
                                    "title": "Partner Cloud Video",
                                    "openSource": False,
                                    "size": 20 * gib,
                                },
                            ],
                        }
                    ],
                }
            },
        }),
        encoding="utf-8",
    )
    snap = load_fixture_snapshot(fixture_p, tax)
    by_nm = {c.raw_name: c for c in snap.cards}
    assert by_nm["video_wan2_2_14B_t2v"].open_source is True
    assert by_nm["video_wan2_2_14B_t2v"].hardware == HardwareMetadata(
        resident_gb=34.0, vram_bound=False, provenance="estimated"
    )
    assert by_nm["api_partner_cloud_video"].open_source is False
    assert by_nm["api_partner_cloud_video"].hardware == HardwareMetadata(
        resident_gb=0.0, vram_bound=False, provenance="unknown"
    )


class _CatSensitiveEncoder(_SemanticGateStubEncoder):
    @override
    def encode_one(self, text: str, role: Literal["query", "document"] = "query") -> Float32Array:
        vec = super().encode_one(text, role)
        ql = text.lower()
        extra = vec.copy()
        for substr, dim, val in (("cat", 10, 1.1), ("capybara", 11, 1.8), ("gummy", 12, 1.1)):
            if substr in ql:
                extra[dim] = np.float32(val)
        norm = float(np.linalg.norm(extra))
        return (extra / np.float32(norm)).astype(np.float32) if norm > 0.0 else extra


def test_task_text_scrubs_model_brands_while_keeping_subject_loras_and_explicit_lookup(tmp_path: Path) -> None:
    longcat_task = scrub_model_terms_from_task_text(
        ["LongCat Text to Image", "Generate realistic images from text prompts using LongCat."],
        models=("LongCat",),
        fallback="image",
    )
    assert "longcat" not in longcat_task.lower()
    assert "cat" not in longcat_task.lower()
    assert "Text to Image" in longcat_task

    gummy_task = scrub_model_terms_from_task_text(
        [
            "Sugar-Coated Gummy Animals Style LoRA (Qwen-Image)",
            "Generate cute gummy animal illustrations with Qwen-Image v2 Turbo.",
        ],
        models=("Qwen-Image",),
        supported_versions=("v2",),
        fallback="image",
    )
    assert "qwen" not in gummy_task.lower()
    assert "Gummy Animals" in gummy_task
    assert "LoRA" in gummy_task
    assert "v2" in gummy_task and "Turbo" in gummy_task

    tax_p = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    fix_p = tmp_path / "brand_scrub_fixture.json"
    fix_p.write_text(
        json.dumps({
            "snapshot_id": "1234567890abcdef",
            "templates": {
                "local_templates": {
                    "snapshot_id": "1234567890abcdef",
                    "categories": [
                        {
                            "title": "Featured",
                            "templates": [
                                {
                                    "uid": "b0000000-0000-4000-8000-000000000001",
                                    "name": "image_qwen_t2i",
                                    "title": "Qwen Image Text to Image",
                                    "description": "Generate realistic portrait and animal photos from text.",
                                    "outputType": "image",
                                    "openSource": True,
                                    "models": ["Qwen-Image"],
                                },
                                {
                                    "uid": "b0000000-0000-4000-8000-000000000002",
                                    "name": "image_longcat_text_to_image",
                                    "title": "LongCat Text to Image",
                                    "description": "Generate images from text using LongCat.",
                                    "outputType": "image",
                                    "openSource": True,
                                    "models": ["LongCat"],
                                },
                                {
                                    "uid": "b0000000-0000-4000-8000-000000000003",
                                    "name": "video_capybara_v0_1_i2v",
                                    "title": "Capybara v0.1 Image to Video",
                                    "description": "Animate an image into a video clip with Capybara v0.1.",
                                    "outputType": "video",
                                    "inputModalities": ["image"],
                                    "openSource": True,
                                    "models": ["Capybara"],
                                },
                                {
                                    "uid": "b0000000-0000-4000-8000-000000000004",
                                    "name": "template_gummy_animals_lora",
                                    "title": "Sugar-Coated Gummy Animals Style LoRA",
                                    "description": "Generate cute gummy animal pictures with Qwen-Image LoRA.",
                                    "outputType": "image",
                                    "openSource": True,
                                    "models": ["Qwen-Image"],
                                },
                            ],
                        }
                    ],
                }
            },
        }),
        encoding="utf-8",
    )
    weights_dir = _stage_synthetic_weights(tmp_path)
    enc = _CatSensitiveEncoder()
    out_dir = tmp_path / "scrub_build"
    res = build_search_data(
        out_dir=out_dir,
        taxonomy_path=tax_p,
        fixture_path=fix_p,
        weights_dir=weights_dir,
        encoder=enc,
        builder_git_sha=FAKE_GIT_SHA,
    )

    with zipfile.ZipFile(res.vecs_path, "r") as zf:
        bank_members = set(zf.namelist())
    assert "image_t2i_general__pos.npy" in bank_members
    assert "image_t2i_general__neg.npy" in bank_members
    assert "image_t2i_general__sha.npy" in bank_members
    assert "names.npy" not in bank_members and "titles.npy" not in bank_members

    gate_rep = run_search_ci_gate(
        build_dir=out_dir,
        taxonomy_path=tax_p,
        fixture_path=fix_p,
        weights_dir=weights_dir,
        encoder=enc,
        quality_cases=(
            QualityCase(
                name="weather_refusal",
                query="what's the weather",
                expected_action="handoff_to_agent",
                require_empty_results=True,
                min_fallback_templates=1,
            ),
        ),
    )
    assert gate_rep.ok is True

    router = TemplateSearchRouter(enc, res.vecs_path, tax_p, cache_dir=tmp_path / "rtr_cache")
    r_cat = router.search(SearchRequest(query="photo of a cat", top_k=4))
    assert r_cat.name_override is False
    assert r_cat.results[0].id == "image_qwen_t2i"
    r_cap_photo = router.search(SearchRequest(query="photo of a capybara", top_k=4))
    assert r_cap_photo.name_override is False
    assert r_cap_photo.results[0].id == "image_qwen_t2i"

    r_gummy = router.search(SearchRequest(query="gummy animals photo", top_k=4))
    assert r_gummy.results[0].id == "template_gummy_animals_lora"

    r_lc = router.search(SearchRequest(query="longcat", top_k=4))
    assert r_lc.name_override is True and r_lc.results[0].id == "image_longcat_text_to_image"
    r_cap = router.search(SearchRequest(query="capybara", top_k=4))
    assert r_cap.name_override is True and r_cap.results[0].id == "video_capybara_v0_1_i2v"


@pytest.mark.parametrize(
    ("raw_name", "expected_output", "expected_inputs"),
    [
        ("video_wan2_2_14B_t2v", "video", "none"),
        ("video_wan2_2_14B_i2v", "video", "image"),
        ("video_wan2_2_14B_s2v", "video", "image, audio"),
        ("video_wan2_2_14B_flf2v", "video", "2 images"),
        ("video_ltx2_3_ia2v", "video", "image, audio"),
        ("video_wan_vace_14B_v2v", "video", "video"),
        ("video_minimax_h3_r2v", "video", "image"),
        ("api_runway_gen4_turbo_image_to_video", "video", "image"),
        ("api_vidu_start_end_to_video", "video", "2 images"),
        ("api_sync_so_lip_sync_video", "video", "video, audio"),
        ("api_heygen_talking_photo", "video", "image, audio"),
        ("utility_seedvr2_3b_int8_upscale_video", "video", "video"),
        ("utility_video_frame_interpolation", "video", "video"),
        ("utility_depth_anything3_video_depth_estimation", "video", "video"),
        ("api_bria_remove_video_background", "video", "video"),
        ("3d_hunyuan3d_v2_1", "3d", "image"),
        ("3d_triposplat_image_to_gaussian_splat", "3d", "image"),
        ("api_meshy7_text_to_model", "3d", "none"),
        ("api_hunyuan3d_retopo_uv", "3d", "3d"),
        ("llm_gemma4_text_gen", "text", "none"),
        ("api_elevenlabs_speech_to_text", "text", "audio"),
        ("audio-chatterbox_tts", "audio", "none"),
        ("audio-chatterbox_vc", "audio", "audio"),
        ("audio_ace_step_1_t2a_song", "audio", "none"),
        ("audio_melbandroformer_audio_separation", "audio", "audio"),
        ("api_sonilo_v2m", "audio", "video"),
        ("api_elevenlabs_text_to_sound_effects", "audio", "none"),
        ("api_quiver_image_to_svg", "vector", "image"),
        ("api_recraft_v4_1_text_to_vector", "vector", "none"),
        ("utility_birefnet_remove_background", "image", "image"),
        ("image_qwen_image_edit_2511", "image", "image"),
        ("image_marigold_v2_depth_estimation", "image", "image"),
        ("utility_image_upscale_supir", "image", "image"),
        ("api_flux_vto", "image", "2 images"),
        ("image_qwen_t2i", "image", "none"),
        ("api_bytedance_seedream_5_0_layer_separation", "image", "image"),
    ],
)
def test_rc01_rc03_output_type_and_inputs_inferred_from_template_name(
    raw_name: str, expected_output: str, expected_inputs: str
) -> None:
    out = infer_output_type(raw_name)
    assert out == expected_output
    assert format_inputs_sig(infer_input_files(raw_name, out)) == expected_inputs


def test_rc01_output_type_precedence_explicit_then_name_then_category_then_tags() -> None:
    assert infer_output_type("video_wan2_2_14B_t2v", explicit=(None, "workflow", "audio")) == "audio"
    assert infer_output_type("image_qwen_t2i", explicit=("llm",)) == "text"
    assert infer_output_type("video_wan2_2_14B_t2v", task_category="image_t2i_general", tags=("Image",)) == "video"
    assert infer_output_type("api_google_gemini", task_category="llm_chat") == "text"
    assert infer_output_type("api_topaz_astra2", category_type="video") == "video"
    assert infer_output_type("api_openrouter_grok4_5", tags=("Image", "LLM")) == "text"
    assert infer_output_type("api_kling_vto", tags=("Image to Video",)) == "video"
    assert infer_output_type("api_kling_o3_image", tags=("Video",)) == "video"
    assert infer_output_type("api_topaz_astra2") == "image"


def test_rc01_rc03_card_mapping_ignores_preview_media_type_and_respects_explicit_ccc_fields(tmp_path: Path) -> None:
    taxonomy = load_taxonomy_config(_write_sample_taxonomy(tmp_path / "taxonomy.toml"))

    def _tmpl(idx: int, name: str, **extra: object) -> dict[str, object]:
        return {
            "uid": f"{idx:08x}-0000-4000-8000-{idx:012x}",
            "name": name,
            "title": name.replace("_", " ").title(),
            "description": "Workflow card.",
            "mediaType": "image",
            "openSource": True,
            **extra,
        }

    fixture_doc: dict[str, object] = {
        "authority": {"revision_id": 3, "token": "ab" * 32},
        "snapshot_id": "0123456789abcdef",
        "templates": [
            _tmpl(1, "video_wan2_2_14B_t2v"),
            _tmpl(2, "video_wan2_2_14B_i2v"),
            _tmpl(3, "video_wan2_2_14B_s2v"),
            _tmpl(4, "3d_hunyuan3d_v2_1"),
            _tmpl(5, "llm_gemma4_text_gen"),
            _tmpl(6, "audio-chatterbox_tts"),
            _tmpl(7, "utility_birefnet_remove_background"),
            _tmpl(8, "utility_seedvr2_3b_int8_upscale_video"),
            _tmpl(9, "image_flux2_klein_t2i"),
            _tmpl(10, "api_explicit_fields_demo", outputType="audio", inputModalities=["text", "video"]),
            _tmpl(11, "api_opaque_partner_model", tags=["Video"], taskCategory="video_i2v"),
        ],
    }
    fix_path = tmp_path / "rc01_fixture.json"
    fix_path.write_text(json.dumps(fixture_doc), encoding="utf-8")
    snap = load_fixture_snapshot(fix_path, taxonomy)
    by_name = {c.raw_name: c for c in snap.cards}

    expected: dict[str, tuple[str, tuple[str, ...], str]] = {
        "video_wan2_2_14B_t2v": ("video", (), "none"),
        "video_wan2_2_14B_i2v": ("video", ("image",), "image"),
        "video_wan2_2_14B_s2v": ("video", ("image", "audio"), "image, audio"),
        "3d_hunyuan3d_v2_1": ("3d", ("image",), "image"),
        "llm_gemma4_text_gen": ("text", (), "none"),
        "audio-chatterbox_tts": ("audio", (), "none"),
        "utility_birefnet_remove_background": ("image", ("image",), "image"),
        "utility_seedvr2_3b_int8_upscale_video": ("video", ("video",), "video"),
        "image_flux2_klein_t2i": ("image", (), "none"),
        "api_explicit_fields_demo": ("audio", ("text", "video"), "video"),
        "api_opaque_partner_model": ("video", ("image",), "image"),
    }
    for name, (out_t, mods, sig) in expected.items():
        card = by_name[name]
        assert (card.output_type, card.input_modalities, card.inputs_str) == (out_t, mods, sig), name

    io_doc = copy.deepcopy(fixture_doc)
    io_tmpls = cast(list[dict[str, object]], io_doc["templates"])
    io_tmpls[0]["outputType"] = "image"
    io_tmpls[0]["inputModalities"] = ["image"]
    io_path = tmp_path / "rc01_fixture_io.json"
    io_path.write_text(json.dumps(io_doc), encoding="utf-8")
    io_snap = load_fixture_snapshot(io_path, taxonomy)
    t2v_override = next(c for c in io_snap.cards if c.raw_name == "video_wan2_2_14B_t2v")
    assert (t2v_override.output_type, t2v_override.inputs_str) == ("image", "image")
    assert t2v_override.content_hash != by_name["video_wan2_2_14B_t2v"].content_hash

    again = {c.raw_name: c.content_hash for c in load_fixture_snapshot(fix_path, taxonomy).cards}
    assert again == {n: c.content_hash for n, c in by_name.items()}


def test_s2_top50_demand_ci_suite_parses_with_custom_quality_case_loader() -> None:
    assert S2_DEMAND_CI_SUITE_PATH == TS_ROOT / "eval" / "s2_top50_demand_ci_suite.json"
    raw = cast(dict[str, object], json.loads(S2_DEMAND_CI_SUITE_PATH.read_text(encoding="utf-8")))
    assert raw["schema"] in SUPPORTED_EVAL_SUITE_SCHEMAS

    cases, min_rate = _load_custom_quality_cases(S2_DEMAND_CI_SUITE_PATH)
    assert len(cases) == 50
    assert min_rate == 1.0
    assert len({c.name for c in cases}) == 50
    assert all(c.query.strip() for c in cases)
    assert {c.expected_action for c in cases} <= {"prefer", "closest_alternatives", "handoff_to_agent"}
    refusals = [c for c in cases if c.expected_action == "handoff_to_agent"]
    assert len(refusals) == 6
    assert all(c.require_empty_results for c in refusals)
    assert sum(c.min_fallback_templates >= 1 for c in refusals) == 4
    assert all(c.any_top3_substring for c in cases if c.expected_action == "prefer")
    assert sum(c.expected_name_override is True for c in cases) == 13
    assert sum(c.expected_name_override is False for c in cases) == 2


def test_custom_quality_case_loader_rejects_malformed_suites_and_keeps_legacy_schema(tmp_path: Path) -> None:
    legacy = tmp_path / "legacy.json"
    legacy.write_text(
        json.dumps({
            "min_pass_rate": 0.5,
            "cases": [{"query": "remove background", "any_top3_substring": ["BiRefNet"], "top1_substring": "Bi"}],
        }),
        encoding="utf-8",
    )
    legacy_cases, legacy_rate = _load_custom_quality_cases(legacy)
    assert legacy_rate == 0.5
    assert legacy_cases[0].name == "case_0"
    assert legacy_cases[0].expected_action == "prefer"
    assert legacy_cases[0].any_top3_substring == ("birefnet",)
    assert legacy_cases[0].top1_substring == "bi"

    bad_docs: list[tuple[dict[str, object], str]] = [
        ({"schema": "fta-s2-eval-suite/v999", "cases": [{"query": "x"}]}, "unsupported eval suite schema"),
        ({"cases": [{"name": "a"}]}, "'query' must be a non-empty string"),
        ({"cases": [{"query": "x", "expected_action": "explode"}]}, "invalid expected_action"),
        ({"cases": [{"query": "x", "expected_name_override": "yes"}]}, "must be a boolean"),
        ({"cases": [{"query": "x", "min_fallback_templates": -1}]}, "non-negative integer"),
        ({"cases": [{"query": "x", "any_top3_substring": "flux"}]}, "must be a list of strings"),
        ({"cases": [{"name": "a", "query": "x"}, {"name": "a", "query": "y"}]}, "duplicate case name"),
        ({"min_pass_rate": 1.5, "cases": [{"query": "x"}]}, "min_pass_rate must be within"),
        ({"cases": []}, "'cases' must be a non-empty list"),
    ]
    for idx, (doc, needle) in enumerate(bad_docs):
        p = tmp_path / f"bad_{idx}.json"
        p.write_text(json.dumps(doc), encoding="utf-8")
        with pytest.raises(GateCheckFailure, match=re.escape(needle)):
            _ = _load_custom_quality_cases(p)


def test_s2_top50_demand_ci_suite_has_zero_pii_private_hosts_or_local_paths() -> None:
    content = S2_DEMAND_CI_SUITE_PATH.read_text(encoding="utf-8")
    banned = (
        re.compile(r"/" + r"home/"),
        re.compile(r"\.ts" + r"\.net\b", re.IGNORECASE),
        re.compile(r"\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b"),
        re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"),
        re.compile(r"\b\d{3}[-. ]\d{3}[-. ]\d{4}\b"),
        re.compile(r"user_?id|raw_quer|query_text", re.IGNORECASE),
    )
    for pat in banned:
        match = pat.search(content)
        assert match is None, f"demand CI suite matched banned pattern {pat.pattern!r}: {match.group(0)!r}"


def test_a9_embed_fingerprint_independent_of_upstream_content_hash_and_checked_by_gate(tmp_path: Path) -> None:
    w_dir = _stage_synthetic_weights(tmp_path)
    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    doc = _sample_catalog_payloads()
    t_root = cast(dict[str, object], doc["templates"])
    local_doc = cast(dict[str, object], t_root["local_templates"])
    cats = cast(list[dict[str, object]], local_doc["categories"])
    tmpls = cast(list[dict[str, object]], cats[0]["templates"])
    t0_meta = tmpls[0]
    t0_meta["contentHash"] = "a" * 32
    fix_a = tmp_path / "fix_a.json"
    fix_a.write_text(json.dumps(doc), encoding="utf-8")

    doc_b = copy.deepcopy(doc)
    t_root_b = cast(dict[str, object], doc_b["templates"])
    local_b = cast(dict[str, object], t_root_b["local_templates"])
    cats_b = cast(list[dict[str, object]], local_b["categories"])
    tmpls_b = cast(list[dict[str, object]], cats_b[0]["templates"])
    tmpls_b[0]["description"] = "Completely updated studio portrait lighting workflow description"
    fix_b = tmp_path / "fix_b.json"
    fix_b.write_text(json.dumps(doc_b), encoding="utf-8")

    tax = load_taxonomy_config(tax_path)
    snap_a = load_fixture_snapshot(fix_a, tax)
    snap_b = load_fixture_snapshot(fix_b, tax)
    target_name = str(t0_meta["name"])
    card_a = next(c for c in snap_a.cards if c.raw_name == target_name)
    card_b = next(c for c in snap_b.cards if c.raw_name == target_name)
    assert card_a.content_hash == card_b.content_hash == "a" * 32
    assert card_a.embed_fingerprint == compute_embed_fingerprint(card_a.task_text, card_a.name_text)
    assert card_b.embed_fingerprint == compute_embed_fingerprint(card_b.task_text, card_b.name_text)
    assert card_a.embed_fingerprint != card_b.embed_fingerprint

    out_dir = tmp_path / "build_a9"
    enc = _SemanticGateStubEncoder()
    _ = build_search_data(
        out_dir=out_dir,
        taxonomy_path=tax_path,
        fixture_path=fix_a,
        weights_dir=w_dir,
        encoder=enc,
        builder_git_sha=FAKE_GIT_SHA,
    )
    cat_doc = cast(dict[str, object], json.loads((out_dir / "catalog.json").read_text(encoding="utf-8")))
    rows = cast(list[dict[str, object]], cat_doc["rows"])
    z_obj = cast(object, np.load(out_dir / "vecs.npz", allow_pickle=False))
    z_map = cast(Mapping[str, np.ndarray], z_obj)
    vec_fps = [str(x) for x in cast(list[object], z_map["vec_embed_fingerprints"].tolist())]
    assert [str(r["embed_fingerprint"]) for r in rows] == vec_fps

    rows[0]["embed_fingerprint"] = "0" * 32
    write_reproducible_catalog_json(out_dir / "catalog.json", cat_doc)
    with pytest.raises(GateCheckFailure, match="embed_fingerprint"):
        _ = run_search_ci_gate(
            build_dir=out_dir,
            taxonomy_path=tax_path,
            fixture_path=fix_a,
            weights_dir=w_dir,
            encoder=enc,
        )


def test_a1_extra_eval_suite_runs_alongside_defaults_and_release_workflow_enforces_top50(tmp_path: Path) -> None:
    wf_text = (REPO_ROOT / ".github" / "workflows" / "release-search-data.yml").read_text(encoding="utf-8")
    assert "--extra-eval-suite eval/s2_top50_demand_ci_suite.json" in wf_text

    cases, _ = _load_custom_quality_cases(S2_DEMAND_CI_SUITE_PATH)
    veo = next(c for c in cases if c.name == "ci37_competitor_veo_3")
    assert veo.expected_action == "handoff_to_agent"
    assert veo.require_empty_results is True
    assert veo.any_top3_substring == ()

    w_dir = _stage_synthetic_weights(tmp_path)
    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    fix_path = tmp_path / "fixture.json"
    fix_path.write_text(json.dumps(_sample_catalog_payloads()), encoding="utf-8")
    out_dir = tmp_path / "build_a1"
    enc = _SemanticGateStubEncoder()
    _ = build_search_data(
        out_dir=out_dir,
        taxonomy_path=tax_path,
        fixture_path=fix_path,
        weights_dir=w_dir,
        encoder=enc,
        builder_git_sha=FAKE_GIT_SHA,
    )

    extra_pass = tmp_path / "extra_pass.json"
    extra_pass.write_text(
        json.dumps({
            "schema": "fta-s2-eval-suite/v1",
            "min_pass_rate": 1.0,
            "cases": [{"name": "extra_wan", "query": "wan 2.2 14b", "any_top3_substring": ["wan"]}],
        }),
        encoding="utf-8",
    )
    rep = run_search_ci_gate(
        build_dir=out_dir,
        taxonomy_path=tax_path,
        fixture_path=fix_path,
        weights_dir=w_dir,
        encoder=enc,
        extra_eval_suites=(extra_pass,),
    )
    assert rep.quality_cases_passed == len(DEFAULT_QUALITY_CASES) + 1

    extra_fail = tmp_path / "extra_fail.json"
    extra_fail.write_text(
        json.dumps({
            "schema": "fta-s2-eval-suite/v1",
            "min_pass_rate": 1.0,
            "cases": [{"name": "extra_impossible", "query": "wan 2.2 14b", "top1_substring": "nonexistent_xyz"}],
        }),
        encoding="utf-8",
    )
    with pytest.raises(GateCheckFailure, match="routing quality gate failed"):
        _ = run_search_ci_gate(
            build_dir=out_dir,
            taxonomy_path=tax_path,
            fixture_path=fix_path,
            weights_dir=w_dir,
            encoder=enc,
            extra_eval_suites=(extra_fail,),
        )


def test_wave_a_min_comfyui_version_and_prompt_targets_roundtrip(tmp_path: Path) -> None:
    w_dir = _stage_synthetic_weights(tmp_path)
    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    doc = _sample_catalog_payloads()
    t_root = cast(dict[str, object], doc["templates"])
    local_doc = cast(dict[str, object], t_root["local_templates"])
    cats = cast(list[dict[str, object]], local_doc["categories"])
    tmpls = cast(list[dict[str, object]], cats[0]["templates"])
    tmpls[0]["comfyuiVersion"] = "0.44.0"
    inline_pt = {
        "node_id": 6,
        "node_type": "CLIPTextEncode",
        "widget_name": "text",
        "widget_index": 0,
        "confidence": "high",
        "verified_via": "linked_to_positive",
    }
    tmpls[1]["prompt_target"] = inline_pt
    fix_path = tmp_path / "wave_a_fix.json"
    fix_path.write_text(json.dumps(doc), encoding="utf-8")

    cli_pt = {
        "node_id": 12,
        "node_type": "PrimitiveStringMultiline",
        "widget_name": "value",
        "widget_index": 0,
        "confidence": "high",
        "verified_via": "linked_to_positive",
    }
    pt_file = tmp_path / "prompt-targets.json"
    pt_file.write_text(
        json.dumps({"schema_version": 1, "targets": {str(tmpls[0]["name"]): cli_pt}}),
        encoding="utf-8",
    )

    out_dir = tmp_path / "build_wave_a"
    enc = _SemanticGateStubEncoder()
    _ = build_search_data(
        out_dir=out_dir,
        taxonomy_path=tax_path,
        fixture_path=fix_path,
        weights_dir=w_dir,
        encoder=enc,
        builder_git_sha=FAKE_GIT_SHA,
        prompt_targets_path=pt_file,
    )
    cat_doc = cast(dict[str, object], json.loads((out_dir / "catalog.json").read_text(encoding="utf-8")))
    rows = {str(r["name"]): r for r in cast(list[dict[str, object]], cat_doc["rows"])}
    assert rows[str(tmpls[0]["name"])]["min_comfyui_version"] == "0.44.0"
    assert rows[str(tmpls[0]["name"])]["prompt_target"] == cli_pt
    assert rows[str(tmpls[1]["name"])]["prompt_target"] == inline_pt

    rep = run_search_ci_gate(
        build_dir=out_dir,
        taxonomy_path=tax_path,
        fixture_path=fix_path,
        weights_dir=w_dir,
        encoder=enc,
    )
    assert rep.ok is True

    rtr = TemplateSearchRouter(enc, out_dir / "vecs.npz", tax_path, catalog_json=out_dir / "catalog.json")
    res = rtr.search(SearchRequest(query="portrait photo", top_k=5))
    by_id = {h.id: h for h in res.results}
    assert by_id[str(tmpls[1]["name"])].prompt_target == inline_pt


def test_794_apps_default_normal_visibility_and_synthesize_sample_searches(tmp_path: Path) -> None:
    taxonomy = load_taxonomy_config(_write_sample_taxonomy(tmp_path / "taxonomy.toml"))
    fixture_doc: dict[str, object] = {
        "authority": {"revision_id": 4, "token": "cd" * 32},
        "snapshot_id": "fedcba9876543210",
        "templates": [
            {
                "uid": "11111111-0000-4000-8000-000000000001",
                "name": "utility_z_image_turbo_2k_upscaler.app",
                "title": "Image Upscale: Z-Image-Turbo 2K",
                "description": "Upscale photos to 2K resolution.",
                "searchVisibility": "name_only",
                "openSource": True,
            },
            {
                "uid": "11111111-0000-4000-8000-000000000002",
                "name": "templates_rob_portrait_light_migration.app",
                "title": "Portrait Relight",
                "description": "Change lighting on portrait photos.",
                "searchVisibility": "name_only",
                "openSource": True,
            },
            {
                "uid": "11111111-0000-4000-8000-000000000003",
                "name": "regular_name_only_wf",
                "title": "Regular Legacy Workflow",
                "description": "Plain workflow.",
                "searchVisibility": "name_only",
                "openSource": True,
            },
        ],
    }
    fix_path = tmp_path / "r794_fixture.json"
    fix_path.write_text(json.dumps(fixture_doc), encoding="utf-8")
    snap = load_fixture_snapshot(fix_path, taxonomy)
    by_name = {c.raw_name: c for c in snap.cards}

    up = by_name["utility_z_image_turbo_2k_upscaler.app"]
    assert up.is_app is True and up.template_kind == "app_workflow"
    assert up.search_visibility == "normal"
    assert "upscale image 2k" in up.sample_searches and "upscale 4k photo" in up.sample_searches

    rl = by_name["templates_rob_portrait_light_migration.app"]
    assert rl.is_app is True and rl.template_kind == "app_workflow"
    assert rl.search_visibility == "normal"
    assert "relight portrait" in rl.sample_searches

    reg = by_name["regular_name_only_wf"]
    assert reg.is_app is False and reg.search_visibility == "name_only"


def test_815_static_bundle_invariants_in_search_ci_gate(tmp_path: Path) -> None:
    from eval.search_ci_gate import verify_static_bundle_invariants  # noqa: PLC0415

    cat_path = tmp_path / "catalog.json"
    tax_path = tmp_path / "taxonomy.toml"

    cat_path.write_text(
        json.dumps({
            "rows": [
                {
                    "name": "api_runway_gen4",
                    "search_visibility": "normal",
                    "open_source": False,
                    "output_modality": "video",
                    "inputs_str": "none",
                    "models": ["Runway Gen-4"],
                },
            ]
        }),
        encoding="utf-8",
    )
    tax_path.write_text(
        'schema_version = "router-intent/1"\n[catalog]\nabsent_models = ["runway gen 3"]\n', encoding="utf-8"
    )
    verify_static_bundle_invariants(cat_path, tax_path)

    tax_path.write_text('schema_version = "router-intent/1"\n[catalog]\nabsent_models = ["runway"]\n', encoding="utf-8")
    with pytest.raises(GateCheckFailure, match="absent_models keyword 'runway'"):
        verify_static_bundle_invariants(cat_path, tax_path)

    cat_path.write_text(
        json.dumps({
            "rows": [
                {
                    "name": "utility_upscaler.app",
                    "is_app": True,
                    "template_kind": "app_workflow",
                    "search_visibility": "name_only",
                    "open_source": True,
                    "output_modality": "image",
                    "inputs_str": "image",
                    "models": [],
                }
            ]
        }),
        encoding="utf-8",
    )
    tax_path.write_text('schema_version = "router-intent/1"\n', encoding="utf-8")
    with pytest.raises(GateCheckFailure, match="search_visibility='name_only'"):
        verify_static_bundle_invariants(cat_path, tax_path)

    cat_path.write_text(
        json.dumps({
            "rows": [
                {
                    "name": f"local_t2i_{i}",
                    "search_visibility": "normal",
                    "open_source": True,
                    "output_modality": "image",
                    "inputs_str": "none",
                    "accepts_zero_files": True,
                    "models": [],
                }
                for i in range(4)
            ]
        }),
        encoding="utf-8",
    )
    tax_path.write_text(
        'schema_version = "router-intent/1"\n'
        '[[region]]\nid = "image_t2i_general"\naction = "prefer"\ninputs = ["none"]\n'
        'output_modalities = ["image"]\ndemote = ["local_t2i_0", "local_t2i_1"]\n',
        encoding="utf-8",
    )
    with pytest.raises(GateCheckFailure, match="broad prefer region 'image_t2i_general'"):
        verify_static_bundle_invariants(cat_path, tax_path)


def test_846_core_basics_gate_enforces_45_queries_and_hard_fails_regressions(tmp_path: Path) -> None:
    from eval.search_ci_gate import CORE_BASICS_CASES, verify_core_basics_gate  # noqa: PLC0415

    assert len(CORE_BASICS_CASES) == 45
    enc = _SemanticGateStubEncoder()
    v_img = enc.encode_one("portrait photo image", "document")
    v_vid = enc.encode_one("cinematic video motion", "document")
    tax = tmp_path / "r846_cb_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["portrait photo image"]
anti = ["cinematic video motion"]

[[region]]
id = "video_t2v"
inputs = ["none"]
output_modalities = ["video"]
action = "prefer"
describe = ["cinematic video motion"]
anti = ["portrait photo image"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    bank = tmp_path / "r846_cb_bank.npz"
    np.savez(
        bank,
        names=np.array(["img_1", "img_2", "img_3", "vid_1", "vid_2"]),
        titles=np.array(["Img 1", "Img 2", "Img 3", "Vid 1", "Vid 2"]),
        open_source=np.array([True, True, True, True, True], dtype=bool),
        output_modality=np.array(["image", "image", "image", "video", "video"]),
        inputs_str=np.array(["none", "none", "none", "none", "none"]),
        task_vecs=np.stack([v_img, v_img, v_img, v_vid, v_vid], axis=0).astype(np.float16),
    )
    rtr = TemplateSearchRouter(enc, bank, tax)

    rec = verify_core_basics_gate(rtr, cases=(("portrait photo image", "image"),))
    assert rec["core_basic:portrait photo image"]["result_count"] == 3

    with pytest.raises(GateCheckFailure, match="top1_modality='image' != expected 'video'"):
        verify_core_basics_gate(rtr, cases=(("portrait photo image", "video"),))

    with pytest.raises(GateCheckFailure, match="result_count=2 < 3"):
        verify_core_basics_gate(rtr, cases=(("cinematic video motion", "video"),))

    with pytest.raises(GateCheckFailure, match="action='handoff_to_agent'"):
        verify_core_basics_gate(rtr, cases=(("what's the weather", None),))


def test_901_astra_6_3_p1_5_and_permanent_ci_gates(tmp_path: Path) -> None:
    from builder.build_search_data import (  # noqa: PLC0415
        _build_catalog_row,  # pyright: ignore[reportPrivateUsage]
    )
    from builder.ccc_client import CatalogCard, HardwareMetadata  # noqa: PLC0415
    from eval.search_ci_gate import (  # noqa: PLC0415
        verify_counterfactual_intent_suite,
        verify_exact_title_self_retrieval,
        verify_explicit_identity_swap_invariant,
        verify_monotonic_tier_invariant,
        verify_taxonomy_consistency,
    )

    stt_card = CatalogCard(
        raw_name="audio_whisper_stt",
        template_name="audio_whisper_stt",
        resource_uid="90100000-0000-4000-8000-0000000000a1",
        workflow_uid="90100000-0000-4000-8000-0000000000b1",
        workflow_sha256="0" * 64,
        content_hash="a" * 16,
        title="Whisper Speech to Text",
        description="Transcribe spoken audio to text",
        task_text="Transcribe spoken audio to text",
        name_text="Whisper Speech to Text",
        task_category="audio",
        output_type="text",
        input_modalities=("audio",),
        inputs_str="audio",
        open_source=True,
        template_kind="workflow",
        is_app=False,
        date="2026-01-01",
        models=("Whisper",),
        supported_versions=(),
        tags=("audio",),
        aliases=(),
        sample_searches=(),
        requires_hf_auth=False,
        search_visibility="normal",
        available_surfaces=("desktop",),
        editorial_boost_json="",
        hardware=HardwareMetadata(resident_gb=8.0, vram_bound=False, provenance="estimated"),
    )
    stt_row = _build_catalog_row(stt_card, 0, rel_demoted=False, ranking_row=None)
    assert stt_row["accepts_zero_files"] is False

    t2i_card = CatalogCard(
        raw_name="image_flux_t2i",
        template_name="image_flux_t2i",
        resource_uid="90100000-0000-4000-8000-0000000000a2",
        workflow_uid="90100000-0000-4000-8000-0000000000b2",
        workflow_sha256="1" * 64,
        content_hash="b" * 16,
        title="Flux Text to Image",
        description="Generate images from text",
        task_text="Generate images from text",
        name_text="Flux Text to Image",
        task_category="image",
        output_type="image",
        input_modalities=(),
        inputs_str="none",
        open_source=True,
        template_kind="workflow",
        is_app=False,
        date="2026-01-01",
        models=("Flux",),
        supported_versions=(),
        tags=("image",),
        aliases=(),
        sample_searches=(),
        requires_hf_auth=False,
        search_visibility="normal",
        available_surfaces=("desktop",),
        editorial_boost_json="",
        hardware=HardwareMetadata(resident_gb=12.0, vram_bound=False, provenance="estimated"),
    )
    t2i_row = _build_catalog_row(t2i_card, 1, rel_demoted=False, ranking_row=None)
    assert t2i_row["accepts_zero_files"] is True

    cat_p = tmp_path / "cat.json"
    cat_p.write_text(
        json.dumps({
            "rows": [
                {
                    "name": "img_local",
                    "template_name": "img_local",
                    "resource_uid": "u1",
                    "title": "Local Flux Image",
                    "search_visibility": "normal",
                    "open_source": True,
                    "output_modality": "image",
                    "is_app": False,
                },
                {
                    "name": "contact_sheet.app",
                    "template_name": "contact_sheet.app",
                    "resource_uid": "u2",
                    "title": "Step 1/2: Contact Sheet",
                    "search_visibility": "normal",
                    "open_source": False,
                    "output_modality": "image",
                    "is_app": True,
                },
            ]
        }),
        encoding="utf-8",
    )
    tax_p = tmp_path / "tax.toml"
    tax_p.write_text(
        'schema_version = "router-intent/1"\n'
        '[catalog]\nabsent_models = ["animatediff"]\n'
        '[aliases]\n"flux" = "Flux"\n'
        '[cohorts]\nlocal_t2i = ["img_local"]\napps = ["contact_sheet.app"]\n'
        '[[region]]\nid = "image_t2i_general"\ncluster_order = ["img_local"]\ndemote = ["contact_sheet.app"]\n',
        encoding="utf-8",
    )
    verify_taxonomy_consistency(cat_p, tax_p)

    tax_p.write_text(
        'schema_version = "router-intent/1"\n'
        '[[region]]\nid = "image_t2i_general"\ncluster_order = ["img_local"]\ndemote = ["img_local"]\n',
        encoding="utf-8",
    )
    with pytest.raises(GateCheckFailure, match="cluster_order/demote overlap"):
        verify_taxonomy_consistency(cat_p, tax_p)

    tax_p.write_text(
        'schema_version = "router-intent/1"\n[cohorts]\napps = ["img_local"]\n',
        encoding="utf-8",
    )
    with pytest.raises(GateCheckFailure, match="contains non-App"):
        verify_taxonomy_consistency(cat_p, tax_p)

    tax_p.write_text(
        'schema_version = "router-intent/1"\n[cohorts]\nlocal_t2i = ["deleted_card_id"]\n',
        encoding="utf-8",
    )
    with pytest.raises(GateCheckFailure, match="stale catalog ID"):
        verify_taxonomy_consistency(cat_p, tax_p)

    tax_p.write_text(
        'schema_version = "router-intent/1"\n[catalog]\nabsent_models = ["animatediff"]\n'
        '[aliases]\n"animatediff" = "AnimateDiff"\n',
        encoding="utf-8",
    )
    with pytest.raises(GateCheckFailure, match="overlaps \\[catalog\\]\\.absent_models"):
        verify_taxonomy_consistency(cat_p, tax_p)

    enc = _SemanticGateStubEncoder()
    v_img = enc.encode_one("portrait photo image generation", "document")
    tax_r = tmp_path / "r901_tax.toml"
    tax_r.write_text(
        """
schema_version = "router-intent/1"
[catalog]
absent_models = ["animatediff"]

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["portrait photo image generation", "replace sky"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    bank_r = tmp_path / "r901_bank.npz"
    np.savez(
        bank_r,
        names=np.array(["img_local", "contact_sheet.app"]),
        titles=np.array(["Local Flux Image", "Step 1/2: Contact Sheet"]),
        open_source=np.array([True, False], dtype=bool),
        output_modality=np.array(["image", "image"]),
        inputs_str=np.array(["none", "none"]),
        resident_gb=np.array([8.0, 0.0], dtype=np.float32),
        task_vecs=np.stack([v_img, v_img], axis=0).astype(np.float16),
    )
    rtr = TemplateSearchRouter(enc, bank_r, tax_r)
    rec_ex = verify_exact_title_self_retrieval(rtr, cat_p)
    assert rec_ex["apps_passed"] == 1 and rec_ex["rate"] == 1.0
    assert verify_monotonic_tier_invariant(rtr)["ok"] is True
    assert verify_explicit_identity_swap_invariant(rtr)["ok"] is True
    with pytest.raises(GateCheckFailure, match="counterfactual intent suite failed"):
        verify_counterfactual_intent_suite(rtr)


def test_s2_subject_swap_and_anti_self_conflict_and_region_hull_bundle(tmp_path: Path) -> None:
    from builder.build_search_data import build_search_data  # noqa: PLC0415
    from comfy_template_search.router import (  # noqa: PLC0415
        REGION_HULL_NPZ_KEYS,
        _atomic_savez_no_pickle,  # pyright: ignore[reportPrivateUsage]
    )
    from eval.search_ci_gate import (  # noqa: PLC0415
        ALLOWED_NPZ_KEYS,
        SubjectSwapGroup,
        verify_subject_swap_invariance,
        verify_taxonomy_anti_self_conflicts,
    )

    assert REGION_HULL_NPZ_KEYS.issubset(ALLOWED_NPZ_KEYS)

    class _SwapStubEnc:
        def encode_one(self, text: str, role: str = "query") -> np.ndarray:
            _ = role
            v = np.zeros(16, dtype=np.float32)
            low = text.lower()
            if "dancing to music" in low:
                v[0] = 0.95
                if "ace" in low:
                    v[1] = 0.70
                else:
                    v[5 + (abs(hash(low)) % 6)] = 0.85
            elif "music track" in low:
                v[1] = 0.95
                v[0] = 0.50
            elif "upscale" in low:
                v[2] = 0.95
            else:
                v[3] = 0.95
            return v / np.float32(max(float(np.linalg.norm(v)), 1e-12))

    enc = _SwapStubEnc()

    tax_bad = tmp_path / "tax_bad.toml"
    tax_bad.write_text(
        'schema_version = "router-intent/1"\n'
        '[[region]]\nid = "upscale_dual"\naction = "prefer"\n'
        'describe = ["upscale 4k photo"]\nanti = ["upscale 4k photo"]\n',
        encoding="utf-8",
    )
    with pytest.raises(GateCheckFailure, match="taxonomy anti self-conflict guard failed"):
        verify_taxonomy_anti_self_conflicts(tax_bad, enc, max_cos=0.75)

    tax_clean = tmp_path / "tax_clean.toml"
    tax_clean.write_text(
        'schema_version = "router-intent/1"\n'
        "[ranking]\nregion_min_score = 0.42\n"
        '[[region]]\nid = "video_audiovisual"\naction = "prefer"\noutput_modalities = ["video"]\n'
        'describe = ["dancing to music"]\nanti = []\n'
        '[[region]]\nid = "audio_music_tts"\naction = "prefer"\noutput_modalities = ["audio"]\n'
        'describe = ["generate a music track"]\nanti = []\n',
        encoding="utf-8",
    )
    anti_rep = verify_taxonomy_anti_self_conflicts(tax_clean, enc, max_cos=0.75)
    assert anti_rep["ok"] is True and anti_rep["anti_count"] == 0 and anti_rep["conflicts"] == 0

    hull_src = tmp_path / "armB_hull.npz"
    _atomic_savez_no_pickle(
        hull_src,
        {
            "region_ids": np.array(["video_audiovisual", "audio_music_tts"]),
            "W": np.array([[6.0, 0.0, 0.0, 0.0], [0.0, 6.0, 0.0, 0.0]], dtype=np.float32),
            "b": np.array([0.0, 0.0], dtype=np.float32),
            "mu": np.array([[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0]], dtype=np.float32),
            "r_cos_p05": np.array([0.55, 0.55], dtype=np.float32),
            "region_hull_meta": np.array([0.0, 4.0, 1.0, 0.25, 0.12], dtype=np.float32),
        },
    )
    fixture = tmp_path / "fixture.json"
    fixture.write_text(
        json.dumps({
            "snapshot_id": "abc1234567890def",
            "live_rev": 31,
            "workflows": [
                {
                    "uid": "wf-vid-1",
                    "data": {
                        "template_name": "video_minimax_h3_t2v",
                        "title": "MiniMax H3 Dancing Video",
                        "description": "dancing to music audiovisual video clip",
                        "output_type": "video",
                        "available_surfaces": ["local_templates"],
                        "search_visibility": "generic",
                    },
                },
                {
                    "uid": "wf-aud-1",
                    "data": {
                        "template_name": "audio_ace_music",
                        "title": "ACE Music Generator",
                        "description": "generate a music track audio only",
                        "output_type": "audio",
                        "available_surfaces": ["local_templates"],
                        "search_visibility": "generic",
                    },
                },
            ],
            "apps": [],
        }),
        encoding="utf-8",
    )
    weights_dir = tmp_path / "weights"
    weights_dir.mkdir()
    (weights_dir / "weights.bin").write_bytes(b"STEW2PK1" + b"\x00" * 32)
    (weights_dir / "tokenizer.model").write_bytes(b"tok")
    (weights_dir / "GEMMA_TERMS_OF_USE.txt").write_text("terms", encoding="utf-8")
    (weights_dir / "NOTICE").write_text("notice", encoding="utf-8")

    out_hull = tmp_path / "build_hull"
    res_hull = build_search_data(
        out_dir=out_hull,
        taxonomy_path=tax_clean,
        fixture_path=fixture,
        weights_dir=weights_dir,
        encoder=enc,
        allow_local_http=True,
        validate_encoder_headers=False,
        region_hull_path=hull_src,
    )
    out_legacy = tmp_path / "build_legacy"
    res_legacy = build_search_data(
        out_dir=out_legacy,
        taxonomy_path=tax_clean,
        fixture_path=fixture,
        weights_dir=weights_dir,
        encoder=enc,
        allow_local_http=True,
        validate_encoder_headers=False,
    )

    rtr_hull = TemplateSearchRouter(enc, res_hull.vecs_path, tax_clean, catalog_json=res_hull.catalog_path)
    rtr_legacy = TemplateSearchRouter(enc, res_legacy.vecs_path, tax_clean, catalog_json=res_legacy.catalog_path)
    assert rtr_hull.has_region_hull is True
    assert rtr_legacy.has_region_hull is False

    mini_groups = (
        SubjectSwapGroup(
            name="dancing_to_music",
            template="{s} dancing to music",
            subjects=("man", "woman", "cat", "dog", "robot"),
            expected_regions=frozenset({"video_audiovisual"}),
            forbidden_regions=frozenset({"audio_music_tts"}),
            require_unanimous=True,
        ),
        SubjectSwapGroup(
            name="generate_music_track",
            template="generate a {s} music track",
            subjects=("jazz", "lofi", "techno", "piano", "orchestral"),
            expected_regions=frozenset({"audio_music_tts"}),
            require_unanimous=True,
        ),
    )
    sw_rep = verify_subject_swap_invariance(rtr_hull, groups=mini_groups, min_exact_rate=1.0)
    assert sw_rep["ok"] is True and sw_rep["exact_ok"] == 10 and sw_rep["audio_leaks"] == 0

    bad_hull_src = tmp_path / "bad_hull.npz"
    _atomic_savez_no_pickle(
        bad_hull_src,
        {
            "region_ids": np.array(["video_audiovisual", "audio_music_tts"]),
            "W": np.array([[0.0, 6.0, 0.0, 0.0], [6.0, 0.0, 0.0, 0.0]], dtype=np.float32),
            "b": np.array([0.0, 0.0], dtype=np.float32),
            "mu": np.array([[0.0, 1.0, 0.0, 0.0], [1.0, 0.0, 0.0, 0.0]], dtype=np.float32),
            "r_cos_p05": np.array([0.55, 0.55], dtype=np.float32),
            "region_hull_meta": np.array([0.0, 4.0, 1.0, 0.25, 0.12], dtype=np.float32),
        },
    )
    out_bad = tmp_path / "build_bad"
    res_bad = build_search_data(
        out_dir=out_bad,
        taxonomy_path=tax_clean,
        fixture_path=fixture,
        weights_dir=weights_dir,
        encoder=enc,
        allow_local_http=True,
        validate_encoder_headers=False,
        region_hull_path=bad_hull_src,
    )
    rtr_bad = TemplateSearchRouter(enc, res_bad.vecs_path, tax_clean, catalog_json=res_bad.catalog_path)
    with pytest.raises(GateCheckFailure, match="audio leak"):
        verify_subject_swap_invariance(rtr_bad, groups=mini_groups, min_exact_rate=1.0)


def test_wave_c_simplified_hardware_modality_overrides_input_contracts_and_hard_gates(tmp_path: Path) -> None:
    from builder.build_search_data import (  # noqa: PLC0415
        SearchBuildError,
        validate_catalog_input_contracts,
    )
    from comfy_template_search.router import (  # noqa: PLC0415
        _atomic_savez_no_pickle,  # pyright: ignore[reportPrivateUsage]
    )
    from eval.search_ci_gate import (  # noqa: PLC0415
        ALLOWED_CATALOG_ROW_KEYS,
        LEGACY_HARDWARE_ROW_KEYS,
        S2_FORENSIC_CI_SUITE_PATH,
        verify_simplified_hardware_catalog_gate,
        verify_taxonomy_consistency,
    )

    assert "resident_gb" in ALLOWED_CATALOG_ROW_KEYS
    assert "vram_bound" in ALLOWED_CATALOG_ROW_KEYS
    assert not (LEGACY_HARDWARE_ROW_KEYS & ALLOWED_CATALOG_ROW_KEYS)
    assert "quality_score" in ALLOWED_CATALOG_ROW_KEYS
    wf_txt = (REPO_ROOT / ".github" / "workflows" / "release-search-data.yml").read_text(encoding="utf-8")
    assert "--region-hull" in wf_txt and "--prompt-targets" in wf_txt and "--popularity-scores" in wf_txt
    assert "--require-region-hull" in wf_txt and "has_region_hull" in wf_txt
    assert "default: 'armB'" in wf_txt and "default: 'granite-r2-w3-lm2-v1'" in wf_txt and "ste-w3-v3" in wf_txt
    assert "F02 guard: missing required SEARCH_R2_REGION_HULL_S3_URI" in wf_txt
    assert "F02 guard: missing required SEARCH_R2_PROMPT_TARGETS_S3_URI" in wf_txt
    forensic_doc = cast(dict[str, object], json.loads(S2_FORENSIC_CI_SUITE_PATH.read_text(encoding="utf-8")))
    assert forensic_doc["schema"] == "fta-s2-forensic-suite/v1"
    assert len(cast(list[object], forensic_doc["cases"])) >= 40

    with pytest.raises(SearchBuildError, match="STT workflow"):
        validate_catalog_input_contracts([
            {
                "name": "api_fishaudio_speech_to_text",
                "title": "Speech to Text",
                "inputs_str": "none",
                "accepts_zero_files": True,
            }
        ])
    with pytest.raises(SearchBuildError, match="graph input contract violation"):
        validate_catalog_input_contracts(
            [{"name": "wf_needs_img", "title": "Edit", "inputs_str": "none", "accepts_zero_files": True}],
            graphs_by_id={"wf_needs_img": {"nodes": [{"type": "LoadImage", "mode": 0}]}},
        )
    validate_catalog_input_contracts(
        [{"name": "wf_muted_img", "title": "T2I", "inputs_str": "none", "accepts_zero_files": True}],
        graphs_by_id={"wf_muted_img": {"nodes": [{"type": "LoadImage", "mode": 2}]}},
    )

    tax_path = tmp_path / "tax_wave_c.toml"
    tax_path.write_text(
        """
schema_version = "router-intent/1"
[catalog.modality_overrides]
image_minimax_h3_image_character_swap = "image"
api_runway_reference_to_image = "image"
[catalog.rename."image_minimax_h3_image_character_swap"]
title = "MiniMax H3 Character Swap"
[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["portrait photo image"]
anti = []
""".strip()
        + "\n",
        encoding="utf-8",
    )
    fixture = tmp_path / "fixture_wave_c.json"
    fixture.write_text(
        json.dumps({
            "snapshot_id": "1234567890abcdef",
            "live_rev": 32,
            "workflows": [
                {
                    "uid": "wf-char-swap",
                    "data": {
                        "template_name": "image_minimax_h3_image_character_swap",
                        "title": "MiniMax H3 Character Swap",
                        "output_type": "video",
                        "open_source": True,
                        "size": 30 * (1024**3),
                        "available_surfaces": ["local_templates"],
                        "search_visibility": "generic",
                        "workflow": {"nodes": [{"type": "LoadImage", "mode": 0}]},
                    },
                },
                {
                    "uid": "wf-runway-ref",
                    "data": {
                        "template_name": "api_runway_reference_to_image",
                        "title": "Runway Reference to Image",
                        "output_type": "video",
                        "open_source": False,
                        "available_surfaces": ["cloud_templates"],
                        "search_visibility": "generic",
                    },
                },
            ],
        }),
        encoding="utf-8",
    )
    pt_path = tmp_path / "pt.json"
    pt_path.write_text(
        json.dumps({"targets": {"image_minimax_h3_image_character_swap": {"node_id": 6, "widget_name": "text"}}}),
        encoding="utf-8",
    )
    pop_path = tmp_path / "popularity_scores.json"
    pop_path.write_text(
        json.dumps({
            "schema_version": 2,
            "templates": [
                {"name": "image_minimax_h3_image_character_swap", "score_cohort_v2": 84.5},
            ],
        }),
        encoding="utf-8",
    )
    hull_path = tmp_path / "hull.npz"
    _atomic_savez_no_pickle(
        hull_path,
        {
            "region_ids": np.array(["image_t2i_general"]),
            "W": np.array([[6.0, 0.0, 0.0, 0.0]], dtype=np.float32),
            "b": np.array([0.0], dtype=np.float32),
            "mu": np.array([[1.0, 0.0, 0.0, 0.0]], dtype=np.float32),
            "r_cos_p05": np.array([0.55], dtype=np.float32),
            "region_hull_meta": np.array([0.0, 4.0, 1.0, 0.25, 0.12], dtype=np.float32),
        },
    )
    w_dir = _stage_synthetic_weights(tmp_path)
    out_dir = tmp_path / "out_wave_c"
    enc = _SemanticGateStubEncoder()
    res = build_search_data(
        out_dir=out_dir,
        taxonomy_path=tax_path,
        fixture_path=fixture,
        weights_dir=w_dir,
        encoder=enc,
        builder_git_sha=FAKE_GIT_SHA,
        prompt_targets_path=pt_path,
        region_hull_path=hull_path,
        popularity_scores_path=pop_path,
    )
    cat_doc = cast(dict[str, object], json.loads(res.catalog_path.read_text(encoding="utf-8")))
    by_name = {str(r["name"]): r for r in cast(list[dict[str, object]], cat_doc["rows"])}
    swap_row = by_name["image_minimax_h3_image_character_swap"]
    assert swap_row["output_modality"] == "image"
    assert swap_row["inputs_str"] == "image" and swap_row["accepts_zero_files"] is False
    assert swap_row["resident_gb"] == 34.0 and swap_row["vram_bound"] is False
    assert swap_row["disk_gb"] == pytest.approx(round((30 * (1024**3)) / 1e9, 2))
    assert by_name["api_runway_reference_to_image"]["disk_gb"] == 0.0
    assert not (LEGACY_HARDWARE_ROW_KEYS & set(swap_row))
    assert swap_row["quality_score"] == pytest.approx(84.5 + 20.0 * 0.5)
    assert by_name["api_runway_reference_to_image"]["output_modality"] == "image"
    assert by_name["api_runway_reference_to_image"]["quality_score"] == pytest.approx(58.0 + 20.0 * 0.5)
    with zipfile.ZipFile(res.vecs_path, "r") as zf:
        assert "quality_score.npy" in zf.namelist()

    hw_rep = verify_simplified_hardware_catalog_gate(res.catalog_path)
    assert hw_rep["ok"] is True and hw_rep["legacy_keys"] == 0
    gate_rep = run_search_ci_gate(
        build_dir=out_dir,
        taxonomy_path=tax_path,
        fixture_path=fixture,
        weights_dir=w_dir,
        encoder=enc,
        verify_reproducible=True,
        prompt_targets_path=pt_path,
        region_hull_path=hull_path,
        popularity_scores_path=pop_path,
        quality_cases=(QualityCase(name="wc_q", query="portrait photo image", expected_action="prefer"),),
    )
    assert gate_rep.ok is True and gate_rep.reproducibility_verified is True

    bad_tax = tmp_path / "bad_stale_tax.toml"
    bad_tax.write_text(
        'schema_version = "router-intent/1"\n[catalog.rename."ghost_stale_wf"]\ntitle = "Ghost"\n',
        encoding="utf-8",
    )
    with pytest.raises(GateCheckFailure, match=r"\[catalog\.rename\] references stale catalog IDs"):
        verify_taxonomy_consistency(res.catalog_path, bad_tax, check_stale_ids=True)

    bad_ov = tmp_path / "bad_ov_tax.toml"
    bad_ov.write_text(
        'schema_version = "router-intent/1"\n[[override]]\ntemplate = "ghost_ov_wf"\npenalty = 0.2\n',
        encoding="utf-8",
    )
    with pytest.raises(GateCheckFailure, match=r"\[\[override\]\] references stale catalog IDs"):
        verify_taxonomy_consistency(res.catalog_path, bad_ov, check_stale_ids=True)

    bad_cat = tmp_path / "bad_hw_cat.json"
    bad_cat.write_text(
        json.dumps({
            "schema_version": 1,
            "rows": [
                {
                    "name": "image_bad_legacy",
                    "open_source": True,
                    "output_modality": "image",
                    "resident_gb": 16.0,
                    "vram_bound": False,
                    "min_vram_gb": 16.0,
                }
            ],
        }),
        encoding="utf-8",
    )
    with pytest.raises(GateCheckFailure, match="legacy hardware keys leaked"):
        verify_simplified_hardware_catalog_gate(bad_cat)

    bad_vb = tmp_path / "bad_vb_cat.json"
    bad_vb.write_text(
        json.dumps({
            "schema_version": 1,
            "rows": [
                {
                    "name": "image_ideogram_4_6_text_to_image",
                    "open_source": True,
                    "output_modality": "image",
                    "resident_gb": 12.0,
                    "vram_bound": False,
                }
            ],
        }),
        encoding="utf-8",
    )
    with pytest.raises(GateCheckFailure, match="expected vram_bound=True"):
        verify_simplified_hardware_catalog_gate(bad_vb)

    assert not hasattr(res, "search_bank_path")
    assert not hasattr(res, "versioned_bank_path")
    assert not hasattr(res, "search_bank_sha256")
    assert not hasattr(res, "search_bank_bytes")
    assert not hasattr(gate_rep, "search_bank_sha256")
    assert not hasattr(gate_rep, "search_bank_bytes")

    from builder.build_search_data import compute_resident_hardware_spec  # noqa: PLC0415

    assert compute_resident_hardware_spec(
        "image_custom_measured_non_anchor",
        old_resident_gb=20.0,
        old_vram_bound=True,
        provenance="measured",
        size_bytes=35 * (1024**3),
    ) == (20.0, True, "measured")

    measured_fixture = tmp_path / "fixture_measured_f26.json"
    measured_fixture.write_text(
        json.dumps({
            "snapshot_id": "fedcba0987654321",
            "live_rev": 34,
            "workflows": [
                {
                    "uid": "wf-measured-f26",
                    "data": {
                        "template_name": "image_custom_measured_non_anchor",
                        "title": "Custom Measured Workflow",
                        "output_type": "image",
                        "open_source": True,
                        "size": 35 * (1024**3),
                        "hardware": {"resident_gb": 20.0, "vram_bound": True, "provenance": "measured"},
                        "available_surfaces": ["local_templates"],
                        "search_visibility": "generic",
                    },
                },
                {
                    "uid": "wf-anchor-override-f26",
                    "data": {
                        "template_name": "video_minimax_h3_t2v",
                        "title": "MiniMax H3 T2V",
                        "output_type": "video",
                        "open_source": True,
                        "hardware": {"resident_gb": 28.0, "vram_bound": True, "provenance": "measured"},
                        "available_surfaces": ["local_templates"],
                        "search_visibility": "generic",
                    },
                },
            ],
        }),
        encoding="utf-8",
    )
    res_f26 = build_search_data(
        out_dir=tmp_path / "out_f26",
        taxonomy_path=tax_path,
        fixture_path=measured_fixture,
        weights_dir=w_dir,
        encoder=enc,
        builder_git_sha=FAKE_GIT_SHA,
    )
    f26_rows = {
        str(r["name"]): r
        for r in cast(list[dict[str, object]], json.loads(res_f26.catalog_path.read_text(encoding="utf-8"))["rows"])
    }
    assert f26_rows["image_custom_measured_non_anchor"]["resident_gb"] == 20.0
    assert f26_rows["image_custom_measured_non_anchor"]["vram_bound"] is True
    assert f26_rows["image_custom_measured_non_anchor"]["hardware_provenance"] == "measured"
    assert f26_rows["video_minimax_h3_t2v"]["resident_gb"] == 44.0
    assert f26_rows["video_minimax_h3_t2v"]["vram_bound"] is False
    assert f26_rows["video_minimax_h3_t2v"]["hardware_provenance"] == "measured"


def test_s2_vecs_int8_quantization_size_reduction_and_cosine_parity(tmp_path: Path) -> None:
    import hashlib  # noqa: PLC0415

    from builder.build_search_data import quantize_matrix_int8  # noqa: PLC0415
    from comfy_template_search.router import (  # noqa: PLC0415
        _atomic_savez_no_pickle,  # pyright: ignore[reportPrivateUsage]
        _load_vec_matrix,  # pyright: ignore[reportPrivateUsage]
    )

    rng = np.random.default_rng(42)
    raw_vecs = rng.standard_normal((64, 768)).astype(np.float32)
    norms = np.linalg.norm(raw_vecs, axis=1, keepdims=True)
    raw_vecs = raw_vecs / norms
    raw_vecs[0] = 0.0
    q_i8, sc_f16 = quantize_matrix_int8(raw_vecs)
    assert q_i8.dtype == np.int8 and sc_f16.dtype == np.dtype("<f2") and sc_f16.shape == (64, 1)
    assert q_i8.tobytes()[:768] == b"\x00" * 768
    assert float(cast(float, sc_f16.item(0, 0))) == 0.0

    deq = _load_vec_matrix({"m": q_i8, "m_scale": sc_f16}, "m")
    cosines = np.sum(raw_vecs[1:] * deq[1:], axis=1)
    assert float(np.min(cosines)) >= 0.9998, f"min cosine {float(np.min(cosines)):.6f} < 0.9998"

    class _DenseSemantic768Encoder(_SemanticGateStubEncoder):
        @override
        def encode_one(self, text: str, role: Literal["query", "document"] = "query") -> Float32Array:
            base = np.tile(super().encode_one(text, role)[:16], 48).astype(np.float32)
            seed = int.from_bytes(hashlib.sha256(text.encode("utf-8")).digest()[:8], "little")
            tail = np.random.default_rng(seed).standard_normal(768).astype(np.float32) * np.float32(0.05)
            v = (base + tail).astype(np.float32)
            return (v / np.float32(np.linalg.norm(v))).astype(np.float32)

    tax_path = _write_sample_taxonomy(tmp_path / "tax_q.toml")
    fixture_path = tmp_path / "fixture_q.json"
    fixture_path.write_text(json.dumps(_sample_catalog_payloads()), encoding="utf-8")
    hull_path = tmp_path / "hull_q.npz"
    _atomic_savez_no_pickle(
        hull_path,
        {
            "region_ids": np.array(["image_remove_bg"]),
            "W": np.ones((1, 4), dtype=np.float32),
            "b": np.array([0.0], dtype=np.float32),
            "mu": np.array([[1.0, 0.0, 0.0, 0.0]], dtype=np.float32),
            "r_cos_p05": np.array([0.55], dtype=np.float32),
            "region_hull_meta": np.array([0.0, 4.0, 1.0, 0.25, 0.12], dtype=np.float32),
        },
    )
    w_dir = _stage_synthetic_weights(tmp_path)
    enc = _DenseSemantic768Encoder()

    res_fp16 = build_search_data(
        out_dir=tmp_path / "out_fp16",
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        weights_dir=w_dir,
        encoder=enc,
        builder_git_sha=FAKE_GIT_SHA,
        region_hull_path=hull_path,
        quantize_vecs="fp16",
    )
    res_int8 = build_search_data(
        out_dir=tmp_path / "out_int8",
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        weights_dir=w_dir,
        encoder=enc,
        builder_git_sha=FAKE_GIT_SHA,
        region_hull_path=hull_path,
        quantize_vecs="int8",
    )

    assert res_int8.vecs_bytes < res_fp16.vecs_bytes * 0.70, (
        f"expected int8 vecs.npz ({res_int8.vecs_bytes} B) << fp16 ({res_fp16.vecs_bytes} B)"
    )
    from eval.search_ci_gate import _load_npz_strict  # noqa: PLC0415  # pyright: ignore[reportPrivateUsage]

    z16, _ = _load_npz_strict(res_fp16.vecs_path)
    z8, _ = _load_npz_strict(res_int8.vecs_path)
    assert z8["task_vecs"].dtype == np.int8 and z8["task_vecs_scale"].dtype == np.dtype("<f2")
    assert z8["name_vecs"].dtype == np.int8 and z8["name_vecs_scale"].dtype == np.dtype("<f2")
    assert z8["region_hull_W"].dtype == np.float32
    t16 = _load_vec_matrix(z16, "task_vecs")
    t8 = _load_vec_matrix(z8, "task_vecs")
    t16_n = t16 / np.linalg.norm(t16, axis=1, keepdims=True)
    min_cos = float(np.min(np.sum(t16_n * t8, axis=1)))
    assert min_cos >= 0.9998, f"task_vecs int8 min cosine {min_cos:.6f} < 0.9998"

    for out_d in (tmp_path / "out_int8", tmp_path / "out_fp16"):
        rep = run_search_ci_gate(
            build_dir=out_d,
            taxonomy_path=tax_path,
            fixture_path=fixture_path,
            weights_dir=w_dir,
            encoder=enc,
            verify_reproducible=True,
            require_region_hull=True,
            region_hull_path=hull_path,
            quality_cases=(QualityCase(name="q_bg", query="remove background", expected_action="prefer"),),
        )
        assert rep.ok is True and rep.reproducibility_verified is True and rep.has_region_hull is True
        assert rep.to_dict()["has_region_hull"] is True

    out_no_hull = tmp_path / "out_no_hull"
    build_search_data(
        out_dir=out_no_hull,
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        weights_dir=w_dir,
        encoder=enc,
        builder_git_sha=FAKE_GIT_SHA,
        quantize_vecs="int8",
    )
    with pytest.raises(GateCheckFailure, match="Arm B region hull required"):
        run_search_ci_gate(
            build_dir=out_no_hull,
            taxonomy_path=tax_path,
            fixture_path=fixture_path,
            weights_dir=w_dir,
            encoder=enc,
            require_region_hull=True,
            quality_cases=(QualityCase(name="q_bg", query="remove background", expected_action="prefer"),),
        )

    from builder.build_search_data import resolve_encoder_artifacts  # noqa: PLC0415

    grn_dir = tmp_path / "grn_weights"
    grn_dir.mkdir()
    grn_hdr = json.dumps({"format": "granite_r2_w3_lm2/1", "tensors": {}}).encode("utf-8")
    (grn_dir / "weights.bin").write_bytes(b"GRN3PK1\x00" + len(grn_hdr).to_bytes(4, "little") + grn_hdr + b"\x00" * 32)
    (grn_dir / "tokenizer.model").write_bytes(b"GRNBPE01" + b"\x00" * 40)
    (grn_dir / "GEMMA_TERMS_OF_USE.txt").write_text("terms", encoding="utf-8")
    (grn_dir / "NOTICE").write_text("Apache-2.0 ibm-granite/granite-embedding-97m-multilingual-r2\n", encoding="utf-8")
    grn_arts = resolve_encoder_artifacts(weights_dir=grn_dir, validate_headers=True)
    assert grn_arts.weights_path == grn_dir / "weights.bin"
    assert grn_arts.tokenizer_path == grn_dir / "tokenizer.model"

    (grn_dir / "tokenizer.model").write_bytes(b"NOTABPE!" + b"\x00" * 40)
    with pytest.raises(SearchBuildError, match="bad Granite BPE magic"):
        resolve_encoder_artifacts(weights_dir=grn_dir, validate_headers=True)


def test_optional_mirror_url_omitted_cleanly_in_build_and_gate(tmp_path: Path) -> None:
    w_dir = _stage_synthetic_weights(tmp_path)
    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    fixture_path = tmp_path / "fixture.json"
    fixture_path.write_text(json.dumps(_sample_catalog_payloads()), encoding="utf-8")
    enc = _SemanticGateStubEncoder()

    for mirror_val in (None, "", "   "):
        out_dir = tmp_path / ("out_none" if mirror_val is None else f"out_{len(mirror_val)}")
        res = build_search_data(
            out_dir=out_dir,
            taxonomy_path=tax_path,
            fixture_path=fixture_path,
            weights_dir=w_dir,
            encoder=enc,
            cdn_base_url="https://catalog-assets.comfy.org/search",
            mirror_base_url=mirror_val,
            builder_git_sha=FAKE_GIT_SHA,
        )
        c2_doc = cast(dict[str, object], json.loads(res.c2_bundle_path.read_text(encoding="utf-8")))
        files = cast(list[dict[str, object]], c2_doc["files"])
        assert len(files) == 7
        for entry in files:
            assert set(entry.keys()) == {"path", "url", "sha256", "bytes"}
            assert "mirror_url" not in entry

        rep = run_search_ci_gate(
            build_dir=out_dir,
            taxonomy_path=tax_path,
            fixture_path=fixture_path,
            weights_dir=w_dir,
            encoder=enc,
            verify_reproducible=True,
            quality_cases=(QualityCase(name="q_bg", query="remove background", expected_action="prefer"),),
        )
        assert rep.ok is True and rep.reproducibility_verified is True

    wf_text = (REPO_ROOT / ".github" / "workflows" / "release-search-data.yml").read_text(encoding="utf-8")
    assert "skipping optional mirror upload" in wf_text
    assert 'MIRROR_ARG=(--mirror-base-url "${MIRROR_BASE_URL}")' in wf_text


def test_g3_granite_provenance_legal_guard_and_own_sha_immutable_urls(tmp_path: Path) -> None:
    from builder.build_search_data import (  # noqa: PLC0415
        GRANITE_ENCODER_FORMAT,
        detect_encoder_format,
        resolve_encoder_artifacts,
    )
    from comfy_search_weights.stage import ENCODER_FORMAT  # noqa: PLC0415

    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    fixture_path = tmp_path / "fixture.json"
    fixture_path.write_text(json.dumps(_sample_catalog_payloads()), encoding="utf-8")
    enc = _SemanticGateStubEncoder()

    grn_dir = tmp_path / "granite_weights"
    grn_dir.mkdir()
    grn_hdr = json.dumps({"format": "GRN3PK1", "model_type": "granite_modernbert_stew3", "tensors": {}}).encode("utf-8")
    (grn_dir / "weights.bin").write_bytes(b"GRN3PK1\x00" + len(grn_hdr).to_bytes(4, "little") + grn_hdr + b"\x00" * 32)
    (grn_dir / "tokenizer.model").write_bytes(b"GRNBPE01" + b"\x00" * 40)

    with pytest.raises(SearchBuildError, match="missing required GEMMA_TERMS_OF_USE.txt"):
        resolve_encoder_artifacts(weights_dir=grn_dir, model_version="granite-r2-w3-lm2-v1", validate_headers=True)

    (grn_dir / "GEMMA_TERMS_OF_USE.txt").write_text("Granite Apache 2.0 terms note\n", encoding="utf-8")
    with pytest.raises(SearchBuildError, match="missing required NOTICE"):
        resolve_encoder_artifacts(weights_dir=grn_dir, model_version="granite-r2-w3-lm2-v1", validate_headers=True)

    (grn_dir / "NOTICE").write_text(
        "Gemma is provided under and subject to the Gemma Terms of Use.\n", encoding="utf-8"
    )
    with pytest.raises(SearchBuildError, match="Apache 2.0 Granite provenance"):
        resolve_encoder_artifacts(weights_dir=grn_dir, model_version="granite-r2-w3-lm2-v1", validate_headers=True)

    (grn_dir / "NOTICE").write_text(
        "SPDX-License-Identifier: Apache-2.0\nibm-granite/granite-embedding-97m-multilingual-r2\n",
        encoding="utf-8",
    )
    with pytest.raises(SearchBuildError, match="declares Gemma/STE"):
        resolve_encoder_artifacts(weights_dir=grn_dir, model_version="ste-w3-v3", validate_headers=True)

    gemma_dir = _stage_synthetic_weights(tmp_path)
    with pytest.raises(SearchBuildError, match="declares Granite"):
        resolve_encoder_artifacts(weights_dir=gemma_dir, model_version="granite-r2-w3-lm2-v1", validate_headers=True)
    assert detect_encoder_format(gemma_dir / "weights.bin") == ENCODER_FORMAT
    assert detect_encoder_format(grn_dir / "weights.bin") == GRANITE_ENCODER_FORMAT

    out_dir = tmp_path / "granite_out"
    cdn_stage = tmp_path / "granite_cdn"
    res = build_search_data(
        out_dir=out_dir,
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        weights_dir=grn_dir,
        encoder=enc,
        model_version="granite-r2-w3-lm2-v1",
        cdn_base_url="https://catalog-assets.comfy.org/search",
        stage_cdn_dir=cdn_stage,
        builder_git_sha=FAKE_GIT_SHA,
    )
    assert res.release_manifest["encoder_format"] == GRANITE_ENCODER_FORMAT
    assert res.release_manifest["encoder_format"] != ENCODER_FORMAT

    files = cast(list[dict[str, object]], res.c2_bundle["files"])
    by_path = {str(f["path"]): f for f in files}
    w_sha = str(by_path["weights.bin"]["sha256"])
    t_sha = str(by_path["tokenizer.model"]["sha256"])
    terms_sha = str(by_path["GEMMA_TERMS_OF_USE.txt"]["sha256"])
    notice_sha = str(by_path["NOTICE"]["sha256"])
    assert len({w_sha, t_sha, terms_sha, notice_sha}) == 4
    for rel_p, entry in by_path.items():
        own_sha = str(entry["sha256"])
        assert str(entry["url"]).endswith(f"/{own_sha}/{rel_p}"), (rel_p, entry["url"])
        assert (cdn_stage / own_sha / rel_p).is_file()

    bad_c2 = copy.deepcopy(res.c2_bundle)
    bad_files = cast(list[dict[str, object]], bad_c2["files"])
    bad_files[1]["url"] = f"https://catalog-assets.comfy.org/search/{w_sha}/tokenizer.model"
    with pytest.raises(SearchBuildError, match="prefix of sha256"):
        validate_c2_search_bundle_manifest(bad_c2)

    rep = run_search_ci_gate(
        build_dir=out_dir,
        taxonomy_path=tax_path,
        fixture_path=fixture_path,
        weights_dir=grn_dir,
        encoder=enc,
        verify_reproducible=True,
        quality_cases=(QualityCase(name="q_bg", query="remove background", expected_action="prefer"),),
    )
    assert rep.ok is True

    tampered = cast(dict[str, object], json.loads(res.release_manifest_path.read_text(encoding="utf-8")))
    tampered["encoder_format"] = ENCODER_FORMAT
    res.release_manifest_path.write_text(json.dumps(tampered), encoding="utf-8")
    with pytest.raises(GateCheckFailure, match="encoder_format mismatch"):
        run_search_ci_gate(
            build_dir=out_dir,
            taxonomy_path=tax_path,
            fixture_path=fixture_path,
            weights_dir=grn_dir,
            encoder=enc,
            quality_cases=(QualityCase(name="q_bg", query="remove background", expected_action="prefer"),),
        )


def test_i1_legacy_hardware_aliases_ignored_and_c1_mixed_output_type_preserved(tmp_path: Path) -> None:
    from builder.ccc_client import _parse_hardware, infer_output_type  # noqa: PLC0415  # pyright: ignore[reportPrivateUsage]

    legacy_only = _parse_hardware({
        "min_vram_gb": 16.0,
        "rec_vram_gb": 24.0,
        "min_ram_gb": 32.0,
        "min_total_mem_gb": 44.0,
        "provenance": "estimated",
    })
    assert legacy_only.resident_gb == 0.0
    assert legacy_only.vram_bound is False

    modern = _parse_hardware({"resident_gb": 12.0, "vram_bound": True, "provenance": "measured"})
    assert modern.resident_gb == 12.0
    assert modern.vram_bound is True
    assert modern.provenance == "measured"

    assert infer_output_type("multi_stage_pipeline_workflow", explicit=("mixed",)) == "mixed"
    assert infer_output_type("video_and_audio_studio", explicit=("MIXED",)) == "mixed"

    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    taxonomy = load_taxonomy_config(tax_path)
    doc = _sample_catalog_payloads()
    t_root = cast(dict[str, object], doc["templates"])
    local_doc = cast(dict[str, object], t_root["local_templates"])
    cats = cast(list[dict[str, object]], local_doc["categories"])
    tmpls = cast(list[dict[str, object]], cats[0]["templates"])
    tmpls[2]["outputType"] = "mixed"
    wf_items = cast(list[dict[str, object]], doc["workflow_items"])
    cast(dict[str, object], wf_items[0]["data"])["output_type"] = "mixed"
    fix_path = tmp_path / "mixed_fix.json"
    fix_path.write_text(json.dumps(doc), encoding="utf-8")
    snap = load_fixture_snapshot(fix_path, taxonomy)
    by_name = {c.raw_name: c for c in snap.cards}
    assert by_name[str(tmpls[2]["name"])].output_type == "mixed"
    assert by_name[str(tmpls[0]["name"])].output_type == "mixed"


def test_g1_workflow_concurrency_freshness_provenance_mirror_parity_and_ci_wiring() -> None:
    wf_text = (REPO_ROOT / ".github" / "workflows" / "release-search-data.yml").read_text(encoding="utf-8")
    assert "group: release-search-data-${{ inputs.target || 'prod' }}" in wf_text
    assert "release-search-data-${{ inputs.target || 'scheduled' }}" not in wf_text
    assert 'CCC_URL="${STAGING_CCC_URL:-https://stagingcloud.comfy.org}"' in wf_text
    assert 'CCC_URL="${PROD_CCC_URL:-https://cloud.comfy.org}"' in wf_text
    assert 'CDN_BASE="${PROD_CDN_BASE_URL:-https://desktop-assets.comfy.org/search}"' in wf_text
    assert 'CDN_BASE="${STAGING_CDN_BASE_URL:-https://desktop-assets.comfy.org/search}"' in wf_text
    assert "stagingapi.comfy.org" not in wf_text
    assert "https://api.comfy.org" not in wf_text
    assert "refusing to regress live ccc_live_rev" in wf_text
    assert "r2_object_exists" in wf_text
    assert "Range: bytes=0-0" in wf_text
    assert 'ARCHIVE_DIR="${RELEASES_PREFIX}/${SNAPSHOT_ID}-${VECS_SHA16}-${BUNDLE_SHA16}"' in wf_text
    assert 'IMMUTABLE_PROVENANCE_KEY="${ARCHIVE_DIR}/release_manifest.json"' in wf_text
    assert 'IMMUTABLE_MANIFEST_KEY="${ARCHIVE_DIR}/search-bundle.json"' in wf_text
    assert wf_text.index("${IMMUTABLE_PROVENANCE_KEY}") < wf_text.index('r2_put_file "${BUILD_DIR}/search-bundle.json" "${MANIFEST_KEY}"')
    assert wf_text.index("${IMMUTABLE_MANIFEST_KEY}") < wf_text.index('r2_put_file "${BUILD_DIR}/search-bundle.json" "${MANIFEST_KEY}"')
    assert "SEARCH_R2_GRANITE_WEIGHTS_S3_URI" in wf_text
    assert "SEARCH_R2_GEMMA_WEIGHTS_S3_URI" in wf_text
    assert "SEARCH_R2_GRANITE_REGION_HULL_S3_URI" in wf_text
    assert "SEARCH_R2_GEMMA_REGION_HULL_S3_URI" in wf_text
    assert 'model_version=r"\'"${MODEL_VERSION}"\'"' in wf_text
    assert "search-model-granite-r2-w3-lm2-v1" in wf_text
    assert "1d57d818d2d045cc17e9a0d42c782ccaaedd52614355a9ca0dba915a380b49df" in wf_text
    assert "65f86dc4869051f00a83dd757029e97227aa7bbb5957666ddbad629ed155baa4" in wf_text
    assert "2049127e5ef491a86c6a5a790e4113880a3bede03a7ff4d6b1d0b310d27e665d" in wf_text
    assert "41a5ae9e4c76bcccf33a4b83bdb4640ef3f3b6a7c050ce1c9645cfbb0ef0f53d" in wf_text
    assert "b66c08c203c7aa33d2e31937234f0b9de882dc71765685f3290ba011799f5529" in wf_text
    assert "32b45958613f693e0ad293c1f0e6ceb4ef9c75ba17d8286116f192f52fb59447" in wf_text
    assert 'echo "mirror_enabled=${MIRROR_ENABLED}"' in wf_text
    assert 'if [[ "${MIRROR_ENABLED}" == "true" ]]; then' in wf_text
    assert "MIRROR_ENABLED: ${{ steps.mode.outputs.mirror_enabled }}" in wf_text
    assert "advertises mirror_url while MIRROR_ENABLED != true" in wf_text
    assert "environment: starter-templates" in wf_text
    assert "secrets.CLOUDFLARE_ACCOUNT_ID" in wf_text
    assert "secrets.R2_STARTER_TEMPLATES_TOKEN" in wf_text
    assert "R2_BUCKET: desktop-assets" in wf_text
    assert "PUBLIC_MANIFEST_URL=" in wf_text
    ci_text = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    assert "python-template-search:" in ci_text
    assert "pytest" in ci_text
    assert "template-search/scripts/build_pyz.py" in ci_text
    assert "lib/fta-sidecar.pyz --supports" in ci_text


def test_release_workflow_inline_python_snippets_parse_cleanly(tmp_path: Path) -> None:
    import shlex  # noqa: PLC0415
    import subprocess  # noqa: PLC0415
    import sys  # noqa: PLC0415

    wf_text = (REPO_ROOT / ".github" / "workflows" / "release-search-data.yml").read_text(encoding="utf-8")
    assert "actions/checkout@v7" in wf_text
    assert "actions/setup-python@v7" in wf_text
    assert "actions/upload-artifact@v7" in wf_text
    assert "actions/download-artifact@v8" in wf_text
    assert "build-and-gate:" in wf_text
    assert "publish:" in wf_text
    assert "needs: build-and-gate" in wf_text
    assert "environment: starter-templates" in wf_text
    assert "mapfile -t BUNDLE_REL_KEYS < <(" not in wf_text
    assert 'if [[ "${#BUNDLE_REL_KEYS[@]}" -eq 0 ]]; then' in wf_text
    assert "G1 freshness guard failed closed" in wf_text
    assert "Custom ccc_url override is not allowed when publishing to prod" in wf_text
    assert "needs.build-and-gate.outputs.should_publish == 'true' && github.ref == 'refs/heads/main'" in wf_text

    snippets: list[str] = []
    for raw_line in wf_text.splitlines():
        if "python -c " not in raw_line:
            continue
        segment = raw_line.split("python -c ", 1)[1].strip()
        if segment.endswith("\\"):
            segment = segment[:-1].rstrip()
        if segment.endswith(')"'):
            segment = segment[:-2].rstrip()
        elif segment.endswith(")"):
            segment = segment[:-1].rstrip()
        normalized = (
            segment.replace("${WEIGHTS_DIR}", "/tmp/weights")
            .replace("${MODEL_VERSION}", "granite-r2-w3-lm2-v1")
            .replace("${BUILD_DIR}", "/tmp/build")
            .replace("${CUR_PROV_FILE}", "/tmp/cur.json")
            .replace("${NEW_LIVE_REV}", "2")
            .replace("${MIRROR_ENABLED}", "false")
            .replace("${PUBLIC_CDN_ORIGIN}", "https://desktop-assets.comfy.org")
            .replace("${SMOKE_FILE}", "/tmp/smoke.json")
            .replace("${SNAPSHOT_ID}", "deadbeef12345678")
        )
        tokens = shlex.split(normalized, posix=True)
        assert tokens, f"Failed to parse python -c command line: {raw_line!r}"
        code = tokens[0]
        ast.parse(code, feature_version=(3, 10))
        ast.parse(code)
        snippets.append(code)

    assert len(snippets) >= 6

    receipt_path = tmp_path / "ci_gate_receipt.json"
    receipt_path.write_text(json.dumps({"has_region_hull": True}), encoding="utf-8")
    origin = "https://desktop-assets.comfy.org"
    bundle_files = [
        {"sha256": "aa" * 32, "path": "weights.bin", "url": f"{origin}/search/{'aa' * 32}/weights.bin"},
        {"sha256": "bb" * 32, "path": "tokenizer.model", "url": f"{origin}/search/{'bb' * 32}/tokenizer.model"},
        {"sha256": "cc" * 32, "path": "catalog.json", "url": f"{origin}/search/{'cc' * 32}/catalog.json"},
        {"sha256": "dd" * 32, "path": "vecs.npz", "url": f"{origin}/search/{'dd' * 32}/vecs.npz"},
        {"sha256": "ee" * 32, "path": "taxonomy.toml", "url": f"{origin}/search/{'ee' * 32}/taxonomy.toml"},
    ]
    bundle_path = tmp_path / "search-bundle.json"
    bundle_path.write_text(
        json.dumps({
            "snapshot_id": "deadbeef12345678",
            "model_version": "granite-r2-w3-lm2-v1",
            "files": bundle_files,
        }),
        encoding="utf-8",
    )
    hull_snippet = next(s for s in snippets if "has_region_hull" in s)
    bundle_snippet = next(s for s in snippets if "mirror_url" in s)
    smoke_snippet = next(s for s in snippets if "snapshot_id" in s and "model_version" in s and "files" in s)
    assert '\\"' not in hull_snippet
    assert '\\"' not in bundle_snippet
    assert '\\"' not in smoke_snippet

    hull_ok = subprocess.run([sys.executable, "-c", hull_snippet, str(receipt_path)], capture_output=True, text=True)
    assert hull_ok.returncode == 0, hull_ok.stderr

    receipt_path.write_text(json.dumps({"has_region_hull": False}), encoding="utf-8")
    hull_fail = subprocess.run([sys.executable, "-c", hull_snippet, str(receipt_path)], capture_output=True, text=True)
    assert hull_fail.returncode != 0
    assert "F02 guard failed" in hull_fail.stderr

    bundle_ok = subprocess.run(
        [sys.executable, "-c", bundle_snippet, str(bundle_path), "false", origin], capture_output=True, text=True
    )
    assert bundle_ok.returncode == 0, bundle_ok.stderr
    assert bundle_ok.stdout.strip().splitlines()[:2] == [f"{'aa' * 32}/weights.bin", f"{'bb' * 32}/tokenizer.model"]

    bad_bundle_path = tmp_path / "bad-search-bundle.json"
    bad_bundle_path.write_text(
        json.dumps({
            "snapshot_id": "deadbeef12345678",
            "model_version": "granite-r2-w3-lm2-v1",
            "files": [
                {
                    "sha256": "aa" * 32,
                    "path": "weights.bin",
                    "url": f"https://catalog-assets.comfy.org/search/{'aa' * 32}/weights.bin",
                }
            ],
        }),
        encoding="utf-8",
    )
    bundle_bad_origin = subprocess.run(
        [sys.executable, "-c", bundle_snippet, str(bad_bundle_path), "false", origin],
        capture_output=True,
        text=True,
    )
    assert bundle_bad_origin.returncode != 0
    assert "CDN origin guard failed" in bundle_bad_origin.stderr

    smoke_ok = subprocess.run(
        [sys.executable, "-c", smoke_snippet, str(bundle_path), "deadbeef12345678", "granite-r2-w3-lm2-v1"],
        capture_output=True,
        text=True,
    )
    assert smoke_ok.returncode == 0, smoke_ok.stderr


def test_ccc_reconciles_uidless_view_full_templates_and_ignores_hub_only_name_collision(tmp_path: Path) -> None:
    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    taxonomy = load_taxonomy_config(tax_path)
    searchable_uid = "c537663c-1956-44ec-96b2-92d7413bdb86"
    hub_only_uid = "ca1baeea-8cd9-4b24-9fc2-268e22a164d6"
    pure_hub_uid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
    fixture = {
        "authority": {"revision_id": 1882, "token": "aeda6350c425dd94" + ("00" * 24)},
        "templates": {
            "local_templates": {
                "snapshot_id": "aeda6350c425dd94",
                "categories": [
                    {
                        "title": "3D",
                        "templates": [
                            {
                                "name": "3d_hunyuan3d-v2.1",
                                "title": "HY 3D 2.1: Single View to Model",
                                "description": "Reconstruct a 3D mesh from one photo.",
                                "mediaType": "3d",
                                "outputType": "3d",
                                "openSource": True,
                                "workflowSha256": "11" * 32,
                            }
                        ],
                    }
                ],
            }
        },
        "templates_zh": {
            "local_templates": {
                "categories": [
                    {
                        "title": "3D",
                        "templates": [
                            {
                                "name": "3d_hunyuan3d-v2.1",
                                "title": "混元3D 2.1",
                                "description": "从单张照片重建3D模型。",
                            }
                        ],
                    }
                ]
            }
        },
        "workflow_items": [
            {
                "uid": searchable_uid,
                "data": {
                    "template_name": "3d_hunyuan3d-v2.1",
                    "title": "HY 3D 2.1: Single View to Model",
                    "available_surfaces": ["hub", "desktop_starters", "cloud_templates", "local_templates"],
                },
            },
            {
                "uid": hub_only_uid,
                "data": {
                    "template_name": "3d_hunyuan3d-v2.1",
                    "title": "HY 3D 2.1 Legacy Hub",
                    "available_surfaces": ["hub"],
                },
            },
            {
                "uid": pure_hub_uid,
                "data": {
                    "template_name": "web_only_hub_demo",
                    "title": "Web Only Hub Demo",
                    "available_surfaces": ["hub"],
                },
            },
        ],
    }
    fix_path = tmp_path / "live_shape_fixture.json"
    fix_path.write_text(json.dumps(fixture), encoding="utf-8")
    snap = load_fixture_snapshot(fix_path, taxonomy)
    assert len(snap.cards) == 1
    card = snap.cards[0]
    assert card.resource_uid == searchable_uid
    assert card.raw_name == "3d_hunyuan3d-v2.1"
    assert "混元3D" in card.task_text
    assert hub_only_uid in snap.hub_only_uids
    assert pure_hub_uid in snap.hub_only_uids
    assert "3d_hunyuan3d-v2.1" not in snap.hub_only_names
    assert "web_only_hub_demo" in snap.hub_only_names


def test_exact_app_title_rescues_generic_alias_and_warns_stale_taxonomy_ids(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    from eval.search_ci_gate import verify_taxonomy_consistency  # noqa: PLC0415

    enc = _SemanticGateStubEncoder()
    v_img = enc.encode_one("photo portrait image", "document")
    bank = tmp_path / "app_exact.npz"
    np.savez(
        bank,
        names=np.array(["image_qwen_t2i", "app:multiple-angles"]),
        resource_uids=np.array(["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"]),
        template_names=np.array(["image_qwen_t2i", ""]),
        template_kinds=np.array(["workflow", "app"]),
        is_app=np.array([False, True], dtype=bool),
        titles=np.array(["Qwen Image", "Angles"]),
        open_source=np.array([True, False], dtype=bool),
        output_modality=np.array(["image", "image"]),
        inputs_str=np.array(["none", "image"]),
        task_vecs=np.stack([v_img, v_img], axis=0).astype(np.float16),
    )
    tax = tmp_path / "app_exact_tax.toml"
    tax.write_text(
        'schema_version = "router-intent/1"\n'
        '[[region]]\nid = "other_output"\ninputs = ["any"]\naction = "handoff_to_agent"\n'
        'describe = ["angles chat question"]\ncluster_order = ["stale_missing_id"]\n',
        encoding="utf-8",
    )
    rtr = TemplateSearchRouter(enc, bank, tax)
    res = rtr.search(SearchRequest(query="Angles", top_k=10))
    assert res.action == "prefer"
    assert any(h.id == "app:multiple-angles" for h in res.results)

    cat_p = tmp_path / "cat.json"
    cat_p.write_text(
        json.dumps({"rows": [{"name": "image_qwen_t2i", "resource_uid": "11111111-1111-4111-8111-111111111111"}]}),
        encoding="utf-8",
    )
    verify_taxonomy_consistency(cat_p, tax, check_stale_ids=True, warn_stale_ids=True)
    assert "stale catalog IDs" in capsys.readouterr().err


def test_ccc_reconcile_unpublish_local_only_reuse_rename_and_rollback(tmp_path: Path) -> None:
    tax_path = _write_sample_taxonomy(tmp_path / "taxonomy.toml")
    taxonomy = load_taxonomy_config(tax_path)
    uid_old = "11111111-1111-4111-8111-111111111111"
    uid_new_local = "22222222-2222-4222-8222-222222222222"
    uid_rename = "33333333-3333-4333-8333-333333333333"
    uid_cloud_only = "44444444-4444-4444-8444-444444444444"

    rev1_fixture = {
        "authority": {"revision_id": 100, "token": "1111111111111111" + ("00" * 24)},
        "templates": {
            "local_templates": {
                "snapshot_id": "1111111111111111",
                "categories": [
                    {
                        "title": "Image",
                        "templates": [
                            {
                                "name": "shared_portrait_tpl",
                                "title": "Original Cloud+Local Portrait",
                                "description": "Original workflow available locally and on cloud.",
                                "mediaType": "image",
                                "outputType": "image",
                                "openSource": True,
                                "workflowSha256": "aa" * 32,
                            },
                            {
                                "name": "rename_me_v1",
                                "title": "Stable Renamed Workflow",
                                "description": "Workflow that will be renamed in rev 2.",
                                "mediaType": "image",
                                "outputType": "image",
                                "openSource": True,
                                "workflowSha256": "bb" * 32,
                            },
                        ],
                    }
                ],
            },
            "cloud_templates": {
                "snapshot_id": "1111111111111111",
                "categories": [
                    {
                        "title": "Image",
                        "templates": [
                            {
                                "name": "shared_portrait_tpl",
                                "title": "Original Cloud+Local Portrait",
                                "description": "Original workflow available locally and on cloud.",
                                "mediaType": "image",
                                "outputType": "image",
                                "openSource": True,
                                "workflowSha256": "aa" * 32,
                            }
                        ],
                    }
                ],
            },
        },
        "workflow_items": [
            {
                "uid": uid_old,
                "enabled": True,
                "deleted": False,
                "data": {
                    "template_name": "shared_portrait_tpl",
                    "available_surfaces": ["local_templates", "cloud_templates", "hub"],
                },
            },
            {
                "uid": uid_rename,
                "enabled": True,
                "deleted": False,
                "data": {
                    "template_name": "rename_me_v1",
                    "available_surfaces": ["local_templates"],
                },
            },
        ],
    }

    rev2_fixture = {
        "authority": {"revision_id": 101, "token": "2222222222222222" + ("00" * 24)},
        "templates": {
            "local_templates": {
                "snapshot_id": "2222222222222222",
                "categories": [
                    {
                        "title": "Image",
                        "templates": [
                            {
                                "name": "shared_portrait_tpl",
                                "title": "Local-Only Replacement Portrait",
                                "description": "Local-only replacement with no cloud metadata.",
                                "mediaType": "image",
                                "outputType": "image",
                                "openSource": True,
                                "workflowSha256": "cc" * 32,
                            },
                            {
                                "name": "rename_me_v2",
                                "title": "Stable Renamed Workflow",
                                "description": "Renamed workflow keeping its UID.",
                                "mediaType": "image",
                                "outputType": "image",
                                "openSource": True,
                                "workflowSha256": "bb" * 32,
                            },
                            {
                                "name": "cross_surface_only_name",
                                "title": "Local-Only Unmatched Row",
                                "description": "Must never reconcile onto a cloud-only UID.",
                                "mediaType": "image",
                                "outputType": "image",
                                "openSource": True,
                                "workflowSha256": "dd" * 32,
                            },
                        ],
                    }
                ],
            },
            "cloud_templates": {
                "snapshot_id": "2222222222222222",
                "categories": [
                    {
                        "title": "Image",
                        "templates": [
                            {
                                "name": "shared_portrait_tpl",
                                "title": "Stale Cloud View Entry",
                                "description": "Stale cloud surface entry during rollout skew.",
                                "mediaType": "image",
                                "outputType": "image",
                                "openSource": False,
                                "workflowSha256": "aa" * 32,
                            }
                        ],
                    }
                ],
            },
        },
        "workflow_items": [
            {
                "uid": uid_old,
                "enabled": False,
                "deleted": True,
                "data": {
                    "template_name": "shared_portrait_tpl",
                    "available_surfaces": ["local_templates", "cloud_templates"],
                },
            },
            {
                "uid": uid_new_local,
                "enabled": True,
                "deleted": False,
                "data": {
                    "template_name": "shared_portrait_tpl",
                    "available_surfaces": ["local_templates"],
                },
            },
            {
                "uid": uid_rename,
                "enabled": True,
                "deleted": False,
                "data": {
                    "template_name": "rename_me_v2",
                    "available_surfaces": ["local_templates"],
                },
            },
            {
                "uid": uid_cloud_only,
                "enabled": True,
                "deleted": False,
                "data": {
                    "template_name": "cross_surface_only_name",
                    "title": "Cloud Only Workflow",
                    "available_surfaces": ["cloud_templates"],
                },
            },
        ],
    }

    rev1_path = tmp_path / "rev1.json"
    rev2_path = tmp_path / "rev2.json"
    rev1_path.write_text(json.dumps(rev1_fixture), encoding="utf-8")
    rev2_path.write_text(json.dumps(rev2_fixture), encoding="utf-8")

    snap1 = load_fixture_snapshot(rev1_path, taxonomy)
    snap2 = load_fixture_snapshot(rev2_path, taxonomy)
    snap1_rollback = load_fixture_snapshot(rev1_path, taxonomy)

    s1_by_uid = {c.resource_uid: c for c in snap1.cards}
    assert uid_old in s1_by_uid
    assert set(s1_by_uid[uid_old].available_surfaces) >= {"local_templates", "cloud_templates"}

    s2_by_uid = {c.resource_uid: c for c in snap2.cards}
    assert uid_old not in s2_by_uid
    assert uid_new_local in s2_by_uid
    assert s2_by_uid[uid_new_local].template_name == "shared_portrait_tpl"
    assert s2_by_uid[uid_new_local].available_surfaces == ("local_templates",)
    assert "cloud_templates" not in s2_by_uid[uid_new_local].available_surfaces

    assert s2_by_uid[uid_rename].template_name == "rename_me_v2"

    assert uid_cloud_only in s2_by_uid
    assert s2_by_uid[uid_cloud_only].available_surfaces == ("cloud_templates",)
    local_unmatched = [
        c
        for c in snap2.cards
        if c.template_name == "cross_surface_only_name" and c.resource_uid != uid_cloud_only
    ]
    assert len(local_unmatched) == 1
    assert local_unmatched[0].available_surfaces == ("local_templates",)

    assert snap1_rollback.snapshot_id == snap1.snapshot_id
    assert [
        (c.resource_uid, c.template_name, c.available_surfaces) for c in snap1_rollback.cards
    ] == [(c.resource_uid, c.template_name, c.available_surfaces) for c in snap1.cards]
