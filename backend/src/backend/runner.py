from __future__ import annotations

import hashlib
import json
import logging
import shutil
import threading
from dataclasses import dataclass, field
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
    project_root = storage.project_root(project_id)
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


# ---------------------------------------------------------------------------
# Workflow runner (per-item execution with expansion)
# ---------------------------------------------------------------------------

def _parent_item_id(item_id: str, root_sample_ids: set[str]) -> str:
    """For expansion sub-items like 'sample_3', return 'sample'.
    Root items are returned unchanged."""
    if item_id in root_sample_ids:
        return item_id
    parts = item_id.rsplit("_", 1)
    if len(parts) == 2 and parts[1].isdigit():
        return parts[0]
    return item_id


def _cache_key_for_resolved(
    node_type: str,
    resolved_params: dict[str, Any],
    upstream_keys: dict[tuple[str, str], str],
    item_id: str,
    node_inputs: dict[str, Any],
    root_sample_ids: set[str],
    extra: str | None = None,
) -> str:
    blob = json.dumps({
        "type": node_type,
        "params": resolved_params,
        "upstream": {
            k: upstream_keys.get((_parent_item_id(item_id, root_sample_ids), v["node"]), "")
            for k, v in node_inputs.items()
            if isinstance(v, dict) and "node" in v
        },
        "extra": extra or "",
    }, sort_keys=True)
    return hashlib.sha256(blob.encode()).hexdigest()[:16]


def resolve_params(
    schema_inputs: dict[str, Any],
    recipe_params: dict[str, Any],
    overrides: dict[str, Any],
) -> dict[str, Any]:
    """Three-level merge: definition defaults < recipe params < item overrides."""
    resolved: dict[str, Any] = {}
    for section in ("required", "optional"):
        for key, spec in schema_inputs.get(section, {}).items():
            if len(spec) >= 2 and isinstance(spec[1], dict):
                default = spec[1].get("default")
            else:
                default = None
            val = overrides.get(key, recipe_params.get(key, default))
            if val is not None:
                resolved[key] = val
    return resolved


def _workflow_provided_params(schema_inputs: dict[str, Any]) -> set[str]:
    """Return param keys with widget: 'pool_sample' — injected by the workflow context."""
    result: set[str] = set()
    for section in ("required", "optional"):
        for key, spec in schema_inputs.get(section, {}).items():
            if len(spec) >= 2 and isinstance(spec[1], dict):
                if spec[1].get("widget") == "pool_sample":
                    result.add(key)
    return result


def _generate_output_thumbnail(output_dir: Path, output_meta: dict[str, Any] | None) -> None:
    """Generate a simple MIP thumbnail for the node's output."""
    if not output_meta:
        return
    zarr_path = output_meta.get("zarr_path")
    axes = output_meta.get("axes")
    if not zarr_path or not axes or not Path(zarr_path).exists():
        return
    try:
        from backend.pool import _generate_mip_thumbnail
        thumb_path = output_dir / "thumb.png"
        _generate_mip_thumbnail(Path(zarr_path), thumb_path, axes)
    except Exception:
        logger.debug("Thumbnail generation failed for %s", output_dir, exc_info=True)


