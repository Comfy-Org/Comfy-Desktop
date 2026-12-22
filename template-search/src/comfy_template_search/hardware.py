"""Hardware fit, unified-memory budget, speed tier, and TTL editorial-pin policies."""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Literal, cast

HardwareProvenance = Literal["measured", "estimated", "unknown"]
SpeedTier = Literal["fast", "normal", "slow"]
HardwareBadge = Literal[
    "ok",
    "below_rec_vram",
    "below_min_vram",
    "below_min_ram",
    "unsupported_backend",
]

DEFAULT_MPS_UNIFIED_MEMORY_RATIO: float = 0.75
MAX_EDITORIAL_TTL_DAYS: int = 30

INCOMPATIBLE_HARDWARE_BADGES: frozenset[HardwareBadge] = frozenset({
    "below_min_vram",
    "below_min_ram",
    "unsupported_backend",
})

_VALID_PROVENANCE: frozenset[str] = frozenset({"measured", "estimated", "unknown"})
_SEMVER_RE = re.compile(r"^\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?")
_FAST_WORKFLOW_RE = re.compile(
    r"(?:^|[^a-z0-9])(?:turbo|distill(?:ed)?|flash|klein|schnell|int8|fp4|nvfp4|ltx2[._]?5|fasth3|birefnet|rmbg|seedvr2_3b)(?:$|[^a-z0-9])",
    re.IGNORECASE,
)
_SLOW_VIDEO_RE = re.compile(
    r"(?:^|[^a-z0-9])(?:14b|wan2[._]?2_14b)(?:$|[^a-z0-9])",
    re.IGNORECASE,
)


def activation_vram_floor_gb(resident_gb: float) -> float:
    """Global discrete-GPU activation VRAM floor for a workflow of size ``resident_gb``."""
    if resident_gb <= 0.0:
        return 0.0
    if resident_gb >= 24.0:
        return 8.0
    if resident_gb >= 8.0:
        return 6.0
    return 4.0


def compute_speed_tier(  # noqa: PLR0913
    spec: ItemHardwareSpec,
    profile: HardwareProfile | None,
    badge: HardwareBadge,
    *,
    open_source: bool,
    output_modality: str,
    item_id: str,
    title: str = "",
) -> SpeedTier | None:
    """Compute coarse local speed badge (``fast`` / ``normal`` / ``slow``) or ``None`` for partner/unknown."""
    if not open_source or profile is None or not profile.has_constraints():
        return None
    if badge in INCOMPATIBLE_HARDWARE_BADGES:
        return "slow"
    ident = f"{item_id} {title}"
    is_fast_name = bool(_FAST_WORKFLOW_RE.search(ident))
    if output_modality == "video" and _SLOW_VIDEO_RE.search(ident) and not is_fast_name:
        return "slow"
    if is_fast_name or (0.0 < spec.resident_gb <= 18.0 and output_modality != "video"):
        return "fast"
    return "normal"


def parse_semver(raw: str | None) -> tuple[int, int, int] | None:
    """Parse a leading ``v?MAJOR[.MINOR[.PATCH]]`` version prefix into a 3-tuple."""
    if not raw:
        return None
    m = _SEMVER_RE.match(raw)
    if not m:
        return None
    return int(m.group(1)), int(m.group(2) or 0), int(m.group(3) or 0)


def is_version_older(installed: str | None, required: str | None) -> bool:
    """Return True iff both parse as semver and ``installed < required``."""
    inst = parse_semver(installed)
    req = parse_semver(required)
    return inst is not None and req is not None and inst < req


def normalize_provenance(raw: object) -> HardwareProvenance:
    """Coerce an arbitrary provenance value into ``'measured' | 'estimated' | 'unknown'``."""
    val = str(raw or "").strip().lower()
    if val in _VALID_PROVENANCE:
        return cast(HardwareProvenance, val)
    return "unknown"


def parse_backends(raw: object) -> tuple[str, ...]:
    """Normalize a string, JSON array string, or iterable of backend names."""
    if not raw:
        return ()
    items: list[object]
    if isinstance(raw, str):
        s = raw.strip()
        if not s:
            return ()
        if s.startswith("["):
            try:
                parsed = cast(object, json.loads(s))
            except ValueError:
                parsed = [s]
            items = list(cast(list[object], parsed)) if isinstance(parsed, list) else [s]
        else:
            items = [s]
    elif isinstance(raw, Iterable):
        items = list(raw)
    else:
        return ()
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        norm = str(item).strip().lower()
        if norm and norm not in seen:
            seen.add(norm)
            out.append(norm)
    return tuple(out)


