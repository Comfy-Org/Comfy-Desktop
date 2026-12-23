"""CLI and deterministic ``fta-sidecar.pyz`` builder for ``comfy-template-search``."""

from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import argparse  # noqa: E402
import ast  # noqa: E402
import importlib  # noqa: E402
import io  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402
import tempfile  # noqa: E402
import time  # noqa: E402
import tokenize  # noqa: E402
import zipfile  # noqa: E402
from collections.abc import Sequence  # noqa: E402
from pathlib import Path  # noqa: E402
from typing import IO, Protocol, cast  # noqa: E402

PYZ_STAMP = (1980, 1, 1, 0, 0, 0)
PYZ_MAIN = "import sys\nsys.dont_write_bytecode = True\nfrom comfy_template_search.cli import main\nsys.exit(main())\n"

_PACKAGE_MODULES: tuple[str, ...] = (
    "__init__.py",
    "cli.py",
    "encoder.py",
    "granite_bpe.py",
    "granite_numpy.py",
    "hardware.py",
    "lexical.py",
    "router.py",
    "sp_pure.py",
    "surfaces.py",
    "toml_lite.py",
    "worker.py",
)


def _protocol_stdout() -> IO[bytes]:
    sys.stdout.flush()
    fd = os.dup(1)
    os.dup2(2, 1)
    return os.fdopen(fd, "wb", buffering=0)


def _minify_py(source: bytes) -> bytes:
    """Deterministically strip docstrings and comments for ``< 100 KB`` ``.pyz`` archives."""
    text = source.decode("utf-8")
    tree = ast.parse(text)
    lines = text.splitlines(keepends=True)
    ranges: list[tuple[int, int, int | None]] = []
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)) and node.body:
            first = node.body[0]
            if (
                isinstance(first, ast.Expr)
                and isinstance(first.value, ast.Constant)
                and isinstance(first.value.value, str)
                and first.end_lineno is not None
            ):
                need_pass = first.col_offset if (not isinstance(node, ast.Module) and len(node.body) == 1) else None
                ranges.append((first.lineno, first.end_lineno, need_pass))
    for start_ln, end_ln, pass_col in sorted(ranges, reverse=True):
        lines[start_ln - 1 : end_ln] = [(" " * pass_col) + "pass\n"] if pass_col is not None else []
    cleaned = "".join(lines)
    raw_lines = cleaned.splitlines()
    comment_col: dict[int, int] = {}
    for tok in tokenize.generate_tokens(io.StringIO(cleaned).readline):
        if tok.type == tokenize.COMMENT:
            comment_col[tok.start[0]] = tok.start[1]
    out_lines: list[str] = []
    for idx, ln in enumerate(raw_lines, 1):
        if idx in comment_col:
            ln = ln[: comment_col[idx]]
        stripped_r = ln.rstrip()
        if stripped_r.strip():
            out_lines.append(stripped_r)
    result = ("\n".join(out_lines) + "\n") if out_lines else ""
    ast.parse(result)
    return result.encode("utf-8")


