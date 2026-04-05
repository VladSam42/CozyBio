from __future__ import annotations

import json
import sys
import threading
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from nodes.base import CozyNode
from nodes.registry import NodeRegistry
from backend.runner import (
    run_graph, _topo_sort,
    plan_workflow, plan_single_node,
    WorkflowExecutor, Task, ExecutionContext,
)


# ---------------------------------------------------------------------------
# Mock node definitions
# ---------------------------------------------------------------------------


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


class MockLoader(CozyNode):
    INPUT_TYPES = {
        "required": {"sample_id": ("STRING", {"widget": "pool_sample"})},
    }
    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "load"
    CATEGORY = "test"

    def load(self, sample_id, **_):
        return ({"sample": sample_id},)


class MockProcess(CozyNode):
    INPUT_TYPES = {
        "required": {"data": ("IMAGE",)},
        "optional": {"x": ("INT", {"default": 1})},
    }
    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "process"
    CATEGORY = "test"

    def process(self, data, x=1, **_):
        return ({"result": x, "source": data},)


class MockExpander(CozyNode):
    INPUT_TYPES = {"required": {"data": ("IMAGE",)}}
    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "expand"
    CATEGORY = "test"

    def expand(self, data, **_):
        return ({
            "expand": True,
            "count": 2,
            "items": [{"slice": 0}, {"slice": 1}],
        },)


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture()
def registry():
    reg = NodeRegistry()
    reg.register(AddOne)
    reg.register(FailNode)
    return reg


@pytest.fixture()
def wf_registry():
    reg = NodeRegistry()
    reg.register(MockLoader)
    reg.register(MockProcess)
    reg.register(MockExpander)
    return reg


