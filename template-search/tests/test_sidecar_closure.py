"""What the Desktop sidecar may import and which Python it parses on.

The sidecar runs on a build's own Python (3.10 and later) with ONLY numpy (zero pydantic, zero sentencepiece):
these tests fail when a module in ``comfy_template_search`` uses newer syntax, imports a package a ComfyUI build
may not have, or pulls in pydantic, typing_extensions, torch, transformers, sentence-transformers, sentencepiece,
or httpx, statically and in real loads and protocol-2 searches (both loopback HTTP and ``--stdio`` JSON-RPC).
"""

from __future__ import annotations

import ast
import contextlib
import http.client
import io
import json
import os
import queue
import struct
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import IO, cast

import numpy as np
import pytest

from comfy_template_search import FORMAT_ID as STE_FORMAT_ID, MAGIC as STE_MAGIC
from comfy_template_search.cli import build_sidecar_pyz
from comfy_template_search.worker import load_search_worker, serve_stdio_worker

TS_ROOT = Path(__file__).resolve().parents[1]
CTS_DIR = TS_ROOT / "src" / "comfy_template_search"

BANNED = (
    "torch",
    "transformers",
    "sentence_transformers",
    "sentencepiece",
    "pydantic",
    "typing_extensions",
    "httpx",
    "safetensors",
    "scipy",
    "anthropic",
    "tokenizers",
)
ALLOWED = {"numpy"}


def _is_type_checking_guard(test: ast.expr) -> bool:
    return (isinstance(test, ast.Name) and test.id == "TYPE_CHECKING") or (
        isinstance(test, ast.Attribute) and test.attr == "TYPE_CHECKING"
    )


def _collect_runtime_imports(tree: ast.AST) -> set[str]:
    found: set[str] = set()

    def _walk(node: ast.AST) -> None:
        if isinstance(node, ast.If) and _is_type_checking_guard(node.test):
            for stmt in node.orelse:
                _walk(stmt)
            return
        if isinstance(node, ast.Import):
            for alias in node.names:
                found.add(alias.name)
            return
        if isinstance(node, ast.ImportFrom):
            if node.level == 0 and node.module:
                found.add(node.module)
                for alias in node.names:
                    found.add(f"{node.module}.{alias.name}")
            return
        for child in ast.iter_child_nodes(node):
            _walk(child)

    _walk(tree)
    return found


def test_only_the_standard_library_and_numpy_in_comfy_template_search() -> None:
    py_files = sorted(CTS_DIR.glob("*.py"))
    assert len(py_files) == 12
    outside: set[str] = set()
    for p in py_files:
        for mod in _collect_runtime_imports(ast.parse(p.read_text(encoding="utf-8"))):
            top = mod.split(".")[0]
            if top != "comfy_template_search" and top not in sys.stdlib_module_names:
                outside.add(top)
    assert outside <= ALLOWED, outside - ALLOWED


def test_all_template_search_modules_parse_as_python_3_10() -> None:
    checked_dirs = (
        TS_ROOT / "src" / "comfy_template_search",
        TS_ROOT / "builder",
        TS_ROOT / "eval",
        TS_ROOT / "scripts",
        TS_ROOT / "comfy_search_weights",
    )
    count = 0
    for d in checked_dirs:
        for py_path in sorted(d.glob("*.py")):
            ast.parse(py_path.read_text(encoding="utf-8"), filename=str(py_path), feature_version=(3, 10))
            count += 1
    assert count >= 18


def test_zero_legacy_fta_imports_in_template_search() -> None:
    checked_dirs = (
        TS_ROOT / "src" / "comfy_template_search",
        TS_ROOT / "builder",
        TS_ROOT / "eval",
        TS_ROOT / "scripts",
        TS_ROOT / "comfy_search_weights",
    )
    for d in checked_dirs:
        for py_path in sorted(d.glob("*.py")):
            imps = _collect_runtime_imports(ast.parse(py_path.read_text(encoding="utf-8")))
            assert not any(m == "fta" or m.startswith("fta.") for m in imps), f"{py_path} imports fta: {imps}"