def build_sidecar_pyz(out_path: Path, pkg_dir: Path | None = None) -> dict[str, object]:
    """Build deterministic ``< 100 KB`` ``fta-sidecar.pyz`` speaking ``SIDECAR_PROTOCOL = 2``."""
    base_dir = pkg_dir if pkg_dir is not None else Path(__file__).resolve().parent
    entries: dict[str, bytes] = {"__main__.py": PYZ_MAIN.encode("utf-8")}
    mod_names: list[str] = []
    for fname in sorted(_PACKAGE_MODULES):
        fpath = base_dir / fname
        if not fpath.is_file():
            raise FileNotFoundError(f"missing package module {fpath}")
        arcname = f"comfy_template_search/{fname}"
        entries[arcname] = _minify_py(fpath.read_bytes())
        mod_names.append(f"comfy_template_search.{fname[:-3]}" if fname != "__init__.py" else "comfy_template_search")
    entries["fta-sidecar.json"] = json.dumps({"modules": sorted(mod_names), "protocol": 2}, indent=1).encode("utf-8")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_name(f".{out_path.name}.{os.getpid()}.tmp")
    try:
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
            for name in sorted(entries):
                info = zipfile.ZipInfo(name, date_time=PYZ_STAMP)
                info.compress_type = zipfile.ZIP_DEFLATED
                info.external_attr = 0o644 << 16
                zf.writestr(info, entries[name], compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
        tmp.chmod(0o755)
        tmp.replace(out_path)
    finally:
        tmp.unlink(missing_ok=True)
    size = out_path.stat().st_size
    return {"out": str(out_path), "bytes": size, "files": len(entries)}


def _check_runtime(threads: int, out: IO[bytes]) -> dict[str, str] | int:
    from comfy_template_search.worker import EXIT_RUNTIME, emit_fatal, set_blas_threads  # noqa: PLC0415

    set_blas_threads(threads)
    have_py = tuple(sys.version_info[:2])
    if have_py < (3, 10):
        return emit_fatal(out, EXIT_RUNTIME, "Python 3.10 or later is required")
    try:
        np_mod = importlib.import_module("numpy")
    except ImportError as e:
        return emit_fatal(out, EXIT_RUNTIME, f"numpy is not installed ({e})")
    ver = str(getattr(np_mod, "__version__", "0.0"))
    parts = [int(p) for p in ver.split(".")[:2] if p.isdigit()]
    if tuple(parts) < (1, 25):
        return emit_fatal(out, EXIT_RUNTIME, f"numpy {ver} is older than 1.25")
    return {"numpy": ver}


class _CheckArgs(Protocol):
    bundle: Path
    deep: bool
    cache_dir: Path | None
    threads: int


class _ServeArgs(Protocol):
    supports: bool
    bundle: Path | None
    cache_dir: Path | None
    precision: str
    threads: int
    idle_trim: float
    no_warm: bool
    no_stdin_watch: bool
    stdio: bool
    verify: bool
    verbose: bool


class _SearchArgs(Protocol):
    bundle: Path
    cache_dir: Path
    query: str
    top_k: int
    surface: str
    hf_authenticated: str | None
    cloud_signed_in: str | None


class _BuildPyzArgs(Protocol):
    out: Path


def _run_check_cmd(argv: Sequence[str], out: IO[bytes]) -> int:
    from comfy_template_search.encoder import SearchBundleError, SearchBundleIncompatibleError  # noqa: PLC0415
    from comfy_template_search.worker import (  # noqa: PLC0415
        EXIT_INCOMPATIBLE,
        EXIT_INVALID,
        EXIT_OK,
        emit_fatal,
        emit_line,
        load_search_worker,
    )

    ap = argparse.ArgumentParser(prog="comfy-template-search check")
    ap.add_argument("bundle", type=Path)
    ap.add_argument("--deep", action="store_true")
    ap.add_argument("--cache-dir", type=Path, default=None)
    ap.add_argument("--threads", type=int, default=1)
    args = cast(_CheckArgs, cast(object, ap.parse_args(list(argv))))
    checked = _check_runtime(args.threads, out)
    if isinstance(checked, int):
        return checked
    problems: list[str] = []
    try:
        with tempfile.TemporaryDirectory() as td:
            cdir = args.cache_dir if args.cache_dir is not None else Path(td)
            worker = load_search_worker(args.bundle, cdir, verify=True, warm=args.deep)
            worker.close()
    except SearchBundleIncompatibleError as e:
        return emit_fatal(out, EXIT_INCOMPATIBLE, str(e))
    except (SearchBundleError, OSError) as e:
        problems.append(str(e))
    emit_line(out, {"event": "check", "bundle": str(args.bundle), "ok": not problems, "problems": problems})
    return EXIT_OK if not problems else EXIT_INVALID


def _run_serve_cmd(argv: Sequence[str], out: IO[bytes]) -> int:
    from comfy_template_search.encoder import (  # noqa: PLC0415
        SearchBundleError,
        SearchBundleIncompatibleError,
        StePrecision,
    )
    from comfy_template_search.worker import (  # noqa: PLC0415
        EXIT_CACHE,
        EXIT_INCOMPATIBLE,
        EXIT_INVALID,
        EXIT_OK,
        emit_fatal,
        emit_line,
        load_search_worker,
        serve_http_worker,
        serve_stdio_worker,
        supports_payload,
    )

    ap = argparse.ArgumentParser(prog="fta-sidecar")
    ap.add_argument("--supports", action="store_true")
    ap.add_argument("--data", dest="bundle", type=Path, default=None)
    ap.add_argument("--cache-dir", type=Path, default=None)
    ap.add_argument("--precision", choices=("i8", "f32"), default="i8")
    ap.add_argument("--threads", type=int, default=1)
    ap.add_argument("--idle-trim", type=float, default=120.0)
    ap.add_argument("--no-warm", action="store_true")
    ap.add_argument("--no-stdin-watch", action="store_true")
    ap.add_argument("--stdio", action="store_true")
    ap.add_argument("--verify", action="store_true")
    ap.add_argument("--verbose", action="store_true")
    args = cast(_ServeArgs, cast(object, ap.parse_args(list(argv))))
    if args.supports:
        emit_line(out, {"event": "supports", **supports_payload()})
        return EXIT_OK
    if args.bundle is None or args.cache_dir is None:
        ap.error("--data and --cache-dir are required")
    if args.threads < 1:
        ap.error("--threads must be >= 1")

    started = time.perf_counter()
    checked = _check_runtime(args.threads, out)
    if isinstance(checked, int):
        return checked
    try:
        worker = load_search_worker(
            args.bundle,
            args.cache_dir,
            precision=cast(StePrecision, args.precision),
            verify=args.verify,
            warm=not args.no_warm,
        )
    except SearchBundleIncompatibleError as e:
        return emit_fatal(out, EXIT_INCOMPATIBLE, str(e))
    except SearchBundleError as e:
        return emit_fatal(out, EXIT_INVALID, str(e))
    except OSError as e:
        return emit_fatal(out, EXIT_CACHE, f"cache directory error: {e.strerror or e}")

    extra = {
        "pid": os.getpid(),
        "python": ".".join(str(x) for x in sys.version_info[:3]),
        "packages": checked,
        "threads": args.threads,
        "idle_trim_s": args.idle_trim,
        "verified": args.verify,
        "cache": worker.encoder.cache,
        "load_ms": round((time.perf_counter() - started) * 1000.0, 1),
    }
    try:
        if args.stdio:
            return serve_stdio_worker(worker, out, idle_trim_s=args.idle_trim, extra_info=extra)
        return serve_http_worker(
            worker,
            out,
            idle_trim_s=args.idle_trim,
            watch_stdin=not args.no_stdin_watch,
            extra_info=extra,
        )
    finally:
        worker.close()


def _run_search_cmd(argv: Sequence[str], out: IO[bytes]) -> int:
    from comfy_template_search import surfaces as catalog_surfaces  # noqa: PLC0415
    from comfy_template_search.worker import execute_protocol2_search, load_search_worker, set_blas_threads  # noqa: PLC0415

    ap = argparse.ArgumentParser(prog="comfy-template-search search")
    ap.add_argument("--data", dest="bundle", type=Path, required=True)
    ap.add_argument("--cache-dir", type=Path, required=True)
    ap.add_argument("--query", type=str, required=True)
    ap.add_argument("--top-k", type=int, default=5)
    ap.add_argument("--surface", type=str, default=catalog_surfaces.LOCAL)
    ap.add_argument("--hf-authenticated", choices=("true", "false"), default=None)
    ap.add_argument("--cloud-signed-in", choices=("true", "false"), default=None)
    args = cast(_SearchArgs, cast(object, ap.parse_args(list(argv))))
    set_blas_threads(1)
    worker = load_search_worker(args.bundle, args.cache_dir, precision="i8", warm=False)
    try:
        payload: dict[str, object] = {
            "query": args.query,
            "top_k": args.top_k,
            "surface": args.surface,
        }
        if args.hf_authenticated is not None:
            payload["hf_authenticated"] = args.hf_authenticated == "true"
        if args.cloud_signed_in is not None:
            payload["cloud_signed_in"] = args.cloud_signed_in == "true"
        res = execute_protocol2_search(worker, payload)
    finally:
        worker.close()
    out.write((json.dumps(res, indent=2) + "\n").encode("utf-8"))
    out.flush()
    return 0


def _run_build_pyz_cmd(argv: Sequence[str], out: IO[bytes]) -> int:
    ap = argparse.ArgumentParser(prog="comfy-template-search build-pyz")
    ap.add_argument("--out", type=Path, required=True, help="output path for fta-sidecar.pyz")
    args = cast(_BuildPyzArgs, cast(object, ap.parse_args(list(argv))))
    rep = build_sidecar_pyz(args.out)
    out.write((json.dumps(rep) + "\n").encode("utf-8"))
    out.flush()
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    out = _protocol_stdout()
    if args[:1] == ["build-pyz"]:
        return _run_build_pyz_cmd(args[1:], out)
    if args[:1] == ["check"]:
        return _run_check_cmd(args[1:], out)
    if args[:1] == ["search"]:
        return _run_search_cmd(args[1:], out)
    if args[:1] == ["serve"]:
        return _run_serve_cmd(args[1:], out)
    return _run_serve_cmd(args, out)


if __name__ == "__main__":
    sys.exit(main())
