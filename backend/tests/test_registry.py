from __future__ import annotations

import pytest

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from nodes.base import CozyNode
from nodes.registry import NodeRegistry


class ValidNode(CozyNode):
    INPUT_TYPES = {"required": {"x": ("INT", {})}}
    RETURN_TYPES = ("INT",)
    FUNCTION = "run"
    CATEGORY = "test"

    def run(self, x):
        return (x + 1,)


class MissingFunction(CozyNode):
    INPUT_TYPES = {"required": {}}
    RETURN_TYPES = ("INT",)
    CATEGORY = "test"


class TestNodeRegistry:
    def test_register_and_get(self):
        reg = NodeRegistry()
        reg.register(ValidNode)
        assert reg.get("ValidNode") is ValidNode

    def test_list_schemas(self):
        reg = NodeRegistry()
        reg.register(ValidNode)
        schemas = reg.list_schemas()
        assert "ValidNode" in schemas
        assert schemas["ValidNode"]["category"] == "test"
        assert schemas["ValidNode"]["outputs"] == ["INT"]

    def test_contains(self):
        reg = NodeRegistry()
        reg.register(ValidNode)
        assert "ValidNode" in reg
        assert "Nonexistent" not in reg

    def test_missing_attribute_raises(self):
        reg = NodeRegistry()
        with pytest.raises(TypeError, match="FUNCTION"):
            reg.register(MissingFunction)

    def test_get_unknown_raises(self):
        reg = NodeRegistry()
        with pytest.raises(KeyError):
            reg.get("Nonexistent")


class TestBuiltinRegistry:
    def test_data_loader_registered(self):
        from nodes import registry
        assert "DataLoader" in registry
        schema = registry.list_schemas()["DataLoader"]
        assert schema["category"] == "loaders"
        assert "sample_id" in schema["inputs"]["required"]