def test_imports_under_type_checking_never_run_so_are_not_counted() -> None:
    tree = ast.parse(
        "from typing import TYPE_CHECKING\n"
        "import json\n"
        "if TYPE_CHECKING:\n    from _typeshed import WriteableBuffer\n    import torch\n"
        "else:\n    import csv\n"
        "def f():\n    import numpy\n"
    )
    assert _collect_runtime_imports(tree) == {"typing", "typing.TYPE_CHECKING", "json", "csv", "numpy"}


def test_zipapp_is_deterministic_and_answers_supports(tmp_path: Path) -> None:
    out1 = tmp_path / "fta-sidecar-1.pyz"
    out2 = tmp_path / "fta-sidecar-2.pyz"
    rep1 = build_sidecar_pyz(out1)
    rep2 = build_sidecar_pyz(out2)
    assert rep1["bytes"] == rep2["bytes"]
    assert out1.read_bytes() == out2.read_bytes()

    done = subprocess.run([sys.executable, "-I", "-B", str(out1), "--supports"], capture_output=True, timeout=60)
    assert done.returncode == 0, done.stderr
    info = cast(dict[str, object], json.loads(done.stdout))
    assert info["event"] == "supports"
    assert info["protocol"] == 2
    assert info["accepts"] == {"major": 2, "min_minor": 0}
    assert info["grn3pk1"] is True
    assert info["ste_w2"] is True
    assert cast(dict[str, str], info["exit_codes"])["3"] == "runtime_unsupported"


@pytest.mark.parametrize(
    "argv",
    [
        [],
        ["--data", "x"],
        ["--threads", "0", "--data", "x", "--cache-dir", "y"],
        ["--bundle", "x", "--cache-dir", "y"],
    ],
)
def test_usage_errors_exit_2(tmp_path: Path, argv: list[str]) -> None:
    out = tmp_path / "fta-sidecar.pyz"
    build_sidecar_pyz(out)
    done = subprocess.run([sys.executable, "-I", "-B", str(out), *argv], capture_output=True, timeout=60)
    assert done.returncode == 2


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
    vocab_tokens = [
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
        "x",
        "q",
        "z",
        "y",
        "b",
        ":",
        "|",
        "2",
        "3",
        ".",
        "▁task",
        "▁search",
        "▁result",
        "▁query",
        "▁title",
        "▁none",
        "▁text",
        "▁photo",
        "▁video",
        "▁flux",
        "▁kling",
        "▁wan",
        "▁lighthouse",
        "▁dusk",
    ]
    for idx, tok in enumerate(vocab_tokens):
        pieces.append(_piece(tok, -float(idx + 1)))
    trainer = _pb_bytes(
        2,
        _pb_int(3, 2) + _pb_int(35, 0) + _pb_int(40, 3) + _pb_int(41, 2) + _pb_int(42, 1) + _pb_int(43, 0),
    )
    normalizer = _pb_bytes(3, _pb_bytes(1, b"identity") + _pb_int(3, 1) + _pb_int(4, 0) + _pb_int(5, 1))
    path.write_bytes(b"".join(pieces) + trainer + normalizer)
    return path


