"""Pure-Python + NumPy semantic template and App search runtime for ComfyUI."""

from __future__ import annotations

from comfy_template_search.cli import build_sidecar_pyz
from comfy_template_search.encoder import (
    FORMAT_ID,
    GRANITE_MAGIC,
    MAGIC,
    SUPPORTED_WEIGHTS_MAGICS,
    PackedSteW2Encoder,
    SearchBundleError,
    SearchBundleIncompatibleError,
    SearchEncoder,
    is_granite_weights,
    peek_weights_magic,
)
from comfy_template_search.granite_bpe import GRNBPE_MAGIC, BpeSpAdapter, GraniteBPETokenizer
from comfy_template_search.granite_numpy import GRANITE_BACKEND, GraniteNumpyEncoder, load_search_encoder
from comfy_template_search.hardware import (
    DEFAULT_MPS_UNIFIED_MEMORY_RATIO,
    EditorialBoost,
    HardwareBadge,
    HardwarePolicy,
    HardwareProfile,
    HardwareProvenance,
    ItemHardwareSpec,
    SpeedTier,
    activation_vram_floor_gb,
    active_editorial_pin_slot,
    compute_speed_tier,
    parse_editorial_boost,
)
from comfy_template_search.router import (
    REGION_HULL_NPZ_KEYS,
    FilterMode,
    LaunchKind,
    RouteAction,
    SearchHit,
    SearchRequest,
    SearchResponse,
    TemplateKind,
    TemplateSearchRouter,
    load_region_hull_arrays,
)
from comfy_template_search.sp_pure import MODEL_BPE, MODEL_UNIGRAM, PureSentencePiece
from comfy_template_search.worker import SIDECAR_PROTOCOL, SIDECAR_VERSION, load_search_worker

__version__ = "0.1.0"

__all__ = [
    "DEFAULT_MPS_UNIFIED_MEMORY_RATIO",
    "FORMAT_ID",
    "GRANITE_BACKEND",
    "GRANITE_MAGIC",
    "GRNBPE_MAGIC",
    "MAGIC",
    "MODEL_BPE",
    "MODEL_UNIGRAM",
    "REGION_HULL_NPZ_KEYS",
    "SIDECAR_PROTOCOL",
    "SIDECAR_VERSION",
    "SUPPORTED_WEIGHTS_MAGICS",
    "BpeSpAdapter",
    "EditorialBoost",
    "FilterMode",
    "GraniteBPETokenizer",
    "GraniteNumpyEncoder",
    "HardwareBadge",
    "HardwarePolicy",
    "HardwareProfile",
    "HardwareProvenance",
    "ItemHardwareSpec",
    "LaunchKind",
    "PackedSteW2Encoder",
    "PureSentencePiece",
    "RouteAction",
    "SearchBundleError",
    "SearchBundleIncompatibleError",
    "SearchEncoder",
    "SearchHit",
    "SearchRequest",
    "SearchResponse",
    "SpeedTier",
    "TemplateKind",
    "TemplateSearchRouter",
    "__version__",
    "activation_vram_floor_gb",
    "active_editorial_pin_slot",
    "build_sidecar_pyz",
    "compute_speed_tier",
    "is_granite_weights",
    "load_region_hull_arrays",
    "load_search_encoder",
    "load_search_worker",
    "parse_editorial_boost",
    "peek_weights_magic",
]
