from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from nodes.base import CozyNode
from nodes.registry import NodeRegistry
from backend.runner import run_graph, _topo_sort


class AddOne(CozyNode):
    INPUT_TYPES = {"required": {"value": ("INT", {})}}
    RETURN_TYPES = ("INT",)
    FUNCTION = "run"
    CATEGORY = "test"

    def run(self, value, *, project_root, node_id, **_):
        return (value + 1,)


class FailNode(CozyNode):
    INPUT_TYPES = {"required": {}}
    RETURN_TYPES = ("INT",)
    FUNCTION = "run"
    CATEGORY = "test"

    def run(self, *, project_root, node_id, **_):
        raise RuntimeError("intentional failure")


@pytest.fixture()
def registry():
    reg = NodeRegistry()
    reg.register(AddOne)
    reg.register(FailNode)
    return reg


class TestTopoSort:
    def test_single(self):
        nodes = [{"id": "a", "inputs": {}}]
        result = _topo_sort(nodes)
        assert [n["id"] for n in result] == ["a"]

    def test_chain(self):
        nodes = [
            {"id": "b", "inputs": {"value": {"node": "a", "output": 0}}},
            {"id": "a", "inputs": {}},
        ]
        result = _topo_sort(nodes)
        ids = [n["id"] for n in result]
        assert ids.index("a") < ids.index("b")

    def test_cycle_detected(self):
        nodes = [
            {"id": "a", "inputs": {"x": {"node": "b", "output": 0}}},
            {"id": "b", "inputs": {"x": {"node": "a", "output": 0}}},
        ]
        with pytest.raises(ValueError, match="Cycle"):
            _topo_sort(nodes)


class TestRunGraph:
    def test_single_node_execution(self, projects_root, registry):
        from backend import storage
        storage.ensure_project("test", "Test")
        storage.write_node("test", "n1", {
            "id": "n1",
            "type": "AddOne",
            "params": {"value": 5},
            "inputs": {},
        })

        events: list[dict] = []
        run_graph("test", registry, send_event=events.append)

        node = storage.read_node("test", "n1")
        assert node["status"] == "complete"
        assert any(e["type"] == "node_executing" for e in events)

    def test_error_handling(self, projects_root, registry):
        from backend import storage
        storage.ensure_project("err", "Error Test")
        storage.write_node("err", "f1", {
            "id": "f1",
            "type": "FailNode",
            "params": {},
            "inputs": {},
        })

        events: list[dict] = []
        run_graph("err", registry, send_event=events.append)

        node = storage.read_node("err", "f1")
        assert node["status"] == "error"
        assert "intentional" in node["error"]
        assert any(e["type"] == "execution_error" for e in events)

    def test_empty_graph(self, projects_root, registry):
        from backend import storage
        storage.ensure_project("empty", "Empty")
        run_graph("empty", registry)