def _write_mini_ste_bundle(bundle_dir: Path) -> Path:
    bundle_dir.mkdir(parents=True, exist_ok=True)
    tok_path = _write_mini_bpe_tokenizer(bundle_dir / "tokenizer.model")
    vocab_size = 64
    rng = np.random.default_rng(11)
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
    for name, dim in (
        ("layers.0.input_layernorm.weight", 768),
        ("layers.0.post_attention_layernorm.weight", 768),
        ("layers.0.pre_feedforward_layernorm.weight", 768),
        ("layers.0.post_feedforward_layernorm.weight", 768),
        ("layers.0.self_attn.q_norm.weight", 256),
        ("layers.0.self_attn.k_norm.weight", 256),
        ("norm.weight", 768),
    ):
        tensors.append((name, "F16", (rng.standard_normal(dim) * 0.05).astype(np.float16)))

    spec: dict[str, dict[str, object]] = {}
    payload = bytearray()
    for name, dt, arr in tensors:
        raw = np.ascontiguousarray(arr).tobytes()
        b0 = len(payload)
        payload.extend(raw)
        spec[name] = {"dtype": dt, "shape": list(arr.shape), "offsets": [b0, len(payload)]}
    hdr_obj = {"format": STE_FORMAT_ID, "config": cfg, "embed": {"vocab_size": vocab_size}, "tensors": spec}
    hdr = json.dumps(hdr_obj).encode()
    hdr += b" " * ((-len(hdr)) % 8)
    (bundle_dir / "weights.bin").write_bytes(STE_MAGIC + len(hdr).to_bytes(8, "little") + hdr + bytes(payload))

    vecs = rng.standard_normal((3, 768)).astype(np.float32)
    vecs /= np.linalg.norm(vecs, axis=1, keepdims=True)
    np.savez(
        bundle_dir / "search_bank.npz",
        names=np.array(["flux2_local_t2i", "api_kling3_t2v", "app:flux-kontext"]),
        resource_uids=np.array([
            "11111111-1111-4111-8111-111111111111",
            "22222222-2222-4222-8222-222222222222",
            "33333333-3333-4333-8333-333333333333",
        ]),
        template_names=np.array(["flux2_local_t2i", "api_kling3_t2v", ""]),
        template_kinds=np.array(["workflow", "workflow", "hosted_app"]),
        titles=np.array(["FLUX.2 Local T2I", "Kling 3.0 Partner Video", "FLUX Kontext App"]),
        open_source=np.array([True, False, False], dtype=bool),
        requires_hf_auth=np.array([False, False, False], dtype=bool),
        output_modality=np.array(["image", "video", "image"]),
        inputs_str=np.array(["none", "none", "image"]),
        task_vecs=vecs.astype(np.float16),
        models_json=np.array(['["FLUX.2"]', '["Kling 3.0"]', '["FLUX Kontext"]']),
        hardware_provenance=np.array(["measured", "unknown", "unknown"]),
        resident_gb=np.array([8.0, 0.0, 0.0], dtype=np.float32),
        vram_bound=np.array([False, False, False], dtype=bool),
    )
    assert tok_path.is_file()
    return bundle_dir