def _generate_labels_thumbnail(
    output_dir: Path,
    output_meta: dict[str, Any],
    node: dict[str, Any],
    outputs: dict[tuple[str, str], Any],
    item_id: str,
    root_sample_ids: set[str],
) -> None:
    """Generate a labels overlay thumbnail by finding the upstream volume."""
    try:
        volume_ref = node.get("inputs", {}).get("volume")
        if not isinstance(volume_ref, dict) or "node" not in volume_ref:
            _generate_output_thumbnail(output_dir, output_meta)
            return

        upstream_nid = volume_ref["node"]
        upstream_result = outputs.get((item_id, upstream_nid))
        if not upstream_result and item_id not in root_sample_ids:
            parent = item_id.rsplit("_", 1)[0]
            upstream_result = outputs.get((parent, upstream_nid))

        upstream_meta = upstream_result[0] if upstream_result else None
        if not upstream_meta or "zarr_path" not in upstream_meta:
            _generate_output_thumbnail(output_dir, output_meta)
            return

        from backend.pool import _generate_labels_thumbnail as _pool_labels_thumb
        _pool_labels_thumb(
            Path(output_meta["zarr_path"]),
            Path(upstream_meta["zarr_path"]),
            output_dir / "thumb.png",
            output_meta.get("axes", []),
            upstream_meta.get("axes", []),
            upstream_meta.get("channel"),
        )
    except Exception:
        logger.debug("Labels thumbnail failed for %s, falling back", output_dir, exc_info=True)
        _generate_output_thumbnail(output_dir, output_meta)


def _has_output(
    cell: dict[str, Any],
    project_root: Path,
    workflow_id: str,
    item_id: str,
    node_id: str,
) -> bool:
    """Check if a cached cell's output still exists on disk."""
    meta = cell.get("output_meta")
    if not meta:
        return False
    if "zarr_path" in meta and Path(meta["zarr_path"]).exists():
        return True
    if "csv_path" in meta and Path(meta["csv_path"]).exists():
        return True
    item_out = project_root / "workflows" / workflow_id / "items" / item_id / node_id
    return (item_out / "data.zarr").exists() or (item_out / "batch").exists()


def _resolve_upstream(
    item_id: str,
    node_inputs: dict[str, Any],
    outputs: dict[tuple[str, str], Any],
    root_sample_ids: set[str],
) -> dict[str, Any]:
    """Resolve upstream node outputs for the current item, handling expansion lineage."""
    resolved: dict[str, Any] = {}
    for key, val in node_inputs.items():
        if isinstance(val, dict) and "node" in val:
            upstream_id = val["node"]
            upstream_output = val.get("output", 0)

            # Try direct lookup first
            lookup_key = (item_id, upstream_id)
            if lookup_key not in outputs:
                # For expansion sub-items, try parent sample_id
                parts = item_id.rsplit("_", 1)
                if len(parts) == 2 and parts[1].isdigit() and item_id not in root_sample_ids:
                    lookup_key = (parts[0], upstream_id)

            upstream_result = outputs.get(lookup_key)
            if upstream_result is None:
                raise RuntimeError(
                    f"Upstream '{upstream_id}' has no output for item '{item_id}'"
                )
            if isinstance(upstream_output, int):
                resolved[key] = upstream_result[upstream_output]
            else:
                resolved[key] = upstream_result
        else:
            resolved[key] = val
    return resolved


# ---------------------------------------------------------------------------
# Plan / Execute / Orchestrate data types
# ---------------------------------------------------------------------------


@dataclass
class Task:
    node_id: str
    item_id: str
    node_instance: dict        # recipe JSON from graph/
    node_class: type           # CozyNode subclass
    skip_cache: bool = False
    extra_kwargs: dict[str, Any] = field(default_factory=dict)


@dataclass
class ExecutionContext:
    project_root: Path
    project_id: str
    workflow_id: str
    root_sample_ids: set[str]
    send_event: Callable[[dict], None] | None = None
    cancel: threading.Event | None = None


# ---------------------------------------------------------------------------
# Planning
# ---------------------------------------------------------------------------


def _in_scope(
    scope: str, iid: str, nid: str,
    target_item_id: str | None, target_node_id: str | None,
    downstream_nids: set[str] | None = None,
) -> bool:
    if scope == "all":
        return True
    if scope == "cell":
        if iid != target_item_id:
            return False
        return nid == target_node_id or (downstream_nids is not None and nid in downstream_nids)
    if scope == "item":
        return iid == target_item_id
    if scope == "column":
        return nid == target_node_id or (downstream_nids is not None and nid in downstream_nids)
    return True


