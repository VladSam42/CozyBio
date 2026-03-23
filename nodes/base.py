from __future__ import annotations

from abc import ABC
from pathlib import Path
from typing import Any, ClassVar


class CozyNode(ABC):
    """Base class for all CozyBio node definitions.

    Subclasses must declare INPUT_TYPES, RETURN_TYPES, FUNCTION, and CATEGORY
    as class variables. The registry validates these at registration time.
    """

    INPUT_TYPES: ClassVar[dict[str, dict[str, tuple]]]
    RETURN_TYPES: ClassVar[tuple[str, ...]]
    FUNCTION: ClassVar[str]
    CATEGORY: ClassVar[str]

    RESOURCES: ClassVar[dict[str, int]] = {}
    MODELS: ClassVar[dict[str, dict[str, str]]] = {}
    EXPORTS: ClassVar[dict[str, dict[str, str]]] = {}
    DESCRIPTION: ClassVar[str] = ""
    OUTPUT_NODE: ClassVar[bool] = False

    @classmethod
    def cache_extra(cls, *, project_root: Path, **params: Any) -> str | None:
        """Return extra data to incorporate into the cache key.

        Override in subclasses to fingerprint external data (e.g. source files).
        Changes here invalidate the cache even if params are identical.
        """
        return None

    @classmethod
    def get_schema(cls) -> dict[str, Any]:
        """Return a JSON-serializable schema for this node type."""
        schema = {
            "type": cls.__name__,
            "category": cls.CATEGORY,
            "description": cls.DESCRIPTION,
            "inputs": cls.INPUT_TYPES,
            "outputs": list(cls.RETURN_TYPES),
            "function": cls.FUNCTION,
            "resources": cls.RESOURCES,
        }
        if hasattr(cls, "DEFAULT_VIEW"):
            schema["default_view"] = cls.DEFAULT_VIEW
        return schema
