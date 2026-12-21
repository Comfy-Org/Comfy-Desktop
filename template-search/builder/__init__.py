"""Wave 2 ``S2`` Release CI builder package for bit-reproducible ``catalog.json``, ``vecs.npz``, & ``C2`` manifests."""

from __future__ import annotations

from builder.build_search_data import (
    SearchBuildError,
    SearchBuildResult,
    build_search_data,
    validate_c2_search_bundle_manifest,
    write_reproducible_catalog_json,
    write_reproducible_npz,
)
from builder.ccc_client import (
    EMBED_SCHEMA_VERSION,
    CatalogCard,
    CatalogSnapshot,
    CCCClientError,
    HardwareMetadata,
    TaxonomyConfig,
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

__all__ = [
    "CCCClientError",
    "EMBED_SCHEMA_VERSION",
    "CatalogCard",
    "CatalogSnapshot",
    "HardwareMetadata",
    "SearchBuildError",
    "SearchBuildResult",
    "TaxonomyConfig",
    "build_search_data",
    "compute_embed_fingerprint",
    "estimate_hardware_metadata",
    "fetch_ccc_snapshot",
    "format_inputs_sig",
    "infer_input_files",
    "infer_output_type",
    "load_fixture_snapshot",
    "load_taxonomy_config",
    "scrub_model_terms_from_task_text",
    "validate_c2_search_bundle_manifest",
    "write_reproducible_catalog_json",
    "write_reproducible_npz",
]
