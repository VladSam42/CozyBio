from __future__ import annotations

from typing import Any

from nodes.base import CozyNode

_REQUIRED_ATTRS = ("INPUT_TYPES", "RETURN_TYPES", "FUNCTION", "CATEGORY")


class NodeRegistry:
    """Collects node definitions and serves their schemas."""

    def __init__(self) -> None:
        self._nodes: dict[str, type[CozyNode]] = {}

    def register(self, cls: type[CozyNode]) -> None:
        for attr in _REQUIRED_ATTRS:
            if not hasattr(cls, attr):
                raise TypeError(f"Node {cls.__name__} missing required attribute: {attr}")
        if not issubclass(cls, CozyNode):
            raise TypeError(f"{cls.__name__} must subclass CozyNode")
        self._nodes[cls.__name__] = cls

    def get(self, type_name: str) -> type[CozyNode]:
        return self._nodes[type_name]

    def list_schemas(self) -> dict[str, dict[str, Any]]:
        return {name: cls.get_schema() for name, cls in self._nodes.items()}

    def __contains__(self, type_name: str) -> bool:
        return type_name in self._nodes

    def __len__(self) -> int:
        return len(self._nodes)