def _wj(path: Path, data: dict) -> None:
    """Write a JSON file, creating parent dirs."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data))


def _setup_workflow(
    project_root: Path,
    wf_id: str,
    sample_ids: list[str],
    nodes: list[dict],
    item_statuses: dict[str, dict] | None = None,
) -> None:
    """Create minimal workflow directory structure on disk."""
    wf_dir = project_root / "workflows" / wf_id
    _wj(wf_dir / "workflow.json", {
        "id": wf_id, "name": "Test", "sample_ids": sample_ids,
    })
    graph_dir = wf_dir / "graph"
    for n in nodes:
        _wj(graph_dir / f"{n['id']}.json", n)
    for sid in sample_ids:
        item_dir = wf_dir / "items" / sid
        _wj(item_dir / "overrides.json", {})
        _wj(item_dir / "status.json", (item_statuses or {}).get(sid, {}))


# ---------------------------------------------------------------------------
# TestTopoSort (unchanged)
# ---------------------------------------------------------------------------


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


# ---------------------------------------------------------------------------
# TestRunGraph (unchanged)
# ---------------------------------------------------------------------------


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


# ---------------------------------------------------------------------------
# TestPlanWorkflow
# ---------------------------------------------------------------------------

LOADER_NODE = {"id": "loader", "type": "MockLoader", "params": {}, "inputs": {}}
PROC_NODE = {
    "id": "proc", "type": "MockProcess", "params": {"x": 1},
    "inputs": {"data": {"node": "loader", "output": 0}},
}
EXP_NODE = {
    "id": "exp", "type": "MockExpander", "params": {},
    "inputs": {"data": {"node": "loader", "output": 0}},
}
PROC_AFTER_EXP = {
    "id": "proc", "type": "MockProcess", "params": {"x": 1},
    "inputs": {"data": {"node": "exp", "output": 0}},
}


class TestPlanWorkflow:
    def test_scope_all(self, projects_root, wf_registry):
        from backend import storage
        storage.ensure_project("p_all", "P")
        root = storage.project_root("p_all")
        _setup_workflow(root, "w1", ["sA", "sB"], [LOADER_NODE, PROC_NODE])

        tasks, preloaded, _ = plan_workflow("p_all", root, "w1", wf_registry)

        pairs = [(t.node_id, t.item_id) for t in tasks]
        assert len(tasks) == 4
        assert ("loader", "sA") in pairs
        assert ("loader", "sB") in pairs
        assert ("proc", "sA") in pairs
        assert ("proc", "sB") in pairs
        assert len(preloaded) == 0
        loader_idxs = [i for i, t in enumerate(tasks) if t.node_id == "loader"]
        proc_idxs = [i for i, t in enumerate(tasks) if t.node_id == "proc"]
        assert max(loader_idxs) < min(proc_idxs)

    def test_scope_all_discovers_expansion(self, projects_root, wf_registry):
        from backend import storage
        storage.ensure_project("p_exp", "P")
        root = storage.project_root("p_exp")
        _setup_workflow(root, "w1", ["sA"],
            [LOADER_NODE, EXP_NODE, PROC_AFTER_EXP],
            item_statuses={"sA": {
                "exp": {
                    "status": "complete", "cache_key": "ek",
                    "output_meta": {"expand": True, "count": 2,
                                    "items": [{"slice": 0}, {"slice": 1}]},
                    "error": None,
                },
            }},
        )
        for i in range(2):
            d = root / "workflows" / "w1" / "items" / f"sA_{i}"
            _wj(d / "overrides.json", {})
            _wj(d / "status.json", {
                "exp": {"status": "complete", "cache_key": "ek",
                        "output_meta": {"slice": i}, "error": None},
            })

        tasks, preloaded, keys = plan_workflow("p_exp", root, "w1", wf_registry)

        pairs = [(t.node_id, t.item_id) for t in tasks]
        assert ("loader", "sA") in pairs
        assert ("exp", "sA") in pairs
        assert ("proc", "sA_0") in pairs
        assert ("proc", "sA_1") in pairs
        assert ("proc", "sA") not in pairs
        assert ("sA_0", "exp") in preloaded
        assert ("sA_1", "exp") in preloaded
        assert preloaded[("sA_0", "exp")] == {"slice": 0}

    def test_scope_column_preloads_upstream(self, projects_root, wf_registry):
        from backend import storage
        storage.ensure_project("p_col", "P")
        root = storage.project_root("p_col")
        _setup_workflow(root, "w1", ["sA", "sB"], [LOADER_NODE, PROC_NODE],
            item_statuses={
                "sA": {"loader": {"status": "complete", "cache_key": "lk_a",
                                  "output_meta": {"sample": "sA"}, "error": None}},
                "sB": {"loader": {"status": "complete", "cache_key": "lk_b",
                                  "output_meta": {"sample": "sB"}, "error": None}},
            },
        )

        tasks, preloaded, keys = plan_workflow(
            "p_col", root, "w1", wf_registry, scope="column", node_id="proc",
        )
        pairs = [(t.node_id, t.item_id) for t in tasks]
        assert pairs == [("proc", "sA"), ("proc", "sB")]
        assert preloaded[("sA", "loader")] == {"sample": "sA"}
        assert preloaded[("sB", "loader")] == {"sample": "sB"}
        assert keys[("sA", "loader")] == "lk_a"

    def test_scope_column_with_expansion(self, projects_root, wf_registry):
        from backend import storage
        storage.ensure_project("p_colx", "P")
        root = storage.project_root("p_colx")
        _setup_workflow(root, "w1", ["sA"],
            [LOADER_NODE, EXP_NODE, PROC_AFTER_EXP],
            item_statuses={"sA": {
                "loader": {"status": "complete", "cache_key": "lk",
                           "output_meta": {"sample": "sA"}, "error": None},
                "exp": {"status": "complete", "cache_key": "ek",
                        "output_meta": {"expand": True, "count": 2,
                                        "items": [{"slice": 0}, {"slice": 1}]},
                        "error": None},
            }},
        )
        for i in range(2):
            d = root / "workflows" / "w1" / "items" / f"sA_{i}"
            _wj(d / "overrides.json", {})
            _wj(d / "status.json", {
                "exp": {"status": "complete", "cache_key": "ek",
                        "output_meta": {"slice": i}, "error": None},
            })

        tasks, preloaded, keys = plan_workflow(
            "p_colx", root, "w1", wf_registry, scope="column", node_id="proc",
        )
        pairs = [(t.node_id, t.item_id) for t in tasks]
        assert pairs == [("proc", "sA_0"), ("proc", "sA_1")]
        assert ("sA", "loader") in preloaded
        assert ("sA", "exp") in preloaded
        assert ("sA_0", "exp") in preloaded
        assert ("sA_1", "exp") in preloaded


# ---------------------------------------------------------------------------
# TestWorkflowExecutor
# ---------------------------------------------------------------------------


class TestWorkflowExecutor:
    def test_basic_execution_and_events(self, projects_root, wf_registry):
        from backend import storage
        storage.ensure_project("e_basic", "E")
        root = storage.project_root("e_basic")
        _setup_workflow(root, "w1", ["sA"], [LOADER_NODE])

        events: list[dict] = []
        ctx = ExecutionContext(
            project_root=root, project_id="e_basic",
            workflow_id="w1", root_sample_ids={"sA"},
            send_event=events.append,
        )
        tasks = [Task(
            node_id="loader", item_id="sA",
            node_instance=LOADER_NODE,
            node_class=wf_registry.get("MockLoader"),
        )]

        executor = WorkflowExecutor(ctx)
        executor.run(tasks)

        assert ("sA", "loader") in executor.outputs
        meta = executor.outputs[("sA", "loader")][0]
        assert meta["sample"] == "sA"
        assert any(e["type"] == "node_executing" for e in events)
        assert any(e["type"] == "node_executed" for e in events)
        for e in events:
            assert e["project_id"] == "e_basic"
            assert e["workflow"] == "w1"

    def test_cancellation_skips_all(self, projects_root, wf_registry):
        from backend import storage
        storage.ensure_project("e_cancel", "E")
        root = storage.project_root("e_cancel")
        _setup_workflow(root, "w1", ["sA"], [LOADER_NODE])

        cancel = threading.Event()
        cancel.set()
        events: list[dict] = []
        ctx = ExecutionContext(
            project_root=root, project_id="e_cancel",
            workflow_id="w1", root_sample_ids={"sA"},
            send_event=events.append, cancel=cancel,
        )
        tasks = [Task(
            node_id="loader", item_id="sA",
            node_instance=LOADER_NODE,
            node_class=wf_registry.get("MockLoader"),
        )]

        executor = WorkflowExecutor(ctx)
        executor.run(tasks)

        assert len(executor.outputs) == 0
        assert all(e["type"] == "node_queued" for e in events)

    def test_preload_makes_upstream_available(self, projects_root, wf_registry):
        from backend import storage
        storage.ensure_project("e_pre", "E")
        root = storage.project_root("e_pre")
        _setup_workflow(root, "w1", ["sA"], [LOADER_NODE, PROC_NODE])

        events: list[dict] = []
        ctx = ExecutionContext(
            project_root=root, project_id="e_pre",
            workflow_id="w1", root_sample_ids={"sA"},
            send_event=events.append,
        )
        tasks = [Task(
            node_id="proc", item_id="sA",
            node_instance=PROC_NODE,
            node_class=wf_registry.get("MockProcess"),
        )]

        executor = WorkflowExecutor(ctx)
        executor.preload("sA", "loader", {"sample": "sA"}, "lk")
        executor.run(tasks)

        assert ("sA", "proc") in executor.outputs
        result = executor.outputs[("sA", "proc")][0]
        assert result["result"] == 1
        assert result["source"] == {"sample": "sA"}


# ---------------------------------------------------------------------------
# TestPlanSingleNode
# ---------------------------------------------------------------------------


class TestPlanSingleNode:
    def test_skip_cache_and_extra_kwargs(self, projects_root, wf_registry):
        from backend import storage
        storage.ensure_project("s_basic", "S")
        root = storage.project_root("s_basic")
        _setup_workflow(root, "w1", ["sA", "sB"], [LOADER_NODE, PROC_NODE],
            item_statuses={
                "sA": {"loader": {"status": "complete", "cache_key": "lk",
                                  "output_meta": {"sample": "sA"}, "error": None}},
                "sB": {"loader": {"status": "complete", "cache_key": "lk",
                                  "output_meta": {"sample": "sB"}, "error": None}},
            },
        )

        tasks, preloaded, _ = plan_single_node(
            "s_basic", root, "w1", wf_registry,
            "proc", ["sA", "sB"],
            extra_kwargs={"model_path": "/w.pth"},
        )
        assert len(tasks) == 2
        for t in tasks:
            assert t.skip_cache is True
            assert t.extra_kwargs == {"model_path": "/w.pth"}
            assert t.node_id == "proc"
        assert ("sA", "loader") in preloaded
        assert ("sB", "loader") in preloaded

    def test_preloads_parent_upstream_for_sub_items(self, projects_root, wf_registry):
        from backend import storage
        storage.ensure_project("s_sub", "S")
        root = storage.project_root("s_sub")
        _setup_workflow(root, "w1", ["sA"],
            [LOADER_NODE, EXP_NODE, PROC_AFTER_EXP],
        )
        for i in range(2):
            d = root / "workflows" / "w1" / "items" / f"sA_{i}"
            _wj(d / "overrides.json", {})
            _wj(d / "status.json", {
                "exp": {"status": "complete", "cache_key": "ek",
                        "output_meta": {"slice": i}, "error": None},
            })

        tasks, preloaded, _ = plan_single_node(
            "s_sub", root, "w1", wf_registry,
            "proc", ["sA_0", "sA_1"],
        )
        assert len(tasks) == 2
        assert ("sA_0", "exp") in preloaded
        assert ("sA_1", "exp") in preloaded
        assert preloaded[("sA_0", "exp")] == {"slice": 0}
