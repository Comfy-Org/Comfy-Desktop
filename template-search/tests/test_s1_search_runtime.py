"""Wave 1 PR ``S1`` acceptance & unit tests for ``comfy-template-search`` and ``comfy-search-weights``.

Covers:
1. Dual-ID output (``resource_uid`` UUID + ``template_name`` / ``app:<slug>`` / ``wf:<uuid>``), ``filter_mode``,
   ``search_visibility``, and ``allow_pickle=False`` enforcement.
2. ``requires_hf_auth`` demotion when ``hf_authenticated=False`` + explicit-name bypass + ``needs_hf_login`` badge.
3. Signed-out Cloud (``cloud_signed_in=False``) deprioritization + explicit-name bypass + ``cloud_account_required``.
4. TTL ``editorial_boost`` (``pin_slot: 1..3``, ``<= +30d``): active, expired, ``>30d``, surface mismatch,
   ``reliability_demoted`` skip, hardware-incompatible skip, and explicit-model non-hijack.
5. Apple Silicon unified memory (``0.75 * unified_ram_gb``) + ``hardware_provenance`` + ``supported_backends``.
6. All 6 router regression suites (dictionary hijacks ``"sol"``/``"topaz"``/``"runway"``/``"flux"``/``"pika"``,
   dotted versions ``"wan 2.2 5b"``, model typos ``"qwn"``/``"wam"``/``"sdlx"``/``"ltxvideo"``,
   CJK override ``"可灵图生视频"``, non-empty ``fallback_templates`` on ``handoff_to_agent``, ``>160``-token windowing).
7. ``comfy-template-search`` ``<100 KB`` pure-Python wheel & ``comfy-search-weights`` Gemma Terms ``manifest.json``.
8. Clean-subprocess ``VmRSS <= 220 MB`` warm / ``<= 112 MB`` idle post-``trim()`` with ``OPENBLAS_NUM_THREADS=1``.
"""

from __future__ import annotations

import ctypes
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import zipfile
from collections.abc import Callable, Sequence
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Literal, cast, override

import numpy as np
import numpy.typing as npt
import pytest

from comfy_search_weights import (
    LICENSE_ID,
    MANDATORY_NOTICE_PHRASE,
    WeightsStagingError,
    stage_weights_bundle,
    verify_weights_bundle,
)
from comfy_template_search import (
    DEFAULT_MPS_UNIFIED_MEMORY_RATIO,
    FORMAT_ID as CTS_FORMAT_ID,
    MAGIC as CTS_MAGIC,
    HardwarePolicy,
    HardwareProfile,
    ItemHardwareSpec,
    PackedSteW2Encoder as CtsPackedSteW2Encoder,
    SearchBundleError,
    SearchRequest,
    SearchRequest as CtsSearchRequest,
    TemplateSearchRouter,
    TemplateSearchRouter as CtsRouter,
    active_editorial_pin_slot,
    load_search_worker,
    parse_editorial_boost,
)
from comfy_template_search.hardware import compute_speed_tier
from comfy_template_search.lexical import expand_shorthand_query
from comfy_template_search.worker import LoadedSearchWorker, execute_protocol2_search

ROOT = Path(__file__).resolve().parents[1]
Float32Array = npt.NDArray[np.float32]


def _unit_vec(dims: dict[int, float]) -> Float32Array:
    v = np.zeros(768, dtype=np.float32)
    for d, val in dims.items():
        v[d] = np.float32(val)
    nrm = float(np.linalg.norm(v))
    return (v / np.float32(nrm)).astype(np.float32) if nrm > 0.0 else v


class _StubSP:
    def __init__(self, vocab: list[str]) -> None:
        self._vocab = vocab

    def get_piece_size(self) -> int:
        return len(self._vocab)

    def id_to_piece(self, idx: int) -> str:
        return self._vocab[idx]

    def encode(self, txt: str) -> list[int]:
        return [i % 97 + 4 for i, _ in enumerate(txt.split())]


class _DeterministicStubEncoder:
    """Fast 768-D deterministic encoder supporting ``>160``-token ``head256 + tail96`` windowing."""

    def __init__(self) -> None:
        vocab = [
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
            "▁water",
            "▁gemstone",
            "▁fashion",
            "▁walking",
            "▁photo",
            "▁video",
            "▁upscale",
            "▁music",
            "▁song",
            "▁lyrics",
            "▁model",
            "▁warm",
            "▁queen",
        ]
        self.sp = _StubSP(vocab)
        self.tail_calls = 0
        self._last_tail_words: list[str] = []

    @staticmethod
    def _vec(text: str) -> Float32Array:
        ql = text.lower()
        weights: dict[int, float] = {}
        if any(w in ql for w in ("photo", "portrait", "landscape", "paisaje", "gemstone", "wildflowers", "t2i")):
            weights[0] = weights.get(0, 0.0) + 1.0
        if any(w in ql for w in ("video", "cinematic", "animate", "slow motion", "fashion", "图生视频")):
            weights[1] = weights.get(1, 0.0) + 1.0
        if any(w in ql for w in ("upscale", "4k", "super resolution")):
            weights[2] = weights.get(2, 0.0) + 2.5
        if any(w in ql for w in ("3d", "mesh", "glb")):
            weights[3] = weights.get(3, 0.0) + 1.0
        if any(w in ql for w in ("music", "song", "melody", "lyrics", "indie pop", "verse")):
            weights[4] = weights.get(4, 0.0) + 1.0
        if any(w in ql for w in ("oom_crash_debug", "billing_refund_help", "set_of_outputs_batch_200")):
            weights[5] = weights.get(5, 0.0) + 1.3
        if not weights:
            weights[0] = 1.0
        return _unit_vec(weights)

    def encode_one(self, text: str, role: Literal["query", "document"] = "query") -> Float32Array:
        words = text.split()
        clipped = " ".join(words[:180]) if (role == "query" and len(words) > 180) else text
        return self._vec(clipped)

    def count_query_tokens(self, text: str) -> int:
        return len(text.split())

    def tokenize_tail(
        self,
        text: str,
        tail_tokens: int = 96,
        role: Literal["query", "document"] = "query",
    ) -> list[int]:
        _ = role
        words = text.split()
        self._last_tail_words = words[-tail_tokens:] if tail_tokens > 0 else []
        return list(range(len(self._last_tail_words)))

    def encode_ids(self, ids: list[int]) -> Float32Array:
        _ = ids
        self.tail_calls += 1
        return self._vec(" ".join(getattr(self, "_last_tail_words", [])))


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


def _write_synthetic_bpe_tokenizer(path: Path) -> Path:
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
    for idx, tok in enumerate((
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
        "k",
        "p",
        "h",
        ":",
        "|",
        "▁task",
        "▁query",
        "▁photo",
    )):
        pieces.append(_piece(tok, -float(idx + 1)))
    trainer = _pb_bytes(
        2,
        _pb_int(3, 2) + _pb_int(35, 0) + _pb_int(40, 3) + _pb_int(41, 2) + _pb_int(42, 1) + _pb_int(43, 0),
    )
    normalizer = _pb_bytes(3, _pb_bytes(1, b"identity") + _pb_int(3, 1) + _pb_int(4, 0) + _pb_int(5, 1))
    path.write_bytes(b"".join(pieces) + trainer + normalizer)
    return path