def _downstream_of(sorted_nodes: list[dict], target_node_id: str) -> set[str]:
    """Return node IDs that are strictly downstream of target in the DAG."""
    downstream: set[str] = {target_node_id}
    for node in sorted_nodes:
        nid = node["id"]
        if nid in downstream:
            continue
        for inp in node.get("inputs", {}).values():
            if isinstance(inp, dict) and inp.get("node") in downstream:
                downstream.add(nid)
                break
    downstream.discard(target_node_id)
    return downstream


def _discover_expansion(
    wf_mod: Any,
    project_root: Path,
    workflow_id: str,
    item_id: str,
    node_id: str,
    cell: dict[str, Any],
    preloaded_outputs: dict[tuple[str, str], dict],
    preloaded_keys: dict[tuple[str, str], str],
) -> list[str] | None:
    """If cell shows expansion, discover sub-items and preload their outputs.
    Returns sub-item IDs or None."""
    meta = cell.get("output_meta")
    if not meta or not isinstance(meta, dict) or not meta.get("expand"):
        return None
    count = meta.get("count", 0)
    if count == 0:
        return None
    sub_ids: list[str] = []
    for i in range(count):
        sub_id = f"{item_id}_{i}"
        sub_ids.append(sub_id)
        sub_cell = wf_mod.read_item_status(
            project_root, workflow_id, sub_id,
        ).get(node_id, {})
        sub_meta = sub_cell.get("output_meta")
        if sub_meta:
            preloaded_outputs[(sub_id, node_id)] = sub_meta
            preloaded_keys[(sub_id, node_id)] = sub_cell.get("cache_key", "")
    return sub_ids


def plan_workflow(
    project_id: str,
    project_root: Path,
    workflow_id: str,
    registry: Any,
    scope: str = "all",
    item_id: str | None = None,
    node_id: str | None = None,
    skip_cache: bool = False,
) -> tuple[list[Task], dict[tuple[str, str], dict], dict[tuple[str, str], str]]:
    """Plan which (node, item) tasks to execute and preload cached outputs.

    Returns (tasks, preloaded_outputs, preloaded_keys).
    preloaded_outputs values are raw output_meta dicts.

    When skip_cache=True, the target node(s) and all downstream nodes are
    included as tasks with skip_cache=True, forcing re-execution.
    """
    from backend import workflow as wf_mod

    graph_dir = f"workflows/{workflow_id}/graph"
    recipe_nodes = storage.list_nodes(project_id, graph_dir=graph_dir)
    if not recipe_nodes:
        return [], {}, {}

    sorted_nodes = _topo_sort(recipe_nodes)
    wf_data = wf_mod.read_workflow(project_root, workflow_id)
    active_items: list[str] = list(wf_data["sample_ids"])

    downstream_nids: set[str] | None = None
    if skip_cache and node_id and scope in ("column", "cell"):
        downstream_nids = _downstream_of(sorted_nodes, node_id)

    tasks: list[Task] = []
    preloaded_outputs: dict[tuple[str, str], dict] = {}
    preloaded_keys: dict[tuple[str, str], str] = {}

    for node in sorted_nodes:
        nid = node["id"]
        cls = registry.get(node["type"])
        if cls is None:
            raise RuntimeError(f"Unknown node type: {node['type']}")

        next_active: list[str] = []
        for iid in list(active_items):
            cell = wf_mod.read_item_status(
                project_root, workflow_id, iid,
            ).get(nid, {})

            if _in_scope(scope, iid, nid, item_id, node_id, downstream_nids):
                tasks.append(Task(
                    node_id=nid, item_id=iid,
                    node_instance=node, node_class=cls,
                    skip_cache=skip_cache,
                ))
            else:
                meta = cell.get("output_meta")
                if meta:
                    preloaded_outputs[(iid, nid)] = meta
                    preloaded_keys[(iid, nid)] = cell.get("cache_key", "")

            sub_ids = _discover_expansion(
                wf_mod, project_root, workflow_id, iid, nid,
                cell, preloaded_outputs, preloaded_keys,
            )
            next_active.extend(sub_ids if sub_ids else [iid])

        active_items = next_active

    return tasks, preloaded_outputs, preloaded_keys


