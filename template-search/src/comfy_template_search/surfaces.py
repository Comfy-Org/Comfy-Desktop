"""Catalog surface ids that the template search reads and sends."""

from __future__ import annotations

LOCAL = "local"
CLOUD = "cloud"
DESKTOP = "desktop"

TEMPLATE_SURFACES: tuple[str, ...] = (LOCAL, CLOUD)
SEARCHABLE_SURFACES: frozenset[str] = frozenset({LOCAL, CLOUD, DESKTOP})