@dataclass(frozen=True)
class HardwareProfile:
    """Caller device hardware profile for search-time compatibility & ranking."""

    vram_gb: float | None = None
    ram_gb: float | None = None
    unified_ram_gb: float | None = None
    unified_memory: bool = False
    backend: str | None = None
    comfyui_version: str | None = None

    @property
    def normalized_backend(self) -> str:
        return (self.backend or "").strip().lower()

    @property
    def is_unified_memory(self) -> bool:
        return (
            self.unified_memory
            or self.normalized_backend == "mps"
            or (self.unified_ram_gb is not None and self.vram_gb is None)
        )

    def effective_budgets(
        self,
        mps_ratio: float = DEFAULT_MPS_UNIFIED_MEMORY_RATIO,
    ) -> tuple[float | None, float | None]:
        """Return ``(effective_vram_gb, effective_ram_gb)``."""
        ratio = min(1.0, max(0.05, float(mps_ratio)))
        if self.is_unified_memory:
            pool = self.unified_ram_gb if self.unified_ram_gb is not None else self.ram_gb
            if pool is not None and pool > 0.0:
                return round(float(pool) * ratio, 4), float(pool)
            return self.vram_gb, self.ram_gb
        eff_ram = self.ram_gb if self.ram_gb is not None else self.unified_ram_gb
        if self.vram_gb is None and self.normalized_backend in ("", "cpu"):
            return 0.0, eff_ram
        return self.vram_gb, eff_ram

    def has_constraints(self) -> bool:
        return (
            self.vram_gb is not None
            or self.ram_gb is not None
            or self.unified_ram_gb is not None
            or bool(self.normalized_backend)
        )


@dataclass(frozen=True)
class ItemHardwareSpec:
    """Per-item local hardware requirement and provenance metadata."""

    resident_gb: float = 0.0
    vram_bound: bool = False
    disk_gb: float | None = None
    requires_hf_auth: bool = False
    supported_backends: tuple[str, ...] = ()
    min_comfyui_version: str | None = None
    hardware_provenance: HardwareProvenance = "unknown"


@dataclass(frozen=True)
class HardwarePolicy:
    """Simplified 2-field (``resident_gb`` + ``vram_bound``) hardware compatibility & badge policy."""

    mps_unified_memory_ratio: float = DEFAULT_MPS_UNIFIED_MEMORY_RATIO
    below_rec_scale: float = 0.93
    near_min_scale: float = 0.84
    below_min_scale: float = 0.72
    severe_oom_scale: float = 0.55
    below_min_ram_scale: float = 0.90
    unsupported_backend_scale: float = 0.55
    explicit_below_rec_scale: float = 0.99
    explicit_below_min_scale: float = 0.80
    explicit_max_drop: float = 0.60
    unknown_vram_scale: float = 0.97
    explicit_unknown_vram_scale: float = 0.995

    def evaluate(
        self,
        spec: ItemHardwareSpec,
        profile: HardwareProfile | None,
        *,
        is_explicit_hit: bool = False,
    ) -> tuple[HardwareBadge, float]:
        """Return ``(hardware_badge, score_multiplier)`` for ``spec`` on ``profile``."""
        if profile is None or not profile.has_constraints():
            return "ok", 1.0
        backend = profile.normalized_backend
        if backend and spec.supported_backends and backend not in spec.supported_backends:
            scale = (
                max(self.explicit_below_min_scale, self.unsupported_backend_scale)
                if is_explicit_hit
                else self.unsupported_backend_scale
            )
            return "unsupported_backend", scale
        if spec.resident_gb <= 0.0:
            return "ok", self.explicit_unknown_vram_scale if is_explicit_hit else self.unknown_vram_scale
        eff_vram, eff_ram = profile.effective_budgets(self.mps_unified_memory_ratio)
        if profile.is_unified_memory:
            return self._eval_unified(spec, eff_vram, is_explicit_hit=is_explicit_hit)
        return self._eval_discrete(spec, eff_vram, eff_ram, is_explicit_hit=is_explicit_hit)

    def badge(
        self,
        spec: ItemHardwareSpec,
        profile: HardwareProfile | None,
        *,
        is_explicit_hit: bool = False,
    ) -> HardwareBadge:
        """Return only the evaluated ``HardwareBadge`` for ``spec`` on ``profile``."""
        return self.evaluate(spec, profile, is_explicit_hit=is_explicit_hit)[0]

    def _vram_fail_scale(self, need_gb: float, eff_vram: float, *, is_explicit_hit: bool) -> float:
        if is_explicit_hit:
            return self.explicit_below_min_scale
        ratio = need_gb / max(eff_vram, 0.1)
        if ratio <= 1.6:
            return self.near_min_scale
        if ratio <= 2.0:
            return self.below_min_scale
        return self.severe_oom_scale

    def _eval_unified(
        self,
        spec: ItemHardwareSpec,
        eff_vram: float | None,
        *,
        is_explicit_hit: bool,
    ) -> tuple[HardwareBadge, float]:
        if eff_vram is not None and eff_vram < spec.resident_gb:
            return "below_min_ram", self.explicit_below_min_scale if is_explicit_hit else self.below_min_ram_scale
        return "ok", 1.0

    def _eval_discrete(
        self,
        spec: ItemHardwareSpec,
        eff_vram: float | None,
        eff_ram: float | None,
        *,
        is_explicit_hit: bool,
    ) -> tuple[HardwareBadge, float]:
        ram_scale = self.explicit_below_min_scale if is_explicit_hit else self.below_min_ram_scale
        if eff_vram is not None and eff_vram <= 0.0:
            return "below_min_vram", self.explicit_below_min_scale if is_explicit_hit else self.below_min_scale
        if spec.vram_bound:
            if eff_vram is not None and eff_vram < spec.resident_gb:
                return "below_min_vram", self._vram_fail_scale(
                    spec.resident_gb, eff_vram, is_explicit_hit=is_explicit_hit
                )
        else:
            act_floor = activation_vram_floor_gb(spec.resident_gb)
            if eff_vram is not None and eff_vram < act_floor:
                return "below_min_vram", self._vram_fail_scale(act_floor, eff_vram, is_explicit_hit=is_explicit_hit)
        if eff_ram is not None and spec.resident_gb >= 12.0 and eff_ram < 12.0:
            return "below_min_ram", ram_scale
        if eff_vram is not None and eff_ram is not None and (eff_vram + max(0.0, eff_ram - 6.0)) < spec.resident_gb:
            return "below_min_ram", ram_scale
        if eff_vram is not None and spec.resident_gb > eff_vram:
            return "below_rec_vram", self.explicit_below_rec_scale if is_explicit_hit else self.below_rec_scale
        return "ok", 1.0