def plan_single_node(
    project_id: str,
    project_root: Path,
    workflow_id: str,
    registry: Any,
    node_id: str,
    item_ids: list[str],
    *,
    skip_cache: bool = True,
    extra_kwargs: dict[str, Any] | None = None,
) -> tuple[list[Task], dict[tuple[str, str], dict], dict[tuple[str, str], str]]:
    """Plan execution of a single node on specific items.

    Pre-loads upstream cached outputs from status.json so the executor
    can resolve inputs without running upstream nodes.
    """
    from backend import workflow as wf_mod

    graph_dir = f"workflows/{workflow_id}/graph"
    recipe_nodes = storage.list_nodes(project_id, graph_dir=graph_dir)
    by_id = {n["id"]: n for n in recipe_nodes}
    node = by_id.get(node_id)
    if not node:
        raise RuntimeError(f"Node '{node_id}' not found in workflow graph")

    cls = registry.get(node["type"])
    if cls is None:
        raise RuntimeError(f"Unknown node type: {node['type']}")

    wf_data = wf_mod.read_workflow(project_root, workflow_id)
    root_sample_ids = set(wf_data["sample_ids"])
    upstream_nids = [
        v["node"] for v in node.get("inputs", {}).values()
        if isinstance(v, dict) and "node" in v
    ]

    tasks: list[Task] = []
    preloaded_outputs: dict[tuple[str, str], dict] = {}
    preloaded_keys: dict[tuple[str, str], str] = {}

    for iid in item_ids:
        tasks.append(Task(
            node_id=node_id, item_id=iid,
            node_instance=node, node_class=cls,
            skip_cache=skip_cache,
            extra_kwargs=dict(extra_kwargs) if extra_kwargs else {},
        ))
        parent = _parent_item_id(iid, root_sample_ids)
        lookup_iids = [iid] if iid == parent else [iid, parent]
        for lookup_iid in lookup_iids:
            status = wf_mod.read_item_status(project_root, workflow_id, lookup_iid)
            for upstream_nid in upstream_nids:
                cell = status.get(upstream_nid, {})
                meta = cell.get("output_meta")
                if meta and (lookup_iid, upstream_nid) not in preloaded_outputs:
                    preloaded_outputs[(lookup_iid, upstream_nid)] = meta
                    preloaded_keys[(lookup_iid, upstream_nid)] = cell.get("cache_key", "")

    return tasks, preloaded_outputs, preloaded_keys


# ---------------------------------------------------------------------------
# Execution
# ---------------------------------------------------------------------------


