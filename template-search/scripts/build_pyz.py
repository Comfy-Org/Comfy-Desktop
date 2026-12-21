"""Standalone pure-stdlib helper script to build ``fta-sidecar.pyz`` (< 125 KB, ``SIDECAR_PROTOCOL = 2``)."""

from __future__ import annotations

import argparse
import importlib.util
import json
import sys
from pathlib import Path
from typing import Callable, cast

PKG_DIR = Path(__file__).resolve().parents[1] / "src" / "comfy_template_search"


def _load_build_sidecar_pyz() -> Callable[[Path, Path | None], dict[str, object]]:
    cli_path = PKG_DIR / "cli.py"
    spec = importlib.util.spec_from_file_location("_comfy_template_search_build_cli", cli_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"failed to load sidecar CLI module from {cli_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return cast(Callable[[Path, Path | None], dict[str, object]], getattr(mod, "build_sidecar_pyz"))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="build_pyz")
    ap.add_argument("--out", type=Path, required=True, help="output path for fta-sidecar.pyz")
    args = ap.parse_args(sys.argv[1:] if argv is None else argv)
    build_sidecar_pyz = _load_build_sidecar_pyz()
    rep = build_sidecar_pyz(cast(Path, args.out), PKG_DIR)
    sys.stdout.write(json.dumps(rep) + "\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