@dataclass(frozen=True)
class EditorialBoost:
    """TTL-bounded editorial pin metadata (``pin_slot`` in ``1..3``, ``<= +30d``)."""

    pin_slot: int
    expires_at: str
    surfaces: tuple[str, ...] = ()
    task_categories: tuple[str, ...] = ()
    reason: str = ""
    all_surfaces: bool = False


def _parse_iso_utc(raw: str) -> datetime | None:
    s = raw.strip()
    if not s:
        return None
    if s.endswith(("Z", "z")):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        return None
    if dt.tzinfo is None or dt.utcoffset() is None:
        return None
    return dt.astimezone(timezone.utc)


def _str_tuple(raw: object) -> tuple[str, ...]:
    if isinstance(raw, str):
        s = raw.strip()
        return (s,) if s else ()
    if isinstance(raw, Mapping):
        return ()
    if isinstance(raw, Iterable):
        out = [str(x).strip() for x in raw if str(x).strip()]
        return tuple(dict.fromkeys(out))
    return ()


def parse_editorial_boost(raw: object) -> EditorialBoost | None:
    """Parse an ``EditorialBoost`` from a JSON string or mapping, or ``None`` if absent/invalid."""
    if raw is None or raw == "" or raw == "null":
        return None
    obj: object = raw
    if isinstance(raw, str):
        s = raw.strip()
        if not s or s == "null":
            return None
        try:
            obj = cast(object, json.loads(s))
        except ValueError:
            return None
    if not isinstance(obj, Mapping):
        return None
    mapping = cast(Mapping[str, object], obj)
    slot_raw = mapping.get("pin_slot")
    if isinstance(slot_raw, bool) or not isinstance(slot_raw, (int, float, str)):
        return None
    try:
        slot = int(slot_raw)
    except ValueError:
        return None
    exp = str(mapping.get("expires_at") or "").strip()
    has_surfaces = "surfaces" in mapping and mapping["surfaces"] is not None
    surfaces = _str_tuple(mapping["surfaces"]) if has_surfaces else ()
    all_surfaces = not has_surfaces
    cats = _str_tuple(mapping.get("task_categories") or mapping.get("categories"))
    reason = str(mapping.get("reason") or "").strip()
    if slot not in (1, 2, 3) or not exp or (not all_surfaces and not surfaces):
        return None
    return EditorialBoost(
        pin_slot=slot,
        expires_at=exp,
        surfaces=surfaces,
        task_categories=cats,
        reason=reason,
        all_surfaces=all_surfaces,
    )


def active_editorial_pin_slot(  # noqa: PLR0913
    boost: EditorialBoost | None,
    *,
    surface: str,
    now: datetime | None = None,
    reliability_demoted: bool = False,
    hardware_badge: HardwareBadge = "ok",
    matched_category: str | None = None,
    max_ttl_days: int = MAX_EDITORIAL_TTL_DAYS,
) -> int | None:
    """Return ``1..3`` if ``boost`` is active and eligible on ``surface``, else ``None``."""
    if boost is None or boost.pin_slot not in (1, 2, 3):
        return None
    if reliability_demoted or hardware_badge in INCOMPATIBLE_HARDWARE_BADGES:
        return None
    if not boost.all_surfaces and (not boost.surfaces or surface not in boost.surfaces):
        return None
    if boost.task_categories and (matched_category is None or matched_category not in boost.task_categories):
        return None
    exp_dt = _parse_iso_utc(boost.expires_at)
    if exp_dt is None:
        return None
    ref_now = (
        now.astimezone(timezone.utc) if (now is not None and now.tzinfo is not None) else datetime.now(timezone.utc)
    )
    if exp_dt <= ref_now or exp_dt > ref_now + timedelta(days=max_ttl_days):
        return None
    return boost.pin_slot