class WorkflowExecutor:
    """Runs a sequence of Tasks, managing shared output state."""

    def __init__(self, ctx: ExecutionContext) -> None:
        self.ctx = ctx
        self.outputs: dict[tuple[str, str], Any] = {}
        self.upstream_keys: dict[tuple[str, str], str] = {}
        self._wf_mod: Any = None

    def preload(
        self, item_id: str, node_id: str, output_meta: dict, cache_key: str,
    ) -> None:
        self.outputs[(item_id, node_id)] = (output_meta,)
        self.upstream_keys[(item_id, node_id)] = cache_key

    def run(self, tasks: list[Task]) -> None:
        from backend import workflow as wf_mod
        self._wf_mod = wf_mod

        for t in tasks:
            self._send({"type": "node_queued", "node_id": t.node_id, "item_id": t.item_id})

        i = 0
        while i < len(tasks):
            if self.ctx.cancel and self.ctx.cancel.is_set():
                return
            sub_ids = self._execute_task(tasks[i])
            if sub_ids:
                self._splice_expansion(tasks, i, tasks[i].item_id, sub_ids)
            i += 1

    def _send(self, evt: dict) -> None:
        evt.setdefault("project_id", self.ctx.project_id)
        evt.setdefault("workflow", self.ctx.workflow_id)
        if self.ctx.send_event:
            self.ctx.send_event(evt)

    def _execute_task(self, task: Task) -> list[str] | None:
        """Execute a single task. Returns sub-item IDs if expansion occurred."""
        nid = task.node_id
        iid = task.item_id
        cls = task.node_class
        node = task.node_instance
        ntype = node["type"]
        wf_mod = self._wf_mod

        schema = cls.get_schema()
        schema_inputs = schema["inputs"]
        pool_params = _workflow_provided_params(schema_inputs)

        item_overrides = wf_mod.get_overrides(
            self.ctx.project_root, self.ctx.workflow_id, iid,
        )
        node_overrides = item_overrides.get(nid, {})
        resolved = resolve_params(schema_inputs, node.get("params", {}), node_overrides)

        sample_id = _parent_item_id(iid, self.ctx.root_sample_ids)
        for key in pool_params:
            if key not in resolved:
                resolved[key] = sample_id


        try:
            extra = cls.cache_extra(project_root=self.ctx.project_root, **resolved)
        except Exception:
            extra = None
        new_key = _cache_key_for_resolved(
            ntype, resolved, self.upstream_keys, iid,
            node.get("inputs", {}), self.ctx.root_sample_ids, extra,
        )

        if not task.skip_cache:
            cell = wf_mod.read_item_status(
                self.ctx.project_root, self.ctx.workflow_id, iid,
            ).get(nid, {})
            if (
                cell.get("cache_key") == new_key
                and _has_output(cell, self.ctx.project_root, self.ctx.workflow_id, iid, nid)
            ):
                self.outputs[(iid, nid)] = (cell["output_meta"],)
                self.upstream_keys[(iid, nid)] = new_key
                self._send({"type": "node_cached", "node_id": nid, "item_id": iid})
                return None

        self._send({"type": "node_executing", "node_id": nid, "item_id": iid})
        output_dir = (
            self.ctx.project_root / "workflows" / self.ctx.workflow_id
            / "items" / iid / nid
        )
        output_dir.mkdir(parents=True, exist_ok=True)

        try:
            resolved_inputs = _resolve_upstream(
                iid, node.get("inputs", {}), self.outputs, self.ctx.root_sample_ids,
            )
            node_obj = cls()
            func = getattr(node_obj, cls.FUNCTION)
            progress = _make_progress(nid, self.ctx.project_id, self.ctx.send_event)
            result = func(
                **resolved_inputs,
                **{k: v for k, v in resolved.items() if v is not None},
                **task.extra_kwargs,
                project_root=self.ctx.project_root,
                node_id=nid,
                output_dir=output_dir,
                progress=progress,
            )

            wf_mod.write_item_cell(
                self.ctx.project_root, self.ctx.workflow_id, iid, nid,
                {
                    "status": "complete",
                    "cache_key": new_key,
                    "output_meta": result[0] if result else None,
                    "error": None,
                },
            )
            self.outputs[(iid, nid)] = result
            self.upstream_keys[(iid, nid)] = new_key

            self._send({
                "type": "node_executed",
                "node_id": nid,
                "item_id": iid,
                "output_meta": result[0] if result else None,
            })

            # Thumbnail
            if result and result[0] and not (isinstance(result[0], dict) and result[0].get("expand")):
                if "TABLE" in cls.RETURN_TYPES:
                    pass
                elif "LABELS" in cls.RETURN_TYPES:
                    _generate_labels_thumbnail(
                        output_dir, result[0], node,
                        self.outputs, iid, self.ctx.root_sample_ids,
                    )
                else:
                    _generate_output_thumbnail(output_dir, result[0])
                thumb = output_dir / "thumb.png"
                if not thumb.exists():
                    pool_thumb = Path(result[0].get("zarr_path", "")).parent / "thumb.png"
                    if pool_thumb.exists():
                        shutil.copy2(pool_thumb, thumb)

            # Expansion
            if result and result[0] and isinstance(result[0], dict) and result[0].get("expand"):
                expand_meta = result[0]
                count = expand_meta.get("count", 0)
                sub_item_ids: list[str] = []
                for si in range(count):
                    sub_id = f"{sample_id}_{si}"
                    sub_item_ids.append(sub_id)

                    sub_dir = (
                        self.ctx.project_root / "workflows" / self.ctx.workflow_id
                        / "items" / sub_id
                    )
                    sub_dir.mkdir(parents=True, exist_ok=True)
                    wf_mod._write_json(sub_dir / "status.json", {})
                    wf_mod._write_json(sub_dir / "overrides.json", {})

                    items_list = expand_meta.get("items", [])
                    sub_out_meta = items_list[si] if si < len(items_list) else {}
                    wf_mod.write_item_cell(
                        self.ctx.project_root, self.ctx.workflow_id, sub_id, nid,
                        {
                            "status": "complete",
                            "cache_key": new_key,
                            "output_meta": sub_out_meta,
                            "error": None,
                        },
                    )
                    self.outputs[(sub_id, nid)] = (sub_out_meta,)
                    self.upstream_keys[(sub_id, nid)] = new_key
                return sub_item_ids

            return None

        except Exception as e:
            logger.exception(f"Error executing node {nid} for item {iid}")
            wf_mod.write_item_cell(
                self.ctx.project_root, self.ctx.workflow_id, iid, nid,
                {
                    "status": "error",
                    "cache_key": None,
                    "output_meta": None,
                    "error": str(e),
                },
            )
            self._send({
                "type": "execution_error",
                "node_id": nid,
                "item_id": iid,
                "error": str(e),
            })
            return None

    @staticmethod
    def _splice_expansion(
        tasks: list[Task], current_idx: int,
        parent_item_id: str, sub_item_ids: list[str],
    ) -> None:
        """Replace remaining tasks that reference parent_item_id with
        copies for each sub-item. On incremental re-runs where the planner
        already discovered expansion, downstream tasks already have sub-item
        IDs, so this is a no-op by design."""
        i = current_idx + 1
        while i < len(tasks):
            if tasks[i].item_id == parent_item_id:
                original = tasks[i]
                new_tasks = [
                    Task(
                        node_id=original.node_id,
                        item_id=sub_id,
                        node_instance=original.node_instance,
                        node_class=original.node_class,
                        skip_cache=original.skip_cache,
                        extra_kwargs=original.extra_kwargs,
                    )
                    for sub_id in sub_item_ids
                ]
                tasks[i:i + 1] = new_tasks
                i += len(new_tasks)
            else:
                i += 1


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------


def run_workflow(
    project_id: str,
    workflow_id: str,
    registry: Any,
    *,
    scope: str = "all",
    item_id: str | None = None,
    node_id: str | None = None,
    skip_cache: bool = False,
    send_event: Callable[[dict], None] | None = None,
    cancel: threading.Event | None = None,
) -> None:
    """Execute a workflow: plan tasks then run them via WorkflowExecutor."""
    from backend import workflow as wf_mod

    project_root = storage.project_root(project_id)
    wf_data = wf_mod.read_workflow(project_root, workflow_id)

    tasks, preloaded_outputs, preloaded_keys = plan_workflow(
        project_id, project_root, workflow_id, registry, scope, item_id, node_id,
        skip_cache=skip_cache,
    )
    if not tasks:
        return

    ctx = ExecutionContext(
        project_root=project_root,
        project_id=project_id,
        workflow_id=workflow_id,
        root_sample_ids=set(wf_data["sample_ids"]),
        send_event=send_event,
        cancel=cancel,
    )
    executor = WorkflowExecutor(ctx)
    for (iid, nid), output_meta in preloaded_outputs.items():
        executor.preload(iid, nid, output_meta, preloaded_keys[(iid, nid)])
    executor.run(tasks)
