from __future__ import annotations

import hashlib
import json
import logging
from pathlib import Path
from typing import Any, Callable

from backend import storage

logger = logging.getLogger(__name__)


def _topo_sort(instances: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Topological sort of node instances by their input references."""
    by_id = {n["id"]: n for n in instances}
    visited: set[str] = set()
    order: list[str] = []
    visiting: set[str] = set()

    def visit(nid: str) -> None:
        if nid in visited:
            return
        if nid in visiting:
            raise ValueError(f"Cycle detected involving node: {nid}")
        visiting.add(nid)
        node = by_id[nid]
        for inp in node.get("inputs", {}).values():
            if isinstance(inp, dict) and "node" in inp:
                upstream = inp["node"]
                if upstream not in by_id:
                    raise ValueError(f"Node '{nid}' references unknown node '{upstream}'")
                visit(upstream)
        visiting.discard(nid)
        visited.add(nid)
        order.append(nid)

    for nid in by_id:
        visit(nid)
    return [by_id[nid] for nid in order]


def _cache_key(inst: dict, upstream_keys: dict[str, str], extra: str | None = None) -> str:
    blob = json.dumps({
        "type": inst["type"],
        "params": inst.get("params", {}),
        "upstream": {
            k: upstream_keys.get(v["node"], "")
            for k, v in inst.get("inputs", {}).items()
            if isinstance(v, dict) and "node" in v
        },
        "extra": extra or "",
    }, sort_keys=True)
    return hashlib.sha256(blob.encode()).hexdigest()[:16]


def _make_progress(
    nid: str,
    project_id: str,
    send_event: Callable[[dict], None] | None,
) -> Callable[..., None]:
    def progress(*, step: int, total: int, message: str = "") -> None:
        if send_event:
            send_event({
                "type": "node_progress",
                "project_id": project_id,
                "node_id": nid,
                "step": step,
                "total": total,
                "message": message,
            })
    return progress


def run_graph(
    project_id: str,
    registry: Any,
    *,
    send_event: Callable[[dict], None] | None = None,
) -> None:
    """Execute all nodes in the project sequentially with caching."""
    project_root = storage._project_root(project_id)
    instances = storage.list_nodes(project_id)
    if not instances:
        return

    sorted_nodes = _topo_sort(instances)
    outputs: dict[str, Any] = {}
    upstream_keys: dict[str, str] = {}
    total = len(sorted_nodes)

    for idx, inst in enumerate(sorted_nodes):
        nid = inst["id"]
        ntype = inst["type"]

        cls = registry.get(ntype)
        if cls is None:
            raise RuntimeError(f"Unknown node type: {ntype}")

        params = inst.get("params", {})
        extra = cls.cache_extra(project_root=project_root, **params)
        new_key = _cache_key(inst, upstream_keys, extra)

        out_dir = project_root / "outputs" / nid
        meta = inst.get("output_meta")
        has_output = (
            (out_dir / "data.zarr").exists()
            or (out_dir / "batch").exists()
            or (meta and "zarr_path" in meta and Path(meta["zarr_path"]).exists())
        )
        if inst.get("cache_key") == new_key and meta and has_output:
            outputs[nid] = (inst["output_meta"],)
            upstream_keys[nid] = new_key
            if send_event:
                send_event({"type": "node_cached", "project_id": project_id, "node_id": nid})
            continue

        if send_event:
            send_event({
                "type": "node_executing",
                "project_id": project_id,
                "node_id": nid,
                "index": idx,
                "total": total,
            })

        try:
            node_obj = cls()

            resolved_inputs: dict[str, Any] = {}
            for key, val in inst.get("inputs", {}).items():
                if isinstance(val, dict) and "node" in val:
                    upstream_id = val["node"]
                    upstream_output = val.get("output", 0)
                    upstream_result = outputs.get(upstream_id)
                    if upstream_result is None:
                        raise RuntimeError(
                            f"Upstream '{upstream_id}' has no output for node '{nid}'"
                        )
                    if isinstance(upstream_output, int):
                        resolved_inputs[key] = upstream_result[upstream_output]
                    else:
                        resolved_inputs[key] = upstream_result
                else:
                    resolved_inputs[key] = val

            func = getattr(node_obj, cls.FUNCTION)
            progress = _make_progress(nid, project_id, send_event)
            result = func(
                **resolved_inputs,
                **{k: v for k, v in params.items() if v is not None},
                project_root=project_root,
                node_id=nid,
                progress=progress,
            )

            outputs[nid] = result
            upstream_keys[nid] = new_key

            inst["status"] = "complete"
            inst["cache_key"] = new_key
            inst["output_meta"] = result[0] if result else None
            inst["error"] = None
            storage.write_node(project_id, nid, inst)

            if send_event:
                send_event({"type": "node_executed", "project_id": project_id, "node_id": nid})

        except Exception as e:
            logger.exception(f"Error executing node {nid}")
            inst["status"] = "error"
            inst["cache_key"] = None
            inst["output_meta"] = None
            inst["error"] = str(e)
            storage.write_node(project_id, nid, inst)

            if send_event:
                send_event({
                    "type": "execution_error",
                    "project_id": project_id,
                    "node_id": nid,
                    "error": str(e),
                })
            break
