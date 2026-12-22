"""Gemma Terms staging helper and SHA-256 manifest verifier for ``STEW2PK1`` search weights."""

from __future__ import annotations

from comfy_search_weights.stage import (
    ENCODER_FORMAT,
    GEMMA_TERMS_URL,
    LICENSE_ID,
    MANDATORY_NOTICE_PHRASE,
    MANIFEST_FORMAT,
    PROHIBITED_USE_URL,
    REQUIRED_BUNDLE_FILES,
    StagedFileRecord,
    WeightsStagingError,
    default_notice_path,
    default_terms_path,
    inspect_sentencepiece_model,
    inspect_ste_weights,
    sha256_of_file,
    stage_weights_bundle,
    validate_legal_notices,
    verify_weights_bundle,
)

__version__ = "1.0.0"

__all__ = [
    "ENCODER_FORMAT",
    "GEMMA_TERMS_URL",
    "LICENSE_ID",
    "MANDATORY_NOTICE_PHRASE",
    "MANIFEST_FORMAT",
    "PROHIBITED_USE_URL",
    "REQUIRED_BUNDLE_FILES",
    "StagedFileRecord",
    "WeightsStagingError",
    "__version__",
    "default_notice_path",
    "default_terms_path",
    "inspect_sentencepiece_model",
    "inspect_ste_weights",
    "sha256_of_file",
    "stage_weights_bundle",
    "validate_legal_notices",
    "verify_weights_bundle",
]
