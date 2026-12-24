# Comfy Template Search

Self-contained pure-Python + NumPy semantic template and App search runtime (`comfy_template_search`), deterministic sidecar zipapp builder (`lib/fta-sidecar.pyz`), search bundle compiler (`builder/`), and release quality/privacy gates (`eval/`).

## Layout

- `src/comfy_template_search/` — Pure-Python + NumPy runtime (`SIDECAR_PROTOCOL=2` worker over `--stdio` JSON-RPC 2.0 and loopback HTTP, Granite `GRN3PK1` / Gemma `STEW2PK1` encoders, lexical & hardware routing).
- `scripts/build_pyz.py` — Deterministic `< 125 KB` zipapp generator for `lib/fta-sidecar.pyz`.
- `builder/` — Bit-reproducible `catalog.json`, `vecs.npz`, `release_manifest.json` (`DSA-14`), and Lean `C2` `search-bundle.json` compiler.
- `comfy_search_weights/` — Encoder weights staging and legal notice verification helpers.
- `eval/` — Privacy, allowlist, bit-reproducibility, routing quality, and compression parity CI gates (`search_ci_gate.py`, `compression_parity_gate.py`, and regression suites).
- `tests/` — Unit and integration tests covering runtime, sidecar closure, bundle compilation, release workflow invariants, and parity gates.

## Building `lib/fta-sidecar.pyz`

`lib/fta-sidecar.pyz` is generated automatically at Desktop build time via `electron.vite.config.ts` (`templateSearchSidecar()` plugin) and is gitignored.

To build it manually from the repository root:

```bash
pnpm run sidecar:build
# or force rebuild:
node scripts/build-sidecar.mjs --force
# or directly with Python:
python3 template-search/scripts/build_pyz.py --out lib/fta-sidecar.pyz
```

Smoke check:

```bash
python3 lib/fta-sidecar.pyz --supports
```

## Running Tests

From `template-search/` with Python >= 3.10, `numpy>=1.25`, and `pytest`:

```bash
CUDA_VISIBLE_DEVICES="" OPENBLAS_NUM_THREADS=1 pytest -q
```

## Bundle Builder & Release Workflow

Search index bundles (`catalog.json`, `vecs.npz`, `release_manifest.json`, `search-bundle.json`) are built and gated by:

- `builder/build_search_data.py` — Fetches public CCC Live catalog surfaces (or an offline fixture), compiles deterministic `catalog.json` + `vecs.npz`, and stages digest-addressed CDN artifacts.
- `eval/search_ci_gate.py` — Verifies privacy, visibility, allowlist, provenance, bit-reproducibility (`--verify-reproducible`), and routing regressions (`eval/s2_top50_demand_ci_suite.json`).
- `.github/workflows/release-search-data.yml` — Scheduled, `repository_dispatch`, and `workflow_dispatch` release pipeline with `armB` region-hull / prompt-target guards, `G1` freshness/provenance protection, `G3` per-model weights validation, and optional China mirror publication.