def test_slim_fta_sidecar_pyz_under_125kb_and_protocol2_stdio_and_http_smoke(tmp_path: Path) -> None:
    """Verify <125 KB dual-encoder fta-sidecar.pyz builds cleanly and serves SIDECAR_PROTOCOL=2 via stdio & HTTP."""
    slim_pyz = tmp_path / "slim-fta-sidecar.pyz"
    rep = build_sidecar_pyz(slim_pyz)
    assert slim_pyz.stat().st_size < 125 * 1024, f"slim fta-sidecar.pyz is {slim_pyz.stat().st_size} bytes (>= 125 KB)"
    assert rep["bytes"] == slim_pyz.stat().st_size

    bundle_dir = _write_mini_ste_bundle(tmp_path / "ste-bundle")

    # Install a sitecustomize blocker proving banned heavy packages cannot be imported inside the subprocess.
    site_dir = tmp_path / "site_guard"
    site_dir.mkdir()
    (site_dir / "sitecustomize.py").write_text(
        f"import importlib.abc, sys\n"
        f"BANNED = {BANNED!r}\n"
        f"class _Block(importlib.abc.MetaPathFinder):\n"
        f"    def find_spec(self, name, path=None, target=None):\n"
        f"        if name.split('.')[0] in BANNED:\n"
        f"            raise ImportError('banned import: ' + name)\n"
        f"        return None\n"
        f"sys.meta_path.insert(0, _Block())\n",
        encoding="utf-8",
    )

    cdir = tmp_path / "cache-stdio"
    env = {"PYTHONPATH": str(site_dir), "PATH": "/usr/bin:/bin"}
    rpc_lines = (
        "\n".join([
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping"}),
            json.dumps({"jsonrpc": "2.0", "id": 2, "method": "info"}),
            json.dumps({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "search",
                "params": {"query": "kling 3.0 video", "cloud_signed_in": False},
            }),
            json.dumps({"jsonrpc": "2.0", "id": 4, "method": "trim"}),
            json.dumps({"jsonrpc": "2.0", "id": 5, "method": "stop"}),
        ])
        + "\n"
    )
    proc = subprocess.run(
        [sys.executable, "-B", str(slim_pyz), "--stdio", "--data", str(bundle_dir), "--cache-dir", str(cdir)],
        input=rpc_lines,
        capture_output=True,
        text=True,
        env=env,
        timeout=60,
    )
    assert proc.returncode == 0, proc.stderr
    lines = [cast(dict[str, object], json.loads(ln)) for ln in proc.stdout.splitlines() if ln.strip()]
    assert lines[0]["event"] == "ready" and lines[0]["protocol"] == 2 and lines[0]["transport"] == "stdio"
    assert cast(dict[str, object], lines[1]["result"])["pong"] is True
    info_res = cast(dict[str, object], lines[2]["result"])
    assert info_res["protocol"] == 2
    search_res = cast(dict[str, object], lines[3]["result"])
    assert search_res["protocol"] == 2
    results = cast(list[dict[str, object]], search_res["results"])
    assert results[0]["id"] == "api_kling3_t2v"
    assert results[0]["resource_uid"] == "22222222-2222-4222-8222-222222222222"
    assert "cloud_account_required" in cast(list[str], results[0]["badges"])

    # Loopback HTTP SIDECAR_PROTOCOL=2 smoke test
    cdir_http = tmp_path / "cache-http"
    srv = subprocess.Popen(
        [sys.executable, "-I", "-B", str(slim_pyz), "--data", str(bundle_dir), "--cache-dir", str(cdir_http)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    try:
        assert srv.stdout is not None
        out_pipe = cast(IO[bytes], srv.stdout)
        ready_line = out_pipe.readline().decode("utf-8")
        ready = cast(dict[str, object], json.loads(ready_line))
        assert ready["event"] == "ready" and ready["protocol"] == 2
        port = int(cast(int, ready["port"]))
        token = str(ready["token"])
        headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json", "Host": f"127.0.0.1:{port}"}

        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("POST", "/api/search", body=json.dumps({"query": "flux photo", "limit": 3}), headers=headers)
        resp = conn.getresponse()
        body = cast(dict[str, object], json.loads(resp.read().decode("utf-8")))
        assert resp.status == 200 and body["protocol"] == 2
        http_results = cast(list[dict[str, object]], body["results"])
        assert len(http_results) == 2
        assert all(r["id"] != "api_kling3_t2v" for r in http_results)

        conn.request("POST", "/api/stop", body="{}", headers=headers)
        stop_resp = conn.getresponse()
        _ = stop_resp.read()
        assert stop_resp.status == 200
        conn.close()
        assert srv.wait(timeout=10) == 0
    finally:
        if srv.poll() is None:
            srv.kill()


def _start_stdout_line_queue(pipe: IO[bytes]) -> queue.Queue[dict[str, object] | None]:
    out_q: queue.Queue[dict[str, object] | None] = queue.Queue()

    def _reader() -> None:
        try:
            while True:
                raw = pipe.readline()
                if not raw:
                    break
                txt = raw.decode("utf-8").strip()
                if txt:
                    out_q.put(cast(dict[str, object], json.loads(txt)))
        finally:
            out_q.put(None)

    threading.Thread(target=_reader, name="test-stdout-reader", daemon=True).start()
    return out_q


def test_stdio_pipelined_single_write_batch_does_not_stall(tmp_path: Path) -> None:
    """P0-1 regression: 2 JSON-RPC requests in one os.write() without closing stdin must both return promptly."""
    slim_pyz = tmp_path / "slim-fta-sidecar.pyz"
    build_sidecar_pyz(slim_pyz)
    bundle_dir = _write_mini_ste_bundle(tmp_path / "ste-bundle-pipe")

    cdir = tmp_path / "cache-pipe"
    proc = subprocess.Popen(
        [
            sys.executable,
            "-I",
            "-B",
            str(slim_pyz),
            "--stdio",
            "--idle-trim",
            "2.0",
            "--data",
            str(bundle_dir),
            "--cache-dir",
            str(cdir),
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    try:
        assert proc.stdin is not None and proc.stdout is not None
        in_pipe = cast(IO[bytes], proc.stdin)
        out_q = _start_stdout_line_queue(cast(IO[bytes], proc.stdout))

        ready = out_q.get(timeout=30.0)
        assert ready is not None
        assert ready["event"] == "ready" and ready["transport"] == "stdio" and ready["protocol"] == 2

        batched = (
            json.dumps({"jsonrpc": "2.0", "id": 101, "method": "ping"})
            + "\n"
            + json.dumps({
                "jsonrpc": "2.0",
                "id": 102,
                "method": "search",
                "params": {"query": "flux photo"},
            })
            + "\n"
        ).encode("utf-8")

        t0 = time.monotonic()
        written = os.write(in_pipe.fileno(), batched)
        assert written == len(batched)

        r1 = out_q.get(timeout=1.2)
        r2 = out_q.get(timeout=1.2)
        elapsed_s = time.monotonic() - t0
        assert r1 is not None and r1["id"] == 101
        assert cast(dict[str, object], r1["result"])["pong"] is True
        assert r2 is not None and r2["id"] == 102
        r2_res = cast(dict[str, object], r2["result"])
        r2_items = cast(list[dict[str, object]], r2_res["results"])
        assert r2_res["protocol"] == 2 and len(r2_items) == 2
        assert all(r["id"] != "api_kling3_t2v" for r in r2_items)
        assert elapsed_s < 1.2, f"pipelined stdio batch stalled for {elapsed_s:.3f}s"

        stop_bytes = (json.dumps({"jsonrpc": "2.0", "id": 103, "method": "stop"}) + "\n").encode("utf-8")
        assert os.write(in_pipe.fileno(), stop_bytes) == len(stop_bytes)
        r3 = out_q.get(timeout=5.0)
        assert r3 is not None and r3["id"] == 103
        assert proc.wait(timeout=10) == 0
    finally:
        if proc.poll() is None:
            proc.kill()


def test_stdio_oversized_line_cap_and_idle_trim(tmp_path: Path) -> None:
    """Oversized lines return JSON-RPC -32600 without unbounded growth or dropping next request, and idle_trim fires."""
    bundle_dir = _write_mini_ste_bundle(tmp_path / "ste-bundle-cap")

    worker = load_search_worker(bundle_dir, tmp_path / "cache-worker", warm=False)
    r_fd, w_fd = os.pipe()
    out_buf = io.BytesIO()
    done_code: list[int] = []

    def _run_worker() -> None:
        done_code.append(serve_stdio_worker(worker, out_buf, idle_trim_s=0.08, stdin_fd=r_fd, max_line_bytes=256))

    th = threading.Thread(target=_run_worker, daemon=True)
    th.start()
    try:
        oversized_plus_ping = (
            b'{"jsonrpc":"2.0","id":1,"method":"search","params":{"query":"'
            + (b"x" * 600)
            + b'"}}\r\n'
            + b'{"jsonrpc":"2.0","id":2,"method":"ping"}\r\n'
        )
        assert os.write(w_fd, oversized_plus_ping) == len(oversized_plus_ping)
        time.sleep(0.16)
        info_and_stop = b'{"jsonrpc":"2.0","id":3,"method":"info"}\n' + b'{"jsonrpc":"2.0","id":4,"method":"stop"}\n'
        assert os.write(w_fd, info_and_stop) == len(info_and_stop)
        th.join(timeout=5.0)
        assert not th.is_alive() and done_code == [0]
    finally:
        for fd in (r_fd, w_fd):
            with contextlib.suppress(OSError):
                os.close(fd)
        worker.close()

    msgs = [cast(dict[str, object], json.loads(ln)) for ln in out_buf.getvalue().decode("utf-8").splitlines() if ln]
    assert msgs[0]["event"] == "ready"
    err1 = cast(dict[str, object], msgs[1]["error"])
    assert err1["code"] == -32600 and "256 bytes" in str(err1["message"])
    assert msgs[2]["id"] == 2 and cast(dict[str, object], msgs[2]["result"])["pong"] is True
    assert msgs[3]["id"] == 3 and cast(dict[str, object], msgs[3]["result"])["trimmed"] is True
    assert msgs[4]["id"] == 4
