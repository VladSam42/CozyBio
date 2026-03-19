from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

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


def run_graph(
    project_id: str,
    registry: Any,
    *,
    send_event: Any | None = None,
) -> dict[str, Any]:
    """Execute all nodes in the project sequentially.

    Returns status dict keyed by node_id.
    """
    project_root = storage._project_root(project_id)
    instances = storage.list_nodes(project_id)
    if not instances:
        return {}

    sorted_nodes = _topo_sort(instances)
    outputs: dict[str, Any] = {}
    statuses: dict[str, dict[str, Any]] = {}

    for inst in sorted_nodes:
        nid = inst["id"]
        ntype = inst["type"]

        if send_event:
            send_event({"type": "node_executing", "node_id": nid})

        try:
            cls = registry.get(ntype)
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

            params = inst.get("params", {})
            func = getattr(node_obj, cls.FUNCTION)
            result = func(
                **resolved_inputs,
                **{k: v for k, v in params.items() if v is not None},
                project_root=project_root,
                node_id=nid,
            )

            outputs[nid] = result
            statuses[nid] = {"status": "complete"}

            if send_event:
                send_event({"type": "node_executed", "node_id": nid})

        except Exception as e:
            logger.exception(f"Error executing node {nid}")
            statuses[nid] = {"status": "error", "error": str(e)}
            if send_event:
                send_event({
                    "type": "execution_error",
                    "node_id": nid,
                    "error": str(e),
                })
            break

    status_path = project_root / "status.json"
    status_path.write_text(json.dumps(statuses, indent=2))

    if send_event:
        send_event({"type": "execution_complete", "statuses": statuses})

    return statuses