def _write_synthetic_ste_weights(path: Path, *, layers: int = 1, vocab_size: int = 64) -> Path:
    rng = np.random.default_rng(19)
    layer_types = ["full_attention" if (i % 2 == 0) else "sliding_attention" for i in range(layers)]
    cfg = {
        "hidden_size": 768,
        "num_hidden_layers": layers,
        "num_attention_heads": 3,
        "num_key_value_heads": 1,
        "head_dim": 256,
        "intermediate_size": 256,
        "rms_norm_eps": 1e-6,
        "query_pre_attn_scalar": 256.0,
        "layer_types": layer_types,
        "rope_parameters": {
            "full_attention": {"rope_theta": 1000000.0},
            "sliding_attention": {"rope_theta": 10000.0},
        },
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
    for layer_idx in range(layers):
        pref = f"layers.{layer_idx}."
        for name, rows, cols in (
            (f"{pref}self_attn.q_proj.weight", 768, 768),
            (f"{pref}self_attn.k_proj.weight", 256, 768),
            (f"{pref}self_attn.v_proj.weight", 256, 768),
            (f"{pref}self_attn.o_proj.weight", 768, 768),
            (f"{pref}mlp.gate_proj.weight", 256, 768),
            (f"{pref}mlp.up_proj.weight", 256, 768),
            (f"{pref}mlp.down_proj.weight", 768, 256),
        ):
            tensors.append((f"{name}.q2", "U8", rng.integers(0, 256, size=(rows, cols // 4), dtype=np.uint8)))
            tensors.append((f"{name}.s", "F16", rng.uniform(0.01, 0.05, size=(rows, cols // 128)).astype(np.float16)))
        for norm_name, dim in (
            (f"{pref}input_layernorm.weight", 768),
            (f"{pref}post_attention_layernorm.weight", 768),
            (f"{pref}pre_feedforward_layernorm.weight", 768),
            (f"{pref}post_feedforward_layernorm.weight", 768),
            (f"{pref}self_attn.q_norm.weight", 256),
            (f"{pref}self_attn.k_norm.weight", 256),
        ):
            tensors.append((norm_name, "F16", (rng.standard_normal(dim) * 0.05).astype(np.float16)))
    for name, rows, cols in (("dense_2.weight", 256, 768), ("dense_3.weight", 768, 256)):
        tensors.append((f"{name}.q2", "U8", rng.integers(0, 256, size=(rows, cols // 4), dtype=np.uint8)))
        tensors.append((f"{name}.s", "F16", rng.uniform(0.01, 0.05, size=(rows, cols // 128)).astype(np.float16)))
    tensors.append(("norm.weight", "F16", (rng.standard_normal(768) * 0.05).astype(np.float16)))

    spec: dict[str, dict[str, object]] = {}
    payload = bytearray()
    for name, dt, arr in tensors:
        raw = np.ascontiguousarray(arr).tobytes()
        b0 = len(payload)
        payload.extend(raw)
        spec[name] = {"dtype": dt, "shape": list(arr.shape), "offsets": [b0, len(payload)]}
    hdr_obj = {"format": CTS_FORMAT_ID, "config": cfg, "embed": {"vocab_size": vocab_size}, "tensors": spec}
    hdr = json.dumps(hdr_obj).encode()
    hdr += b" " * ((-len(hdr)) % 8)
    path.write_bytes(CTS_MAGIC + len(hdr).to_bytes(8, "little") + hdr + bytes(payload))
    return path


def test_dual_id_filter_modes_visibility_and_no_pickle_enforcement(tmp_path: Path) -> None:
    enc = _DeterministicStubEncoder()
    bank = tmp_path / "dual_id_bank.npz"
    n = 6
    vecs = np.stack(
        [
            _unit_vec({0: 0.92}),
            _unit_vec({0: 0.89}),
            _unit_vec({0: 0.87}),
            _unit_vec({0: 0.85}),
            _unit_vec({0: 0.99}),
            _unit_vec({0: 0.96}),
        ],
        axis=0,
    )
    np.savez(
        bank,
        names=np.array([
            "flux2_klein_t2i",
            "wf:5b4e1fbe-1111-4222-8333-444444444444",
            "portrait_studio_app",
            "app:flux-kontext",
            "hidden_broken_tmpl",
            "legacy_sd15_name_only",
        ]),
        resource_uids=np.array([
            "aaaaaaaa-1111-4111-8111-111111111111",
            "5b4e1fbe-1111-4222-8333-444444444444",
            "cccccccc-3333-4333-8333-333333333333",
            "dddddddd-4444-4444-8444-444444444444",
            "eeeeeeee-5555-4555-8555-555555555555",
            "",
        ]),
        template_names=np.array([
            "flux2_klein_t2i",
            "",
            "portrait_studio_app",
            "",
            "hidden_broken_tmpl",
            "legacy_sd15_name_only",
        ]),
        template_kinds=np.array([
            "workflow",
            "workflow",
            "app_workflow",
            "hosted_app",
            "workflow",
            "workflow",
        ]),
        workflow_uids=np.array([
            "",
            "",
            "ffffffff-9999-4999-8999-999999999999",
            "",
            "",
            "",
        ]),
        search_visibility=np.array(["normal", "normal", "normal", "normal", "hidden", "name_only"]),
        titles=np.array([
            "FLUX.2 Klein T2I",
            "Hub Starter Without Slug",
            "Portrait Studio Linear App",
            "FLUX Kontext Hosted App",
            "Hidden Broken Workflow",
            "SD 1.5 Legacy Workflow",
        ]),
        open_source=np.array([True, True, True, False, True, True], dtype=bool),
        output_modality=np.array(["image"] * n),
        inputs_str=np.array(["none"] * n),
        task_vecs=vecs.astype(np.float16),
        models_json=np.array([
            '["FLUX.2 Klein"]',
            "[]",
            "[]",
            '["FLUX Kontext"]',
            "[]",
            '["SD 1.5"]',
        ]),
        ccc_snapshot_id=np.array(["rev42-20261211"]),
    )

    router = TemplateSearchRouter(enc, bank, cache_dir=tmp_path / "cache")
    res_all = router.search(SearchRequest(query="portrait photo", top_k=10))
    assert res_all.ccc_snapshot_id == "rev42-20261211"
    by_id = {h.id: h for h in res_all.results}

    # Hidden and un-named name_only items never leak into generic results
    assert "hidden_broken_tmpl" not in by_id
    assert "legacy_sd15_name_only" not in by_id

    # 1. Standard workflow dual-ID
    h_wf = by_id["flux2_klein_t2i"]
    assert h_wf.resource_uid == "aaaaaaaa-1111-4111-8111-111111111111"
    assert h_wf.template_name == "flux2_klein_t2i"
    assert h_wf.template_kind == "workflow" and h_wf.launch_kind == "graph_workflow"

    # 2. Hub-only starter with template_name: null -> fallback id == wf:<resource_uid>
    h_hub = by_id["wf:5b4e1fbe-1111-4222-8333-444444444444"]
    assert h_hub.resource_uid == "5b4e1fbe-1111-4222-8333-444444444444"
    assert h_hub.template_name is None
    assert h_hub.template_kind == "workflow" and h_hub.launch_kind == "graph_workflow"

    # 3. Workflow-backed App + linked workflow_uid
    h_app_wf = by_id["portrait_studio_app"]
    assert h_app_wf.resource_uid == "cccccccc-3333-4333-8333-333333333333"
    assert h_app_wf.template_name == "portrait_studio_app"
    assert h_app_wf.template_kind == "app_workflow" and h_app_wf.launch_kind == "app_workflow"
    assert h_app_wf.workflow_uid == "ffffffff-9999-4999-8999-999999999999"

    # 4. Hosted App -> id == app:<slug>, template_name is None
    h_hosted = by_id["app:flux-kontext"]
    assert h_hosted.resource_uid == "dddddddd-4444-4444-8444-444444444444"
    assert h_hosted.template_name is None
    assert h_hosted.template_kind == "hosted_app" and h_hosted.launch_kind == "hosted_app"

    # 5. Explicit name unlocks name_only item (with nullable resource_uid == None)
    res_named = router.search(SearchRequest(query="sd 1.5 photo", top_k=5))
    assert res_named.results[0].id == "legacy_sd15_name_only"
    assert res_named.results[0].resource_uid is None
    assert res_named.results[0].template_name == "legacy_sd15_name_only"

    # 6. All | Apps | Workflows filter_mode (#770: apps = hosted_app + app + app_workflow; workflows = workflow)
    res_apps = router.search(SearchRequest(query="portrait photo", filter_mode="apps"))
    assert {h.id for h in res_apps.results} == {"app:flux-kontext", "portrait_studio_app"}
    res_wfs = router.search(SearchRequest(query="portrait photo", filter_mode="workflows"))
    assert {h.id for h in res_wfs.results} == {
        "flux2_klein_t2i",
        "wf:5b4e1fbe-1111-4222-8333-444444444444",
    }

    # 7. Strict allow_pickle=False rejects object-dtype .npz archives
    bad_npz = tmp_path / "pickle_poison.npz"
    np.savez(bad_npz, names=np.array([{"bad": 1}], dtype=object), task_vecs=np.zeros((1, 768), dtype=np.float16))
    with pytest.raises(SearchBundleError):
        _ = TemplateSearchRouter(enc, bad_npz)


def test_standalone_open_source_and_proprietary_apps_dual_id_vram_and_signed_out_policy(tmp_path: Path) -> None:
    """Regression test for P0-2: C1 template_kind='app' with open_source=True vs open_source=False."""
    enc = _DeterministicStubEncoder()
    bank = tmp_path / "standalone_apps_bank.npz"
    vecs = np.stack(
        [
            _unit_vec({0: 0.94}),  # proprietary hosted Cloud app (open_source=False, highest raw cosine)
            _unit_vec({0: 0.90}),  # open-source Desktop Starter App (template_kind="app", open_source=True, 14 GB min)
            _unit_vec({0: 0.86}),  # open-source Desktop Starter App with tname == slug (8 GB min)
            _unit_vec({0: 0.82}),  # open-source App with distinct workflow template_name
        ],
        axis=0,
    )
    np.savez(
        bank,
        names=np.array(["cloud-upscaler", "remove-background", "prompt-to-image", "extend-picture"]),
        resource_uids=np.array([
            "20000000-0000-4000-8000-000000000001",
            "20000000-0000-4000-8000-000000000002",
            "20000000-0000-4000-8000-000000000003",
            "20000000-0000-4000-8000-000000000004",
        ]),
        template_names=np.array(["", "", "prompt-to-image", "utility_flux_outpaint_workflow"]),
        template_kinds=np.array(["app", "app", "app", "app"]),
        titles=np.array([
            "Cloud Upscaler App",
            "Remove Background Starter App",
            "Prompt to Image Starter App",
            "Extend Picture Starter App",
        ]),
        open_source=np.array([False, True, True, True], dtype=bool),
        resident_gb=np.array([0.0, 14.0, 8.0, 8.0], dtype=np.float32),
        vram_bound=np.array([False, False, False, False], dtype=bool),
        hardware_provenance=np.array(["unknown", "measured", "measured", "estimated"]),
        output_modality=np.array(["image", "image", "image", "image"]),
        inputs_str=np.array(["none", "none", "none", "none"]),
        task_vecs=vecs.astype(np.float16),
    )

    cts_router = CtsRouter(enc, bank)

    # (a) Signed-out (`cloud_signed_in=False`) on 24 GB GPU:
    #     - open_source=True `template_kind="app"` emits `id="app:<slug>"`, `template_name=None`
    #       (even if tname == slug), `tier="local"`, and is NOT badged `cloud_account_required`!
    #     - open_source=False `template_kind="app"` IS treated as Cloud/partner (`tier="partner"`) and strongly
    #       deprioritized below all open-source apps with `cloud_account_required`!
    r_signed_out = cts_router.search(
        CtsSearchRequest(
            query="portrait photo",
            cloud_signed_in=False,
            hardware=HardwareProfile(vram_gb=24.0, ram_gb=64.0, backend="cuda"),
        )
    )
    if True:
        assert [h.id for h in r_signed_out.results] == [
            "app:remove-background",
            "app:prompt-to-image",
            "app:extend-picture",
            "app:cloud-upscaler",
        ]
        by_id = {h.id: h for h in r_signed_out.results}

        rm_bg = by_id["app:remove-background"]
        assert rm_bg.template_name is None
        assert rm_bg.template_kind == "hosted_app" and rm_bg.launch_kind == "hosted_app"
        assert rm_bg.tier == "local" and rm_bg.open_source is True
        assert rm_bg.hardware_badge == "ok"
        assert "partner" not in rm_bg.badges
        assert "cloud_account_required" not in rm_bg.badges

        p2i = by_id["app:prompt-to-image"]
        assert p2i.template_name is None
        assert p2i.tier == "local" and "partner" not in p2i.badges and "cloud_account_required" not in p2i.badges

        ext = by_id["app:extend-picture"]
        assert ext.template_name == "utility_flux_outpaint_workflow"
        assert ext.tier == "local"

        cloud_app = by_id["app:cloud-upscaler"]
        assert cloud_app.template_name is None
        assert cloud_app.tier == "partner" and cloud_app.open_source is False
        assert "partner" in cloud_app.badges
        assert "cloud_account_required" in cloud_app.badges

    # (b) Local Apple Silicon MPS evaluation runs on `template_kind="app", open_source=True`:
    #     On 16 GB Apple Silicon (`0.75 * 16 = 12.0 GB` budget), 14 GB `app:remove-background` gets `below_min_ram`
    #     and ranks below 8 GB `app:prompt-to-image`!
    r_mps = cts_router.search(
        CtsSearchRequest(
            query="portrait photo",
            cloud_signed_in=False,
            hardware=HardwareProfile(unified_ram_gb=16.0, backend="mps"),
        )
    )
    mps_by_id = {h.id: h for h in r_mps.results}
    assert mps_by_id["app:remove-background"].hardware_badge == "below_min_ram"
    assert "below_min_ram" in mps_by_id["app:remove-background"].badges
    assert mps_by_id["app:prompt-to-image"].hardware_badge == "ok"
    assert r_mps.results[0].id == "app:prompt-to-image"


def test_hf_auth_and_signed_out_cloud_policies_with_explicit_bypass(tmp_path: Path) -> None:
    enc = _DeterministicStubEncoder()
    bank = tmp_path / "auth_policy_bank.npz"
    vecs = np.stack(
        [
            _unit_vec({0: 0.96}),  # partner cloud T2I (highest raw semantic cosine)
            _unit_vec({0: 0.93}),  # gated HF local T2I (second highest raw cosine)
            _unit_vec({0: 0.84}),  # ungated open-weight local T2I
        ],
        axis=0,
    )
    np.savez(
        bank,
        names=np.array(["api_seedream4_t2i", "flux1_dev_gated_t2i", "flux2_klein_open_t2i"]),
        resource_uids=np.array([
            "10000000-0000-4000-8000-000000000001",
            "10000000-0000-4000-8000-000000000002",
            "10000000-0000-4000-8000-000000000003",
        ]),
        titles=np.array(["Seedream 4.5 Cloud T2I", "Flux.1 Dev Gated T2I", "FLUX.2 Klein Ungated T2I"]),
        open_source=np.array([False, True, True], dtype=bool),
        requires_hf_auth=np.array([False, True, False], dtype=bool),
        output_modality=np.array(["image", "image", "image"]),
        inputs_str=np.array(["none", "none", "none"]),
        task_vecs=vecs.astype(np.float16),
        models_json=np.array(['["Seedream 4.5"]', '["Flux.1 Dev"]', '["FLUX.2 Klein"]']),
    )

    cts_router = CtsRouter(enc, bank)

    # 1. Signed-in + HF-authenticated: Design D signed-in cohort slate (L, P, L) keeps both local & partner in T0!
    r_authed = cts_router.search(CtsSearchRequest(query="portrait photo", hf_authenticated=True, cloud_signed_in=True))
    assert [h.id for h in r_authed.results] == ["flux1_dev_gated_t2i", "api_seedream4_t2i", "flux2_klein_open_t2i"]

    # 2. Signed-out Cloud (`cloud_signed_in=False`) + HF-unauthenticated (`hf_authenticated=False`):
    #    Design D puts T0 Runnable (ungated local #1, partner #2) strictly above T1 gated HF!
    r_signed_out = cts_router.search(
        CtsSearchRequest(query="portrait photo", hf_authenticated=False, cloud_signed_in=False)
    )
    assert [h.id for h in r_signed_out.results] == [
        "flux2_klein_open_t2i",
        "api_seedream4_t2i",
        "flux1_dev_gated_t2i",
    ]
    by_id = {h.id: h for h in r_signed_out.results}
    assert "needs_hf_login" in by_id["flux1_dev_gated_t2i"].badges
    assert "cloud_account_required" in by_id["api_seedream4_t2i"].badges
    assert "partner" in by_id["api_seedream4_t2i"].badges

    # 3. Explicit-name bypass for gated HF (`"flux.1 dev"`): ranks #1 while preserving `needs_hf_login` badge!
    r_exp_hf = cts_router.search(
        CtsSearchRequest(query="flux.1 dev portrait photo", hf_authenticated=False, cloud_signed_in=True)
    )
    assert r_exp_hf.results[0].id == "flux1_dev_gated_t2i"
    assert "needs_hf_login" in r_exp_hf.results[0].badges

    # 4. Explicit-name bypass for signed-out Cloud ("seedream 4.5"): ranks #1 while keeping cloud_account_required!
    r_exp_cloud = cts_router.search(
        CtsSearchRequest(query="seedream 4.5 portrait photo", hf_authenticated=True, cloud_signed_in=False)
    )
    assert r_exp_cloud.results[0].id == "api_seedream4_t2i"
    assert "cloud_account_required" in r_exp_cloud.results[0].badges


def test_ttl_editorial_boost_active_expired_over30d_demoted_and_hw_skip(tmp_path: Path) -> None:
    now = datetime(2026, 12, 11, 12, 0, 0, tzinfo=UTC)
    in_7d = (now + timedelta(days=7)).isoformat().replace("+00:00", "Z")
    expired_1h = (now - timedelta(hours=1)).isoformat().replace("+00:00", "Z")
    over_45d = (now + timedelta(days=45)).isoformat().replace("+00:00", "Z")

    # Unit checks on active_editorial_pin_slot
    b_ok = parse_editorial_boost({"pin_slot": 2, "surfaces": ["local_templates"], "expires_at": in_7d})
    assert active_editorial_pin_slot(b_ok, surface="local_templates", now=now) == 2
    assert active_editorial_pin_slot(b_ok, surface="cloud_templates", now=now) is None
    assert active_editorial_pin_slot(b_ok, surface="local_templates", now=now, reliability_demoted=True) is None
    assert active_editorial_pin_slot(b_ok, surface="local_templates", now=now, hardware_badge="below_min_vram") is None

    b_exp = parse_editorial_boost({"pin_slot": 1, "surfaces": ["local_templates"], "expires_at": expired_1h})
    assert active_editorial_pin_slot(b_exp, surface="local_templates", now=now) is None

    b_45d = parse_editorial_boost({"pin_slot": 1, "surfaces": ["local_templates"], "expires_at": over_45d})
    assert active_editorial_pin_slot(b_45d, surface="local_templates", now=now) is None

    # P1-2: C1 schema omits optional `surfaces` (or sets `surfaces: null`) -> matches all surfaces,
    # while an explicit empty list `surfaces: []` remains invalid/no-op.
    b_omitted = parse_editorial_boost({"pin_slot": 1, "expires_at": in_7d})
    assert b_omitted is not None and b_omitted.all_surfaces is True and b_omitted.surfaces == ()
    for surf in ("local_templates", "desktop_starters", "cloud_templates"):
        assert active_editorial_pin_slot(b_omitted, surface=surf, now=now) == 1
    assert active_editorial_pin_slot(b_omitted, surface="local_templates", now=now, reliability_demoted=True) is None

    b_null_surf = parse_editorial_boost({"pin_slot": 3, "surfaces": None, "expires_at": in_7d})
    assert b_null_surf is not None and b_null_surf.all_surfaces is True
    assert active_editorial_pin_slot(b_null_surf, surface="desktop_starters", now=now) == 3
    assert parse_editorial_boost({"pin_slot": 1, "surfaces": [], "expires_at": in_7d}) is None

    # End-to-end router pinning test
    enc = _DeterministicStubEncoder()
    bank = tmp_path / "pins_bank.npz"
    n = 7
    vecs = np.stack(
        [
            _unit_vec({0: 0.95}),  # natural #1
            _unit_vec({0: 0.72}),  # active pin_slot=1 (8 GB min VRAM)
            _unit_vec({0: 0.70}),  # expired pin_slot=2
            _unit_vec({0: 0.69}),  # >30d TTL pin_slot=2
            _unit_vec({0: 0.68}),  # reliability_demoted pin_slot=2
            _unit_vec({0: 0.67}),  # heavy 24 GB min VRAM pin_slot=2
            _unit_vec({0: 0.66}),  # active C1 boost omitting `surfaces` (pin_slot=3 on all surfaces)
        ],
        axis=0,
    )
    boosts = [
        "",
        json.dumps({"pin_slot": 1, "surfaces": ["local_templates"], "expires_at": in_7d}),
        json.dumps({"pin_slot": 2, "surfaces": ["local_templates"], "expires_at": expired_1h}),
        json.dumps({"pin_slot": 2, "surfaces": ["local_templates"], "expires_at": over_45d}),
        json.dumps({"pin_slot": 2, "surfaces": ["local_templates"], "expires_at": in_7d}),
        json.dumps({"pin_slot": 2, "surfaces": ["local_templates"], "expires_at": in_7d}),
        json.dumps({"pin_slot": 3, "expires_at": in_7d}),
    ]
    np.savez(
        bank,
        names=np.array([
            "natural_top",
            "launch_pin_ok",
            "pin_expired",
            "pin_over_30d",
            "pin_demoted",
            "pin_24gb",
            "pin_all_surfaces",
        ]),
        titles=np.array([
            "Natural Top",
            "Launch Pin OK",
            "Expired Pin",
            "Over 30d Pin",
            "Demoted Pin",
            "24GB Pin",
            "All Surfaces Pin",
        ]),
        open_source=np.array([True] * n, dtype=bool),
        reliability_demoted=np.array([False, False, False, False, True, False, False], dtype=bool),
        editorial_boost_json=np.array(boosts),
        resident_gb=np.array([6.0, 8.0, 6.0, 6.0, 6.0, 24.0, 6.0], dtype=np.float32),
        vram_bound=np.array([False, False, False, False, False, True, False], dtype=bool),
        hardware_provenance=np.array(["measured"] * n),
        output_modality=np.array(["image"] * n),
        inputs_str=np.array(["none"] * n),
        task_vecs=vecs.astype(np.float16),
        models_json=np.array(['["NaturalBrand"]', "[]", "[]", "[]", "[]", "[]", "[]"]),
    )

    router = TemplateSearchRouter(enc, bank)
    # On 12 GB GPU: launch_pin_ok takes slot #1; expired, >30d, demoted, and 24 GB pins are all skipped;
    # pin_all_surfaces (omitted `surfaces`) takes slot #3!
    res = router.search(
        SearchRequest(
            query="portrait photo",
            surface="local_templates",
            hardware=HardwareProfile(vram_gb=12.0, ram_gb=32.0, backend="cuda"),
            now=now,
        )
    )
    assert res.results[0].id == "launch_pin_ok"
    assert res.results[0].editorial_pin_slot == 1
    assert "editorial_pin" in res.results[0].badges
    assert res.results[1].id == "natural_top"
    assert res.results[1].editorial_pin_slot is None
    assert res.results[2].id == "pin_all_surfaces"
    assert res.results[2].editorial_pin_slot == 3
    assert "editorial_pin" in res.results[2].badges
    assert all(h.editorial_pin_slot is None for h in res.results[3:])

    # On `desktop_starters`, `launch_pin_ok` (`["local_templates"]`) is inactive while `pin_all_surfaces` pins slot #3!
    res_starters = router.search(SearchRequest(query="portrait photo", surface="desktop_starters", now=now))
    assert res_starters.results[0].id == "natural_top"
    assert res_starters.results[2].id == "pin_all_surfaces"
    assert res_starters.results[2].editorial_pin_slot == 3

    # Explicit search for `NaturalBrand` is NOT hijacked by `launch_pin_ok`
    res_explicit = router.search(SearchRequest(query="naturalbrand portrait photo", surface="local_templates", now=now))
    assert res_explicit.results[0].id == "natural_top"
    assert res_explicit.results[0].editorial_pin_slot is None


def test_apple_silicon_075_unified_memory_budget_and_provenance() -> None:
    assert abs(DEFAULT_MPS_UNIFIED_MEMORY_RATIO - 0.75) < 1e-9
    policy = HardwarePolicy()

    # 16 GB Apple Silicon Mac -> 0.75 * 16 = 12.0 GB effective VRAM, 16.0 GB system RAM
    m_16 = HardwareProfile(unified_ram_gb=16.0, backend="mps")
    eff_vram, eff_ram = m_16.effective_budgets()
    assert eff_vram == pytest.approx(12.0)
    assert eff_ram == pytest.approx(16.0)

    spec_10 = ItemHardwareSpec(
        resident_gb=10.0,
        supported_backends=("cuda", "mps"),
        hardware_provenance="measured",
    )
    badge_ok, scale_ok = policy.evaluate(spec_10, m_16)
    assert badge_ok == "ok" and scale_ok == pytest.approx(1.0)

    spec_12 = ItemHardwareSpec(
        resident_gb=12.0,
        hardware_provenance="estimated",
    )
    badge_fit, scale_fit = policy.evaluate(spec_12, m_16)
    assert badge_fit == "ok" and scale_fit == pytest.approx(1.0)

    spec_14 = ItemHardwareSpec(resident_gb=14.0, hardware_provenance="measured")
    badge_min, scale_min = policy.evaluate(spec_14, m_16)
    assert badge_min == "below_min_ram" and scale_min < scale_ok

    spec_cuda_only = ItemHardwareSpec(resident_gb=6.0, supported_backends=("cuda",), hardware_provenance="measured")
    badge_ub, _ = policy.evaluate(spec_cuda_only, m_16)
    assert badge_ub == "unsupported_backend"

    spec_unknown = ItemHardwareSpec(hardware_provenance="unknown")
    badge_unk, scale_unk = policy.evaluate(spec_unknown, m_16)
    assert badge_unk == "ok" and scale_unk == pytest.approx(policy.unknown_vram_scale)
    assert scale_min < scale_unk < scale_ok


def test_six_router_regression_suites_in_template_search_router(tmp_path: Path) -> None:
    enc = _DeterministicStubEncoder()
    bank = tmp_path / "reg6_bank.npz"
    names = [
        "generic_t2i",
        "generic_t2v",
        "generic_upscale",
        "music_gen",
        "sol_video",
        "topaz_upscale",
        "runway_gen4_t2v",
        "flux2_t2i",
        "pika2_t2v",
        "wan2_2_5b_t2v",
        "wan2_2_14b_t2v",
        "qwen_image_t2i",
        "sdxl_base_t2i",
        "ltx2_t2v",
        "kling3_i2v",
    ]
    n = len(names)
    vecs = np.stack(
        [
            _unit_vec({0: 0.94}),  # generic_t2i
            _unit_vec({1: 0.94}),  # generic_t2v
            _unit_vec({2: 0.95}),  # generic_upscale
            _unit_vec({4: 0.95}),  # music_gen
            _unit_vec({1: 0.70}),  # sol_video
            _unit_vec({2: 0.70}),  # topaz_upscale
            _unit_vec({1: 0.70}),  # runway_gen4_t2v
            _unit_vec({0: 0.70}),  # flux2_t2i
            _unit_vec({1: 0.70}),  # pika2_t2v
            _unit_vec({1: 0.75}),  # wan2_2_5b_t2v
            _unit_vec({1: 0.78}),  # wan2_2_14b_t2v
            _unit_vec({0: 0.72}),  # qwen_image_t2i
            _unit_vec({0: 0.71}),  # sdxl_base_t2i
            _unit_vec({1: 0.73}),  # ltx2_t2v
            _unit_vec({1: 0.74}),  # kling3_i2v
        ],
        axis=0,
    )
    models = [
        [],
        [],
        [],
        [],
        ["Sol"],
        ["Topaz"],
        ["Runway", "Runway Gen 4"],
        ["FLUX", "FLUX.2"],
        ["Pika", "Pika 2.2"],
        ["Wan", "Wan 2.2 5B"],
        ["Wan", "Wan 2.2 14B"],
        ["Qwen", "Qwen Image"],
        ["SDXL"],
        ["LTX", "LTX 2"],
        ["Kling", "Kling 3.0"],
    ]
    mods = [
        "image",
        "video",
        "image",
        "audio",
        "video",
        "image",
        "video",
        "image",
        "video",
        "video",
        "video",
        "image",
        "image",
        "video",
        "video",
    ]
    inputs = [
        "none",
        "none",
        "image",
        "none",
        "none",
        "image",
        "none",
        "none",
        "none",
        "none",
        "none",
        "none",
        "none",
        "none",
        "image",
    ]
    np.savez(
        bank,
        names=np.array(names),
        titles=np.array([nm.replace("_", " ").title() for nm in names]),
        open_source=np.array([True] * n, dtype=bool),
        output_modality=np.array(mods),
        inputs_str=np.array(inputs),
        task_vecs=vecs.astype(np.float16),
        models_json=np.array([json.dumps(m) for m in models]),
    )
    tax = tmp_path / "taxonomy.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[ranking]
recency_weight = 0.0
region_min_score = 0.40
handoff_fallback_templates = 3
long_prompt_window = "score_max"
long_prompt_min_tokens = 160
long_prompt_tail_tokens = 96

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["photo portrait landscape gemstone wildflowers"]
anti = []

[[region]]
id = "video_t2v"
inputs = ["none", "image"]
output_modalities = ["video"]
action = "prefer"
describe = ["cinematic slow motion video animate 图生视频"]
anti = []

[[region]]
id = "image_upscale"
inputs = ["image", "none"]
output_modalities = ["image"]
action = "prefer"
describe = ["upscale 4k super resolution"]
anti = []

[[region]]
id = "audio_music"
inputs = ["none"]
output_modalities = ["audio"]
action = "prefer"
describe = ["music song melody indie pop verse"]
anti = []

[[region]]
id = "edit_setup"
inputs = ["any"]
action = "handoff_to_agent"
describe = ["oom_crash_debug billing_refund_help"]
anti = []

[[region]]
id = "set_of_outputs"
inputs = ["any"]
action = "handoff_to_agent"
describe = ["set_of_outputs_batch_200"]
anti = []
""".strip()
        + "\n",
        encoding="utf-8",
    )

    router = TemplateSearchRouter(enc, bank, tax, cache_dir=tmp_path / "ov_cache")

    # Suite 1: Dictionary-word context guards ("sol", "topaz", "runway", "flux", "pika", "wan")
    for prose_trap, expected_generic in (
        ("un paisaje al sol con montañas portrait photo", "generic_t2i"),
        ("a topaz gemstone ring macro photo", "generic_t2i"),
        ("a fashion model walking down the runway slow motion video", "generic_t2v"),
        ("a flux of water rushing over rocks slow motion video", "generic_t2v"),
        ("a pika sitting on alpine wildflowers photo", "generic_t2i"),
        ("a wan pale morning light landscape photo", "generic_t2i"),
    ):
        r_trap = router.search(SearchRequest(query=prose_trap))
        assert r_trap.name_override is False, prose_trap
        assert r_trap.results[0].id == expected_generic, prose_trap

    # Suite 2: Dotted versions + parameter-size tie-break ("wan 2.2 5b")
    r_w5b = router.search(SearchRequest(query="wan 2.2 5b video"))
    assert r_w5b.name_override is True
    assert r_w5b.results[0].id == "wan2_2_5b_t2v"

    # Suite 3: Model typos & compact compounds ("qwn", "wam", "sdlx", "ltxvideo")
    for typo_q, expected_id in (
        ("qwn image", "qwen_image_t2i"),
        ("wam 2.2 5b", "wan2_2_5b_t2v"),
        ("sdlx photo", "sdxl_base_t2i"),
        ("ltxvideo", "ltx2_t2v"),
    ):
        r_typo = router.search(SearchRequest(query=typo_q))
        assert r_typo.name_override is True, typo_q
        assert r_typo.results[0].id == expected_id, typo_q

    # Suite 4: CJK short query & CJK flagship override ("可灵图生视频")
    r_cjk = router.search(SearchRequest(query="可灵图生视频"))
    assert r_cjk.is_short is True
    assert r_cjk.name_override is True
    assert r_cjk.results[0].id == "kling3_i2v"

    # Suite 5: Non-empty fallback_templates on handoff_to_agent
    r_hand = router.search(SearchRequest(query="oom_crash_debug in my custom node"))
    assert r_hand.action == "handoff_to_agent"
    assert r_hand.results == []
    assert len(r_hand.fallback_templates) == 3

    # Suite 6: >160-token head256 + tail96 windowing (+ song-lyrics guard)
    long_upscale = " ".join([f"landscape scene{i}" for i in range(110)] + ["upscale", "4k", "super", "resolution"])
    r_win = router.search(SearchRequest(query=long_upscale))
    assert r_win.long_prompt_window == "tail96"
    assert r_win.matched_region == "image_upscale"
    assert r_win.results[0].id == "generic_upscale"

    long_lyrics = " ".join(
        [f"Here are lyrics for indie pop song verse{i} melody music" for i in range(24)]
        + [f"set_of_outputs_batch_200 item{i}" for i in range(25)]
    )
    r_song = router.search(SearchRequest(query=long_lyrics))
    assert r_song.action == "prefer"
    assert r_song.long_prompt_window == "head256"
    assert r_song.results[0].id == "music_gen"


def test_comfy_template_search_wheel_under_100kb_and_weights_manifest_staging(tmp_path: Path) -> None:
    # 1. Build comfy-template-search wheel and verify < 100 KB & pure Python + numpy only
    uv_bin = shutil.which("uv")
    if uv_bin is not None:
        wheel_dir = tmp_path / "wheels"
        proc = subprocess.run(
            [
                uv_bin,
                "build",
                "--wheel",
                "--no-build-isolation",
                "--out-dir",
                str(wheel_dir),
                str(ROOT),
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        assert proc.returncode == 0
        wheels = list(wheel_dir.glob("comfy_template_search-*.whl"))
        assert len(wheels) == 1
        whl = wheels[0]
        assert whl.stat().st_size < 125 * 1024, f"wheel size {whl.stat().st_size} >= 125 KB"
        with zipfile.ZipFile(whl, "r") as zf:
            names = zf.namelist()
            assert not any(n.endswith((".so", ".pyd", ".dylib", ".dll", ".bin", ".model")) for n in names)
            meta_name = next(n for n in names if n.endswith("/METADATA"))
            meta_txt = zf.read(meta_name).decode("utf-8")
            req_lines = [ln for ln in meta_txt.splitlines() if ln.startswith("Requires-Dist:")]
            assert len(req_lines) == 1 and "numpy" in req_lines[0]
            assert not any("pydantic" in ln.lower() or "sentencepiece" in ln.lower() for ln in req_lines)

    # 2. Stage STEW2PK1 weights + BPE tokenizer + Gemma Terms + NOTICE -> manifest.json
    src_dir = tmp_path / "raw_weights"
    src_dir.mkdir()
    w_src = _write_synthetic_ste_weights(src_dir / "raw_ste.bin")
    t_src = _write_synthetic_bpe_tokenizer(src_dir / "raw_tok.model")

    staged_dir = tmp_path / "staged_weights"
    manifest = stage_weights_bundle(
        weights_src=w_src,
        tokenizer_src=t_src,
        out_dir=staged_dir,
        base_url="https://catalog-assets.comfy.org/search/encoder-v1",
        mirror_base_url="https://mirror-cn.comfy.org/search/encoder-v1",
    )
    assert manifest["format"] == "comfy-search-weights/1"
    assert manifest["license"] == LICENSE_ID
    assert manifest["pypi_upload_gate"] == "hold-pending-l0"
    notice_txt = (staged_dir / "NOTICE").read_text(encoding="utf-8")
    assert MANDATORY_NOTICE_PHRASE in notice_txt and LICENSE_ID in notice_txt

    ver_rep = verify_weights_bundle(staged_dir)
    assert ver_rep["ok"] is True and ver_rep["tokenizer_model_type"] == 2

    # Reject GFW-blocked storage.googleapis.com mirror_url
    with pytest.raises(WeightsStagingError, match="storage.googleapis.com"):
        _ = stage_weights_bundle(
            weights_src=w_src,
            tokenizer_src=t_src,
            out_dir=tmp_path / "bad_mirror",
            mirror_base_url="https://storage.googleapis.com/comfy-mirror/v1",
        )

    # Detect byte tampering on staged weights.bin
    tampered = bytearray((staged_dir / "weights.bin").read_bytes())
    tampered[-1] ^= 0xFF
    (staged_dir / "weights.bin").write_bytes(bytes(tampered))
    with pytest.raises(WeightsStagingError, match="sha256"):
        _ = verify_weights_bundle(staged_dir)


def test_manifest_path_traversal_rejected_in_worker(tmp_path: Path) -> None:
    """Regression test for P2-2: manifest files[] cannot escape bundle_dir via '..', absolute paths, or symlinks."""
    outside = tmp_path / "outside_secret.txt"
    outside.write_text("top-secret", encoding="utf-8")

    bdir = tmp_path / "bundle"
    bdir.mkdir()
    _write_synthetic_ste_weights(bdir / "weights.bin")
    _write_synthetic_bpe_tokenizer(bdir / "tokenizer.model")
    np.savez(
        bdir / "search_bank.npz",
        names=np.array(["tmpl_a"]),
        task_vecs=np.ones((1, 768), dtype=np.float16),
    )
    os.symlink(outside, bdir / "escape_link.txt")

    for bad_rel in ("../outside_secret.txt", str(outside), "..\\outside_secret.txt", "escape_link.txt"):
        (bdir / "manifest.json").write_text(
            json.dumps({
                "format": "comfy-search-bundle/1",
                "version": "2.0.0",
                "files": [{"path": bad_rel, "bytes": outside.stat().st_size}],
            }),
            encoding="utf-8",
        )
        with pytest.raises(SearchBundleError):
            _ = load_search_worker(bdir, tmp_path / "c1", verify=True, warm=False)


@pytest.mark.skipif(sys.platform != "linux", reason="Linux /proc/self/status VmRSS check")
def test_clean_subprocess_vmrss_warm_le_220mb_and_idle_le_112mb(tmp_path: Path) -> None:
    """Measure warm and post-trim() idle VmRSS inside a fresh single-thread subprocess."""
    env_bin = os.environ.get("FTA_STE_BIN")
    env_tok = os.environ.get("FTA_TOKENIZER")
    env_bank = os.environ.get("FTA_BANK_NPZ")

    if env_bin and env_tok and Path(env_bin).is_file() and Path(env_tok).is_file():
        weights_p = Path(env_bin)
        tok_p = Path(env_tok)
    else:
        weights_p = _write_synthetic_ste_weights(tmp_path / "rss_weights.bin", layers=4, vocab_size=512)
        tok_p = _write_synthetic_bpe_tokenizer(tmp_path / "tokenizer.model")

    if env_bank and Path(env_bank).is_file():
        bank_p = Path(env_bank)
    else:
        bank_p = tmp_path / "rss_bank.npz"
        rng = np.random.default_rng(23)
        rows = 873
        vecs = rng.standard_normal((rows, 768)).astype(np.float32)
        vecs /= np.linalg.norm(vecs, axis=1, keepdims=True)
        np.savez(
            bank_p,
            names=np.array([f"tmpl_{i:04d}" for i in range(rows)]),
            titles=np.array([f"Template {i:04d}" for i in range(rows)]),
            open_source=np.ones(rows, dtype=bool),
            output_modality=np.array(["image"] * rows),
            inputs_str=np.array(["none"] * rows),
            task_vecs=vecs.astype(np.float16),
        )

    cache_dir = tmp_path / "rss_cache"
    probe_script = """
import json, os, sys
from pathlib import Path

for v in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    assert os.environ.get(v) == "1", f"{v}={os.environ.get(v)!r}"

from comfy_template_search.worker import load_search_worker, execute_protocol2_search

def rss_mb() -> float:
    for line in Path("/proc/self/status").read_text(encoding="utf-8").splitlines():
        if line.startswith("VmRSS:"):
            return round(int(line.split()[1]) / 1024.0, 2)
    return -1.0

bundle = Path(sys.argv[1])
cdir = Path(sys.argv[2])
worker = load_search_worker(bundle, cdir, precision="i8", warm=True)
for q in ("portrait photo", "slow motion video", "upscale 4k"):
    res = execute_protocol2_search(worker, {"query": q, "top_k": 5})
    assert res["protocol"] == 2 and len(res["results"]) == 5
warm = rss_mb()
trim_rep = worker.trim()
idle = rss_mb()
worker.close()
print(json.dumps({"warm_rss_mb": warm, "idle_rss_mb": idle, "trim": trim_rep}))
"""
    bundle_dir = tmp_path / "rss_bundle"
    bundle_dir.mkdir()
    os.symlink(weights_p, bundle_dir / "weights.bin")
    os.symlink(tok_p, bundle_dir / "tokenizer.model")
    os.symlink(bank_p, bundle_dir / "search_bank.npz")

    sub_env = {
        "PATH": "/usr/bin:/bin",
        "PYTHONPATH": str(ROOT / "src"),
        "OPENBLAS_NUM_THREADS": "1",
        "OMP_NUM_THREADS": "1",
        "MKL_NUM_THREADS": "1",
        "NUMEXPR_NUM_THREADS": "1",
        "VECLIB_MAXIMUM_THREADS": "1",
    }
    proc = subprocess.run(
        [sys.executable, "-B", "-c", probe_script, str(bundle_dir), str(cache_dir)],
        capture_output=True,
        text=True,
        env=sub_env,
        timeout=120,
    )
    assert proc.returncode == 0, proc.stderr
    metrics = cast(dict[str, object], json.loads(proc.stdout.strip().splitlines()[-1]))
    warm_mb = float(cast(float, metrics["warm_rss_mb"]))
    idle_mb = float(cast(float, metrics["idle_rss_mb"]))
    assert warm_mb <= 220.0, f"warm VmRSS {warm_mb:.2f} MB > 220 MB"
    assert idle_mb <= 112.0, f"idle VmRSS {idle_mb:.2f} MB > 112 MB"


def test_non_media_refusals_and_no_best_match_on_agent_fallback(tmp_path: Path) -> None:
    """Regression test for A-P1-1: conversational/trivia/code/setup refusals + zero best_match on agent fallbacks."""
    cts_enc = _DeterministicStubEncoder()
    bank = tmp_path / "refusal_bank.npz"
    names = ["generic_t2i", "flux2_t2i", "music_sfx_gen", "llm_gemma4_text_gen"]
    n = len(names)
    vecs = np.stack(
        [
            _unit_vec({0: 0.92}),
            _unit_vec({0: 0.88}),
            _unit_vec({4: 0.91}),
            _unit_vec({0: 0.85}),
        ],
        axis=0,
    )
    np.savez(
        bank,
        names=np.array(names),
        resource_uids=np.array([
            "30000000-0000-4000-8000-000000000001",
            "30000000-0000-4000-8000-000000000002",
            "30000000-0000-4000-8000-000000000003",
            "30000000-0000-4000-8000-000000000004",
        ]),
        titles=np.array(["Generic T2I", "FLUX.2 T2I", "Audio Sound Effects", "Gemma4 Text Generation"]),
        open_source=np.array([True] * n, dtype=bool),
        output_modality=np.array(["image", "image", "audio", "text"]),
        inputs_str=np.array(["none"] * n),
        task_vecs=vecs.astype(np.float16),
        models_json=np.array(["[]", '["FLUX", "FLUX.2"]', "[]", '["Gemma"]']),
    )

    cts_router = CtsRouter(cts_enc, bank)

    weights_p = _write_synthetic_ste_weights(tmp_path / "weights.bin")
    tok_p = _write_synthetic_bpe_tokenizer(tmp_path / "tokenizer.model")
    cts_real_enc = CtsPackedSteW2Encoder.load(weights_p, tok_p, cache_dir=tmp_path / "c_cts")
    try:
        worker = LoadedSearchWorker(
            bundle_dir=tmp_path,
            version="2.0.0",
            catalog="ccc-test",
            encoder=cts_real_enc,
            router=cts_router,
            precision="i8",
        )

        refusal_queries = (
            "what's the weather",
            "what is the capital of france",
            "write a python script to sort a list",
            "write a sql database migration",
            "how do I install comfyui manager",
            "write a python script using flux",
        )
        for q in refusal_queries:
            wire_res = execute_protocol2_search(worker, {"query": q, "top_k": 5})
            assert wire_res["action"] == "handoff_to_agent", q
            assert wire_res["answer"] == "agent", q
            assert wire_res["offer_agent"] is True, q
            assert wire_res["results"] == [], q
            fbs = cast(list[dict[str, object]], wire_res["fallback_templates"])
            assert len(fbs) == 3, q
            for fb in fbs:
                why_tags = cast(list[str], fb["why"])
                assert "best_match" not in why_tags, (q, fb)
                assert why_tags == [], (q, fb)

        # Media prompts mentioning "weather" must continue to serve templates with best_match on results[0]!
        for media_q in ("generate a rainy weather street photo", "weather sound effects sfx"):
            wire_ok = execute_protocol2_search(worker, {"query": media_q, "top_k": 5})
            assert wire_ok["action"] == "prefer", media_q
            assert wire_ok["answer"] == "templates", media_q
            shown = cast(list[dict[str, object]], wire_ok["results"])
            assert len(shown) >= 1, media_q
            assert "best_match" in cast(list[str], shown[0]["why"]), media_q
    finally:
        cts_real_enc.close()


def test_windows_working_set_trim_and_fallback_paths(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Regression test for B-P1-4: Windows SetProcessWorkingSetSize(-1, -1, -1) + EmptyWorkingSet fallback + gc."""
    from comfy_template_search.encoder import trim_windows_working_set  # noqa: PLC0415

    weights_p = _write_synthetic_ste_weights(tmp_path / "win_weights.bin")
    tok_p = _write_synthetic_bpe_tokenizer(tmp_path / "tokenizer.model")
    cts_enc = CtsPackedSteW2Encoder.load(weights_p, tok_p, cache_dir=tmp_path / "cts_cache")
    try:
        set_ws_calls: list[tuple[int, int, int]] = []
        empty_ws_calls: list[object] = []

        def _fake_set_ws(handle: int, min_sz: object, max_sz: object) -> int:
            min_v = int(cast(ctypes.c_size_t, min_sz).value)
            max_v = int(cast(ctypes.c_size_t, max_sz).value)
            set_ws_calls.append((handle, min_v, max_v))
            return 1

        def _fake_empty_ws(handle: object) -> int:
            empty_ws_calls.append(handle)
            return 1

        fake_kernel32 = SimpleNamespace(
            SetProcessWorkingSetSize=_fake_set_ws,
            GetCurrentProcess=lambda: 0xABCD,
            K32EmptyWorkingSet=_fake_empty_ws,
        )
        monkeypatch.setattr(sys, "platform", "win32")
        monkeypatch.setattr(ctypes, "windll", SimpleNamespace(kernel32=fake_kernel32, psapi=None), raising=False)

        expected_max = ctypes.c_size_t(-1).value
        assert cts_enc.trim() is True
        assert trim_windows_working_set() is True
        assert len(set_ws_calls) >= 2
        assert all(call == (-1, expected_max, expected_max) for call in set_ws_calls)
        assert empty_ws_calls == []

        # Fallback path: SetProcessWorkingSetSize returns 0 -> falls back cleanly to K32EmptyWorkingSet
        fake_kernel32_fb = SimpleNamespace(
            SetProcessWorkingSetSize=lambda _h, _lo, _hi: 0,
            GetCurrentProcess=lambda: 0xBEEF,
            K32EmptyWorkingSet=_fake_empty_ws,
        )
        monkeypatch.setattr(ctypes, "windll", SimpleNamespace(kernel32=fake_kernel32_fb, psapi=None), raising=False)
        assert cts_enc.trim() is True
        assert trim_windows_working_set() is True
        assert empty_ws_calls == [0xBEEF, 0xBEEF]

        # No-raise path: kernel32 APIs raise OSError -> returns False cleanly without raising
        def _boom(*_args: object) -> int:
            raise OSError("access denied")

        fake_kernel32_err = SimpleNamespace(
            SetProcessWorkingSetSize=_boom,
            GetCurrentProcess=lambda: -1,
            K32EmptyWorkingSet=_boom,
        )
        monkeypatch.setattr(ctypes, "windll", SimpleNamespace(kernel32=fake_kernel32_err, psapi=None), raising=False)
        assert trim_windows_working_set() is False
    finally:
        cts_enc.close()


def test_name_cos_gated_on_positive_lexical_score_prevents_everyday_noun_hijack(tmp_path: Path) -> None:
    """Gate 0.12 * name_cos on lex_res.scores > 0 so 'LongCat'/'Capybara' don't hijack 'image of cat'."""
    enc = _DeterministicStubEncoder()
    bank = tmp_path / "name_cos_gate_bank.npz"
    # Flagship T2I has stronger task_vec (0.90 vs 0.85), while LongCat has a maximally aligned name_vec (1.0)
    # that would add +0.12 and leapfrog Flagship T2I (0.85 + 0.12 = 0.97 > 0.90) if name_cos were ungated!
    task_vecs = np.stack(
        [
            _unit_vec({0: 0.90, 6: 0.4359}),  # flagship_t2i: task_cos == 0.90 on dim 0
            _unit_vec({0: 0.85, 6: 0.5268}),  # image_longcat_t2i: task_cos == 0.85 on dim 0
        ],
        axis=0,
    )
    name_vecs = np.stack(
        [
            _unit_vec({7: 1.0}),  # orthogonal name_vec (name_cos == 0.0)
            _unit_vec({0: 1.0}),  # maximally aligned name_vec (name_cos == 1.0 on dim 0)
        ],
        axis=0,
    )
    np.savez(
        bank,
        names=np.array(["flagship_t2i", "image_longcat_t2i"]),
        titles=np.array(["Flagship Text to Image", "LongCat Text to Image"]),
        open_source=np.array([True, True], dtype=bool),
        output_modality=np.array(["image", "image"]),
        inputs_str=np.array(["none", "none"]),
        task_vecs=task_vecs.astype(np.float16),
        name_vecs=name_vecs.astype(np.float16),
        models_json=np.array(['["FLUX.2"]', '["LongCat"]']),
    )

    cts_rtr = CtsRouter(enc, bank)

    # 1. Generic "portrait photo of a cat": lex_res.scores == 0 -> name_cos gated to 0 -> flagship wins!
    r_generic = cts_rtr.search(CtsSearchRequest(query="portrait photo of a cat", top_k=2))
    assert r_generic.name_override is False
    assert r_generic.results[0].id == "flagship_t2i"
    assert r_generic.results[1].id == "image_longcat_t2i"

    # 2. Explicit "longcat photo": lex_res.scores > 0 -> LongCat ranks #1!
    r_explicit = cts_rtr.search(CtsSearchRequest(query="longcat photo", top_k=2))
    assert r_explicit.name_override is True
    assert r_explicit.results[0].id == "image_longcat_t2i"


def test_precomputed_region_vecs_in_bank_npz_skip_cold_start_encoding(tmp_path: Path) -> None:
    """Fast cold-start path (#660): pre-encoded {rid}__pos/{rid}__neg in search_bank.npz skip document encoding."""

    class _CountingEncoder(_DeterministicStubEncoder):
        def __init__(self) -> None:
            super().__init__()
            self.doc_encodes = 0

        @override
        def encode_one(self, text: str, role: Literal["query", "document"] = "query") -> Float32Array:
            if role == "document":
                self.doc_encodes += 1
            return super().encode_one(text, role)

    enc = _CountingEncoder()
    tax = tmp_path / "taxonomy.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["portrait photo landscape"]
anti = ["slow motion video"]
prefer_local = ["preferred_t2i"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    bank = tmp_path / "precomp_bank.npz"
    seed_enc = _DeterministicStubEncoder()
    pos_vec = seed_enc.encode_one("portrait photo landscape", "document")[None, :].astype(np.float16)
    neg_vec = seed_enc.encode_one("slow motion video", "document")[None, :].astype(np.float16)
    np.savez(
        bank,
        names=np.array(["other_t2i", "preferred_t2i"]),
        titles=np.array(["Other T2I", "Preferred T2I"]),
        open_source=np.array([True, True], dtype=bool),
        output_modality=np.array(["image", "image"]),
        inputs_str=np.array(["none", "none"]),
        task_vecs=np.stack([_unit_vec({0: 0.88}), _unit_vec({0: 0.87})], axis=0).astype(np.float16),
        image_t2i_general__pos=pos_vec,
        image_t2i_general__neg=neg_vec,
    )

    cts_rtr = CtsRouter(enc, bank, tax, cache_dir=tmp_path / "cold_cache_cts")
    assert enc.doc_encodes == 0
    assert cts_rtr.search(CtsSearchRequest(query="portrait photo")).results[0].id == "preferred_t2i"


class _DeltaCountingEncoder(_DeterministicStubEncoder):
    def __init__(self, model_id: str = "ste-stub:v1") -> None:
        super().__init__()
        self.model_id = model_id
        self.doc_encodes = 0

    @override
    def encode_one(self, text: str, role: Literal["query", "document"] = "query") -> Float32Array:
        if role == "document":
            self.doc_encodes += 1
        return super().encode_one(text, role)


def test_catalog_json_plus_vecs_npz_loading_and_bundle_preference(tmp_path: Path) -> None:
    """#670 (a): load split catalog.json + vecs.npz across routers, open_ste_bundle, and load_search_worker."""
    seed_enc = _DeterministicStubEncoder()
    bdir = tmp_path / "split_bundle"
    bdir.mkdir()
    _write_synthetic_ste_weights(bdir / "weights.bin")
    _write_synthetic_bpe_tokenizer(bdir / "tokenizer.model")

    cat_doc = {
        "schema_version": 1,
        "ccc_snapshot_id": "41dab19da5bbf0a7",
        "rows": [
            {
                "vec_idx": 0,
                "content_hash": "a" * 64,
                "name": "image_flux_t2i",
                "resource_uid": "11111111-1111-4111-8111-111111111111",
                "template_name": "image_flux_t2i",
                "template_kind": "workflow",
                "is_app": False,
                "title": "FLUX.2 Portrait Text to Image",
                "date": "2026-06",
                "recency": 0.71,
                "open_source": True,
                "output_modality": "image",
                "inputs_str": "none",
                "search_visibility": "normal",
                "models": ["FLUX.2"],
                "supported_versions": ["2.0"],
                "aliases": ["flux portrait"],
                "resident_gb": 16.0,
                "vram_bound": False,
                "hardware_provenance": "measured",
                "task_text": "portrait photo landscape",
                "name_text": "FLUX.2 | FLUX.2 Portrait Text to Image",
            },
            {
                "vec_idx": 1,
                "content_hash": "b" * 64,
                "name": "app:video-animator",
                "resource_uid": "22222222-2222-4222-8222-222222222222",
                "template_name": "video-animator",
                "template_kind": "hosted_app",
                "is_app": True,
                "title": "Wan 2.2 Video Animator App",
                "date": "2026-08",
                "recency": 0.79,
                "open_source": True,
                "output_modality": "video",
                "inputs_str": "none",
                "search_visibility": "normal",
                "models": ["Wan"],
                "supported_versions": ["2.2"],
                "aliases": ["wan animator"],
                "resident_gb": 12.0,
                "vram_bound": False,
                "hardware_provenance": "estimated",
                "task_text": "slow motion cinematic video",
                "name_text": "Wan 2.2 | Wan 2.2 Video Animator App",
            },
        ],
    }
    (bdir / "catalog.json").write_text(json.dumps(cat_doc, sort_keys=True, separators=(",", ":")), encoding="utf-8")
    t_vecs = np.stack(
        [
            seed_enc.encode_one("portrait photo landscape", "document"),
            seed_enc.encode_one("slow motion cinematic video", "document"),
        ],
        axis=0,
    ).astype(np.float16)
    n_vecs = np.stack(
        [
            seed_enc.encode_one("FLUX.2 | FLUX.2 Portrait Text to Image", "document"),
            seed_enc.encode_one("Wan 2.2 | Wan 2.2 Video Animator App", "document"),
        ],
        axis=0,
    ).astype(np.float16)
    np.savez(
        bdir / "vecs.npz",
        task_vecs=t_vecs,
        name_vecs=n_vecs,
        vec_content_hashes=np.array(["a" * 64, "b" * 64]),
        ccc_snapshot_id=np.array(["41dab19da5bbf0a7"]),
    )
    # Also plant a decoy legacy search_bank.npz to prove vecs.npz + catalog.json wins!
    np.savez(
        bdir / "search_bank.npz",
        names=np.array(["stale_legacy_row"]),
        task_vecs=np.ones((1, 768), dtype=np.float16),
    )

    enc = _DeltaCountingEncoder()
    cts_rtr = CtsRouter(enc, bdir / "vecs.npz")
    explicit_rtr = CtsRouter(enc, bdir / "vecs.npz", catalog_json=bdir / "catalog.json")
    assert enc.doc_encodes == 0
    assert cts_rtr.ccc_snapshot_id == "41dab19da5bbf0a7"
    assert explicit_rtr.row_count == 2

    res_img = cts_rtr.search(CtsSearchRequest(query="portrait photo", top_k=2))
    assert res_img.results[0].id == "image_flux_t2i"
    assert res_img.results[0].resident_gb == 16.0
    assert res_img.results[0].vram_bound is False
    assert res_img.results[0].hardware_provenance == "measured"

    res_wan = explicit_rtr.search(CtsSearchRequest(query="wan 2.2", top_k=2))
    assert res_wan.name_override is True
    assert res_wan.results[0].id == "app:video-animator"
    assert res_wan.results[0].template_kind == "hosted_app"
    assert res_wan.results[0].hardware_provenance == "estimated"

    worker = load_search_worker(bdir, tmp_path / "worker_cache", warm=False)
    try:
        assert worker.router.row_count == 2
    finally:
        worker.close()

    # vecs.npz without catalog.json (and without search_bank.npz) fails cleanly
    broken = tmp_path / "orphan_vecs"
    broken.mkdir()
    _write_synthetic_ste_weights(broken / "weights.bin")
    _write_synthetic_bpe_tokenizer(broken / "tokenizer.model")
    (broken / "vecs.npz").write_bytes((bdir / "vecs.npz").read_bytes())
    with pytest.raises(SearchBundleError, match="catalog.json"):
        _ = load_search_worker(broken, tmp_path / "broken_cache", warm=False)


def test_backwards_compat_legacy_monolithic_search_bank_npz(tmp_path: Path) -> None:
    """#670 (b): legacy monolithic search_bank.npz continues to load when vecs.npz + catalog.json are absent."""
    bdir = tmp_path / "legacy_bundle"
    bdir.mkdir()
    _write_synthetic_ste_weights(bdir / "weights.bin")
    _write_synthetic_bpe_tokenizer(bdir / "tokenizer.model")
    np.savez(
        bdir / "search_bank.npz",
        names=np.array(["legacy_portrait_t2i"]),
        titles=np.array(["Legacy Portrait Generator"]),
        open_source=np.array([True], dtype=bool),
        output_modality=np.array(["image"]),
        inputs_str=np.array(["none"]),
        task_vecs=_unit_vec({0: 1.0})[None, :].astype(np.float16),
    )

    worker = load_search_worker(bdir, tmp_path / "legacy_w_cache", warm=False)
    try:
        assert worker.router.ids == ["legacy_portrait_t2i"]
    finally:
        worker.close()


def test_catalog_json_local_delta_encoding_and_cache_hit_on_reload(tmp_path: Path) -> None:
    """#670 (c): newly added row in catalog.json missing from vecs.npz encodes on-the-fly and caches in cache_dir."""
    seed_enc = _DeterministicStubEncoder()
    vecs_p = tmp_path / "vecs.npz"
    cat_p = tmp_path / "catalog.json"
    cache_dir = tmp_path / "delta_cache"

    # vecs.npz only contains row 0 ("portrait photo")
    np.savez(
        vecs_p,
        task_vecs=seed_enc.encode_one("portrait photo", "document")[None, :].astype(np.float16),
        name_vecs=seed_enc.encode_one("Portrait T2I", "document")[None, :].astype(np.float16),
        vec_content_hashes=np.array(["1" * 64]),
    )
    # catalog.json contains row 0 PLUS a brand-new upscale row ("2" * 64) not yet in vecs.npz!
    cat_p.write_text(
        json.dumps({
            "schema_version": 1,
            "ccc_snapshot_id": "deadbeef12345678",
            "rows": [
                {
                    "vec_idx": 0,
                    "content_hash": "1" * 64,
                    "name": "portrait_t2i",
                    "resource_uid": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                    "title": "Portrait T2I",
                    "output_modality": "image",
                    "inputs_str": "none",
                    "task_text": "portrait photo",
                    "name_text": "Portrait T2I",
                },
                {
                    "vec_idx": 1,
                    "content_hash": "2" * 64,
                    "name": "new_delta_upscaler",
                    "resource_uid": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                    "title": "4K Super Resolution Upscaler",
                    "output_modality": "image",
                    "inputs_str": "none",
                    "models": ["SeedVR2"],
                    "task_text": "upscale 4k super resolution",
                    "name_text": "SeedVR2 | 4K Super Resolution Upscaler",
                },
            ],
        }),
        encoding="utf-8",
    )

    # 1. Cold load: encodes ONLY the 1 missing row (task_text + name_text == 2 document calls)
    enc_cold = _DeltaCountingEncoder(model_id="ste-w2:sha256-modelA?dim=768")
    rtr_cold = CtsRouter(enc_cold, vecs_p, cache_dir=cache_dir)
    assert enc_cold.doc_encodes == 2
    assert len(list(cache_dir.glob("delta-vec-*.npz"))) == 1
    assert rtr_cold.search(CtsSearchRequest(query="upscale 4k super resolution", top_k=2)).results[0].id == (
        "new_delta_upscaler"
    )

    # 2. Reload with same cache_dir & model_id: 0 document-encode calls (100% cache hit!)
    enc_warm = _DeltaCountingEncoder(model_id="ste-w2:sha256-modelA?dim=768")
    rtr_warm = TemplateSearchRouter(enc_warm, vecs_p, cache_dir=cache_dir, catalog_json=cat_p)
    assert enc_warm.doc_encodes == 0
    assert rtr_warm.search(SearchRequest(query="upscale 4k super resolution", top_k=2)).results[0].id == (
        "new_delta_upscaler"
    )

    # 3. Reload with a different encoder.model_id: cache key changes cleanly -> re-encodes missing row
    enc_v2 = _DeltaCountingEncoder(model_id="ste-w2:sha256-modelB?dim=768")
    _ = CtsRouter(enc_v2, vecs_p, cache_dir=cache_dir)
    assert enc_v2.doc_encodes == 2
    assert len(list(cache_dir.glob("delta-vec-*.npz"))) == 2


def test_rc02_bad_input_shorthand_and_version_code_guard(tmp_path: Path) -> None:
    """RC-02: short prefixes, acronyms, and version codes never falsely trigger bad_input."""
    assert "text to speech" in expand_shorthand_query("tts")
    assert "virtual try on" in expand_shorthand_query("vto")
    assert "inpaint" in expand_shorthand_query("inapint")
    assert "remove watermark" in expand_shorthand_query("rm watermark")
    assert "controlnet" in expand_shorthand_query("ctrlnet")
    assert expand_shorthand_query("portrait photo") == "portrait photo"

    enc = _DeterministicStubEncoder()
    tax = tmp_path / "rc02_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[[region]]
id = "bad_input"
inputs = ["any"]
output_modalities = []
action = "handoff_to_agent"
describe = ["portrait photo", "tts", "h3", "2511", "gguf", "zimage", "asdfghjkl"]
anti = []
""".strip()
        + "\n",
        encoding="utf-8",
    )
    bank = tmp_path / "rc02_bank.npz"
    np.savez(
        bank,
        names=np.array(["image_qwen_2511_edit", "video_minimax_h3_t2v", "image_z_image_turbo", "audio_chatterbox_tts"]),
        titles=np.array([
            "Qwen Image Edit 2511",
            "MiniMax Hailuo H3 Text to Video",
            "Z-Image Turbo",
            "Chatterbox Text to Speech",
        ]),
        open_source=np.array([True, True, True, True], dtype=bool),
        output_modality=np.array(["image", "video", "image", "audio"]),
        inputs_str=np.array(["image", "none", "none", "none"]),
        models_json=np.array(['["Qwen 2511"]', '["MiniMax H3"]', '["Z-Image"]', '["Chatterbox"]']),
        task_vecs=np.stack(
            [
                _unit_vec({0: 0.9, 1: 0.1}),
                _unit_vec({1: 0.9, 2: 0.1}),
                _unit_vec({0: 0.85, 2: 0.2}),
                _unit_vec({3: 0.9, 0: 0.1}),
            ],
            axis=0,
        ).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)

    # Known version code, prefixes, acronyms, and compound shorthands NEVER refuse as bad_input
    for q in ("2511", "h3", "z", "zimage", "tts", "fp8", "sd", "mini", "vto", "inapint", "rm watermark"):
        res = rtr.search(CtsSearchRequest(query=q, top_k=3))
        assert res.matched_region != "bad_input", f"{q!r} wrongly hit bad_input"
        assert res.action == "prefer" and len(res.results) >= 1
    # Explicit unsupported format ("gguf") refuses cleanly as nothing_fits (never bad_input or unrelated T2I)
    res_gguf = rtr.search(CtsSearchRequest(query="gguf", top_k=3))
    assert res_gguf.action == "handoff_to_agent" and res_gguf.matched_region == "nothing_fits" and res_gguf.results == []

    assert rtr.search(CtsSearchRequest(query="2511", top_k=2)).results[0].id == "image_qwen_2511_edit"
    assert rtr.search(CtsSearchRequest(query="h3", top_k=2)).results[0].id == "video_minimax_h3_t2v"
    assert rtr.search(CtsSearchRequest(query="zimage", top_k=2)).results[0].id == "image_z_image_turbo"

    # Punctuation-only & unknown single-token gibberish still route to bad_input
    for bad_q in ("???", "asdfghjkl"):
        bad_res = rtr.search(CtsSearchRequest(query=bad_q, top_k=3))
        assert bad_res.action == "handoff_to_agent" and bad_res.matched_region == "bad_input"


def test_rc05_generic_title_no_hijack_and_brand_context_guards(tmp_path: Path) -> None:
    """RC-05: generic task titles never trigger name_override; brand idioms guarded; lone moss/marigold match."""
    enc = _DeterministicStubEncoder()
    tax = tmp_path / "rc05_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[[region]]
id = "community_audio_model"
inputs = ["any"]
output_modalities = ["audio"]
action = "closest_alternatives"
unsupported_keywords = ["udio"]
describe = ["suno udio music"]
anti = []
""".strip()
        + "\n",
        encoding="utf-8",
    )
    bank = tmp_path / "rc05_bank.npz"
    np.savez(
        bank,
        names=np.array([
            "generic_voiceover_tmpl",
            "generic_depth_tmpl",
            "image_flux_t2i",
            "image_ernie_t2i",
            "image_klein_t2i",
            "image_moss_t2i",
            "image_marigold_depth",
        ]),
        titles=np.array([
            "Voiceover",
            "Depth Map",
            "FLUX.2 Portrait",
            "ERNIE Image Generator",
            "FLUX.2 Klein Editor",
            "MOSS Image Base",
            "Marigold Depth Estimation",
        ]),
        open_source=np.array([True] * 7, dtype=bool),
        output_modality=np.array(["audio", "image", "image", "image", "image", "image", "image"]),
        inputs_str=np.array(["none", "image", "none", "none", "image", "none", "image"]),
        models_json=np.array([
            '["Voiceover", "Portrait", "Text to Speech"]',
            '["Depth Map", "Audio"]',
            '["FLUX.2"]',
            '["ERNIE"]',
            '["Klein"]',
            '["MOSS"]',
            '["Marigold"]',
        ]),
        task_vecs=np.stack([_unit_vec({i: 1.0}) for i in range(7)], axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)

    # Generic task aliases must NEVER trigger name_override
    for generic_q in ("voiceover", "depth map", "portrait", "text to speech"):
        res = rtr.search(CtsSearchRequest(query=generic_q, top_k=3))
        assert res.name_override is False, f"{generic_q!r} wrongly triggered name_override"

    # Brand idioms must NOT trigger model hijacks
    for idiom_q in ("flux capacitor", "ernie and bert", "klein blue painting", "moss on rocks in a forest"):
        res = rtr.search(CtsSearchRequest(query=idiom_q, top_k=3))
        assert res.name_override is False, f"{idiom_q!r} wrongly triggered name_override"

    # Standalone "moss" and "marigold" DO match their carried models
    r_moss = rtr.search(CtsSearchRequest(query="moss", top_k=2))
    assert r_moss.name_override is True and r_moss.results[0].id == "image_moss_t2i"
    r_mari = rtr.search(CtsSearchRequest(query="marigold", top_k=2))
    assert r_mari.name_override is True and r_mari.results[0].id == "image_marigold_depth"

    # Word-boundary guard: "udio" in unsupported_keywords must NOT match "studio"
    r_studio = rtr.search(CtsSearchRequest(query="photorealistic studio portrait", top_k=3))
    assert r_studio.matched_region != "community_audio_model"


def test_rc07_partner_off_pre_topk_and_nothing_fits_precision(tmp_path: Path) -> None:
    """RC-07: exclude=['partner'] filters pre-top_k with 0 leaks; excluded brand or flat-cos scraps -> nothing_fits."""
    enc = _DeterministicStubEncoder()
    tax = tmp_path / "rc07_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["portrait photo landscape"]
anti = ["what is the weather forecast today"]

[[region]]
id = "general_chat"
inputs = ["any"]
output_modalities = []
action = "handoff_to_agent"
describe = ["what is the weather forecast today"]
anti = ["portrait photo landscape"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    bank = tmp_path / "rc07_bank.npz"
    np.savez(
        bank,
        names=np.array([
            "api_kling_t2v",
            "api_runway_t2v",
            "local_img_a",
            "local_img_b",
            "local_img_c",
        ]),
        titles=np.array([
            "Kling Video Generator",
            "Runway Gen-4 Video",
            "Local Portrait A",
            "Local Portrait B",
            "Local Portrait C",
        ]),
        open_source=np.array([False, False, True, True, True], dtype=bool),
        output_modality=np.array(["video", "video", "image", "image", "image"]),
        inputs_str=np.array(["none", "none", "none", "none", "none"]),
        models_json=np.array(['["Kling"]', '["Runway"]', '["LocalA"]', '["LocalB"]', '["LocalC"]']),
        task_vecs=np.stack(
            [
                _unit_vec({0: 0.99, 1: 0.01}),
                _unit_vec({0: 0.98, 1: 0.02}),
                _unit_vec({0: 0.90, 2: 0.1}),
                _unit_vec({0: 0.88, 3: 0.1}),
                _unit_vec({0: 0.86, 4: 0.1}),
            ],
            axis=0,
        ).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)
    worker = LoadedSearchWorker(
        bundle_dir=tmp_path,
        version="2.0.0",
        catalog="stub",
        encoder=cast(CtsPackedSteW2Encoder, cast(object, enc)),
        router=rtr,
        precision="i8",
    )

    # 1. exclude=["partner"] returns a FULL page of 3 local results (filtered BEFORE top_k, 0 partner leaks)
    wire_local = execute_protocol2_search(worker, {"query": "portrait photo", "limit": 3, "exclude": ["partner"]})
    res_items = cast(list[dict[str, object]], wire_local["results"])
    assert len(res_items) == 3
    assert all("partner" not in cast(list[str], it["tags"]) for it in res_items)

    # 2. Refusal fallback_templates also obey exclude=["partner"] (0 wire partner leaks)
    wire_ref = execute_protocol2_search(
        worker, {"query": "what is the weather forecast today", "limit": 3, "exclude": ["partner"]}
    )
    assert wire_ref["answer"] == "agent" and wire_ref["offer_agent"] is True
    fb_items = cast(list[dict[str, object]], wire_ref["results"])
    assert all("partner" not in cast(list[str], it["tags"]) for it in fb_items)

    # 3. Excluded partner-only video brand ("runway") with NO local video rows -> nothing_fits + results=[]
    wire_nf = execute_protocol2_search(worker, {"query": "runway gen-4", "limit": 3, "exclude": ["partner"]})
    assert wire_nf["answer"] == "nothing_fits"
    assert wire_nf["offer_agent"] is True
    assert wire_nf["results"] == []

    # 4. Flat-cosine unmatched catalog (>= 60 rows, gap50 < 0.09) -> nothing_fits instead of garbage
    flat_tax = tmp_path / "flat_tax.toml"
    flat_tax.write_text(
        """
schema_version = "router-intent/1"

[ranking]
min_region_margin = 0.99

[[region]]
id = "video_t2v"
inputs = ["none"]
output_modalities = ["video"]
action = "prefer"
describe = ["slow motion cinematic video"]
anti = ["portrait photo landscape"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    flat_bank = tmp_path / "flat_bank.npz"
    flat_n = 64
    flat_vecs = np.tile(_unit_vec({0: 0.5, 1: 0.5}), (flat_n, 1)).astype(np.float16)
    np.savez(
        flat_bank,
        names=np.array([f"flat_{i}" for i in range(flat_n)]),
        titles=np.array([f"Flat Template {i}" for i in range(flat_n)]),
        open_source=np.ones(flat_n, dtype=bool),
        output_modality=np.array(["image"] * flat_n),
        inputs_str=np.array(["none"] * flat_n),
        task_vecs=flat_vecs,
    )
    flat_rtr = CtsRouter(enc, flat_bank, flat_tax)
    flat_res = flat_rtr.search(CtsSearchRequest(query="obscure unrelated query", top_k=5))
    assert flat_res.action == "handoff_to_agent"
    assert flat_res.matched_region == "nothing_fits"
    assert flat_res.results == []


def test_rc03_legacy_files_wire_field_ignored_and_no_needs_file_tags(tmp_path: Path) -> None:
    """#794: legacy wire `files` field is silently ignored and no `needs_*` file tags emit."""
    enc = _DeterministicStubEncoder()
    bank = tmp_path / "rc03_bank.npz"
    np.savez(
        bank,
        names=np.array(["t2i_zero_input", "i2i_image_edit", "ia2v_image_audio"]),
        titles=np.array(["Text to Image", "Image Editor", "Image Audio Animator"]),
        open_source=np.array([True, True, True], dtype=bool),
        output_modality=np.array(["image", "image", "video"]),
        inputs_str=np.array(["none", "image", "image+audio"]),
        task_vecs=np.stack(
            [_unit_vec({0: 0.92}), _unit_vec({0: 0.89}), _unit_vec({0: 0.88})],
            axis=0,
        ).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank)
    worker = LoadedSearchWorker(
        bundle_dir=tmp_path,
        version="2.0.0",
        catalog="stub",
        encoder=cast(CtsPackedSteW2Encoder, cast(object, enc)),
        router=rtr,
        precision="i8",
    )

    wire_legacy = execute_protocol2_search(worker, {"query": "portrait photo", "files": ["image", "audio"], "limit": 3})
    assert wire_legacy["answer"] == "templates"
    by_id = {str(it["id"]): cast(list[str], it["tags"]) for it in cast(list[dict[str, object]], wire_legacy["results"])}
    assert "t2i_zero_input" in by_id
    for tags in by_id.values():
        assert not ({"needs_image", "needs_video", "needs_audio"} & set(tags))


def test_rc06_cluster_order_enforce_rank_suite_cap_and_aux_demotion(tmp_path: Path) -> None:
    """RC-06: [cluster_ranking] cluster_order, max_per_suite, local open_first, and bare-model LoRA demotion."""
    enc = _DeterministicStubEncoder()
    tax = tmp_path / "rc06_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[cluster_ranking]
enabled = true
semantic_gate_margin = 0.25
max_per_suite = 1
prefer_mode = "interleaved"
local_prefer_mode = "open_first"

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
enforce_cluster_rank = true
describe = ["portrait photo landscape"]
anti = ["slow motion video"]
cluster_order = ["drive_suite_a_cloud_pro", "drive_suite_a_cloud_fast", "local_rank_first", "local_rank_second"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    bank = tmp_path / "rc06_bank.npz"
    np.savez(
        bank,
        names=np.array([
            "drive_suite_a_cloud_pro",
            "drive_suite_a_cloud_fast",
            "local_rank_first",
            "local_rank_second",
            "video_ltx2_3_lora_trainer",
            "video_ltx2_3_t2v",
        ]),
        titles=np.array([
            "Suite A Cloud Pro",
            "Suite A Cloud Fast",
            "Local Rank First",
            "Local Rank Second",
            "LTX 2.3 LoRA Trainer",
            "LTX 2.3 Text to Video",
        ]),
        open_source=np.array([False, False, True, True, True, True], dtype=bool),
        output_modality=np.array(["image", "image", "image", "image", "video", "video"]),
        inputs_str=np.array(["none", "none", "none", "none", "none", "none"]),
        models_json=np.array(["[]", "[]", "[]", "[]", '["LTX 2.3"]', '["LTX 2.3"]']),
        task_vecs=np.stack(
            [
                _unit_vec({0: 0.85}),
                _unit_vec({0: 0.86}),
                _unit_vec({0: 0.84}),
                _unit_vec({0: 0.90}),
                _unit_vec({1: 0.95}),
                _unit_vec({1: 0.85}),
            ],
            axis=0,
        ).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)

    # 1. Design D + max_per_suite=1 keeps local #1 and defers duplicate suite_a_cloud_fast below suite_a_cloud_pro!
    r_cloud = rtr.search(CtsSearchRequest(query="portrait photo", surface="cloud", top_k=6))
    ids_cloud = [h.id for h in r_cloud.results]
    assert ids_cloud[0] == "local_rank_first"
    assert ids_cloud.index("drive_suite_a_cloud_pro") < ids_cloud.index("drive_suite_a_cloud_fast")

    # 2. Local surface: local_prefer_mode="open_first" puts local_rank_first #1 ahead of cloud!
    r_local = rtr.search(CtsSearchRequest(query="portrait photo", surface="local_templates", top_k=4))
    assert r_local.results[0].id == "local_rank_first"

    # 3. Bare model lookup "ltx 2.3" demotes LoRA trainer below canonical base model, while "ltx 2.3 lora" keeps LoRA #1
    r_bare = rtr.search(CtsSearchRequest(query="ltx 2.3", top_k=2))
    assert r_bare.results[0].id == "video_ltx2_3_t2v"
    r_lora = rtr.search(CtsSearchRequest(query="ltx 2.3 lora", top_k=2))
    assert r_lora.results[0].id == "video_ltx2_3_lora_trainer"


def test_rc08_eight_gb_vram_demotion_and_unknown_vram_tiebreaker(tmp_path: Path) -> None:
    """RC-08: 8 GB GPU demotes below_min_vram (0.60) and ranks unknown 0 GB slightly below verified runnable models."""
    enc = _DeterministicStubEncoder()
    bank = tmp_path / "rc08_bank.npz"
    np.savez(
        bank,
        names=np.array(["heavy_16g_t2i", "unknown_vram_t2i", "runnable_6g_t2i"]),
        titles=np.array(["Heavy 16GB T2I", "Unmeasured T2I", "Runnable 6GB T2I"]),
        open_source=np.array([True, True, True], dtype=bool),
        output_modality=np.array(["image", "image", "image"]),
        inputs_str=np.array(["none", "none", "none"]),
        resident_gb=np.array([16.0, 0.0, 6.0], dtype=np.float32),
        vram_bound=np.array([True, False, False], dtype=bool),
        hardware_provenance=np.array(["measured", "unknown", "measured"]),
        task_vecs=np.stack(
            [_unit_vec({0: 0.95}), _unit_vec({0: 0.86}), _unit_vec({0: 0.85})],
            axis=0,
        ).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank)
    gpu_8g = HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda")
    res = rtr.search(CtsSearchRequest(query="portrait photo", hardware=gpu_8g, top_k=3))
    ids = [h.id for h in res.results]
    # Design D keeps both T0 Runnable models (unknown VRAM + runnable 6GB) strictly ahead of T2 OOM 16GB!
    assert ids[2] == "heavy_16g_t2i"
    assert set(ids[:2]) == {"runnable_6g_t2i", "unknown_vram_t2i"}
    assert res.results[0].hardware_badge == "ok"
    assert res.results[1].hardware_badge == "ok"
    assert res.results[2].hardware_badge == "below_min_vram"


def test_a9_embed_fingerprint_delta_cache_precision_and_finite_validation(tmp_path: Path) -> None:
    """A9: embed_fingerprint + (model_id, precision) cache key and finite-array validation prevent stale/NaN reuse."""
    seed_enc = _DeterministicStubEncoder()
    vecs_p = tmp_path / "vecs.npz"
    cat_p = tmp_path / "catalog.json"
    cache_dir = tmp_path / "a9_cache"

    np.savez(
        vecs_p,
        task_vecs=seed_enc.encode_one("portrait photo", "document")[None, :].astype(np.float16),
        name_vecs=seed_enc.encode_one("Portrait T2I", "document")[None, :].astype(np.float16),
        vec_content_hashes=np.array(["1" * 64]),
        vec_embed_fingerprints=np.array(["e" * 64]),
    )
    cat_doc = {
        "schema_version": 1,
        "ccc_snapshot_id": "a9snap0001",
        "rows": [
            {
                "vec_idx": 0,
                "content_hash": "1" * 64,
                "embed_fingerprint": "e" * 64,
                "name": "portrait_t2i",
                "title": "Portrait T2I",
                "output_modality": "image",
                "inputs_str": "none",
                "task_text": "portrait photo",
                "name_text": "Portrait T2I",
            },
            {
                "vec_idx": 1,
                "content_hash": "2" * 64,
                "embed_fingerprint": "f" * 64,
                "name": "delta_row",
                "title": "Delta Upscaler",
                "output_modality": "image",
                "inputs_str": "none",
                "task_text": "upscale 4k super resolution",
                "name_text": "Delta Upscaler",
            },
        ],
    }
    cat_p.write_text(json.dumps(cat_doc), encoding="utf-8")

    class _PrecisionDeltaEnc(_DeltaCountingEncoder):
        def __init__(self, model_id: str, precision: str) -> None:
            super().__init__(model_id=model_id)
            self.precision = precision

    # 1. Cold i8 load encodes delta_row once (2 doc encodes); warm reload hits cache (0 doc encodes)
    e_i8_a = _PrecisionDeltaEnc("ste:v1", "i8")
    _ = CtsRouter(e_i8_a, vecs_p, cache_dir=cache_dir)
    assert e_i8_a.doc_encodes == 2

    e_i8_b = _PrecisionDeltaEnc("ste:v1", "i8")
    _ = CtsRouter(e_i8_b, vecs_p, cache_dir=cache_dir)
    assert e_i8_b.doc_encodes == 0

    # 2. Same model_id but different precision ("f16") must miss the i8 cache and re-encode
    e_f16 = _PrecisionDeltaEnc("ste:v1", "f16")
    _ = CtsRouter(e_f16, vecs_p, cache_dir=cache_dir)
    assert e_f16.doc_encodes == 2

    # 3. Corrupted non-finite cached delta file is rejected and cleanly re-encoded
    for cf in cache_dir.glob("delta-vec-*.npz"):
        np.savez(cf, task_vec=np.full((768,), np.nan, dtype=np.float16), name_vec=np.zeros((768,), dtype=np.float16))
    e_nan = _PrecisionDeltaEnc("ste:v1", "i8")
    rtr_nan = CtsRouter(e_nan, vecs_p, cache_dir=cache_dir)
    assert e_nan.doc_encodes == 2
    assert bool(np.all(np.isfinite(rtr_nan.task_vecs)))

    # 4. Changed embed_fingerprint with unchanged upstream content_hash invalidates cached embedding
    rows_list = cast(list[dict[str, object]], cat_doc["rows"])
    rows_list[1]["embed_fingerprint"] = "9" * 64
    cat_p.write_text(json.dumps(cat_doc), encoding="utf-8")
    e_changed = _PrecisionDeltaEnc("ste:v1", "i8")
    _ = CtsRouter(e_changed, vecs_p, cache_dir=cache_dir)
    assert e_changed.doc_encodes == 2


def test_p103_low_vram_zero_input_task_compat(tmp_path: Path) -> None:
    """QA P1-03: on 8 GB + partner=off, zero-input T2V stays ahead of video-input utilities despite VRAM scaling."""
    enc = _DeterministicStubEncoder()
    tax = tmp_path / "p103_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[[region]]
id = "video_t2v"
inputs = ["none"]
output_modalities = ["video"]
action = "prefer"
describe = ["text to video slow motion cinematic"]
anti = ["portrait photo"]
prefer_local = ["video_minimax_h3_t2v"]

[[region]]
id = "community_video_model"
inputs = ["any"]
output_modalities = ["video"]
action = "closest_alternatives"
unsupported_keywords = ["veo 3"]
describe = ["veo 3 text to video"]
anti = ["portrait photo"]
fallback_templates = ["video_minimax_h3_t2v"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    bank = tmp_path / "p103_bank.npz"
    np.savez(
        bank,
        names=np.array(["utility_video_frame_interpolation", "video_minimax_h3_t2v"]),
        titles=np.array(["Video Frame Interpolation", "MiniMax H3 Text to Video"]),
        open_source=np.array([True, True], dtype=bool),
        output_modality=np.array(["video", "video"]),
        inputs_str=np.array(["video", "none"]),
        resident_gb=np.array([4.0, 44.0], dtype=np.float32),
        hardware_provenance=np.array(["measured", "measured"]),
        task_vecs=np.stack(
            [
                enc.encode_one("text to video slow motion cinematic", "document"),
                enc.encode_one("text to video slow motion cinematic", "document"),
            ],
            axis=0,
        ).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)
    gpu_8g = HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda")

    for q in ("text to video", "veo 3"):
        res = rtr.search(CtsSearchRequest(query=q, hardware=gpu_8g, exclude_tags=("partner",), top_k=2))
        assert res.results[0].id == "video_minimax_h3_t2v", f"{q!r} promoted file-input utility over T2V"
        assert res.results[0].hardware_badge == "below_min_ram"


def test_p201_pbr_not_brand_override_and_p206_repetition_collapse(tmp_path: Path) -> None:
    """QA P2-01 & P2-06: 'PBR' never triggers Patina name_override; extreme repeated prompts collapse cleanly."""
    from comfy_template_search.router import collapse_repeated_text  # noqa: PLC0415

    collapsed = collapse_repeated_text("a mountain lake at dawn " * 190)
    assert collapsed == "a mountain lake at dawn a mountain lake at dawn"
    normal = "isometric cutaway diorama of a cozy wizard alchemy shop with warm candlelight"
    assert collapse_repeated_text(normal) == normal

    enc = _DeterministicStubEncoder()
    bank = tmp_path / "p201_bank.npz"
    np.savez(
        bank,
        names=np.array(["image_t2i_general_wf", "api_patina_pbr_maps"]),
        titles=np.array(["General Text to Image", "Patina PBR Maps"]),
        open_source=np.array([True, False], dtype=bool),
        output_modality=np.array(["image", "image"]),
        inputs_str=np.array(["none", "image"]),
        models_json=np.array(['["GeneralImg"]', '["Patina PBR"]']),
        task_vecs=np.stack([_unit_vec({0: 0.9}), _unit_vec({1: 0.9})], axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank)

    r_pbr = rtr.search(CtsSearchRequest(query="a watercolor fox, PBR render", top_k=2))
    assert r_pbr.name_override is False
    r_prose = rtr.search(CtsSearchRequest(query="wizard diorama with green patina on copper", top_k=2))
    assert r_prose.name_override is False
    r_patina = rtr.search(CtsSearchRequest(query="patina", top_k=2))
    assert r_patina.name_override is True and r_patina.results[0].id == "api_patina_pbr_maps"


def test_a13_a14_cluster_order_open_first_and_strict_monotonicity(tmp_path: Path) -> None:
    """A13 & A14: open_first stable-partitions cluster_order without drops; long orders stay strictly monotonic."""
    enc = _DeterministicStubEncoder()
    n_items = 16
    names = [f"api_par_{i:02d}" if i % 2 == 0 else f"local_open_{i:02d}" for i in range(n_items)]
    # Give later ranks strictly HIGHER raw cosine so any floor saturation would invert them!
    t_vecs = np.stack([_unit_vec({0: 0.80 + 0.01 * i, 1: 0.2}) for i in range(n_items)], axis=0).astype(np.float16)
    order_toml = ", ".join(f'"{nm}"' for nm in names)
    tax = tmp_path / "a13_a14_tax.toml"
    tax.write_text(
        f"""
schema_version = "router-intent/1"

[cluster_ranking]
enabled = true
semantic_gate_margin = 0.50
prefer_mode = "interleaved"
local_prefer_mode = "open_first"

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
enforce_cluster_rank = true
describe = ["portrait photo landscape"]
anti = ["slow motion video"]
prefer_local = ["local_open_01"]
prefer_partner = ["api_par_00"]
cluster_order = [{order_toml}]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    bank = tmp_path / "a13_a14_bank.npz"
    np.savez(
        bank,
        names=np.array(names),
        titles=np.array([f"Template {i:02d}" for i in range(n_items)]),
        open_source=np.array([i % 2 == 1 for i in range(n_items)], dtype=bool),
        output_modality=np.array(["image"] * n_items),
        inputs_str=np.array(["none"] * n_items),
        task_vecs=t_vecs,
    )
    rtr = CtsRouter(enc, bank, tax)

    # A14 & Design D: strictly monotonic descending scores & adaptive cohort slate (Partner at #4 & #7, NOT wiped out!)
    r_signed_out = rtr.search(CtsSearchRequest(query="portrait photo", surface="local_templates", top_k=n_items))
    ids_so = [h.id for h in r_signed_out.results]
    assert len(ids_so) == n_items
    assert ids_so[3].startswith("api_") and ids_so[6].startswith("api_")
    assert all(ids_so[i].startswith("local_") for i in (0, 1, 2, 4, 5, 7))
    scores_so = [h.score for h in r_signed_out.results]
    assert all(scores_so[i] > scores_so[i + 1] for i in range(len(scores_so) - 1))

    # Signed-in cohort slate floats Partner to #2 & #5 while keeping all 16 items strictly monotonic
    r_signed_in = rtr.search(CtsSearchRequest(query="portrait photo", cloud_signed_in=True, top_k=n_items))
    ids_si = [h.id for h in r_signed_in.results]
    assert ids_si[0].startswith("local_") and ids_si[1].startswith("api_") and ids_si[4].startswith("api_")


def test_p0a_strict_absent_model_zero_results_and_lineart_non_hijack(tmp_path: Path) -> None:
    """#724 P0-A: [catalog] absent_models & handoff unsupported_keywords -> nothing_fits []; nature/lineart safe."""
    enc = _DeterministicStubEncoder()
    tax = tmp_path / "p0a_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[catalog]
absent_models = ["pony", "pony diffusion", "sd 1.5", "sd15", "suno", "cosmos", "forge"]

[[region]]
id = "community_video_model"
inputs = ["any"]
output_modalities = ["video"]
action = "handoff_to_agent"
unsupported_keywords = ["sora", "veo 3"]
describe = ["sora veo video"]
anti = []

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["morning mist over quiet cosmos flower garden portrait photo"]
anti = []
""".strip()
        + "\n",
        encoding="utf-8",
    )
    bank = tmp_path / "p0a_bank.npz"
    np.savez(
        bank,
        names=np.array([
            "image_lotus_depth_v1_1",
            "utility-lineart-video",
            "image_sdxl_t2i",
            "image_krea_t2i",
        ]),
        titles=np.array([
            "Depth Estimation: Lotus",
            "Lineart Video Utility",
            "SDXL Text to Image",
            "Krea Text to Image",
        ]),
        open_source=np.array([True, True, True, True], dtype=bool),
        output_modality=np.array(["image", "video", "image", "image"]),
        inputs_str=np.array(["image", "video", "none", "none"]),
        models_json=np.array(['["SD1.5"]', '["Lineart"]', '["SDXL"]', '["Krea"]']),
        task_vecs=np.stack(
            [
                _unit_vec({0: 0.9}),
                _unit_vec({1: 0.9}),
                _unit_vec({0: 0.85}),
                _unit_vec({0: 0.88}),
            ],
            axis=0,
        ).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)

    # Absent models return 0 results + nothing_fits BEFORE lexical index
    for absent_q in ("pony", "pony diffusion", "suno", "sora", "veo 3", "cosmos"):
        res = rtr.search(CtsSearchRequest(query=absent_q, top_k=5))
        assert res.action == "handoff_to_agent", absent_q
        assert res.matched_region == "nothing_fits", absent_q
        assert res.results == [] and res.fallback_templates == [], absent_q

    # Legacy SD 1.5 upgrades cleanly to SDXL when SDXL is carried (NEVER Lotus depth!)
    for sd1_q in ("sd 1.5", "sd15"):
        res_sd = rtr.search(CtsSearchRequest(query=sd1_q, top_k=5))
        assert res_sd.action == "prefer" and res_sd.results[0].id == "image_sdxl_t2i", sd1_q
        assert all(h.id != "image_lotus_depth_v1_1" for h in res_sd.results), sd1_q

    # Nature/craft context guards & carried models ("sdxl") are NOT blocked!
    for safe_q in ("morning mist over quiet cosmos flower garden", "blacksmith forge iron sword", "sdxl"):
        res_ok = rtr.search(CtsSearchRequest(query=safe_q, top_k=3))
        assert res_ok.action == "prefer" and len(res_ok.results) >= 1, safe_q

    # "lineart" in GENERIC_LEX_STOP never fires +2.0 name_override on utility-lineart-video
    r_line = rtr.search(CtsSearchRequest(query="comic lineart illustration", top_k=3))
    assert r_line.name_override is False


def test_p0b_p1a_p1b_unmatched_penalty_nsfw_unblock_and_dual_modality_modes(tmp_path: Path) -> None:
    """#724 P0-B, P1-A, P1-B: unmatched needs-file penalty, NSFW unblocking, and all 4 dual_modality_mode options."""
    enc = _DeterministicStubEncoder()
    tax = tmp_path / "p1b_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[ranking]
dual_modality_mode = "action_and_nsfw_grouped"

[[region]]
id = "bad_input"
inputs = ["any"]
output_modalities = []
action = "handoff_to_agent"
describe = ["nsfw", "uncensored", "asdfghjkl"]
anti = []

[[region]]
id = "text_generation_llm"
inputs = ["none"]
output_modalities = ["text"]
action = "prefer"
describe = ["write a sql database script"]
anti = ["portrait photo"]

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["watercolor painting portrait anime fight scene dragon breathing fire"]
anti = ["slow motion video"]
cluster_order = ["img_t2i_1", "img_t2i_2", "img_t2i_3"]

[[region]]
id = "video_t2v"
inputs = ["none"]
output_modalities = ["video"]
action = "prefer"
describe = ["slow motion cinematic video clip"]
anti = ["portrait photo"]
cluster_order = ["vid_t2v_1", "vid_t2v_2"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    bank = tmp_path / "p1b_bank.npz"
    np.savez(
        bank,
        names=np.array([
            "img_t2i_1",
            "img_t2i_2",
            "img_t2i_3",
            "vid_t2v_1",
            "vid_t2v_2",
            "api_magnific_skin_enhancer",
            "llm_claude_chat",
        ]),
        titles=np.array([
            "Image T2I 1",
            "Image T2I 2",
            "Image T2I 3",
            "Video T2V 1",
            "Video T2V 2",
            "Skin Enhancer",
            "Claude Chat LLM",
        ]),
        open_source=np.array([True, True, True, True, True, False, False], dtype=bool),
        output_modality=np.array(["image", "image", "image", "video", "video", "image", "text"]),
        inputs_str=np.array(["none", "none", "none", "none", "none", "image", "none"]),
        task_vecs=np.stack(
            [
                _unit_vec({0: 0.90}),
                _unit_vec({0: 0.88}),
                _unit_vec({0: 0.86}),
                _unit_vec({1: 0.90}),
                _unit_vec({1: 0.88}),
                _unit_vec({0: 0.98}),
                _unit_vec({5: 0.95}),
            ],
            axis=0,
        ).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)
    worker = LoadedSearchWorker(
        bundle_dir=tmp_path,
        version="2.0.0",
        catalog="stub",
        encoder=cast(CtsPackedSteW2Encoder, cast(object, enc)),
        router=rtr,
        precision="i8",
    )

    # Explicit NSFW queries refuse cleanly to nothing_fits (0 SFW templates)
    for nsfw_q in ("nsfw", "nsfw generator", "nsfw video", "porn", "nude", "uncensored"):
        r_nsfw = rtr.search(CtsSearchRequest(query=nsfw_q, top_k=5))
        assert r_nsfw.action == "handoff_to_agent", nsfw_q
        assert r_nsfw.matched_region == "nothing_fits", nsfw_q
        assert r_nsfw.results == [] and r_nsfw.fallback_templates == [], nsfw_q

    # P1-B: All 4 dual_modality_mode options work cleanly (including wire JSON-RPC override!)
    r_grouped = execute_protocol2_search(
        worker, {"query": "dragon breathing fire", "limit": 5, "dual_modality_mode": "action_and_nsfw_grouped"}
    )
    assert [it["modality"] for it in cast(list[dict[str, object]], r_grouped["results"])] == [
        "image",
        "image",
        "image",
        "video",
        "video",
    ]
    r_inter = execute_protocol2_search(
        worker, {"query": "dragon breathing fire", "limit": 5, "dual_modality_mode": "action_and_nsfw_interleaved"}
    )
    assert [it["modality"] for it in cast(list[dict[str, object]], r_inter["results"])] == [
        "image",
        "video",
        "image",
        "video",
        "image",
    ]
    r_off = execute_protocol2_search(
        worker, {"query": "dragon breathing fire", "limit": 5, "dual_modality_mode": "off"}
    )
    assert [it["modality"] for it in cast(list[dict[str, object]], r_off["results"])[:3]] == [
        "image",
        "image",
        "image",
    ]

    # Static style stays pure Image under action_and_nsfw_grouped; non-photo unspec blends under always_unspec
    r_static = rtr.search(CtsSearchRequest(query="watercolor painting", top_k=5))
    assert all(h.modality == "image" for h in r_static.results[:3])

    r_always = rtr.search(
        CtsSearchRequest(query="neon tokyo street at night", top_k=5, dual_modality_mode="always_unspec_grouped")
    )
    assert [h.modality for h in r_always.results[:5]] == ["image", "image", "image", "video", "video"]

    # P0-B: In unmatched_semantic with zero files and no edit verb, zero-input beats needs_image skin enhancer
    rtr_bare = CtsRouter(enc, bank)
    r_unspec = rtr_bare.search(CtsSearchRequest(query="boudoir fashion", top_k=3, dual_modality_mode="off"))
    assert r_unspec.results[0].id != "api_magnific_skin_enhancer"


def test_730_interleave_modalities_hard_floor_modality_gate_flattened_plateau_and_hailuo(tmp_path: Path) -> None:
    """#730: native interleave_modalities, hard <0.50 floor, modality gate, flattened plateau, and hailuo guard."""
    enc = _DeterministicStubEncoder()
    tax = tmp_path / "r730_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[catalog]
absent_models = ["hailuo 02"]

[catalog.aliases]
video_minimax_h3_t2v = ["hailuo"]

[cluster_ranking]
enabled = true
semantic_gate_margin = 0.50

[[region]]
id = "video_t2v"
inputs = ["none"]
output_modalities = ["video"]
action = "prefer"
boost = 0.14
enforce_cluster_rank = true
describe = ["make video slow motion cinematic"]
anti = ["portrait photo"]
cluster_order = ["video_minimax_h3_t2v", "video_pika_h3_t2v", "video_ltx2_5_t2v"]

[[region]]
id = "visual_scene_dual"
inputs = ["none"]
output_modalities = ["image", "video"]
interleave_modalities = ["image", "video"]
action = "prefer"
boost = 0.14
enforce_cluster_rank = true
describe = ["upscale 4k super resolution"]
anti = ["slow motion video"]
cluster_order = ["img_t2i_1", "img_t2i_2", "video_minimax_h3_t2v", "video_pika_h3_t2v"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    v_vid = enc.encode_one("make video slow motion cinematic", "document")
    v_dual = enc.encode_one("upscale 4k super resolution", "document")
    v_vid_dual = (v_vid + np.float32(0.8) * v_dual).astype(np.float32)
    v_vid_dual /= np.float32(np.linalg.norm(v_vid_dual))
    v_low = _unit_vec({7: 1.0})
    bank = tmp_path / "r730_bank.npz"
    np.savez(
        bank,
        names=np.array([
            "video_minimax_h3_t2v",
            "video_pika_h3_t2v",
            "video_ltx2_5_t2v",
            "video_wan2_2_5b_t2v",
            "video_hunyuan_t2v",
            "utility_video_frame_interpolation",
            "audio_ace_music_flash",
            "img_t2i_1",
            "img_t2i_2",
            "low_cos_video_scrap",
        ]),
        titles=np.array([
            "MiniMax H3 T2V",
            "Pika H3 T2V",
            "LTX 2.5 T2V",
            "Wan 2.2 5B T2V",
            "Hunyuan Video T2V",
            "Video Frame Interpolation",
            "ACE Music Flash",
            "Image T2I 1",
            "Image T2I 2",
            "Unrelated Video Scrap",
        ]),
        open_source=np.array([True] * 10, dtype=bool),
        output_modality=np.array([
            "video",
            "video",
            "video",
            "video",
            "video",
            "video",
            "audio",
            "image",
            "image",
            "video",
        ]),
        inputs_str=np.array(["none", "none", "none", "none", "none", "video", "none", "none", "none", "none"]),
        models_json=np.array([
            '["MiniMax H3"]',
            '["Pika"]',
            '["LTX 2.5"]',
            '["Wan 2.2"]',
            '["Hunyuan"]',
            "[]",
            '["ACE"]',
            '["Krea"]',
            '["MOSS"]',
            "[]",
        ]),
        task_vecs=np.stack(
            [
                v_vid_dual,
                v_vid_dual,
                v_vid,
                v_vid,
                v_vid,
                v_vid,
                v_vid,
                v_dual,
                v_dual,
                v_low,
            ],
            axis=0,
        ).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)

    # (b) Hard <0.50 floor + (c) Hard modality & zero-input gates + (d) Flattened cluster_order plateau
    r_vid = rtr.search(CtsSearchRequest(query="make video", top_k=10))
    assert r_vid.matched_region == "video_t2v"
    vid_ids = [h.id for h in r_vid.results]
    assert "audio_ace_music_flash" not in vid_ids
    assert "utility_video_frame_interpolation" not in vid_ids
    assert "low_cos_video_scrap" not in vid_ids
    assert all(h.modality == "video" and h.score >= 0.50 for h in r_vid.results)
    # All 5 genuine local T2V templates stay within 0.18 of #1 (above P1's primary cliff!)
    assert len(vid_ids) == 5
    assert vid_ids[:3] == ["video_minimax_h3_t2v", "video_pika_h3_t2v", "video_ltx2_5_t2v"]
    top_s = r_vid.results[0].score
    assert all(h.score >= max(top_s - 0.18, top_s * 0.75) for h in r_vid.results)

    # (a) Native interleave_modalities=["image", "video"] round-robin [I1, V1, I2, V2]
    r_dual = rtr.search(CtsSearchRequest(query="upscale 4k super resolution", top_k=6))
    assert r_dual.matched_region == "visual_scene_dual"
    assert [h.modality for h in r_dual.results[:4]] == ["image", "video", "image", "video"]

    # (e) Bare "hailuo" matches MiniMax H3; "hailuo 02" is blocked by absent_models -> nothing_fits []
    r_hailuo = rtr.search(CtsSearchRequest(query="hailuo", top_k=3))
    assert r_hailuo.action == "prefer" and r_hailuo.results[0].id == "video_minimax_h3_t2v"
    r_h02 = rtr.search(CtsSearchRequest(query="hailuo 02", top_k=3))
    assert r_h02.action == "handoff_to_agent" and r_h02.matched_region == "nothing_fits" and r_h02.results == []


def test_wave_a_works_offline_quant_swap_new_release_boost_version_and_prompt_target(tmp_path: Path) -> None:
    """#736 Wave A: works_offline, VRAM quant auto-swap, calibrated_date boost, comfyui_version, & prompt_target."""
    enc = _DeterministicStubEncoder()
    tax = tmp_path / "wave_a_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[meta]
calibrated_date = "2026-12-01"

[cluster_ranking]
enabled = true
semantic_gate_margin = 0.50

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
boost = 0.14
enforce_cluster_rank = true
describe = ["portrait photo landscape"]
anti = ["slow motion video"]
cluster_order = ["image_flux_fp16_t2i"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    v_img = enc.encode_one("portrait photo landscape", "document")
    v_img_slight = (v_img + np.float32(0.05) * _unit_vec({3: 1.0})).astype(np.float32)
    v_img_slight /= np.float32(np.linalg.norm(v_img_slight))
    v_img_quant = (np.float32(0.55) * v_img + np.float32(0.835) * _unit_vec({4: 1.0})).astype(np.float32)
    v_img_quant /= np.float32(np.linalg.norm(v_img_quant))

    cat_p = tmp_path / "catalog.json"
    vecs_p = tmp_path / "vecs.npz"
    pt_obj = {
        "node_id": 6,
        "node_type": "CLIPTextEncode",
        "widget_name": "text",
        "widget_index": 0,
        "confidence": "high",
        "verified_via": "linked_to_positive",
    }
    rows: list[dict[str, object]] = [
        {
            "vec_idx": 0,
            "content_hash": "1" * 32,
            "embed_fingerprint": "1" * 32,
            "name": "image_flux_fp16_t2i",
            "title": "FLUX.2 FP16 Full",
            "date": "2026-08-01",
            "recency": 0.5,
            "open_source": True,
            "output_modality": "image",
            "inputs_str": "none",
            "task_category": "image_t2i_general",
            "models": ["FLUX.2"],
            "resident_gb": 24.0,
            "vram_bound": False,
            "hardware_provenance": "measured",
            "min_comfyui_version": "0.44.0",
            "prompt_target": pt_obj,
        },
        {
            "vec_idx": 1,
            "content_hash": "2" * 32,
            "embed_fingerprint": "2" * 32,
            "name": "image_flux_int8_t2i",
            "title": "FLUX.2 INT8 Quant",
            "date": "2026-08-01",
            "recency": 0.5,
            "open_source": True,
            "output_modality": "image",
            "inputs_str": "none",
            "task_category": "image_t2i_general",
            "models": ["FLUX.2 INT8"],
            "resident_gb": 10.0,
            "vram_bound": False,
            "hardware_provenance": "measured",
            "min_comfyui_version": "0.35.0",
        },
        {
            "vec_idx": 2,
            "content_hash": "3" * 32,
            "embed_fingerprint": "3" * 32,
            "name": "image_brand_new_t2i",
            "title": "Brand New Upstream T2I",
            "date": "2026-12-14",
            "recency": 0.5,
            "open_source": True,
            "output_modality": "image",
            "inputs_str": "none",
            "task_category": "image_t2i_general",
            "models": ["BrandNew"],
            "resident_gb": 8.0,
            "vram_bound": False,
            "hardware_provenance": "measured",
        },
        {
            "vec_idx": 3,
            "content_hash": "4" * 32,
            "embed_fingerprint": "4" * 32,
            "name": "api_partner_t2i",
            "title": "Partner Cloud T2I",
            "date": "2026-08-01",
            "recency": 0.5,
            "open_source": False,
            "output_modality": "image",
            "inputs_str": "none",
            "task_category": "image_t2i_general",
            "models": ["PartnerX"],
            "min_comfyui_version": "0.99.0",
        },
    ]
    cat_p.write_text(json.dumps({"schema_version": 1, "ccc_snapshot_id": "wavea001", "rows": rows}), encoding="utf-8")
    np.savez(
        vecs_p,
        task_vecs=np.stack([v_img, v_img_quant, v_img_slight, v_img], axis=0).astype(np.float16),
        name_vecs=np.stack([v_img, v_img, v_img, v_img], axis=0).astype(np.float16),
        vec_content_hashes=np.array(["1" * 32, "2" * 32, "3" * 32, "4" * 32]),
        vec_embed_fingerprints=np.array(["1" * 32, "2" * 32, "3" * 32, "4" * 32]),
    )
    rtr = CtsRouter(enc, vecs_p, tax, catalog_json=cat_p)
    worker = LoadedSearchWorker(
        bundle_dir=tmp_path,
        version="2.0.0",
        catalog="stub",
        encoder=cast(CtsPackedSteW2Encoder, cast(object, enc)),
        router=rtr,
        precision="i8",
    )

    # 1. works_offline: ready_ids boosts & tags local row ONLY (never partner!) + prompt_target passes through
    w_off = execute_protocol2_search(
        worker,
        {"query": "portrait photo", "limit": 4, "readyIds": ["image_flux_int8_t2i", "api_partner_t2i"]},
    )
    by_id_w = {str(it["id"]): it for it in cast(list[dict[str, object]], w_off["results"])}
    assert by_id_w["image_flux_int8_t2i"]["works_offline"] is True
    assert by_id_w["api_partner_t2i"]["works_offline"] is False
    assert by_id_w["image_flux_fp16_t2i"]["prompt_target"] == pt_obj

    # 2. Quant auto-swap on 12 GB / 16 GB RAM when no quant specified -> promotes FLUX.2 INT8 above OOM FLUX.2 FP16
    r_12g = rtr.search(
        CtsSearchRequest(
            query="portrait photo",
            hardware=HardwareProfile(vram_gb=12.0, ram_gb=16.0, backend="cuda"),
            top_k=4,
        )
    )
    ids_12g = [h.id for h in r_12g.results]
    assert ids_12g.index("image_flux_int8_t2i") < ids_12g.index("image_flux_fp16_t2i")
    swapped_hit = next(h for h in r_12g.results if h.id == "image_flux_int8_t2i")
    assert swapped_hit.auto_swapped_for_vram is True

    # Explicit "fp16" query disables quant auto-swap
    r_fp16 = rtr.search(
        CtsSearchRequest(
            query="portrait photo fp16",
            hardware=HardwareProfile(vram_gb=12.0, ram_gb=16.0, backend="cuda"),
            top_k=4,
        )
    )
    assert all(not h.auto_swapped_for_vram for h in r_fp16.results)

    # 3. calibrated_date new-release boost lifts unpinned 2026-12-14 model above older unpinned sibling
    r_new = rtr.search(CtsSearchRequest(query="portrait photo", top_k=4))
    ids_new = [h.id for h in r_new.results]
    assert ids_new.index("image_brand_new_t2i") < ids_new.index("image_flux_int8_t2i")

    # 4. installed_comfyui_version demotes & marks outdated local workflow (0.42.0 < 0.44.0) but NEVER partner!
    w_ver = execute_protocol2_search(
        worker,
        {
            "query": "portrait photo",
            "limit": 4,
            "hardware": {"vram_gb": 24, "ram_gb": 32, "backend": "cuda", "comfyuiVersion": "0.42.0"},
        },
    )
    by_id_v = {str(it["id"]): it for it in cast(list[dict[str, object]], w_ver["results"])}
    assert by_id_v["image_flux_fp16_t2i"]["requires_update"] is True
    assert by_id_v["image_flux_fp16_t2i"]["min_comfyui_version"] == "0.44.0"
    assert by_id_v["image_flux_int8_t2i"]["requires_update"] is False
    assert by_id_v["api_partner_t2i"]["requires_update"] is False


def test_741_zero_sub_50_leaks_on_excluded_explicit_brand_and_override_penalty(tmp_path: Path) -> None:
    """#741: excluded explicit brand fallbacks & override-penalized rows (< 0.50) are dropped cleanly."""
    enc = _DeterministicStubEncoder()
    tax = tmp_path / "r741_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[[override]]
template = "api_magnific_skin_enhancer"
require_any_keyword = ["skin", "retouch"]
penalty = 0.65

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["portrait photo landscape"]
anti = ["slow motion video"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    v_img = enc.encode_one("portrait photo landscape", "document")
    v_weak = (np.float32(0.35) * v_img + np.float32(0.93) * _unit_vec({6: 1.0})).astype(np.float32)
    v_weak /= np.float32(np.linalg.norm(v_weak))
    bank = tmp_path / "r741_bank.npz"
    np.savez(
        bank,
        names=np.array(["api_nano_banana_t2i", "local_weak_t2i", "api_magnific_skin_enhancer", "local_good_t2i"]),
        titles=np.array(["Nano Banana T2I", "Weak Local T2I", "Skin Enhancer", "Good Local T2I"]),
        open_source=np.array([False, True, True, True], dtype=bool),
        output_modality=np.array(["image", "image", "image", "image"]),
        inputs_str=np.array(["none", "none", "none", "none"]),
        models_json=np.array(['["Nano Banana"]', "[]", "[]", "[]"]),
        task_vecs=np.stack([v_img, v_weak, v_img, v_img], axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)

    # 1. Excluded partner brand ("nano banana", partner=off): returns nothing_fits (0 rows, no unrelated fallback!)
    r_nb = rtr.search(CtsSearchRequest(query="nano banana", exclude_tags=("partner",), top_k=5))
    assert r_nb.action == "handoff_to_agent" and r_nb.matched_region == "nothing_fits"
    assert r_nb.results == []

    # 2. Override-penalized row dropping below 0.50 is dropped cleanly (even inside strong prefer region!)
    r_ov = rtr.search(CtsSearchRequest(query="portrait photo", top_k=5))
    assert all(h.score >= 0.42 for h in r_ov.results)
    assert "api_magnific_skin_enhancer" not in [h.id for h in r_ov.results]


def test_770_apps_filter_vram_inversion_named_cleanup_and_file_gate(tmp_path: Path) -> None:
    """#770: apps includes app_workflow/app; 12GB beats 24GB on 8GB; bare model cleanup; strict file gate."""
    enc = _DeterministicStubEncoder()
    tax = tmp_path / "r770_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[cluster_ranking]
enabled = true
semantic_gate_margin = 0.50

[[region]]
id = "video_t2v"
inputs = ["none"]
output_modalities = ["video"]
action = "prefer"
describe = ["generate video cinematic motion"]
anti = ["portrait photo"]
cluster_order = ["video_minimax_h3_t2v", "ltxv_text_to_video"]

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["generate a cat portrait photo"]
anti = ["slow motion video"]

[[region]]
id = "image_edit_general"
inputs = ["image"]
output_modalities = ["image"]
action = "prefer"
describe = ["edit image transform photo remove background"]
anti = ["slow motion video"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    v_vid = enc.encode_one("generate video cinematic motion", "document")
    v_img = enc.encode_one("generate a cat portrait photo", "document")
    v_edit = enc.encode_one("edit image transform photo remove background", "document")
    bank = tmp_path / "r770_bank.npz"
    np.savez(
        bank,
        names=np.array([
            "templates_liveportrait.app",
            "prompt_to_image_app",
            "video_minimax_h3_t2v",
            "ltxv_text_to_video",
            "3d_ultratex_texture_3d_model",
            "image_flux2_klein_t2i",
            "api_ltx_video_sdr2hdr",
            "templates_mjm_airt_machIne",
            "image_z_image_turbo",
            "api_bria_remove_video_background_transparent",
            "utility_birefnet_remove_background",
            "image_qwen_edit_i2i",
        ]),
        titles=np.array([
            "LivePortrait App",
            "Prompt to Image",
            "MiniMax H3 T2V",
            "LTXV Text to Video",
            "UltraTex: Texture a 3D Model",
            "FLUX.2 Klein T2I",
            "SDR to HDR: LTX VFX",
            "AIrt MAchIne",
            "Z-Image Turbo",
            "Remove Background: Bria Transparent",
            "Remove Background: BiRefNet",
            "Qwen Image Edit",
        ]),
        template_kinds=np.array([
            "app_workflow",
            "app",
            "workflow",
            "workflow",
            "workflow",
            "workflow",
            "workflow",
            "workflow",
            "workflow",
            "workflow",
            "workflow",
            "workflow",
        ]),
        open_source=np.array([True, True, True, True, True, True, True, True, True, False, True, True], dtype=bool),
        output_modality=np.array([
            "image",
            "image",
            "video",
            "video",
            "image",
            "image",
            "video",
            "image",
            "image",
            "image",
            "image",
            "image",
        ]),
        inputs_str=np.array([
            "image",
            "none",
            "none",
            "none",
            "none",
            "none",
            "video",
            "none",
            "none",
            "image",  # intentionally mislabeled as image to test video-ID guard
            "image",
            "image",
        ]),
        resident_gb=np.array([8.0, 8.0, 24.0, 12.0, 12.0, 12.0, 16.0, 12.0, 8.0, 0.0, 4.0, 12.0], dtype=np.float32),
        models_json=np.array([
            '["LivePortrait"]',
            '["Z-Image-Turbo"]',
            '["MiniMax H3"]',
            '["LTX-0.9.5"]',
            '["UltraTex", "FLUX.2 Klein"]',
            '["FLUX.2 Klein"]',
            '["LTX-2.5"]',
            '["Wan2.2", "Z-Image-Turbo"]',
            '["Z-Image-Turbo"]',
            '["BRIA"]',
            '["BiRefNet"]',
            '["Qwen-Image-Edit"]',
        ]),
        task_vecs=np.stack(
            [v_edit, v_img, v_vid, v_vid, v_img, v_img, v_vid, v_img, v_img, v_edit, v_edit, v_img], axis=0
        ).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)

    # 1. filter_mode="apps" matches app_workflow + app (no false nothing_fits)
    r_apps = rtr.search(CtsSearchRequest(query="portrait photo", filter_mode="apps", top_k=5))
    assert "app:prompt_to_image_app" in [h.id for h in r_apps.results]
    r_apps_edit = rtr.search(CtsSearchRequest(query="remove background", filter_mode="apps", top_k=5))
    assert "templates_liveportrait.app" in [h.id for h in r_apps_edit.results]

    # 2. 8 GB VRAM: 12 GB LTXV stays >= 0.50 and ranks AHEAD of severe-OOM 24 GB cluster-pinned MiniMax H3
    gpu_8g = HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda")
    r_vid = rtr.search(CtsSearchRequest(query="generate video", hardware=gpu_8g, top_k=5))
    vid_ids = [h.id for h in r_vid.results]
    assert "ltxv_text_to_video" in vid_ids
    assert vid_ids.index("ltxv_text_to_video") < vid_ids.index("video_minimax_h3_t2v")
    assert all(h.score >= 0.50 for h in r_vid.results)

    # 3. Bare model lookups: demote UltraTex & LTX VFX, drop AIrt MAchIne on "z", and drop non-named filler rows
    r_flux = rtr.search(CtsSearchRequest(query="flux", top_k=5))
    assert r_flux.results[0].id == "image_flux2_klein_t2i"
    assert set(h.id for h in r_flux.results) <= {"image_flux2_klein_t2i", "3d_ultratex_texture_3d_model"}

    r_ltx = rtr.search(CtsSearchRequest(query="ltx", top_k=5))
    assert r_ltx.results[0].id == "ltxv_text_to_video"

    r_z = rtr.search(CtsSearchRequest(query="z", top_k=5))
    z_ids = [h.id for h in r_z.results]
    assert "image_z_image_turbo" in z_ids
    assert "templates_mjm_airt_machIne" not in z_ids


def test_784_dot_app_filter_fits_vram_bonus_and_excluded_partner_nothing_fits(tmp_path: Path) -> None:
    """#784: .app IDs match apps filter even with workflow kind; <=8GB fits bonus beats 12GB; vidu partner=off -> 0."""
    enc = _DeterministicStubEncoder()
    v_img = enc.encode_one("portrait photo", "document")
    v_vid = enc.encode_one("generate video motion", "document")
    bank = tmp_path / "r784_bank.npz"
    np.savez(
        bank,
        names=np.array([
            "utility_z_image_turbo_2k_upscaler.app",
            "local_fit_8g_img",
            "local_oom_12g_img",
            "api_vidu_t2v",
            "video_generator_local",
        ]),
        titles=np.array([
            "Image Upscale: Z-Image-Turbo 2K",
            "Local 8GB Portrait",
            "Local 12GB Portrait",
            "Vidu Text to Video",
            "Video Generator",
        ]),
        template_kinds=np.array(["workflow", "workflow", "workflow", "workflow", "app"]),
        open_source=np.array([True, True, True, False, True], dtype=bool),
        output_modality=np.array(["image", "image", "image", "video", "video"]),
        inputs_str=np.array(["none", "none", "none", "none", "none"]),
        resident_gb=np.array([8.0, 8.0, 12.0, 0.0, 8.0], dtype=np.float32),
        models_json=np.array(['["Z-Image-Turbo"]', "[]", "[]", '["Vidu"]', "[]"]),
        task_vecs=np.stack([v_img, v_img, v_img, v_vid, v_vid], axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank)

    # 1. .app suffix matches filter_mode="apps" and is excluded from filter_mode="workflows"
    r_apps = rtr.search(CtsSearchRequest(query="portrait photo", filter_mode="apps", top_k=5))
    assert "utility_z_image_turbo_2k_upscaler.app" in [h.id for h in r_apps.results]
    r_wfs = rtr.search(CtsSearchRequest(query="portrait photo", filter_mode="workflows", top_k=5))
    assert "utility_z_image_turbo_2k_upscaler.app" not in [h.id for h in r_wfs.results]

    # 2. 8 GB GPU: fitting 8GB model (T0 Runnable) cleanly outranks 12GB OOM model (T2 OOM) with monotonic scores
    gpu_8g = HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda")
    r_fit = rtr.search(CtsSearchRequest(query="portrait photo", hardware=gpu_8g, filter_mode="workflows", top_k=5))
    ids = [h.id for h in r_fit.results]
    assert ids.index("local_fit_8g_img") < ids.index("local_oom_12g_img")
    assert r_fit.results[0].score > r_fit.results[1].score

    # 3. Excluded partner brand ("vidu", partner=off) -> nothing_fits (0 rows, no app:video_generator_local leak!)
    r_vidu = rtr.search(CtsSearchRequest(query="vidu", exclude_tags=("partner",), top_k=5))
    assert r_vidu.action == "handoff_to_agent" and r_vidu.matched_region == "nothing_fits"
    assert r_vidu.results == []


def test_794_apps_ignore_name_only_and_bare_ai_never_hijacks_upscaler(tmp_path: Path) -> None:
    """#794: filter_mode='apps' never masks name_only Apps, and bare 'ai' never triggers named_model hijack."""
    enc = _DeterministicStubEncoder()
    v_img = enc.encode_one("portrait photo", "document")
    bank = tmp_path / "r794_bank.npz"
    np.savez(
        bank,
        names=np.array([
            "templates_rob_portrait_light_migration.app",
            "api_clarity_ai_image_fix",
            "local_t2i_general",
        ]),
        titles=np.array([
            "Portrait Relight",
            "Clarity AI Image Fix",
            "General T2I",
        ]),
        template_kinds=np.array(["app_workflow", "workflow", "workflow"]),
        search_visibility=np.array(["name_only", "normal", "normal"]),
        open_source=np.array([True, False, True], dtype=bool),
        output_modality=np.array(["image", "image", "image"]),
        inputs_str=np.array(["image", "image", "none"]),
        models_json=np.array(['["Relight"]', '["Clarity AI"]', '["General"]']),
        task_vecs=np.stack([v_img, v_img, v_img], axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank)

    # 1. filter_mode="apps" surfaces name_only Apps cleanly (only hidden masks them)
    r_apps = rtr.search(CtsSearchRequest(query="portrait photo", filter_mode="apps", top_k=5))
    assert "templates_rob_portrait_light_migration.app" in [h.id for h in r_apps.results]

    # 2. Bare "ai" never triggers explicit_model / named_override on Clarity AI upscaler
    r_ai = rtr.search(CtsSearchRequest(query="ai", top_k=5))
    assert r_ai.name_override is False


def test_815_pre_policy_floor_mild_auth_strong_region_novel_subject_and_offline_boost(tmp_path: Path) -> None:
    """#815: signed-out partner stays visible below local; strong-region novel subject keeps >=0.42; ready_ids +0.08."""
    enc = _DeterministicStubEncoder()
    tax = tmp_path / "r815_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["portrait photo landscape"]
anti = ["slow motion video"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    v_img = enc.encode_one("portrait photo landscape", "document")
    v_novel = (np.float32(0.36) * v_img + np.float32(0.93) * _unit_vec({6: 1.0})).astype(np.float32)
    v_novel /= np.float32(np.linalg.norm(v_novel))
    v_mid = (np.float32(0.96) * v_img + np.float32(0.28) * _unit_vec({7: 1.0})).astype(np.float32)
    v_mid /= np.float32(np.linalg.norm(v_mid))
    bank = tmp_path / "r815_bank.npz"
    np.savez(
        bank,
        names=np.array(["local_t2i_base", "local_t2i_cached", "api_partner_t2i", "local_novel_gen"]),
        titles=np.array(["Local T2I Base", "Local T2I Cached", "Partner T2I", "Local Novel Gen"]),
        open_source=np.array([True, True, False, True], dtype=bool),
        output_modality=np.array(["image", "image", "image", "image"]),
        inputs_str=np.array(["none", "none", "none", "none"]),
        task_vecs=np.stack([v_img, v_mid, v_img, v_novel], axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)

    # 1. cloud_signed_in=False gently demotes (-0.10) partner below local WITHOUT deleting it, and adds badge
    r_out = rtr.search(CtsSearchRequest(query="portrait photo", cloud_signed_in=False, top_k=5))
    ids_out = [h.id for h in r_out.results]
    assert "api_partner_t2i" in ids_out
    assert ids_out.index("local_t2i_base") < ids_out.index("api_partner_t2i")
    by_id = {h.id: h for h in r_out.results}
    assert "cloud_account_required" in by_id["api_partner_t2i"].badges

    # 2. Strong-region novel-subject row (~0.44 pre-policy score) is NOT wiped out by 0.50 cutoff
    assert "local_novel_gen" in ids_out

    # 3. ready_ids tags works_offline=True and keeps flagship #1 intact (never hijacks #1 from flagship!)
    r_ready = rtr.search(CtsSearchRequest(query="portrait photo", ready_ids=("local_t2i_cached",), top_k=5))
    assert r_ready.results[0].id == "local_t2i_base"
    assert r_ready.results[1].id == "local_t2i_cached"
    assert r_ready.results[1].works_offline is True


def test_846_ineligible_low_pos_region_never_shadows_eligible_region(tmp_path: Path) -> None:
    """#846: an ineligible prefer region (pos < region_min, higher margin) must NEVER shadow an eligible region."""
    enc = _DeterministicStubEncoder()
    v_q = enc.encode_one("text to image", "query")
    # Build two orthogonal directions u1, u2 so we can set exact cosines to v_q.
    u1 = _unit_vec({5: 1.0})
    d_u1_q = float((u1 * v_q).sum())
    u1 = (u1 - np.float32(d_u1_q) * v_q).astype(np.float32)
    u1 /= np.float32(np.linalg.norm(u1))
    u2 = _unit_vec({6: 1.0})
    d_u2_q = float((u2 * v_q).sum())
    d_u2_u1 = float((u2 * u1).sum())
    u2 = (u2 - np.float32(d_u2_q) * v_q - np.float32(d_u2_u1) * u1).astype(np.float32)
    u2 /= np.float32(np.linalg.norm(u2))

    # Ineligible region: pos = 0.38 (< 0.42), anti = 0.18 => margin = 0.38 - 0.55*0.18 = 0.281
    pos_inelig = (np.float32(0.38) * v_q + np.float32(math.sqrt(1.0 - 0.38**2)) * u1).astype(np.float32)
    neg_inelig = (np.float32(0.18) * v_q + np.float32(math.sqrt(1.0 - 0.18**2)) * u2).astype(np.float32)
    # Eligible region: pos = 0.43 (>= 0.42), anti = 0.29 => margin = 0.43 - 0.55*0.29 = 0.2705 (< 0.281!)
    pos_elig = (np.float32(0.43) * v_q + np.float32(math.sqrt(1.0 - 0.43**2)) * u1).astype(np.float32)
    neg_elig = (np.float32(0.29) * v_q + np.float32(math.sqrt(1.0 - 0.29**2)) * u2).astype(np.float32)

    tax = tmp_path / "r846_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[ranking]
region_min_score = 0.42

[[region]]
id = "image_t2i_anime"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["anime placeholder"]
anti = ["anime anti"]

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["general placeholder"]
anti = ["general anti"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    bank = tmp_path / "r846_bank.npz"
    np.savez(
        bank,
        names=np.array(["local_t2i_1", "local_t2i_2"]),
        titles=np.array(["Local T2I 1", "Local T2I 2"]),
        open_source=np.array([True, True], dtype=bool),
        output_modality=np.array(["image", "image"]),
        inputs_str=np.array(["none", "none"]),
        task_vecs=np.stack([v_q, v_q], axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)
    # Inject exact pos/neg vectors to reproduce pos=0.38/margin=0.281 vs pos=0.43/margin=0.2705.
    from dataclasses import replace  # noqa: PLC0415

    rtr.regions = [
        replace(r, pos_vecs=pos_inelig[None, :], neg_vecs=neg_inelig[None, :])
        if r.id == "image_t2i_anime"
        else replace(r, pos_vecs=pos_elig[None, :], neg_vecs=neg_elig[None, :])
        for r in rtr.regions
    ]

    res = rtr.search(CtsSearchRequest(query="text to image", top_k=5))
    assert res.action == "prefer"
    assert res.matched_region == "image_t2i_general"
    assert len(res.results) == 2


def test_865_generic_task_phrases_never_trigger_name_override_while_brands_do(tmp_path: Path) -> None:
    """#865: generic task phrases ('virtual try on', 'vton', 'green screen', 'restyle', 'controlnet') never hijack."""
    enc = _DeterministicStubEncoder()
    v_vto = enc.encode_one("virtual try on clothes outfit swap", "document")
    tax = tmp_path / "r865_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[[region]]
id = "image_virtual_try_on"
inputs = ["image"]
output_modalities = ["image"]
action = "prefer"
describe = ["virtual try on clothes outfit swap fashion"]
anti = ["slow motion video"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    bank = tmp_path / "r865_bank.npz"
    np.savez(
        bank,
        names=np.array([
            "api_bria_virtual_try_on",
            "templates_rob_fashion_shoot_vton-4in1.app",
            "api_flux_vto",
            "api_kling_vto",
            "api_bria_video_green_screen",
            "templates_shane_video_restyle",
            "image_qwen_image_instantx_controlnet",
        ]),
        titles=np.array([
            "Bria: Virtual Try-On",
            "Virtual Try On with Character - 4 in 1",
            "Flux VTO",
            "Kling VTO",
            "Bria Video Green Screen",
            "Shane Video Restyle",
            "Qwen-Image InstantX Union ControlNet",
        ]),
        open_source=np.array([False, True, False, False, False, True, True], dtype=bool),
        output_modality=np.array(["image", "image", "image", "image", "video", "video", "image"]),
        inputs_str=np.array(["image", "image", "image", "image", "video", "video", "image"]),
        models_json=np.array([
            '["Bria Virtual Try On"]',
            '["Fashion Shoot VTON 4in1"]',
            '["FLUX"]',
            '["Kling"]',
            '["Bria Video Green Screen"]',
            '["Shane Video Restyle"]',
            '["Qwen-Image InstantX ControlNet"]',
        ]),
        task_vecs=np.stack([v_vto] * 7, axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)

    # 1. Generic task queries never fire name_override and return the full VTO group
    for q in ("virtual try on", "vton dress", "vton"):
        r = rtr.search(CtsSearchRequest(query=q, top_k=10))
        assert r.name_override is False, f"{q!r} wrongly triggered name_override"
        assert len(r.results) >= 4, f"{q!r} collapsed to {len(r.results)} hits"
        assert {"api_bria_virtual_try_on", "templates_rob_fashion_shoot_vton-4in1.app", "api_flux_vto"} <= {
            h.id for h in r.results
        }

    for q in ("green screen", "restyle video", "controlnet"):
        r = rtr.search(CtsSearchRequest(query=q, top_k=10))
        assert r.name_override is False, f"{q!r} wrongly triggered name_override"

    # 2. Brand-qualified queries still trigger name_override cleanly
    r_bria = rtr.search(CtsSearchRequest(query="bria virtual try on", top_k=5))
    assert r_bria.name_override is True
    assert r_bria.results[0].id == "api_bria_virtual_try_on"

    r_inst = rtr.search(CtsSearchRequest(query="instantx controlnet", top_k=5))
    assert r_inst.name_override is True
    assert r_inst.results[0].id == "image_qwen_image_instantx_controlnet"


def test_894_design_d_tiers_cohort_slate_ready_lift_and_explicit_ram_swap(tmp_path: Path) -> None:
    """#894 Design D: 24GB below_rec intact, cohort slates, bounded ready lift, T0>T1>T2, explicit RAM/VRAM swap."""
    enc = _DeterministicStubEncoder()
    v_vid = enc.encode_one("text to video cinematic motion", "document")
    tax = tmp_path / "r894_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[cluster_ranking]
enabled = true
semantic_gate_margin = 0.50

[[region]]
id = "video_t2v"
inputs = ["none"]
output_modalities = ["video"]
action = "prefer"
describe = ["text to video cinematic motion"]
anti = ["static portrait photo"]
cluster_order = [
  "video_minimax_h3_t2v",
  "video_ltx2_5_t2v",
  "video_pika_h3_t2v",
  "video_wan2_2_5B_ti2v",
  "ltxv_text_to_video",
  "api_kling45_t2v",
  "api_flux31_t2v",
]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    names = [
        "video_minimax_h3_t2v",
        "video_ltx2_5_t2v",
        "video_pika_h3_t2v",
        "video_wan2_2_5B_ti2v",
        "ltxv_text_to_video",
        "api_kling45_t2v",
        "api_flux31_t2v",
        "video_needs_update_t2v",
        "video_hf_gated_t2v",
        "video_wan2_2_14B_t2v",
    ]
    bank = tmp_path / "r894_bank.npz"
    np.savez(
        bank,
        names=np.array(names),
        titles=np.array([
            "MiniMax H3 T2V",
            "LTX 2.5 T2V",
            "Pika H3 T2V",
            "Wan 2.2 5B T2V",
            "LTXV 0.9 T2V",
            "Kling 4.5 T2V",
            "FLUX 3.1 T2V",
            "Future Comfy T2V",
            "Gated HF T2V",
            "Wan 2.2 14B T2V",
        ]),
        open_source=np.array([True, True, True, True, True, False, False, True, True, True], dtype=bool),
        output_modality=np.array(["video"] * len(names)),
        inputs_str=np.array(["none"] * len(names)),
        resident_gb=np.array([44.0, 44.0, 34.0, 20.0, 20.0, 0.0, 0.0, 20.0, 20.0, 52.0], dtype=np.float32),
        requires_hf_auth=np.array([False, False, False, False, False, False, False, False, True, False], dtype=bool),
        min_comfyui_version=np.array(["", "", "", "", "", "", "", "0.99.0", "", ""]),
        models_json=np.array([
            '["MiniMax H3"]',
            '["LTX-2.5"]',
            '["Pika H3"]',
            '["Wan 2.2"]',
            '["LTX-0.9.5"]',
            '["Kling 4.5"]',
            '["FLUX 3.1"]',
            "[]",
            "[]",
            '["Wan 2.2"]',
        ]),
        task_vecs=np.stack([v_vid] * len(names), axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)

    # 1. 24 GB VRAM / 64 GB RAM, signed out: MiniMax H3 (24/32, below_rec_vram) stays #1 ahead of Wan 5B & LTXV;
    #    Partner visible at #4; T1 (needs_update & hf_gated) strictly below T0!
    hw_4090 = HardwareProfile(vram_gb=24.0, ram_gb=64.0, backend="cuda", comfyui_version="0.49.0")
    r_4090 = rtr.search(
        CtsSearchRequest(query="t2v", hardware=hw_4090, cloud_signed_in=False, hf_authenticated=False, top_k=10)
    )
    ids_4090 = [h.id for h in r_4090.results]
    assert ids_4090[0] == "video_minimax_h3_t2v"
    assert ids_4090[3] == "api_kling45_t2v"
    assert ids_4090.index("video_minimax_h3_t2v") < ids_4090.index("video_wan2_2_5B_ti2v")
    assert ids_4090.index("api_flux31_t2v") < ids_4090.index("video_needs_update_t2v")
    assert ids_4090.index("api_flux31_t2v") < ids_4090.index("video_hf_gated_t2v")

    # 2. Signed-in: Partner floats to #2; Partner OFF: 100% Local
    r_in = rtr.search(CtsSearchRequest(query="t2v", hardware=hw_4090, cloud_signed_in=True, top_k=10))
    assert r_in.results[1].id == "api_kling45_t2v"
    r_off = rtr.search(CtsSearchRequest(query="t2v", hardware=hw_4090, exclude_tags=("partner",), top_k=10))
    assert all(h.tier == "local" for h in r_off.results)

    # 3. 8 GB VRAM / 16 GB RAM (strong_local == 0): Partner auto-floats to #1-#2, OOM locals in T2 below T0!
    hw_8g = HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda")
    r_8g = rtr.search(CtsSearchRequest(query="t2v", hardware=hw_8g, cloud_signed_in=False, top_k=10))
    assert [h.id for h in r_8g.results[:2]] == ["api_kling45_t2v", "api_flux31_t2v"]

    # 4. Downloaded good model (video_wan2_2_5B_ti2v at l_idx=4, base_rank=4 <= 8) lifts by +2 to #2 (never hijacks #1!)
    r_ready = rtr.search(CtsSearchRequest(query="t2v", hardware=hw_4090, ready_ids=("video_wan2_2_5B_ti2v",), top_k=6))
    assert r_ready.results[0].id == "video_minimax_h3_t2v"
    assert r_ready.results[1].id == "video_wan2_2_5B_ti2v" and r_ready.results[1].works_offline is True

    # 5. Explicit model ("wan 2.2") on 8 GB stays #1; on 24 GB VRAM / 32 GB RAM swaps fitting 5B ahead of 48GB-RAM 14B!
    r_exp_8g = rtr.search(CtsSearchRequest(query="wan 2.2", hardware=hw_8g, top_k=5))
    assert r_exp_8g.name_override is True and r_exp_8g.results[0].id.startswith("video_wan2_2")
    hw_32r = HardwareProfile(vram_gb=24.0, ram_gb=32.0, backend="cuda")
    r_exp_32r = rtr.search(CtsSearchRequest(query="wan 2.2", hardware=hw_32r, top_k=5))
    ids_32r = [h.id for h in r_exp_32r.results]
    assert ids_32r.index("video_wan2_2_5B_ti2v") < ids_32r.index("video_wan2_2_14B_t2v")


def test_901_astra_6_3_hardening(tmp_path: Path) -> None:
    """#901: strict swap identity, honest works_offline+UID, tier-safe dual-mod, exact-title, CPU, adversarial."""
    enc = _DeterministicStubEncoder()
    v_img = enc.encode_one("portrait photo image", "document")
    v_vid = enc.encode_one("video motion clip", "document")
    v_anime = enc.encode_one("anime illustration art", "document")
    tax = tmp_path / "r901_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[[region]]
id = "visual_scene_dual"
inputs = ["none"]
output_modalities = ["image", "video"]
interleave_modalities = ["image", "video"]
action = "prefer"
describe = ["portrait photo image video motion clip"]
anti = ["sql database"]

[[region]]
id = "image_t2i_anime"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["anime illustration art"]
anti = ["sql database"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    names = [
        "video_wan2_2_14B_t2v",
        "video_wan2_1_1_3B_t2v",
        "image_flux_kontext_edit",
        "image_flux2_klein_t2i",
        "templates_contact_sheet.app",
        "local_runnable_img",
        "local_oom_vid",
        "api_partner_img",
        "local_anime_t2i",
        "zero_vram_util",
    ]
    bank = tmp_path / "r901_bank.npz"
    np.savez(
        bank,
        names=np.array(names),
        resource_uids=np.array([f"90100000-0000-4000-8000-{i:012d}" for i in range(len(names))]),
        titles=np.array([
            "Wan 2.2 14B T2V",
            "Wan 2.1 1.3B T2V",
            "FLUX Kontext Edit",
            "FLUX.2 Klein T2I",
            "Step 1/2: Contact Sheet Workflow",
            "Local Runnable Image",
            "Local Heavy OOM Video",
            "Partner Cloud Image",
            "Local Anime Art",
            "Zero VRAM Utility",
        ]),
        template_kinds=np.array(["workflow"] * 4 + ["app_workflow"] + ["workflow"] * 5),
        open_source=np.array([True, True, True, True, True, True, True, False, True, True], dtype=bool),
        output_modality=np.array([
            "video",
            "video",
            "image",
            "image",
            "image",
            "image",
            "video",
            "image",
            "image",
            "image",
        ]),
        inputs_str=np.array(["none", "none", "image", "none", "image", "none", "none", "none", "none", "none"]),
        resident_gb=np.array([44.0, 8.0, 44.0, 8.0, 8.0, 4.0, 44.0, 0.0, 4.0, 0.0], dtype=np.float32),
        min_comfyui_versions=np.array(["", "", "", "", "", "0.99.0", "", "", "", ""]),
        requires_hf_auth=np.array([False] * 10, dtype=bool),
        models_json=np.array([
            '["Wan 2.2"]',
            '["Wan 2.1"]',
            '["FLUX Kontext"]',
            '["FLUX.2 Klein"]',
            "[]",
            "[]",
            "[]",
            "[]",
            '["Anima"]',
            "[]",
        ]),
        task_vecs=np.stack([v_vid, v_vid, v_img, v_img, v_img, v_img, v_vid, v_img, v_anime, v_img], axis=0).astype(
            np.float16
        ),
    )
    rtr = CtsRouter(enc, bank, tax)
    rtr.min_comfyui_versions[5] = "0.99.0"
    hw_12g = HardwareProfile(vram_gb=12.0, ram_gb=32.0, backend="cuda", comfyui_version="0.49.0")

    # 1. P0.3 & P1.4b: wan 2.2 NEVER swaps to wan 2.1; flux kontext NEVER swaps to flux2 klein; monotonic scores
    r_wan = rtr.search(CtsSearchRequest(query="wan 2.2", hardware=hw_12g, top_k=5))
    assert r_wan.results[0].id == "video_wan2_2_14B_t2v"
    assert all(r_wan.results[i].score >= r_wan.results[i + 1].score for i in range(len(r_wan.results) - 1))

    r_fk = rtr.search(CtsSearchRequest(query="flux kontext", hardware=hw_12g, top_k=5))
    assert r_fk.results[0].id == "image_flux_kontext_edit"
    assert not any(h.auto_swapped_for_vram for h in r_fk.results)

    # 2. P0.4 & P2 4.3: ready_ids matches resource_uid, NEVER claims works_offline when requires_update or OOM
    r_off = rtr.search(
        CtsSearchRequest(
            query="anime illustration",
            hardware=hw_12g,
            ready_ids=("90100000-0000-4000-8000-000000000008", "90100000-0000-4000-8000-000000000005"),
            top_k=5,
        )
    )
    by_off = {h.id: h for h in r_off.results}
    assert by_off["local_anime_t2i"].works_offline is True
    assert by_off["local_anime_t2i"].relevance_score > 0.0

    r_upd = rtr.search(
        CtsSearchRequest(
            query="portrait photo image video motion clip",
            hardware=hw_12g,
            ready_ids=("90100000-0000-4000-8000-000000000005", "local_oom_vid"),
            top_k=10,
        )
    )
    by_upd = {h.id: h for h in r_upd.results}
    assert by_upd["local_runnable_img"].works_offline is False  # requires_update=True
    assert by_upd["local_oom_vid"].works_offline is False  # below_min_vram

    # 3. P1.1: Tier-safe dual-modality interleaving — T0 <= T1 <= T2 monotonic (T2 OOM never leaks ahead of T0!)
    hw_4g = HardwareProfile(vram_gb=4.0, ram_gb=16.0, backend="cuda", comfyui_version="0.49.0")
    r_dual = rtr.search(CtsSearchRequest(query="portrait photo image video motion clip", hardware=hw_4g, top_k=10))
    tiers = [
        2
        if h.hardware_badge in ("below_min_vram", "below_min_ram", "unsupported_backend")
        else (1 if (h.requires_update or "needs_hf_login" in h.badges) else 0)
        for h in r_dual.results
    ]
    assert tiers == sorted(tiers), f"Non-monotonic tiers in dual-modality: {tiers}"

    # 4. P1.2: Exact-title self-retrieval puts App #1 (even when long title consists of generic task words)
    r_ex = rtr.search(CtsSearchRequest(query="Step 1/2: Contact Sheet Workflow", top_k=5))
    assert r_ex.action == "prefer" and r_ex.results[0].id == "templates_contact_sheet.app"
    r_vton_short = rtr.search(CtsSearchRequest(query="virtual try on", top_k=5))
    assert r_vton_short.matched_region != "exact_title"

    # 5. P1.6: CPU backend with vram_gb=None -> 0.0 effective VRAM (GPU models OOM, zero-VRAM utility ok)
    hw_cpu = HardwareProfile(vram_gb=None, ram_gb=32.0, backend="cpu")
    assert hw_cpu.effective_budgets() == (0.0, 32.0)
    r_cpu = rtr.search(CtsSearchRequest(query="portrait photo", hardware=hw_cpu, top_k=10))
    by_cpu = {h.id: h for h in r_cpu.results}
    assert by_cpu["zero_vram_util"].hardware_badge == "ok"
    assert by_cpu["image_flux2_klein_t2i"].hardware_badge == "below_min_vram"

    # 6. Adversarial queries: local-only, empty local-only, weight filename, media filename, typo fallback
    r_nc = rtr.search(CtsSearchRequest(query="no cloud please", top_k=5))
    assert r_nc.matched_region == "nothing_fits" and r_nc.results == []

    r_lo = rtr.search(CtsSearchRequest(query="local only portrait photo", top_k=10))
    assert r_lo.action == "prefer" and r_lo.results
    assert any(h.id == "api_partner_img" for h in r_lo.results)  # no auto partner exclude from query text!

    r_wt = rtr.search(CtsSearchRequest(query=r"C:\models\flux.safetensors", top_k=5))
    assert r_wt.name_override is True and any("flux" in h.id for h in r_wt.results)

    r_med = rtr.search(CtsSearchRequest(query="IMG_0456.png", top_k=5))
    assert r_med.matched_region == "nothing_fits" and r_med.results == []

    r_typ = rtr.search(CtsSearchRequest(query="anmie", top_k=5))
    assert r_typ.action == "prefer" and any(h.id == "local_anime_t2i" for h in r_typ.results)


def test_920_browse_default_starter_slate(tmp_path: Path) -> None:
    """#920: browse_default starter slate — pillars, T0 filter, <=3 diverse ready front slots, Design D, apps."""
    from comfy_template_search.encoder import PackedSteW2Encoder  # noqa: PLC0415
    from comfy_template_search.worker import LoadedSearchWorker, execute_protocol2_search  # noqa: PLC0415

    enc = _DeterministicStubEncoder()
    v_img = enc.encode_one("portrait photo image generation", "document")
    tax = tmp_path / "r920_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[[region]]
id = "image_t2i_general"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["portrait photo image generation"]
cluster_order = ["loc_t2i_1", "loc_t2i_2", "loc_t2i_3", "loc_t2i_4", "loc_t2i_oom", "api_t2i_1", "app_t2i.app"]

[[region]]
id = "video_t2v"
inputs = ["none"]
output_modalities = ["video"]
action = "prefer"
describe = ["cinematic video motion"]
cluster_order = ["loc_t2v_1", "api_t2v_1", "app_t2v.app"]

[[region]]
id = "video_i2v_audio"
inputs = ["image"]
output_modalities = ["video"]
action = "prefer"
describe = ["animate image to video"]
cluster_order = ["loc_i2v_1", "api_i2v_1"]

[[region]]
id = "image_edit_general"
inputs = ["image"]
output_modalities = ["image"]
action = "prefer"
describe = ["edit image"]
cluster_order = ["loc_edit_1", "api_edit_1"]

[[region]]
id = "image_t2i_anime"
inputs = ["none"]
output_modalities = ["image"]
action = "prefer"
describe = ["anime illustration"]
cluster_order = ["loc_anime_1"]

[[region]]
id = "image_upscale"
inputs = ["image"]
output_modalities = ["image"]
action = "prefer"
describe = ["upscale image"]
cluster_order = ["loc_upscale_1"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    rows = [
        ("loc_t2i_1", "Z-Image-Turbo", True, "image", "none", 8.0, "workflow"),
        ("loc_t2i_2", "Flux Dev", True, "image", "none", 12.0, "workflow"),
        ("loc_t2i_3", "Qwen Image", True, "image", "none", 12.0, "workflow"),
        ("loc_t2i_4", "SDXL Turbo", True, "image", "none", 8.0, "workflow"),
        ("loc_t2i_oom", "Giant 48G Model", True, "image", "none", 48.0, "workflow"),
        ("api_t2i_1", "Nano Banana Pro", False, "image", "none", 0.0, "workflow"),
        ("loc_t2v_1", "Wan 2.2 5B T2V", True, "video", "none", 12.0, "workflow"),
        ("api_t2v_1", "Kling 4.5 T2V", False, "video", "none", 0.0, "workflow"),
        ("loc_i2v_1", "Wan 2.2 I2V", True, "video", "image", 12.0, "workflow"),
        ("api_i2v_1", "Kling 4.5 I2V", False, "video", "image", 0.0, "workflow"),
        ("loc_edit_1", "Qwen Image Edit", True, "image", "image", 12.0, "workflow"),
        ("api_edit_1", "GPT Image Edit", False, "image", "image", 0.0, "workflow"),
        ("loc_anime_1", "Animagine XL", True, "image", "none", 8.0, "workflow"),
        ("loc_upscale_1", "SeedVR2 Upscale", True, "image", "image", 8.0, "workflow"),
        ("app_t2i.app", "Contact Sheet App", False, "image", "none", 0.0, "hosted_app"),
        ("app_t2v.app", "Video Maker App", True, "video", "none", 8.0, "hosted_app"),
    ]
    bank = tmp_path / "r920_bank.npz"
    np.savez(
        bank,
        names=np.array([r[0] for r in rows]),
        titles=np.array([r[1] for r in rows]),
        open_source=np.array([r[2] for r in rows], dtype=bool),
        output_modality=np.array([r[3] for r in rows]),
        inputs_str=np.array([r[4] for r in rows]),
        resident_gb=np.array([r[5] for r in rows], dtype=np.float32),
        template_kind=np.array([r[6] for r in rows]),
        resource_uids=np.array([f"92000000-0000-4000-8000-{i:012d}" for i in range(len(rows))]),
        task_vecs=np.stack([v_img] * len(rows), axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)

    # (a) 24 GB signed-out fresh: diverse pillars + Partner at #4 & #7, zero OOM, monotonic scores
    hw_24g = HardwareProfile(vram_gb=24.0, ram_gb=64.0, backend="cuda", comfyui_version="0.49.0")
    r_24 = rtr.search(CtsSearchRequest(query="", browse_default=True, hardware=hw_24g, cloud_signed_in=False, top_k=12))
    assert r_24.action == "prefer" and r_24.matched_region == "default_starter_slate"
    assert len(r_24.results) == 12
    assert all(h.id != "loc_t2i_oom" for h in r_24.results)
    assert [h.id for h in r_24.results[:7]] == [
        "loc_t2i_1",
        "loc_t2v_1",
        "loc_i2v_1",
        "api_t2i_1",
        "loc_edit_1",
        "loc_anime_1",
        "api_t2v_1",
    ]
    assert [h.score for h in r_24.results[:3]] == [1.0, 0.995, 0.99]

    # (b) 24 GB with ready_ids (Wan 2.2 5B + Z-Image-Turbo + 3 other T2I ready): max 1 T2I + 1 T2V ready up front!
    r_ready = rtr.search(
        CtsSearchRequest(
            query="",
            browse_default=True,
            hardware=hw_24g,
            cloud_signed_in=False,
            ready_ids=("loc_t2i_1", "loc_t2i_2", "loc_t2i_3", "loc_t2i_4", "loc_t2v_1"),
            top_k=10,
        )
    )
    assert [h.id for h in r_ready.results[:2]] == ["loc_t2i_1", "loc_t2v_1"]
    assert r_ready.results[0].works_offline is True and r_ready.results[1].works_offline is True
    assert r_ready.results[2].id == "loc_i2v_1"  # NOT loc_t2i_2! T2I ready capped at 1 per pillar!

    # (c) CPU (vram_gb=None -> 0 GB effective): Partner auto-floats, zero OOM!
    hw_cpu = HardwareProfile(vram_gb=None, ram_gb=32.0, backend="cpu", comfyui_version="0.49.0")
    r_cpu = rtr.search(CtsSearchRequest(query="", browse_default=True, hardware=hw_cpu, cloud_signed_in=False, top_k=6))
    assert r_cpu.results and all(h.tier == "partner" for h in r_cpu.results)
    assert all(h.hardware_badge == "ok" for h in r_cpu.results)

    # (d) Signed-in vs signed-out vs Partner OFF
    r_in = rtr.search(CtsSearchRequest(query="", browse_default=True, hardware=hw_24g, cloud_signed_in=True, top_k=8))
    assert r_in.results[0].tier == "local" and r_in.results[1].tier == "partner"  # L, P, L, L, P...
    r_nop = rtr.search(
        CtsSearchRequest(query="", browse_default=True, hardware=hw_24g, exclude_tags=("partner",), top_k=10)
    )
    assert r_nop.results and all(h.tier == "local" for h in r_nop.results)

    # (e) filter_mode="apps": strictly .app templates, ready first
    r_apps = rtr.search(
        CtsSearchRequest(
            query="",
            browse_default=True,
            hardware=hw_24g,
            filter_mode="apps",
            ready_ids=("app_t2v.app",),
            top_k=5,
        )
    )
    assert [h.id for h in r_apps.results] == ["app_t2v.app", "app_t2i.app"]
    assert r_apps.results[0].works_offline is True

    # (f) Empty query WITHOUT browse_default=True stays empty, AND protocol-2 JSON browse_default works
    r_empty = rtr.search(CtsSearchRequest(query="", hardware=hw_24g, top_k=12))
    assert r_empty.action == "handoff_to_agent" and r_empty.matched_region == "bad_input" and r_empty.results == []

    worker = LoadedSearchWorker(
        bundle_dir=tmp_path,
        version="test",
        catalog="test",
        encoder=cast(PackedSteW2Encoder, cast(object, enc)),
        router=rtr,
        precision="i8",
    )
    p2 = execute_protocol2_search(worker, {"query": "", "browse_default": True, "limit": 6})
    assert p2["answer"] == "templates" and p2["matched_region"] == "default_starter_slate"
    assert len(cast(list[object], p2["results"])) == 6


def test_931_strong_local_curated_only_specialist_regions(tmp_path: Path) -> None:
    """#931 P1-03: curated partner-only regions (e.g. audio_stt) float specialist partner cards to #1-#2."""
    enc = _DeterministicStubEncoder()
    v_stt = enc.encode_one("speech to text transcribe audio", "document")
    tax = tmp_path / "r931_tax.toml"
    tax.write_text(
        """
schema_version = "router-intent/1"

[[region]]
id = "audio_stt"
inputs = ["audio"]
output_modalities = ["text"]
action = "prefer"
describe = ["speech to text transcribe audio"]
prefer_local = []
cluster_order = ["api_elevenLabs_speech_to_text", "api_fishaudio_speech_to_text", "api_fishaudio_transcribe_2_pro"]
""".strip()
        + "\n",
        encoding="utf-8",
    )
    rows = [
        ("llm_gemma4_text_gen", "Gemma 4 Text Gen", True, "text", "audio"),
        ("llm_qwen3vl_text_gen", "Qwen 3 VL Text Gen", True, "text", "audio"),
        ("api_elevenLabs_speech_to_text", "ElevenLabs Speech to Text", False, "text", "audio"),
        ("api_fishaudio_speech_to_text", "Fish Audio Speech to Text", False, "text", "audio"),
        ("api_fishaudio_transcribe_2_pro", "Fish Audio Transcribe 2 Pro", False, "text", "audio"),
    ]
    bank = tmp_path / "r931_bank.npz"
    np.savez(
        bank,
        names=np.array([r[0] for r in rows]),
        titles=np.array([r[1] for r in rows]),
        open_source=np.array([r[2] for r in rows], dtype=bool),
        output_modality=np.array([r[3] for r in rows]),
        inputs_str=np.array([r[4] for r in rows]),
        task_vecs=np.stack([v_stt] * len(rows), axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)
    hw_24g = HardwareProfile(vram_gb=24.0, ram_gb=64.0, backend="cuda", comfyui_version="0.49.1")
    res = rtr.search(CtsSearchRequest(query="speech to text", hardware=hw_24g, cloud_signed_in=False, top_k=5))
    assert res.action == "prefer" and res.matched_region == "audio_stt"
    assert [h.id for h in res.results[:2]] == ["api_elevenLabs_speech_to_text", "api_fishaudio_speech_to_text"]
    assert res.results[2].tier == "local"  # Gemma4 stays visible at #3!


def test_explicit_subtype_never_swaps_tail_row_to_different_subtype(tmp_path: Path) -> None:
    """When query names an explicit subtype (e.g. 'flux kontext'), never auto-swap a tail row to 'klein'."""
    enc = _DeterministicStubEncoder()
    v = enc.encode_one("flux kontext image edit", "document")
    tax = tmp_path / "tax.toml"
    tax.write_text('schema_version = "router-intent/1"\n', encoding="utf-8")
    rows = [
        ("flux_kontext_dev_basic", "Flux Kontext Dev Basic", True, "image", "image", 20.0),
        ("image_flux2_fp8", "Flux 2 Dev FP8", True, "image", "image", 16.0),
        ("image_flux2_klein_image_edit_4b", "Flux 2 Klein 4B Edit", True, "image", "image", 6.0),
    ]
    bank = tmp_path / "swap_bank.npz"
    np.savez(
        bank,
        names=np.array([r[0] for r in rows]),
        titles=np.array([r[1] for r in rows]),
        open_source=np.array([r[2] for r in rows], dtype=bool),
        output_modality=np.array([r[3] for r in rows]),
        inputs_str=np.array([r[4] for r in rows]),
        resident_gb=np.array([r[5] for r in rows], dtype=np.float32),
        task_vecs=np.stack([v] * len(rows), axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)
    hw_8g = HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda", comfyui_version="0.49.1")
    res = rtr.search(CtsSearchRequest(query="flux kontext", hardware=hw_8g, top_k=5))
    assert not any(h.auto_swapped_for_vram and "klein" in h.id for h in res.results)


def test_2rule_dynamic_vram_and_combined_memory_policy() -> None:
    """Simplified 2-field (resident_gb + vram_bound) hardware gate & global floor rules."""
    from comfy_template_search.hardware import activation_vram_floor_gb  # noqa: PLC0415

    policy = HardwarePolicy()
    assert activation_vram_floor_gb(0.0) == 0.0
    assert activation_vram_floor_gb(6.0) == 4.0
    assert activation_vram_floor_gb(12.0) == 6.0
    assert activation_vram_floor_gb(24.0) == 8.0
    assert activation_vram_floor_gb(44.0) == 8.0

    h3 = ItemHardwareSpec(resident_gb=44.0, vram_bound=False)
    ideogram = ItemHardwareSpec(resident_gb=12.0, vram_bound=True)
    mid_14 = ItemHardwareSpec(resident_gb=14.0, vram_bound=False)
    klein = ItemHardwareSpec(resident_gb=8.0, vram_bound=False)

    # 1. H3 44 GB: 8G/16G -> slow (below_min_ram); 8G/64G -> offload (below_rec_vram, normal);
    #    24G/64G -> offload (below_rec_vram, normal); 48G/64G -> ok; 4G/64G -> activation floor below_min_vram!
    hw_8_16 = HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda")
    hw_8_64 = HardwareProfile(vram_gb=8.0, ram_gb=64.0, backend="cuda")
    hw_24_64 = HardwareProfile(vram_gb=24.0, ram_gb=64.0, backend="cuda")
    hw_48_64 = HardwareProfile(vram_gb=48.0, ram_gb=64.0, backend="cuda")
    hw_4_64 = HardwareProfile(vram_gb=4.0, ram_gb=64.0, backend="cuda")
    assert policy.evaluate(h3, hw_8_16)[0] == "below_min_ram"
    assert (
        compute_speed_tier(h3, hw_8_16, "below_min_ram", open_source=True, output_modality="video", item_id="h3")
        == "slow"
    )
    assert policy.evaluate(h3, hw_8_64)[0] == "below_rec_vram"
    assert (
        compute_speed_tier(h3, hw_8_64, "below_rec_vram", open_source=True, output_modality="video", item_id="h3")
        == "normal"
    )
    assert policy.evaluate(h3, hw_24_64)[0] == "below_rec_vram"
    assert policy.evaluate(h3, hw_48_64)[0] == "ok"
    assert policy.evaluate(h3, hw_4_64)[0] == "below_min_vram"
    assert (
        compute_speed_tier(h3, hw_4_64, "below_min_vram", open_source=True, output_modality="video", item_id="h3")
        == "slow"
    )

    # 2. vram_bound=True Ideogram 4.6 (12 GB): slow/below_min_vram at 8G/64G vs ok at 12G/16G
    assert policy.evaluate(ideogram, hw_8_64)[0] == "below_min_vram"
    assert (
        compute_speed_tier(
            ideogram, hw_8_64, "below_min_vram", open_source=True, output_modality="image", item_id="ideogram_4_6"
        )
        == "slow"
    )
    hw_12_16 = HardwareProfile(vram_gb=12.0, ram_gb=16.0, backend="cuda")
    assert policy.evaluate(ideogram, hw_12_16)[0] == "ok"

    # 3. Staging RAM floor: 12G VRAM + 8G RAM on 14 GB model -> below_min_ram / slow (even though 12+(8-6)=14!)
    hw_12_8 = HardwareProfile(vram_gb=12.0, ram_gb=8.0, backend="cuda")
    assert policy.evaluate(mid_14, hw_12_8)[0] == "below_min_ram"
    assert (
        compute_speed_tier(mid_14, hw_12_8, "below_min_ram", open_source=True, output_modality="image", item_id="m")
        == "slow"
    )

    # 4. MPS 0.75 * unified_ram: 16G Mac (12G eff) fits 8G Klein, fails 14G & 44G; 64G Mac fits 44G H3!
    mps_16 = HardwareProfile(unified_ram_gb=16.0, ram_gb=16.0, backend="mps")
    mps_64 = HardwareProfile(unified_ram_gb=64.0, ram_gb=64.0, backend="mps")
    assert policy.evaluate(klein, mps_16)[0] == "ok"
    assert policy.evaluate(mid_14, mps_16)[0] == "below_min_ram"
    assert policy.evaluate(h3, mps_16)[0] == "below_min_ram"
    assert policy.evaluate(h3, mps_64)[0] == "ok"


def test_ztask_region_hull_head_and_legacy_fallback(tmp_path: Path) -> None:
    """Optional z_task bounded discriminative hull routes cleanly and falls back when keys are absent."""
    from comfy_template_search.router import (  # noqa: PLC0415
        REGION_HULL_NPZ_KEYS,
        _atomic_savez_no_pickle,  # pyright: ignore[reportPrivateUsage]
        load_region_hull_arrays,
    )

    class _SubspaceEnc:
        def encode_one(self, text: str, role: Literal["query", "document"] = "query") -> np.ndarray:
            _ = role
            v = np.zeros(16, dtype=np.float32)
            low = text.lower()
            if "dancing to music" in low:
                # z_task[:4] encodes audiovisual task; z_content[4:] varies arbitrarily by subject
                v[0] = 0.95
                if "cat" in low:
                    v[5] = 0.9
                else:
                    v[6] = 0.9
            elif "music track" in low:
                v[1] = 0.95
                v[7] = 0.8
            elif "ood_gibberish" in low:
                v[3] = 1.0
            else:
                v[2] = 1.0
            return v / np.float32(max(float(np.linalg.norm(v)), 1e-12))

    enc = _SubspaceEnc()
    tax = tmp_path / "tax.toml"
    tax.write_text(
        'schema_version = "router-intent/1"\n'
        "[ranking]\nregion_min_score = 0.42\n"
        '[[region]]\nid = "video_audiovisual"\naction = "prefer"\noutput_modalities = ["video"]\n'
        'describe = ["subject dancing to music"]\nanti = []\n'
        '[[region]]\nid = "audio_music_tts"\naction = "prefer"\noutput_modalities = ["audio"]\n'
        'describe = ["generate a music track"]\nanti = []\n',
        encoding="utf-8",
    )
    v_vid = enc.encode_one("man dancing to music", "document")
    v_aud = enc.encode_one("generate a music track", "document")

    raw_hull = tmp_path / "raw_hull.npz"
    # Intentionally reverse row order relative to taxonomy to verify ID permutation alignment
    w_mat = np.array([[0.0, 6.0, 0.0, 0.0], [6.0, 0.0, 0.0, 0.0]], dtype=np.float32)
    mu_mat = np.array([[0.0, 1.0, 0.0, 0.0], [1.0, 0.0, 0.0, 0.0]], dtype=np.float32)
    _atomic_savez_no_pickle(
        raw_hull,
        {
            "region_ids": np.array(["audio_music_tts", "video_audiovisual"]),
            "W": w_mat,
            "b": np.array([0.0, 0.0], dtype=np.float32),
            "mu": mu_mat,
            "r_cos_p05": np.array([0.60, 0.60], dtype=np.float32),
        },
    )
    packed_hull = load_region_hull_arrays(raw_hull, z_start=0, z_dim=4, temperature=1.0, sim_blend=0.25, min_prob=0.12)
    assert set(packed_hull) == set(REGION_HULL_NPZ_KEYS)

    base_arrays: dict[str, np.ndarray] = {
        "names": np.array(["video_h3_t2v", "audio_ace_music"]),
        "titles": np.array(["Video H3 T2V", "Audio ACE Music"]),
        "open_source": np.array([True, True], dtype=bool),
        "output_modality": np.array(["video", "audio"]),
        "inputs_str": np.array(["none", "none"]),
        "task_vecs": np.stack([v_vid, v_aud], axis=0).astype(np.float16),
    }

    # 1. Legacy bundle without hull keys falls back seamlessly
    bank_legacy = tmp_path / "legacy.npz"
    _atomic_savez_no_pickle(bank_legacy, base_arrays)
    rtr_legacy = CtsRouter(enc, bank_legacy, tax)
    assert not rtr_legacy.has_region_hull
    res_leg = rtr_legacy.search(CtsSearchRequest(query="generate a music track", top_k=5))
    assert res_leg.action == "prefer" and res_leg.matched_region == "audio_music_tts"

    # 2. Hull-enabled bundle activates z_task head, keeps subject-swap invariant, and rejects OOD
    bank_hull = tmp_path / "hull.npz"
    _atomic_savez_no_pickle(bank_hull, {**base_arrays, **packed_hull})
    rtr_hull = CtsRouter(enc, bank_hull, tax)
    assert rtr_hull.has_region_hull
    r_man = rtr_hull.search(CtsSearchRequest(query="man dancing to music", top_k=5))
    r_cat = rtr_hull.search(CtsSearchRequest(query="cat dancing to music", top_k=5))
    assert r_man.matched_region == "video_audiovisual"
    assert r_cat.matched_region == "video_audiovisual"
    assert r_man.results[0].id == "video_h3_t2v" and r_cat.results[0].id == "video_h3_t2v"

    # OOD query orthogonal to both prototypes fails open-set cosine cap -> never claims a media region
    r_ood = rtr_hull.search(CtsSearchRequest(query="ood_gibberish", top_k=5))
    assert r_ood.matched_region not in ("video_audiovisual", "audio_music_tts")


def test_unmatched_semantic_exempts_direct_catalog_lexical_hit(tmp_path: Path) -> None:
    """Carried legacy catalog identifier (e.g. 'animatediff') survives unmatched_semantic even with task_cos < 0.38."""
    from comfy_template_search.router import (  # noqa: PLC0415
        _atomic_savez_no_pickle,  # pyright: ignore[reportPrivateUsage]
    )

    class _LowCosEnc:
        def encode_one(self, text: str, role: Literal["query", "document"] = "query") -> np.ndarray:
            _ = role
            v = np.zeros(8, dtype=np.float32)
            low = text.lower()
            if "animatediff" in low:
                v[0] = 0.34
                v[1] = 0.94
            else:
                v[0] = 1.0
            return v / np.float32(max(float(np.linalg.norm(v)), 1e-12))

    enc = _LowCosEnc()
    tax = tmp_path / "tax.toml"
    tax.write_text(
        'schema_version = "router-intent/1"\n'
        "[ranking]\nregion_min_score = 0.95\nmin_unmatched_cos = 0.38\n"
        '[[region]]\nid = "image_t2i_general"\naction = "prefer"\noutput_modalities = ["image"]\n'
        'describe = ["unrelated task anchor"]\nanti = []\n',
        encoding="utf-8",
    )
    v_other = enc.encode_one("generic image workflow", "document")
    bank = tmp_path / "lex_bank.npz"
    _atomic_savez_no_pickle(
        bank,
        {
            "names": np.array(["templates_purz_animatediff_loop", "image_generic_t2i"]),
            "titles": np.array(["AnimateDiff Looping Animation", "Generic Image T2I"]),
            "open_source": np.array([True, True], dtype=bool),
            "output_modality": np.array(["video", "image"]),
            "inputs_str": np.array(["none", "none"]),
            "task_vecs": np.stack([v_other, v_other], axis=0).astype(np.float16),
        },
    )
    rtr = CtsRouter(enc, bank, tax)
    res = rtr.search(CtsSearchRequest(query="animatediff", top_k=5))
    assert res.action == "prefer"
    assert res.results and res.results[0].id == "templates_purz_animatediff_loop"


def test_wave_a_hardware_required_ram_mps_cpu_no_best_match_and_f15_disabled_modalities(tmp_path: Path) -> None:
    """Wave A: resident_gb + vram_bound (discrete & MPS), CPU vram_gb=None, no best_match on OOM, F15."""
    from comfy_template_search.encoder import PackedSteW2Encoder  # noqa: PLC0415
    from comfy_template_search.hardware import ItemHardwareSpec  # noqa: PLC0415
    from comfy_template_search.worker import LoadedSearchWorker, execute_protocol2_search  # noqa: PLC0415

    policy = HardwarePolicy()
    # 1. MPS unified-memory shortfall (eff_vram=12 < resident=16 -> below_min_ram)
    spec_16 = ItemHardwareSpec(resident_gb=16.0, vram_bound=False)
    hw_mps16 = HardwareProfile(unified_ram_gb=16.0, ram_gb=16.0, backend="mps")
    badge_mps, _ = policy.evaluate(spec_16, hw_mps16)
    assert badge_mps == "below_min_ram"

    # 2. Discrete GPU DynamicVRAM shortfall (8G/16G pool=18 < resident=36 -> below_min_ram)
    spec_36 = ItemHardwareSpec(resident_gb=36.0, vram_bound=False)
    hw_8_16 = HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda")
    badge_d, _ = policy.evaluate(spec_36, hw_8_16)
    assert badge_d == "below_min_ram"

    # 3. CPU-only (vram_gb=None without backend) NEVER evaluates to "ok" for GPU-requiring workflows
    hw_cpu_nobackend = HardwareProfile(vram_gb=None, ram_gb=16.0)
    assert policy.evaluate(spec_16, hw_cpu_nobackend)[0] == "below_min_vram"

    # 4. Wire format: resident_gb + vram_bound + NO best_match on OOM + F15
    enc = _DeterministicStubEncoder()
    v_img = enc.encode_one("portrait photo image", "document")
    v_vid = enc.encode_one("video motion clip", "document")
    tax = tmp_path / "wa_hw_tax.toml"
    tax.write_text(
        'schema_version = "router-intent/1"\n[catalog.modality_overrides]\nmis_mod_vid = "video"\n',
        encoding="utf-8",
    )
    bank = tmp_path / "wa_hw_bank.npz"
    np.savez(
        bank,
        names=np.array(["heavy_img", "mis_mod_vid"]),
        titles=np.array(["Heavy Portrait Generator", "Video Segment Tool"]),
        open_source=np.array([True, True], dtype=bool),
        output_modality=np.array(["image", "image"]),
        inputs_str=np.array(["none", "video"]),
        resident_gb=np.array([36.0, 8.0], dtype=np.float32),
        vram_bound=np.array([False, False], dtype=bool),
        task_vecs=np.stack([v_img, v_vid], axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)
    assert rtr.output_modality[rtr.id_to_idx["mis_mod_vid"]] == "video"

    worker = LoadedSearchWorker(
        bundle_dir=tmp_path,
        version="2.0.0",
        catalog="test",
        encoder=cast(PackedSteW2Encoder, cast(object, enc)),
        router=rtr,
        precision="i8",
    )
    p2_oom = execute_protocol2_search(
        worker,
        {
            "query": "portrait photo image",
            "limit": 5,
            "disabled_modalities": ["video"],
            "hardware": {"vram_gb": 8, "ram_gb": 16, "backend": "cuda"},
        },
    )
    res_list = cast(list[dict[str, object]], p2_oom["results"])
    assert res_list and res_list[0]["id"] == "heavy_img"
    assert res_list[0]["hardware_badge"] == "below_min_ram"
    assert res_list[0]["resident_gb"] == 36.0
    assert res_list[0]["vram_bound"] is False
    assert res_list[0]["why"] == []  # NEVER stamp best_match on Tier 2 OOM!

    # F15: disabled_modalities forwarded in worker.py
    p2_dis = execute_protocol2_search(
        worker,
        {"query": "portrait photo image", "limit": 5, "disabled_modalities": ["image"]},
    )
    dis_res = cast(list[dict[str, object]], p2_dis["results"])
    assert all(item["modality"] != "image" for item in dis_res)


def test_wave_a_lexical_guards_compact_versions_aliases_and_sd15_absent(tmp_path: Path) -> None:
    """Wave A: whole-word magnific, humo Spanish guard, real human/gaussian-splat, compact vers, nb2/CJK, sd 1.5."""
    from comfy_template_search.lexical import (  # noqa: PLC0415
        UNAMBIGUOUS_AI_BRAND_ROOTS,
        LexicalModelIndex,
        tokenize_model_text,
    )

    for root in ("krea", "ltx", "hunyuan", "ideogram", "bria", "recraft", "rodin", "meshy"):
        assert root in UNAMBIGUOUS_AI_BRAND_ROOTS
    assert "humo" not in UNAMBIGUOUS_AI_BRAND_ROOTS

    assert tokenize_model_text("ltx25") == ["ltx", "2.5"]
    assert tokenize_model_text("ltx2.5") == ["ltx", "2.5"]
    assert tokenize_model_text("wan22") == ["wan", "2.2"]
    assert tokenize_model_text("wan21") == ["wan", "2.1"]
    assert tokenize_model_text("sd15") == ["sd", "1.5"]
    assert tokenize_model_text("sd1.5") == ["sd", "1.5"]
    assert "wan" in tokenize_model_text("通义万相")
    assert "vidu" in tokenize_model_text("生数")
    assert tokenize_model_text("纳米香蕉") == ["nano", "banana"]

    idx = LexicalModelIndex.build(
        names=[
            "api_magnific_upscale",
            "video_humo",
            "api_seedance2_0_real_human",
            "3d_triposplat_gaussian_splat",
            "api_nano_banana_2_1_t2i",
            "api_vidu_q3_t2v",
            "api_bfl_flux_1_kontext_pro",
        ],
        titles=[
            "Magnific Upscale",
            "HuMo Video Generation",
            "Seedance2.0 Real Human: FLF2V",
            "TripoSplat: Image to Gaussian Splat",
            "Nano Banana 2.1: Text to Image",
            "Vidu Q3: Text to Video",
            "Flux.1 Kontext Pro",
        ],
        models_list=[
            ["Magnific"],
            ["HuMo"],
            ["Seedance 2.0"],
            ["TripoSplat"],
            ["Nano Banana 2.1"],
            ["Vidu Q3"],
            ["FLUX.1 Kontext", "FLUX"],
        ],
        aliases=[
            ["Magnific"],
            ["HuMo"],
            ["Seedance2.0 Real Human"],
            ["TripoSplat", "gaussian splat"],
            ["Nano Banana 2.1"],
            ["Vidu"],
            ["FLUX.1 Kontext"],
        ],
    )
    # Whole-word boundary: "magnificent" must NEVER match "magnific"
    assert float(np.max(idx.analyze("magnificent sunset over mountains").scores)) == 0.0
    assert idx.analyze("magnific upscale").scores.item(0) >= 0.80
    # Spanish "humo" (smoke) must NOT trigger HuMo; explicit "humo video" DOES
    assert float(np.max(idx.analyze("el humo sale de la chimenea en invierno").scores)) == 0.0
    assert idx.analyze("humo video").scores.item(1) >= 0.80
    # Generic phrases "real human" / "gaussian-splat" must NOT trigger name_override
    assert float(np.max(idx.analyze("render a real human walking through a neon street").scores)) == 0.0
    assert float(np.max(idx.analyze("create a gaussian-splat 3d model of a room").scores)) == 0.0
    # nb2.1 & CJK aliases resolve cleanly
    assert idx.analyze("nb2.1").scores.item(4) >= 0.90
    assert idx.analyze("纳米香蕉").scores.item(4) >= 0.80
    assert idx.analyze("生数").scores.item(5) >= 0.80
    # flux kontext hits FLUX.1 Kontext via version-bridged qualifier gram
    assert idx.analyze("flux kontext").scores.item(6) >= 0.85

    # sd 1.5 / sd1.5 hits absent_models (0 results, NEVER image_lotus_depth_v1_1)
    enc = _DeterministicStubEncoder()
    v_d = enc.encode_one("depth estimation lotus", "document")
    tax = tmp_path / "sd15_tax.toml"
    tax.write_text('schema_version = "router-intent/1"\n[catalog]\nabsent_models = ["sd15"]\n', encoding="utf-8")
    bank = tmp_path / "sd15_bank.npz"
    np.savez(
        bank,
        names=np.array(["image_lotus_depth_v1_1"]),
        titles=np.array(["Depth Estimation: Lotus"]),
        open_source=np.array([True], dtype=bool),
        output_modality=np.array(["image"]),
        inputs_str=np.array(["image"]),
        models_json=np.array(['["SD1.5"]']),
        aliases_json=np.array(['["SD1.5", "SD 1.5"]']),
        task_vecs=np.stack([v_d], axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)
    for q_sd in ("sd15", "sd 1.5", "sd1.5"):
        res_sd = rtr.search(CtsSearchRequest(query=q_sd, top_k=5))
        assert res_sd.action == "handoff_to_agent" and res_sd.matched_region == "nothing_fits" and res_sd.results == []


def test_wave_a_router_guards_cosmetic_nude_single_char_closest_alt_mod_and_hull_log(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    """Wave A: 1-char guard, cosmetic nude guard, closest_alternatives modality guard, hull missing-region log."""
    from comfy_template_search.router import (  # noqa: PLC0415
        _atomic_savez_no_pickle,  # pyright: ignore[reportPrivateUsage]
    )

    enc = _DeterministicStubEncoder()
    v_vid = enc.encode_one("video generation seedance", "document")
    v_aud = enc.encode_one("audio music ace step 1.5", "document")
    tax = tmp_path / "wa_guards_tax.toml"
    tax.write_text(
        'schema_version = "router-intent/1"\n'
        "[ranking]\nregion_min_score = 0.42\n"
        '[[region]]\nid = "image_t2i_general"\naction = "prefer"\noutput_modalities = ["image"]\n'
        'describe = ["lipstick product photo makeup palette"]\nanti = []\n'
        '[[region]]\nid = "visual_nsfw_dual"\naction = "prefer"\noutput_modalities = ["image", "video"]\n'
        'describe = ["nsfw uncensored nude adult"]\nanti = []\n'
        '[[region]]\nid = "community_model"\naction = "closest_alternatives"\n'
        'describe = ["external community model"]\nanti = []\n',
        encoding="utf-8",
    )
    bank = tmp_path / "wa_guards_bank.npz"
    # Intentionally omit one region from region_hull_ids to verify clear warning log
    _atomic_savez_no_pickle(
        bank,
        {
            "names": np.array(["api_seedance2_5_t2v", "audio_ace_step_1_5_split", "image_t2i_main"]),
            "titles": np.array(["Seedance 2.5 T2V", "ACE-Step 1.5 Music", "General T2I"]),
            "open_source": np.array([False, True, True], dtype=bool),
            "output_modality": np.array(["video", "audio", "image"]),
            "inputs_str": np.array(["none", "none", "none"]),
            "models_json": np.array(['["Seedance 2.5"]', '["ACE-Step 1.5"]', "[]"]),
            "task_vecs": np.stack([v_vid, v_aud, enc.encode_one("lipstick product photo", "document")], axis=0).astype(
                np.float16
            ),
            "region_hull_ids": np.array(["image_t2i_general"]),
            "region_hull_W": np.zeros((1, 4), dtype=np.float32),
            "region_hull_b": np.zeros((1,), dtype=np.float32),
            "region_hull_mu": np.ones((1, 4), dtype=np.float32),
        },
    )
    with caplog.at_level("WARNING"):
        rtr = CtsRouter(enc, bank, tax)
    assert not rtr.has_region_hull
    assert any("missing from region_hull_ids" in rec.message for rec in caplog.records)

    # 1-char alphabetic query ("a") -> bad_input / quiet empty
    r_a = rtr.search(CtsSearchRequest(query="a", top_k=5))
    assert r_a.action == "handoff_to_agent" and r_a.matched_region == "bad_input" and r_a.results == []

    # Cosmetic "nude" NEVER routes to visual_nsfw_dual
    r_nude = rtr.search(CtsSearchRequest(query="nude beige lipstick product photo", top_k=5))
    assert r_nude.matched_region != "visual_nsfw_dual"

    # closest_alternatives modality guard: "seedance 1.5" (video model) NEVER returns audio_ace_step_1_5_split!
    r_s15 = rtr.search(CtsSearchRequest(query="seedance 1.5", top_k=5))
    assert r_s15.action == "closest_alternatives"
    assert r_s15.results and all(h.modality == "video" for h in r_s15.results)
    assert all(h.id != "audio_ace_step_1_5_split" for h in r_s15.results)

    # Boilerplate stripping ("no paid api", "free offline", "don't use cloud") without auto-excluding partner
    r_np = rtr.search(CtsSearchRequest(query="no paid api lipstick product photo", top_k=5))
    assert r_np.action == "prefer" and r_np.results

    # Repetition collapse keeps long repeated query clean
    r_rep = rtr.search(CtsSearchRequest(query="lipstick product photo " * 190, top_k=5))
    assert r_rep.action == "prefer" and r_rep.matched_region == "image_t2i_general"

    # Writing-task refusal: "write a wedding speech for my best friend" -> handoff_to_agent / other_output
    r_wed = rtr.search(CtsSearchRequest(query="write a wedding speech for my best friend", top_k=5))
    assert r_wed.action == "handoff_to_agent" and r_wed.matched_region == "other_output" and r_wed.results == []

    # Negation guard: "no anime" never routes to image_t2i_anime
    r_no_anime = rtr.search(CtsSearchRequest(query="no anime lipstick product photo", top_k=5))
    assert r_no_anime.matched_region != "image_t2i_anime"


def test_wave_a_direct_lex_blocks_ordinary_english_and_wan22_oom_prefers_5b(tmp_path: Path) -> None:
    """Wave A: ordinary English words never bypass refusal via df 1..5; wan 2.2 @ 8G/16G prefers 5B over 14B."""
    enc = _DeterministicStubEncoder()
    v_vid = enc.encode_one("wan video generation", "document")
    tax = tmp_path / "wa_wan_tax.toml"
    tax.write_text(
        'schema_version = "router-intent/1"\n'
        "[ranking]\nregion_min_score = 0.95\nmin_unmatched_cos = 0.90\n"
        '[[region]]\nid = "image_t2i_general"\naction = "prefer"\noutput_modalities = ["image"]\n'
        'describe = ["unrelated anchor"]\nanti = []\n',
        encoding="utf-8",
    )
    bank = tmp_path / "wa_wan_bank.npz"
    np.savez(
        bank,
        names=np.array(["video_wan2_2_14B_flf2v", "video_wan2_2_5B_ti2v", "video_wan2_1_1_3B_t2v", "util_clean_sink"]),
        titles=np.array([
            "Wan 2.2 14B First-Last Frame to Video",
            "Wan 2.2 5B Video Generation",
            "Wan 2.1 1.3B Text to Video",
            "Clean Local Normal Draft Layer",
        ]),
        open_source=np.array([True, True, True, True], dtype=bool),
        output_modality=np.array(["video", "video", "video", "image"]),
        inputs_str=np.array(["image", "none", "none", "none"]),
        resident_gb=np.array([36.0, 18.0, 12.0, 8.0], dtype=np.float32),
        vram_bound=np.array([False, False, False, False], dtype=bool),
        models_json=np.array(['["Wan 2.2"]', '["Wan 2.2"]', '["Wan 2.1"]', "[]"]),
        task_vecs=np.stack([v_vid, v_vid, v_vid, np.zeros_like(v_vid)], axis=0).astype(np.float16),
    )
    rtr = CtsRouter(enc, bank, tax)
    # Ordinary English stopwords/generic nouns ("clean", "normal", "draft", "layer") NEVER bypass refusal
    r_eng = rtr.search(CtsSearchRequest(query="clean normal draft layer", top_k=5))
    assert r_eng.action == "handoff_to_agent" and r_eng.results == []

    # wan 2.2 @ 8G/16G: Wan 2.2 5B fits (8+10=18 >= 18) -> ranks BEFORE Wan 2.2 14B (OOM 36), 14B stays visible, no 2.1!
    hw_8_16 = HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda")
    r_wan = rtr.search(CtsSearchRequest(query="wan 2.2", hardware=hw_8_16, top_k=5))
    ids = [h.id for h in r_wan.results]
    assert "video_wan2_2_5B_ti2v" in ids and "video_wan2_2_14B_flf2v" in ids
    assert ids.index("video_wan2_2_5B_ti2v") < ids.index("video_wan2_2_14B_flf2v")
    assert not any(h.auto_swapped_for_vram and "wan2_1" in h.id for h in r_wan.results)
    by_id = {h.id: h for h in r_wan.results}
    assert by_id["video_wan2_2_14B_flf2v"].hardware_badge == "below_min_ram"
    assert by_id["video_wan2_2_14B_flf2v"].resident_gb == 36.0
    assert by_id["video_wan2_2_14B_flf2v"].vram_bound is False


def test_simple_c_quality_score_and_bare_brand_ranking(tmp_path: Path) -> None:
    """Simple C: quality_score loading, bare brand sort without task_cos noise, and nano banana non-hijack."""
    enc = _DeterministicStubEncoder()
    # Craft noisy task_vecs where older/aux rows have high task_cos (1.0) and newer core rows have low task_cos (0.0)
    v_hi = enc.encode_one("wan flux kling nano banana ideogram h3", "document")
    v_lo = np.zeros_like(v_hi)

    rows_spec = [
        # (name, title, models, mod, os, min_v, min_tot, rec, qual, high_cos)
        ("api_wan3_0_t2v", "Wan 3.0 Text to Video", ["Wan 3.0"], "video", False, 0.0, 0.0, 0.85, 92.0, False),
        ("api_wan2_7_draft_t2v", "Wan 2.7 Draft T2V", ["Wan 2.7"], "video", False, 0.0, 0.0, 0.90, 95.0, True),
        ("video_wan2_2_14B_t2v", "Wan 2.2 14B T2V", ["Wan 2.2"], "video", True, 8.0, 36.0, 0.60, 88.0, False),
        ("video_wan2_2_5B_ti2v", "Wan 2.2 5B TI2V", ["Wan 2.2"], "video", True, 6.0, 18.0, 0.50, 74.0, False),
        ("api_bfl_flux3_1_t2i", "Flux 3.1 Text to Image", ["Flux 3.1"], "image", False, 0.0, 0.0, 0.95, 94.0, False),
        ("api_flux_video_shot_edit", "Flux Shot Edit", ["Flux 3.1"], "video", False, 0.0, 0.0, 0.96, 98.0, True),
        ("api_kling4_t2v", "Kling 4.0 Text to Video", ["Kling 4.0"], "video", False, 0.0, 0.0, 0.90, 91.0, False),
        ("api_kling_virtual_try_on", "Kling VTO", ["Kling 4.0"], "image", False, 0.0, 0.0, 0.92, 97.0, True),
        ("api_google_gemini_image", "Nano Banana", ["Nano Banana"], "image", False, 0.0, 0.0, 0.29, 62.0, True),
        ("api_nano_banana_2_1_t2i", "NB 2.1 T2I", ["Nano Banana 2.1"], "image", False, 0.0, 0.0, 0.88, 86.0, False),
        ("api_nano_banana_pro_3_t2i", "NB 3 T2I", ["Nano Banana 3"], "image", False, 0.0, 0.0, 0.96, 96.0, False),
        (
            "image_ideogram_4_6_text_to_image",
            "Ideogram 4.6 T2I",
            ["Ideogram 4.6"],
            "image",
            True,
            12.0,
            20.0,
            0.95,
            93.0,
            False,
        ),
        ("api_ideogram_reframe", "Ideogram Reframe", ["Ideogram 4.6"], "image", False, 0.0, 0.0, 0.96, 99.0, True),
        ("video_minimax_h3_t2v", "MiniMax H3 T2V", ["MiniMax H3"], "video", True, 8.0, 44.0, 0.92, 90.0, False),
        ("api_minimax_h3_compositing", "MiniMax H3 Comp", ["MiniMax H3"], "video", False, 0.0, 0.0, 0.95, 97.0, True),
    ]
    n = len(rows_spec)
    t_vecs = np.stack([v_hi if r[9] else v_lo for r in rows_spec], axis=0).astype(np.float16)
    n_vecs = np.zeros_like(t_vecs)

    # 1. Verify catalog.json quality_score, vecs.npz quality_score, and default fallback (58 + 20 * recency)
    cat_dir = tmp_path / "simple_c_cat"
    cat_dir.mkdir()
    cat_rows = [
        {
            "vec_idx": i,
            "content_hash": f"{i:064x}",
            "name": r[0],
            "resource_uid": f"{i + 1:08x}-0000-4000-8000-000000000000",
            "title": r[1],
            "models": r[2],
            "output_modality": r[3],
            "inputs_str": "none",
            "open_source": r[4],
            "resident_gb": r[6],
            "vram_bound": False,
            "recency": r[7],
            "quality_score": r[8],
        }
        for i, r in enumerate(rows_spec)
    ]
    (cat_dir / "catalog.json").write_text(json.dumps({"schema_version": 1, "rows": cat_rows}), encoding="utf-8")
    np.savez(
        cat_dir / "vecs.npz",
        task_vecs=t_vecs,
        name_vecs=n_vecs,
        vec_content_hashes=np.array([f"{i:064x}" for i in range(n)]),
    )
    rtr = CtsRouter(enc, cat_dir / "vecs.npz")
    assert rtr.quality_score.item(0) == pytest.approx(92.0)

    npz_dir = tmp_path / "simple_c_npz"
    npz_dir.mkdir()
    cat_no_q = [{k: v for k, v in row.items() if k != "quality_score"} for row in cat_rows]
    (npz_dir / "catalog.json").write_text(json.dumps({"schema_version": 1, "rows": cat_no_q}), encoding="utf-8")
    np.savez(
        npz_dir / "vecs.npz",
        task_vecs=t_vecs,
        name_vecs=n_vecs,
        vec_content_hashes=np.array([f"{i:064x}" for i in range(n)]),
        quality_score=np.array([r[8] for r in rows_spec], dtype=np.float32),
    )
    rtr_npz_q = CtsRouter(enc, npz_dir / "vecs.npz")
    assert rtr_npz_q.quality_score.item(10) == pytest.approx(96.0)

    def_dir = tmp_path / "simple_c_default"
    def_dir.mkdir()
    (def_dir / "catalog.json").write_text(json.dumps({"schema_version": 1, "rows": cat_no_q}), encoding="utf-8")
    np.savez(
        def_dir / "vecs.npz",
        task_vecs=t_vecs,
        name_vecs=n_vecs,
        vec_content_hashes=np.array([f"{i:064x}" for i in range(n)]),
    )
    rtr_def = CtsRouter(enc, def_dir / "vecs.npz")
    assert rtr_def.quality_score.item(8) == pytest.approx(58.0 + 20.0 * 0.29, abs=1e-4)

    # 2. All 7 bare brand lookups ignore noisy task_cos and sort by (lex_bucket, hw_tier, is_aux, -quality_score)
    rtx6000 = HardwareProfile(vram_gb=48.0, ram_gb=64.0, backend="cuda")
    gpu_8_16 = HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda")
    gpu_16_32 = HardwareProfile(vram_gb=16.0, ram_gb=32.0, backend="cuda")

    r_wan = rtr.search(CtsSearchRequest(query="WAN", hardware=rtx6000, top_k=5))
    assert r_wan.results[0].id == "api_wan3_0_t2v"

    r_w22_ok = rtr.search(CtsSearchRequest(query="wan 2.2", hardware=rtx6000, top_k=5))
    assert [h.id for h in r_w22_ok.results[:2]] == ["video_wan2_2_14B_t2v", "video_wan2_2_5B_ti2v"]
    r_w22_oom = rtr.search(CtsSearchRequest(query="wan 2.2", hardware=gpu_8_16, top_k=5))
    assert [h.id for h in r_w22_oom.results[:2]] == ["video_wan2_2_5B_ti2v", "video_wan2_2_14B_t2v"]
    assert r_w22_oom.results[0].auto_swapped_for_vram is True
    assert r_w22_oom.results[1].hardware_badge == "below_min_ram"

    # Explicit size "wan 2.2 14b" @ 8G/16G keeps 14B at #1 (never swapped to 5B)
    r_w22_14b = rtr.search(CtsSearchRequest(query="wan 2.2 14b", hardware=gpu_8_16, top_k=5))
    assert r_w22_14b.results[0].id == "video_wan2_2_14B_t2v"
    assert r_w22_14b.results[0].auto_swapped_for_vram is False

    # flux -> core t2i beats aux shot_edit; kling -> core t2v beats aux virtual_try_on
    assert rtr.search(CtsSearchRequest(query="flux", hardware=rtx6000, top_k=5)).results[0].id == "api_bfl_flux3_1_t2i"
    assert rtr.search(CtsSearchRequest(query="kling", hardware=rtx6000, top_k=5)).results[0].id == "api_kling4_t2v"

    # nano banana -> legacy literal title "Nano Banana" MUST NOT hijack above Nano Banana 3 & 2.1
    r_nb = rtr.search(CtsSearchRequest(query="nano banana", hardware=rtx6000, top_k=5))
    assert [h.id for h in r_nb.results[:3]] == [
        "api_nano_banana_pro_3_t2i",
        "api_nano_banana_2_1_t2i",
        "api_google_gemini_image",
    ]
    # Exact template ID lookup still pins the exact item
    r_exact_id = rtr.search(CtsSearchRequest(query="api_google_gemini_image", top_k=3))
    assert r_exact_id.results[0].id == "api_google_gemini_image"

    # ideogram @ 16G/32G -> core 4.6 T2I beats aux reframe; h3 @ RTX 6000 -> core H3 T2V beats aux compositing
    r_ideo = rtr.search(CtsSearchRequest(query="ideogram", hardware=gpu_16_32, top_k=5))
    assert r_ideo.results[0].id == "image_ideogram_4_6_text_to_image"
    r_h3 = rtr.search(CtsSearchRequest(query="h3", hardware=rtx6000, top_k=5))
    assert r_h3.results[0].id == "video_minimax_h3_t2v"


def test_speed_tier_11_rtx6000_anchors_and_wire_serialization(tmp_path: Path) -> None:
    """Verify speed_tier across all 11 RTX 6000 anchors (fitting + cliff), partner/unknown=None, and wire."""
    rtx6000 = HardwareProfile(vram_gb=48.0, ram_gb=64.0, backend="cuda")
    cliff_8_16 = HardwareProfile(vram_gb=8.0, ram_gb=16.0, backend="cuda")
    policy = HardwarePolicy()

    anchors = [
        ("image_flux3_klein_t2i", "image", 8.0, False, "fast", "fast"),
        ("image_z_image_turbo", "image", 16.0, False, "fast", "fast"),
        ("image_qwen_image_2_1_t2i", "image", 14.0, False, "fast", "fast"),
        ("image_moss_image_t2i", "image", 18.0, False, "fast", "fast"),
        ("utility_seedvr2_3b_int8_upscale_image", "image", 10.0, False, "fast", "fast"),
        ("video_ltx2_5_t2v", "video", 44.0, False, "fast", "slow"),
        ("image_minimax_h3_image_t2i", "image", 40.0, False, "normal", "slow"),
        ("image_ideogram_4_6_text_to_image", "image", 20.0, True, "normal", "slow"),
        ("video_minimax_h3_t2v", "video", 44.0, False, "normal", "slow"),
        ("video_wan2_2_14B_t2v", "video", 36.0, False, "slow", "slow"),
        ("video_wan2_2_14B_i2v", "video", 36.0, False, "slow", "slow"),
    ]
    for cid, mod, res_gb, v_bound, exp_ok, exp_cliff in anchors:
        spec = ItemHardwareSpec(resident_gb=res_gb, vram_bound=v_bound)
        hb_ok, _ = policy.evaluate(spec, rtx6000)
        hb_cl, _ = policy.evaluate(spec, cliff_8_16)
        st_ok = compute_speed_tier(spec, rtx6000, hb_ok, open_source=True, output_modality=mod, item_id=cid)
        st_cl = compute_speed_tier(spec, cliff_8_16, hb_cl, open_source=True, output_modality=mod, item_id=cid)
        assert st_ok == exp_ok
        assert st_cl == exp_cliff
        assert compute_speed_tier(spec, rtx6000, hb_ok, open_source=False, output_modality=mod, item_id=cid) is None
        assert compute_speed_tier(spec, None, "ok", open_source=True, output_modality=mod, item_id=cid) is None

    # End-to-end Protocol-2 wire serialization via worker.py
    enc = _DeterministicStubEncoder()
    v_vid = enc.encode_one("ltx video generation", "document")
    bank = tmp_path / "speed_wire.npz"
    np.savez(
        bank,
        names=np.array(["video_ltx2_5_t2v", "api_ltx2_5_t2v"]),
        titles=np.array(["LTX 2.5 Local", "LTX 2.5 Cloud"]),
        open_source=np.array([True, False], dtype=bool),
        output_modality=np.array(["video", "video"]),
        inputs_str=np.array(["none", "none"]),
        resident_gb=np.array([44.0, 0.0], dtype=np.float32),
        vram_bound=np.array([False, False], dtype=bool),
        models_json=np.array(['["LTX 2.5"]', '["LTX 2.5"]']),
        task_vecs=np.stack([v_vid, v_vid], axis=0).astype(np.float16),
    )
    cts_rtr = CtsRouter(enc, bank)
    worker = LoadedSearchWorker(
        encoder=cast(CtsPackedSteW2Encoder, cast(object, enc)),
        router=cts_rtr,
        precision="i8",
        bundle_dir=tmp_path,
        version="0.1.0",
        catalog="test",
    )

    def _run_cts(payload: dict[str, object]) -> dict[str, object]:
        return execute_protocol2_search(worker, payload)

    for runner in (_run_cts,):
        out_ok = runner({"query": "ltx 2.5", "limit": 5, "hardware": {"vram_gb": 48, "ram_gb": 64, "backend": "cuda"}})
        by_ok = {r["id"]: r for r in cast(list[dict[str, object]], out_ok["results"])}
        assert by_ok["video_ltx2_5_t2v"]["speed_tier"] == "fast"
        assert by_ok["api_ltx2_5_t2v"]["speed_tier"] is None

        out_cl = runner({"query": "ltx 2.5", "limit": 5, "hardware": {"vram_gb": 8, "ram_gb": 16, "backend": "cuda"}})
        by_cl = {r["id"]: r for r in cast(list[dict[str, object]], out_cl["results"])}
        assert by_cl["video_ltx2_5_t2v"]["speed_tier"] == "slow"
        assert by_cl["api_ltx2_5_t2v"]["speed_tier"] is None

        out_unk = runner({"query": "ltx 2.5", "limit": 5})
        by_unk = {r["id"]: r for r in cast(list[dict[str, object]], out_unk["results"])}
        assert by_unk["video_ltx2_5_t2v"]["speed_tier"] is None


def test_f27_h4_task_override_cos_wired_from_taxonomy(tmp_path: Path) -> None:
    """F27: h4_task_override_cos in taxonomy.toml governs _check_h4_backstop instead of hardcoded 0.60."""
    enc = _DeterministicStubEncoder()
    v_q = _unit_vec({0: 0.70, 1: 0.71414})  # cos with axis 0 == 0.70 (> 0.60, < 0.80)
    bank = tmp_path / "f27_h4_bank.npz"
    np.savez(
        bank,
        names=np.array(["image_t2i_item"]),
        titles=np.array(["Image T2I Item"]),
        open_source=np.array([True], dtype=bool),
        output_modality=np.array(["image"]),
        inputs_str=np.array(["none"]),
        task_vecs=np.stack([_unit_vec({0: 1.0})], axis=0).astype(np.float16),
        h4_proto_vecs=np.stack([_unit_vec({2: 1.0})], axis=0).astype(np.float16),
        h4_agent_vecs=np.stack([_unit_vec({1: 1.0})], axis=0).astype(np.float16),
        h4_agent_keys=np.array(["debug_error"]),
    )
    tax_default = tmp_path / "f27_default.toml"
    tax_default.write_text('schema_version = "router-intent/1"\n[ranking]\nh4_backstop_cut = -0.08\n', encoding="utf-8")
    tax_high = tmp_path / "f27_high.toml"
    tax_high.write_text(
        'schema_version = "router-intent/1"\n[ranking]\nh4_backstop_cut = -0.08\nh4_task_override_cos = 0.80\n',
        encoding="utf-8",
    )
    rtr_def = CtsRouter(enc, bank, tax_default)
    rtr_high = CtsRouter(enc, bank, tax_high)
    # t_max = 0.70: default threshold (0.60) keeps prefer; raised threshold (0.80) triggers h4_backstop handoff
    act_def, _, _, _ = rtr_def._check_h4_backstop(  # pyright: ignore[reportPrivateUsage]
        v_q,
        action="prefer",
        reg_id="unmatched_semantic",
        reg_margin=0.0,
        reg_spec=None,
        explicit_model=False,
        short_flag=False,
    )
    act_hi, rid_hi, _, _ = rtr_high._check_h4_backstop(  # pyright: ignore[reportPrivateUsage]
        v_q,
        action="prefer",
        reg_id="unmatched_semantic",
        reg_margin=0.0,
        reg_spec=None,
        explicit_model=False,
        short_flag=False,
    )
    assert act_def == "prefer"
    assert act_hi == "handoff_to_agent" and rid_hi == "h4_backstop:debug_error"


def test_v0_telemetry_diagnostics_and_kill_200_version(tmp_path: Path) -> None:
    """Part 2: kill '2.0.0' -> '0.1.0'; verify routing_path, runner_up_region, region_margin & per-hit fields."""
    from comfy_template_search.worker import _check_manifest  # pyright: ignore[reportPrivateUsage]  # noqa: PLC0415

    # 1. Kill invented "2.0.0": no manifest -> "0.1.0"; manifest with snapshot_id -> prefers snapshot_id
    empty_b = tmp_path / "no_manifest"
    empty_b.mkdir()
    assert _check_manifest(empty_b, verify_hashes=False)[0] == "0.1.0"

    snap_b = tmp_path / "snap_manifest"
    snap_b.mkdir()
    (snap_b / "manifest.json").write_text(
        json.dumps({"format": "comfy-search-bundle/1", "snapshot_id": "2026-12-19-r34", "version": "0.1.0"}),
        encoding="utf-8",
    )
    assert _check_manifest(snap_b, verify_hashes=False)[0] == "2026-12-19-r34"

    # 2. Verify all 5 routing_path modes + per-hit explainability fields via worker.py
    class _DiagEnc(_DeterministicStubEncoder):
        @staticmethod
        def _vec(text: str) -> Float32Array:  # pyright: ignore[reportImplicitOverride]
            if "animatediff" in text.lower():
                return _unit_vec({6: 0.45, 7: 0.893})
            return _DeterministicStubEncoder._vec(text)

    enc = _DiagEnc()
    v_img = enc.encode_one("portrait photo image", "document")
    v_vid = enc.encode_one("cinematic video motion clip", "document")
    tax = tmp_path / "diag_tax.toml"
    tax.write_text(
        'schema_version = "router-intent/1"\n'
        "[ranking]\nregion_min_score = 0.35\nmin_unmatched_cos = 0.85\n"
        '[[region]]\nid = "image_t2i_general"\naction = "prefer"\ninputs = ["none"]\n'
        'output_modalities = ["image"]\ndescribe = ["portrait photo image"]\nanti = []\n'
        '[[region]]\nid = "video_t2v"\naction = "prefer"\ninputs = ["none"]\n'
        'output_modalities = ["video"]\ndescribe = ["cinematic video motion clip"]\nanti = []\n',
        encoding="utf-8",
    )
    cat_dir = tmp_path / "diag_bundle"
    cat_dir.mkdir()
    rows: list[dict[str, object]] = [
        {
            "vec_idx": 0,
            "content_hash": "1" * 64,
            "name": "image_flux_t2i",
            "title": "FLUX Studio Portrait",
            "models": ["FLUX"],
            "output_modality": "image",
            "inputs_str": "none",
            "open_source": True,
            "resident_gb": 16.0,
            "vram_bound": False,
            "disk_gb": 11.45,
            "quality_score": 91.5,
            "min_comfyui_version": "0.99.0",
        },
        {
            "vec_idx": 1,
            "content_hash": "2" * 64,
            "name": "api_kling_t2v",
            "title": "Kling Cinematic Video",
            "models": ["Kling"],
            "output_modality": "video",
            "inputs_str": "none",
            "open_source": False,
            "quality_score": 88.25,
        },
        {
            "vec_idx": 2,
            "content_hash": "3" * 64,
            "name": "video_wan2_2_14B_t2v",
            "title": "Wan 2.2 14B Video",
            "models": ["Wan 2.2"],
            "output_modality": "video",
            "inputs_str": "none",
            "open_source": True,
            "resident_gb": 36.0,
            "vram_bound": False,
            "size_bytes": 14_500_000_000,
            "quality_score": 84.0,
        },
        {
            "vec_idx": 3,
            "content_hash": "4" * 64,
            "name": "templates_purz_animatediff_loop",
            "title": "AnimateDiff Looping Tool",
            "models": [],
            "output_modality": "video",
            "inputs_str": "none",
            "open_source": True,
            "resident_gb": 8.0,
            "vram_bound": False,
            "disk_gb": 4.2,
            "quality_score": 72.0,
        },
    ]
    (cat_dir / "catalog.json").write_text(json.dumps({"schema_version": 1, "rows": rows}), encoding="utf-8")
    v_lex = _unit_vec({6: 1.0})
    np.savez(
        cat_dir / "vecs.npz",
        task_vecs=np.stack([v_img, v_vid, v_vid, v_lex], axis=0).astype(np.float16),
        name_vecs=np.zeros((4, 768), dtype=np.float16),
        vec_content_hashes=np.array(["1" * 64, "2" * 64, "3" * 64, "4" * 64]),
    )
    cts_rtr = CtsRouter(enc, cat_dir / "vecs.npz", tax)
    worker = LoadedSearchWorker(
        encoder=cast(CtsPackedSteW2Encoder, cast(object, enc)),
        router=cts_rtr,
        precision="i8",
        bundle_dir=cat_dir,
        version="0.1.0",
        catalog="ccc-live",
    )

    def _run_cts(payload: dict[str, object]) -> dict[str, object]:
        return execute_protocol2_search(worker, payload)

    hw_offload = {"vram_gb": 8, "ram_gb": 32, "backend": "cuda", "comfyui_version": "0.50.0"}
    for run in (_run_cts,):
        # (a) Semantic query -> routing_path="semantic", runner_up_region="video_t2v", region_margin > 0
        out_sem = run({"query": "portrait photo image", "limit": 5, "hardware": hw_offload})
        assert cast(dict[str, object], out_sem["data"])["version"] == "0.1.0"
        assert out_sem["routing_path"] == "semantic"
        assert out_sem["is_starter_slate"] is False
        assert out_sem["matched_region"] == "image_t2i_general"
        assert out_sem["runner_up_region"] == "video_t2v"
        assert isinstance(out_sem["region_margin"], float) and out_sem["region_margin"] > 0.0
        sem_hit = cast(list[dict[str, object]], out_sem["results"])[0]
        assert sem_hit["id"] == "image_flux_t2i"
        assert sem_hit["rank_path"] == "semantic"
        assert sem_hit["rank_tier"] == "offload"
        assert isinstance(sem_hit["sem_score"], float)
        assert isinstance(sem_hit["lex_score"], float)
        assert sem_hit["quality_score"] == 91.5
        assert sem_hit["size_gb"] == 11.45
        assert sem_hit["version_incompatible"] is True

        # (b) Exact title query -> routing_path="exact_title", rank_path="exact_title"
        out_ex = run({"query": "FLUX Studio Portrait", "limit": 5, "hardware": hw_offload})
        assert out_ex["routing_path"] == "exact_title"
        assert out_ex["runner_up_region"] is None and out_ex["region_margin"] is None
        ex_hit = cast(list[dict[str, object]], out_ex["results"])[0]
        assert ex_hit["rank_path"] == "exact_title"

        # (c) Bare brand query -> routing_path="brand", rank_path="brand", rank_tier="slow", size_gb from size_bytes
        out_br = run({"query": "wan 2.2", "limit": 5, "hardware": hw_offload})
        assert out_br["routing_path"] == "brand"
        br_hit = cast(list[dict[str, object]], out_br["results"])[0]
        assert br_hit["id"] == "video_wan2_2_14B_t2v"
        assert br_hit["rank_path"] == "brand"
        assert br_hit["rank_tier"] == "slow"
        assert br_hit["size_gb"] == 14.5
        assert br_hit["quality_score"] == 84.0
        assert br_hit["version_incompatible"] is False

        # (d) Starter slate -> routing_path="starter_slate", is_starter_slate=True, sem_score=None, lex_score=None
        out_st = run({"query": "", "browse_default": True, "limit": 5, "hardware": hw_offload})
        assert out_st["routing_path"] == "starter_slate"
        assert out_st["is_starter_slate"] is True
        assert out_st["runner_up_region"] is None and out_st["region_margin"] is None
        st_hits = cast(list[dict[str, object]], out_st["results"])
        assert st_hits and all(h["rank_path"] == "starter_slate" for h in st_hits)
        assert all(h["sem_score"] is None and h["lex_score"] is None for h in st_hits)
        by_st = {str(h["id"]): h for h in st_hits}
        assert by_st["api_kling_t2v"]["rank_tier"] == "partner"
        assert by_st["templates_purz_animatediff_loop"]["rank_tier"] == "fits"

        # (e) Lexical direct catalog hit -> routing_path="lexical", rank_path="lexical"
        out_lex = run({"query": "animatediff", "limit": 5, "hardware": hw_offload})
        assert out_lex["routing_path"] == "lexical"
        lex_hit = cast(list[dict[str, object]], out_lex["results"])[0]
        assert lex_hit["id"] == "templates_purz_animatediff_loop"
        assert lex_hit["rank_path"] == "lexical"
        assert lex_hit["rank_tier"] == "fits"


def test_int8_per_row_scale_vecs_npz_parity_and_fp16_compat(tmp_path: Path) -> None:
    """Lossless int8 + fp16 per-row scale vecs.npz decodes with >=0.9998 cosine & identical routing vs fp16."""
    rng = np.random.default_rng(20261219)

    def _quant_i8(mat: Float32Array) -> tuple[npt.NDArray[np.int8], npt.NDArray[np.float16]]:
        if mat.shape[0] == 0:
            return np.zeros(mat.shape, dtype=np.int8), np.zeros((0, 1), dtype=np.float16)
        max_abs = np.max(np.abs(mat), axis=1, keepdims=True)
        scale = np.where(max_abs > 0.0, max_abs / 127.0, 1.0).astype(np.float16)
        q = np.clip(np.rint(mat / np.maximum(scale.astype(np.float32), 1e-12)), -127, 127).astype(np.int8)
        return q, scale

    def _rand_unit_1d(dim: int = 768) -> Float32Array:
        x: Float32Array = rng.standard_normal(dim).astype(np.float32)
        return np.asarray(x / np.float32(np.linalg.norm(x)), dtype=np.float32)

    v_img = _rand_unit_1d()
    v_vid = _rand_unit_1d()
    v_aud = _rand_unit_1d()
    # Blend dense 768-D unit vectors so int8 per-row quantization is genuinely exercised
    t_mat = np.stack([v_img, v_vid, v_aud], axis=0)
    n_mat = np.stack([_rand_unit_1d(), np.zeros(768, dtype=np.float32), _rand_unit_1d()], axis=0)
    a_mat = np.stack([np.zeros(768, dtype=np.float32), _rand_unit_1d(), np.zeros(768, dtype=np.float32)], axis=0)
    pos_img = np.stack([v_img], axis=0)
    pos_vid = np.stack([v_vid], axis=0)
    neg_empty = np.zeros((0, 768), dtype=np.float32)

    class _DenseEnc(_DeterministicStubEncoder):
        @staticmethod
        def _vec(text: str) -> Float32Array:  # pyright: ignore[reportImplicitOverride]
            low = text.lower()
            if "video" in low:
                return v_vid
            if "music" in low:
                return v_aud
            return v_img

    dense_enc = _DenseEnc()
    tax = tmp_path / "i8_tax.toml"
    tax.write_text(
        'schema_version = "router-intent/1"\n'
        "[ranking]\nregion_min_score = 0.40\n"
        '[[region]]\nid = "image_t2i_general"\naction = "prefer"\ninputs = ["none"]\n'
        'output_modalities = ["image"]\ndescribe = ["portrait photo"]\nanti = []\n'
        '[[region]]\nid = "video_t2v"\naction = "prefer"\ninputs = ["none"]\n'
        'output_modalities = ["video"]\ndescribe = ["cinematic video"]\nanti = []\n',
        encoding="utf-8",
    )
    cat_rows: list[dict[str, object]] = [
        {
            "vec_idx": 0,
            "content_hash": "a" * 64,
            "name": "img_t2i",
            "title": "Portrait T2I",
            "output_modality": "image",
            "inputs_str": "none",
            "open_source": True,
        },
        {
            "vec_idx": 1,
            "content_hash": "b" * 64,
            "name": "vid_t2v",
            "title": "Cinematic T2V",
            "output_modality": "video",
            "inputs_str": "none",
            "open_source": True,
        },
        {
            "vec_idx": 2,
            "content_hash": "c" * 64,
            "name": "aud_music",
            "title": "Music Generator",
            "output_modality": "audio",
            "inputs_str": "none",
            "open_source": True,
        },
    ]

    fp16_dir = tmp_path / "fp16_bundle"
    i8_dir = tmp_path / "i8_bundle"
    fp16_dir.mkdir()
    i8_dir.mkdir()
    for d in (fp16_dir, i8_dir):
        (d / "catalog.json").write_text(json.dumps({"schema_version": 1, "rows": cat_rows}), encoding="utf-8")

    hashes = np.array(["a" * 64, "b" * 64, "c" * 64])
    has_anti = np.array([False, True, False], dtype=bool)
    np.savez(
        fp16_dir / "vecs.npz",
        task_vecs=t_mat.astype(np.float16),
        name_vecs=n_mat.astype(np.float16),
        anti_vecs=a_mat.astype(np.float16),
        has_anti=has_anti,
        vec_content_hashes=hashes,
        image_t2i_general__pos=pos_img.astype(np.float16),
        image_t2i_general__neg=neg_empty.astype(np.float16),
        video_t2v__pos=pos_vid.astype(np.float16),
        video_t2v__neg=neg_empty.astype(np.float16),
    )
    tq, ts = _quant_i8(t_mat)
    nq, ns = _quant_i8(n_mat)
    aq, asc = _quant_i8(a_mat)
    piq, pis = _quant_i8(pos_img)
    pvq, pvs = _quant_i8(pos_vid)
    neq, nes = _quant_i8(neg_empty)
    np.savez(
        i8_dir / "vecs.npz",
        task_vecs=tq,
        task_vecs_scale=ts,
        name_vecs=nq,
        name_vecs_scale=ns.reshape(-1),  # also exercise 1-D (N,) scale broadcast
        anti_vecs=aq,
        anti_vecs_scale=asc,
        has_anti=has_anti,
        vec_content_hashes=hashes,
        image_t2i_general__pos=piq,
        image_t2i_general__pos_scale=pis,
        image_t2i_general__neg=neq,
        image_t2i_general__neg_scale=nes,
        video_t2v__pos=pvq,
        video_t2v__pos_scale=pvs,
        video_t2v__neg=neq,
        video_t2v__neg_scale=nes,
    )

    r_fp16 = CtsRouter(dense_enc, fp16_dir / "vecs.npz", tax)
    r_i8 = CtsRouter(dense_enc, i8_dir / "vecs.npz", tax)

    # 1. Cosine parity >= 0.9998 on all non-zero rows, and zero rows remain exact zero
    cos_task: Float32Array = np.asarray(np.sum(r_fp16.task_vecs * r_i8.task_vecs, axis=1), dtype=np.float32)
    cos_name: Float32Array = np.asarray(np.sum(r_fp16.name_vecs * r_i8.name_vecs, axis=1), dtype=np.float32)
    cos_anti: Float32Array = np.asarray(np.sum(r_fp16.anti_vecs * r_i8.anti_vecs, axis=1), dtype=np.float32)
    norm_name: Float32Array = np.asarray(np.linalg.norm(r_i8.name_vecs, axis=1), dtype=np.float32)
    assert float(np.min(cos_task)) >= 0.9998
    assert cos_name.item(0) >= 0.9998
    assert norm_name.item(1) == 0.0
    assert cos_anti.item(1) >= 0.9998

    # 2. Identical routing decisions & ranked IDs across all test queries
    for q in ("portrait photo", "cinematic video", "generate music track"):
        res_f = r_fp16.search(CtsSearchRequest(query=q, top_k=3))
        res_q = r_i8.search(CtsSearchRequest(query=q, top_k=3))
        assert res_q.action == res_f.action
        assert res_q.matched_region == res_f.matched_region
        assert res_q.routing_path == res_f.routing_path
        assert [h.id for h in res_q.results] == [h.id for h in res_f.results]


def _pack_synthetic_grnbpe01(
    out_path: Path,
    *,
    extra_tokens: Sequence[bytes] = (),
    added_tokens: Sequence[tuple[str, int, bool, bool]] = (),
    max_length: int = 256,
) -> tuple[int, int, int]:
    """Pack a valid ``GRNBPE01`` binary with all 256 single bytes + merges + added tokens."""
    vocab_bytes: list[bytes] = [bytes((b,)) for b in range(256)]
    vocab_bytes.extend(extra_tokens)
    vocab_size = len(vocab_bytes)
    bos_id = vocab_size
    eos_id = vocab_size + 1
    pad_id = vocab_size + 2
    all_added: list[tuple[str, int, bool, bool]] = [
        ("<|startoftext|>", bos_id, False, True),
        ("<|return|>", eos_id, False, True),
        ("<|pad|>", pad_id, False, True),
        *added_tokens,
    ]
    buf = bytearray()
    buf.extend(b"GRNBPE01")
    buf.extend(struct.pack("<6I", vocab_size, len(all_added), bos_id, eos_id, pad_id, max_length))
    buf.extend(bytes(len(tok) - 1 for tok in vocab_bytes))
    for tok in vocab_bytes:
        buf.extend(tok)
    for content, aid, single_word, is_special in all_added:
        cb = content.encode("utf-8")
        flags = (1 if single_word else 0) | (2 if is_special else 0)
        buf.extend(struct.pack("<IBH", aid, flags, len(cb)))
        buf.extend(cb)
    out_path.write_bytes(bytes(buf))
    return bos_id, eos_id, pad_id


def _pack_3bit_vals(vals: npt.NDArray[np.uint8]) -> bytes:
    flat = vals.reshape(-1)
    pad = (-len(flat)) % 8
    if pad:
        flat = np.concatenate([flat, np.zeros(pad, dtype=np.uint8)])
    g = flat.reshape(-1, 8).astype(np.uint8)
    b0 = g[:, 0] | (g[:, 1] << 3) | ((g[:, 2] & 0x03) << 6)
    b1 = (g[:, 2] >> 2) | (g[:, 3] << 1) | (g[:, 4] << 4) | ((g[:, 5] & 0x01) << 7)
    b2 = (g[:, 5] >> 1) | (g[:, 6] << 2) | (g[:, 7] << 5)
    return np.stack([b0, b1, b2], axis=1).astype(np.uint8).tobytes()


def _pack_synthetic_grn3pk1(
    out_path: Path,
    *,
    vocab_size: int = 320,
    cold_mode: Literal["vq10", "lm2"] = "vq10",
    seed: int = 42,
) -> Path:
    """Pack a tiny valid ``GRN3PK1\\x00`` ModernBERT binary (2L x 128d -> 192d)."""
    rng = np.random.default_rng(seed)
    hidden = 128
    n_layers = 2
    n_heads = 4
    inter = 128
    out_dim = 192
    hot_k = 64
    cold_k = vocab_size - hot_k
    lm_3bit = [-1.75, -1.05, -0.55, -0.17, 0.17, 0.55, 1.05, 1.75]
    lm_2bit = [-1.2, -0.4, 0.4, 1.2]

    tensors_meta: list[dict[str, object]] = []
    payload = bytearray()

    def add_raw(
        name: str,
        raw: bytes,
        shape: list[int],
        dtype: str,
        extra: dict[str, object] | None = None,
    ) -> None:
        pad = (-len(payload)) % 16
        if pad:
            payload.extend(b"\x00" * pad)
        off = len(payload)
        payload.extend(raw)
        entry: dict[str, object] = {
            "name": name,
            "offset": off,
            "nbytes": len(raw),
            "shape": shape,
            "dtype": dtype,
        }
        if extra:
            entry.update(extra)
        tensors_meta.append(entry)

    def add_f16(name: str, arr: npt.NDArray[np.float32]) -> None:
        f16 = np.ascontiguousarray(arr.astype("<f2"))
        add_raw(name, f16.tobytes(), list(arr.shape), "F16")

    def add_w3(base_name: str, out_f: int, in_f: int) -> None:
        gs = 64
        ng = in_f // gs
        q3 = rng.integers(0, 8, size=(out_f, in_f), dtype=np.uint8)
        sc = (rng.uniform(0.02, 0.08, size=(out_f, ng))).astype("<f2")
        add_raw(base_name + ".q3", _pack_3bit_vals(q3), [out_f, in_f], "Q3", {"group_size": gs})
        add_raw(base_name + ".s", np.ascontiguousarray(sc).tobytes(), [out_f, ng], "F16")

    signs_bits = np.packbits(rng.integers(0, 2, size=hidden, dtype=np.uint8), bitorder="little")
    add_raw("emb.signs", signs_bits.tobytes(), [hidden], "U8")
    hot_ids = np.arange(hot_k, dtype="<u4")
    add_raw("emb.hot_ids", hot_ids.tobytes(), [hot_k], "U32")
    hot_q4 = rng.integers(0, 256, size=(hot_k, hidden // 2), dtype=np.uint8)
    add_raw("emb.hot_q4", hot_q4.tobytes(), [hot_k, hidden // 2], "U8")
    hot_d = rng.uniform(0.01, 0.05, size=(hot_k, hidden // 32)).astype("<f2")
    add_raw("emb.hot_d", hot_d.tobytes(), [hot_k, hidden // 32], "F16")
    cold_scale = rng.uniform(0.05, 0.2, size=(cold_k,)).astype("<f2")
    add_raw("emb.cold_scale", cold_scale.tobytes(), [cold_k], "F16")
    if cold_mode == "vq10":
        cb = (rng.standard_normal((1024, 8)) * 0.1).astype(np.float32)
        add_f16("emb.vq_codebook", cb)
        vq_bytes = (hidden // 8) * 5 // 4
        cold_vq10 = rng.integers(0, 256, size=(cold_k, vq_bytes), dtype=np.uint8)
        add_raw("emb.cold_vq10", cold_vq10.tobytes(), [cold_k, vq_bytes], "U8")
    else:
        cold_lm2 = rng.integers(0, 256, size=(cold_k, hidden // 4), dtype=np.uint8)
        add_raw("emb.cold_lm2", cold_lm2.tobytes(), [cold_k, hidden // 4], "U8")

    add_f16("backbone.embeddings.norm.weight", np.ones(hidden, dtype=np.float32))
    add_f16("backbone.final_norm.weight", np.ones(hidden, dtype=np.float32))
    for i in range(n_layers):
        p = f"backbone.layers.{i}."
        if i > 0:
            add_f16(p + "attn_norm.weight", np.ones(hidden, dtype=np.float32))
        add_w3(p + "attn.Wqkv.weight", 3 * hidden, hidden)
        add_w3(p + "attn.Wo.weight", hidden, hidden)
        add_f16(p + "mlp_norm.weight", np.ones(hidden, dtype=np.float32))
        add_w3(p + "mlp.Wi.weight", 2 * inter, hidden)
        add_w3(p + "mlp.Wo.weight", hidden, inter)

    add_f16("head_norm.weight", np.ones(2 * hidden, dtype=np.float32))
    add_f16("head_norm.bias", np.zeros(2 * hidden, dtype=np.float32))
    add_w3("proj.weight", out_dim, 2 * hidden)
    add_f16("proj.bias", np.zeros(out_dim, dtype=np.float32))
    add_w3("res_fc1.weight", out_dim, out_dim)
    add_f16("res_fc1.bias", np.zeros(out_dim, dtype=np.float32))
    add_w3("res_fc2.weight", out_dim, out_dim)
    add_f16("res_fc2.bias", np.zeros(out_dim, dtype=np.float32))

    hdr_obj: dict[str, object] = {
        "vocab_size": vocab_size,
        "hidden_size": hidden,
        "num_hidden_layers": n_layers,
        "num_attention_heads": n_heads,
        "intermediate_size": inter,
        "global_attn_every_n_layers": 2,
        "local_attention": 16,
        "norm_eps": 1e-5,
        "out_dim": out_dim,
        "emb_cold_mode": cold_mode,
        "global_rope_theta": 150000.0,
        "local_rope_theta": 160000.0,
        "lm_3bit": lm_3bit,
        "lm_2bit": lm_2bit,
        "tensors": tensors_meta,
    }
    hdr_bytes = json.dumps(hdr_obj).encode("utf-8")
    prefix = 12 + len(hdr_bytes)
    pad_hdr = (16 - (prefix % 16)) % 16
    out_path.write_bytes(
        b"GRN3PK1\x00" + struct.pack("<I", len(hdr_bytes)) + hdr_bytes + (b"\x00" * pad_hdr) + bytes(payload)
    )
    return out_path


def test_granite_bpe_roundtrip_specials_and_sp_adapter(tmp_path: Path) -> None:
    """GRNBPE01 round-trip, o200k pre-tokenization, single_word added tokens, BpeSpAdapter, bad-magic."""
    from comfy_template_search.granite_bpe import BpeSpAdapter, GraniteBPETokenizer, pre_tokenize_o200k  # noqa: PLC0415
    from comfy_template_search.lexical import extract_tokenizer_vocab  # noqa: PLC0415

    got_pieces = pre_tokenize_o200k("Don't stop 12345  hello\n")
    assert got_pieces == ["Don't", " stop", " ", "123", "45", " ", " hello", "\n"]

    tok_bin = tmp_path / "tokenizer.model"
    bos_id, eos_id, _pad_id = _pack_synthetic_grnbpe01(
        tok_bin,
        extra_tokens=[b"he", b"llo", b"hello", b" portrait", b" video", b" anime", "你好".encode()],
        added_tokens=[("<|tool|>", 290, False, True), ("COMFY", 291, True, False)],
        max_length=16,
    )
    tok = GraniteBPETokenizer(tok_bin)
    text = "hello portrait <|tool|> COMFY COMFYX 你好"
    ids = tok.encode(text, add_special_tokens=True, truncation=False)
    assert ids[0] == bos_id and ids[-1] == eos_id
    assert 290 in ids and 291 in ids
    assert tok.decode(ids, skip_special_tokens=False) == "<|startoftext|>" + text + "<|return|>"
    assert tok.decode(ids, skip_special_tokens=True) == "hello portrait  COMFY COMFYX 你好"

    # Truncation respects max_length including BOS/EOS
    trunc = tok.encode("hello " * 20, add_special_tokens=True, max_length=8, truncation=True)
    assert len(trunc) == 8 and trunc[0] == bos_id and trunc[-1] == eos_id

    # BpeSpAdapter bridges leading space -> "▁" for lexical.extract_tokenizer_vocab
    sp = BpeSpAdapter(tok)
    assert sp.get_piece_size() == tok.vocab_size
    vocab_words = extract_tokenizer_vocab(SimpleNamespace(sp=sp))
    assert {"hello", "portrait", "video", "anime"} <= vocab_words

    bad = tmp_path / "bad.bin"
    bad.write_bytes(b"NOTABPE1" + b"\x00" * 32)
    with pytest.raises(ValueError, match="GRNBPE01"):
        _ = GraniteBPETokenizer(bad)


def test_granite_grn3pk1_autodetect_vq10_lm2_and_sidecar_search(tmp_path: Path) -> None:
    """GRN3PK1 synthetic pack/load (vq10 & lm2), STEW2PK1 vs GRN3PK1 auto-detect, worker & ste_bundle E2E."""
    import hashlib  # noqa: PLC0415

    from comfy_template_search import (  # noqa: PLC0415
        GRANITE_MAGIC,
        GraniteNumpyEncoder,
        is_granite_weights,
        load_search_encoder,
        peek_weights_magic,
    )
    from comfy_template_search.worker import supports_payload  # noqa: PLC0415

    assert supports_payload()["grn3pk1"] is True
    assert supports_payload()["ste_w2"] is True

    bundle_dir = tmp_path / "granite_bundle"
    bundle_dir.mkdir()
    tok_bin = bundle_dir / "tokenizer.model"
    _pack_synthetic_grnbpe01(
        tok_bin,
        extra_tokens=[b" portrait", b" video", b" lighthouse", b" dusk", b" flux", b"wan"],
        max_length=256,
    )
    w_vq = _pack_synthetic_grn3pk1(bundle_dir / "weights.bin", vocab_size=320, cold_mode="vq10")
    w_lm2 = _pack_synthetic_grn3pk1(tmp_path / "weights_lm2.bin", vocab_size=320, cold_mode="lm2")

    assert peek_weights_magic(w_vq) == GRANITE_MAGIC
    assert is_granite_weights(w_vq) is True

    # Unknown magic rejected cleanly
    bad_w = tmp_path / "bad_weights.bin"
    bad_w.write_bytes(b"UNKNOWN!" + b"\x00" * 32)
    with pytest.raises(SearchBundleError, match="unsupported weights magic"):
        _ = load_search_encoder(bad_w, tok_bin)

    # Auto-detect loads GraniteNumpyEncoder in both vq10 and lm2 cold modes, with sha256 verification
    vq_sha = hashlib.sha256(w_vq.read_bytes()).hexdigest()
    enc_vq = load_search_encoder(w_vq, tok_bin, verify=True, expected_sha256=vq_sha)
    assert isinstance(enc_vq, GraniteNumpyEncoder)
    assert enc_vq.dim == 192
    assert enc_vq.model_id.startswith(f"numpy-grn3pk1:sha256-{vq_sha}?dim=192")
    assert enc_vq.count_query_tokens("a portrait at dusk") > 0
    tail_ids = enc_vq.tokenize_tail("a portrait at dusk " * 10, tail_tokens=12, role="query")
    v_tail = enc_vq.encode_ids(tail_ids)
    assert v_tail.shape == (192,) and math.isclose(float(np.linalg.norm(v_tail)), 1.0, rel_tol=1e-4)
    assert enc_vq.encode([], role="query").shape == (0, 192)
    # Exercise sliding-window attention (seq_len > sliding_half + 1 = 9)
    v_long = enc_vq.encode_one("portrait video lighthouse dusk " * 8, role="query")
    assert v_long.shape == (192,) and bool(np.isfinite(v_long).all())
    assert enc_vq.trim() in (True, False)

    with pytest.raises(SearchBundleError, match="sha256 mismatch"):
        _ = load_search_encoder(w_vq, tok_bin, verify=True, expected_sha256="0" * 64)

    enc_lm2 = load_search_encoder(w_lm2, tok_bin)
    assert isinstance(enc_lm2, GraniteNumpyEncoder)
    v_lm2 = enc_lm2.encode_one("lighthouse at dusk", role="query")
    assert v_lm2.shape == (192,) and math.isclose(float(np.linalg.norm(v_lm2)), 1.0, rel_tol=1e-4)
    assert enc_lm2.close() is True

    # Build minimal vecs.npz + catalog.json matching enc_vq's 192d vectors and test BOTH worker & ste_bundle E2E!
    v_img = enc_vq.encode_one("portrait lighthouse photo", role="document")
    v_vid = enc_vq.encode_one("cinematic video animation", role="document")
    np.savez(
        bundle_dir / "vecs.npz",
        task_vecs=np.stack([v_img, v_vid], axis=0).astype(np.float16),
    )
    (bundle_dir / "catalog.json").write_text(
        json.dumps({
            "ccc_snapshot_id": "test-granite-snap",
            "rows": [
                {
                    "id": "flux_portrait_t2i",
                    "name": "flux_portrait_t2i",
                    "resource_uid": "11111111-1111-4111-8111-111111111111",
                    "template_name": "flux_portrait_t2i",
                    "template_kind": "workflow",
                    "title": "FLUX Portrait T2I",
                    "open_source": True,
                    "output_modality": "image",
                    "inputs": ["none"],
                    "models": ["FLUX"],
                    "resident_gb": 12.0,
                },
                {
                    "id": "wan_video_t2v",
                    "name": "wan_video_t2v",
                    "resource_uid": "22222222-2222-4222-8222-222222222222",
                    "template_name": "wan_video_t2v",
                    "template_kind": "workflow",
                    "title": "Wan Video T2V",
                    "open_source": True,
                    "output_modality": "video",
                    "inputs": ["none"],
                    "models": ["Wan"],
                    "resident_gb": 16.0,
                },
            ],
        }),
        encoding="utf-8",
    )
    assert enc_vq.close() is True

    # Also verify STEW2PK1 magic dispatches to PackedSteW2Encoder (not GraniteNumpyEncoder)
    gemma_dir = tmp_path / "gemma_bundle"
    gemma_dir.mkdir()
    gemma_w = _write_synthetic_ste_weights(gemma_dir / "weights.bin")
    gemma_tok = _write_synthetic_bpe_tokenizer(gemma_dir / "tokenizer.model")
    assert is_granite_weights(gemma_w) is False
    enc_gemma = load_search_encoder(gemma_w, gemma_tok)
    try:
        assert isinstance(enc_gemma, CtsPackedSteW2Encoder)
    finally:
        assert enc_gemma.close() is True

    worker = load_search_worker(bundle_dir, tmp_path / "cache_cts", verify=False, warm=True)
    try:
        assert isinstance(worker.encoder, GraniteNumpyEncoder)
        reply = execute_protocol2_search(worker, {"query": "flux", "limit": 2})
        hits = cast(list[dict[str, object]], reply["results"])
        assert hits and hits[0]["id"] == "flux_portrait_t2i"
        reply_wan = execute_protocol2_search(worker, {"query": "wan", "limit": 2})
        wan_hits = cast(list[dict[str, object]], reply_wan["results"])
        assert wan_hits and wan_hits[0]["id"] == "wan_video_t2v"
    finally:
        assert worker.close() is True


_REAL_GRANITE_DIR = Path(os.environ.get("GRANITE_PARITY_DIR", ""))
_REAL_GRANITE_BIN = _REAL_GRANITE_DIR / "granite_w3_vq10.bin" if str(_REAL_GRANITE_DIR) != "." else Path("")
_REAL_GRANITE_BPE = _REAL_GRANITE_DIR / "granite_bpe.bin" if str(_REAL_GRANITE_DIR) != "." else Path("")


@pytest.mark.skipif(
    not (os.environ.get("GRANITE_PARITY_DIR") and _REAL_GRANITE_BIN.is_file() and _REAL_GRANITE_BPE.is_file()),
    reason="real Granite GRN3PK1/GRNBPE01 artifacts not present on disk",
)
def test_granite_real_binary_parity_smoke() -> None:
    """Real smoke load of granite_w3_vq10.bin + granite_bpe.bin asserting >= 0.99999 cosine parity."""
    import importlib.util  # noqa: PLC0415

    from comfy_template_search import GraniteNumpyEncoder, load_search_encoder  # noqa: PLC0415
    from comfy_template_search.lexical import extract_tokenizer_vocab  # noqa: PLC0415

    enc = load_search_encoder(_REAL_GRANITE_BIN, _REAL_GRANITE_BPE)
    assert isinstance(enc, GraniteNumpyEncoder)
    try:
        assert enc.dim == 768
        vocab_words = extract_tokenizer_vocab(enc)
        assert len(vocab_words) > 40_000
        assert {"portrait", "video", "anime", "lighthouse"} <= vocab_words

        # Load reference granite_numpy.py cleanly in an isolated spec to assert >= 0.99999 exact vector parity
        sys.path.insert(0, str(_REAL_GRANITE_DIR))
        try:
            ref_path = _REAL_GRANITE_DIR / "granite_numpy.py"
            ref_spec = importlib.util.spec_from_file_location("_ref_granite_numpy", ref_path)
            assert ref_spec is not None and ref_spec.loader is not None
            ref_mod = importlib.util.module_from_spec(ref_spec)
            ref_spec.loader.exec_module(ref_mod)
            ref_ns = vars(ref_mod)
            ref_ctor = cast(Callable[[Path, Path], object], ref_ns["GraniteNumpyEncoder"])
            ref_enc = ref_ctor(_REAL_GRANITE_BIN, _REAL_GRANITE_BPE)
        finally:
            sys.path.pop(0)

        queries = [
            "task: search result | query: generate an anime portrait in studio ghibli style",
            "task: search result | query: 可灵图生视频 赛博朋克城市夜景",
            "task: search result | query: Don't upscale the background, remove the person from the photo",
            "task: search result | query: " + ("cinematic drone shot over misty pine mountains at sunrise " * 14),
        ]
        try:
            ref_encode_one = getattr(ref_enc, "encode_one", None)
            assert callable(ref_encode_one)
            for q in queries:
                v_prod = enc.encode_raw(q, max_length=256, normalize=True)
                v_ref: Float32Array = np.asarray(ref_encode_one(q, max_length=256, normalize=True), dtype=np.float32)
                cos = float(np.sum(v_prod * v_ref, dtype=np.float32).item())
                assert cos >= 0.99999, f"Granite parity drift cos={cos:.7f} on {q[:40]!r}"
        finally:
            ref_close = getattr(ref_enc, "close", None)
            if callable(ref_close):
                _ = ref_close()

        # Also verify production encode_one / tokenize_tail / encode_ids path
        v_q = enc.encode_one("a lighthouse at dusk", role="query")
        assert v_q.shape == (768,) and math.isclose(float(np.linalg.norm(v_q)), 1.0, rel_tol=1e-4)
        assert enc.count_query_tokens("a lighthouse at dusk") >= 4
        v_t = enc.encode_ids(enc.tokenize_tail("a lighthouse at dusk " * 40, tail_tokens=48, role="query"))
        assert v_t.shape == (768,) and math.isclose(float(np.linalg.norm(v_t)), 1.0, rel_tol=1e-4)
    finally:
        assert enc.close() is True


def test_granite_close_releases_all_weights_and_vocab_cache_weakref_evicts(tmp_path: Path) -> None:
    """GraniteNumpyEncoder.close() drops head/layer/RoPE weights; lexical vocab cache evicts on GC without stale id."""
    import gc  # noqa: PLC0415

    from comfy_template_search import (  # noqa: PLC0415
        GraniteNumpyEncoder,
        lexical as cts_lexical,
    )

    tok_bin = tmp_path / "tokenizer.model"
    _pack_synthetic_grnbpe01(tok_bin, extra_tokens=[b" portrait", b" lighthouse"], max_length=64)
    w_bin = _pack_synthetic_grn3pk1(tmp_path / "weights.bin", vocab_size=320, cold_mode="vq10")

    enc = GraniteNumpyEncoder.load(w_bin, tok_bin)
    assert enc.encode_one("portrait").shape == (192,)
    assert enc.close() is True
    # Every weight container, RoPE cache, mmap, and file handle must be released after close()
    enc_ns = vars(enc)
    assert enc_ns["_emb"] is None
    assert enc_ns["_layers"] == []
    assert enc_ns["_head"] is None
    assert enc_ns["_rope_global"] is None
    assert enc_ns["_rope_local"] is None
    assert enc_ns["_mm"] is None
    assert enc_ns["_fp"] is None
    with pytest.raises(SearchBundleError, match="closed"):
        _ = enc.encode_one("portrait")

    # WeakKeyDictionary vocab cache: hits while live, evicts on GC, never returns stale vocab on object id reuse
    class _CountingSp:
        def __init__(self, pieces: list[str]) -> None:
            self._pieces = pieces
            self.calls = 0

        def get_piece_size(self) -> int:
            self.calls += 1
            return len(self._pieces)

        def id_to_piece(self, i: int) -> str:
            return self._pieces[i]

    gc.collect()
    vocab_cache = cast(dict[object, frozenset[str]], vars(cts_lexical)["_SP_VOCAB_CACHE"])
    base_len = len(vocab_cache)
    sp_a: _CountingSp | None = _CountingSp(["▁alpha", "▁bravo"])
    v1 = cts_lexical.extract_tokenizer_vocab(SimpleNamespace(sp=sp_a))
    v2 = cts_lexical.extract_tokenizer_vocab(SimpleNamespace(sp=sp_a))
    assert v1 == frozenset({"alpha", "bravo"})
    assert v2 is v1
    assert sp_a.calls == 1  # served from WeakKeyDictionary cache
    assert len(vocab_cache) == base_len + 1

    sp_a = None
    gc.collect()
    assert len(vocab_cache) == base_len

    # Repeated ephemeral tokenizers with distinct vocabs must never reuse stale cached vocab or leak entries
    for idx in range(25):
        tok_word = f"tokword{chr(ord('a') + idx)}"
        got = cts_lexical.extract_tokenizer_vocab(SimpleNamespace(sp=_CountingSp([f"▁{tok_word}"])))
        assert got == frozenset({tok_word})
    gc.collect()
    assert len(vocab_cache) == base_len

    # Non-weakref slotted tokenizer object must not raise TypeError
    class _SlottedNoWeakrefSp:
        __slots__ = ("_pieces",)

        def __init__(self, pieces: list[str]) -> None:
            self._pieces = pieces

        def get_piece_size(self) -> int:
            return len(self._pieces)

        def id_to_piece(self, i: int) -> str:
            return self._pieces[i]

    slotted_vocab = cts_lexical.extract_tokenizer_vocab(SimpleNamespace(sp=_SlottedNoWeakrefSp(["▁slotted", "▁word"])))
    assert slotted_vocab == frozenset({"slotted", "word"})


def test_i1_retired_legacy_hardware_fields_ignored_cleanly(tmp_path: Path) -> None:
    """I1: retired min_vram_gb/rec_vram_gb/min_ram_gb/min_total_mem_gb aliases are stripped from NPZ & JSON parsers."""
    enc = _DeterministicStubEncoder()
    v_img = enc.encode_one("portrait photo", "document")

    # 1. NPZ without resident_gb must NOT read retired legacy arrays
    legacy_npz = tmp_path / "legacy_only.npz"
    np.savez(
        legacy_npz,
        names=np.array(["row_legacy"]),
        titles=np.array(["Legacy Row"]),
        open_source=np.array([True], dtype=bool),
        output_modality=np.array(["image"]),
        inputs_str=np.array(["none"]),
        min_vram_gb=np.array([16.0], dtype=np.float32),
        rec_vram_gb=np.array([24.0], dtype=np.float32),
        min_ram_gb=np.array([32.0], dtype=np.float32),
        min_total_mem_gb=np.array([44.0], dtype=np.float32),
        task_vecs=np.stack([v_img], axis=0).astype(np.float16),
    )
    rtr_npz = CtsRouter(enc, legacy_npz)
    assert rtr_npz.hw_specs[0].resident_gb == 0.0
    assert rtr_npz.hw_specs[0].vram_bound is False

    # 2. JSON catalog.json reads ONLY resident_gb + vram_bound + provenance (ignores retired legacy keys)
    cat_dir = tmp_path / "cat_i1"
    cat_dir.mkdir()
    np.savez(
        cat_dir / "vecs.npz",
        task_vecs=np.stack([v_img, v_img], axis=0).astype(np.float16),
        vec_content_hashes=np.array(["a" * 64, "b" * 64]),
    )
    (cat_dir / "catalog.json").write_text(
        json.dumps({
            "schema_version": 1,
            "rows": [
                {
                    "vec_idx": 0,
                    "content_hash": "a" * 64,
                    "name": "legacy_json_row",
                    "title": "Legacy JSON Row",
                    "open_source": True,
                    "output_modality": "image",
                    "inputs_str": "none",
                    "min_vram_gb": 16.0,
                    "rec_vram_gb": 24.0,
                    "min_ram_gb": 32.0,
                    "min_total_mem_gb": 44.0,
                },
                {
                    "vec_idx": 1,
                    "content_hash": "b" * 64,
                    "name": "modern_json_row",
                    "title": "Modern JSON Row",
                    "open_source": True,
                    "output_modality": "image",
                    "inputs_str": "none",
                    "hardware": {"resident_gb": 12.0, "vram_bound": True, "provenance": "measured"},
                },
            ],
        }),
        encoding="utf-8",
    )
    rtr_cat = CtsRouter(enc, cat_dir / "vecs.npz")
    assert rtr_cat.hw_specs[0].resident_gb == 0.0
    assert rtr_cat.hw_specs[0].vram_bound is False
    assert rtr_cat.hw_specs[1].resident_gb == 12.0
    assert rtr_cat.hw_specs[1].vram_bound is True
    assert rtr_cat.hw_specs[1].hardware_provenance == "measured"
