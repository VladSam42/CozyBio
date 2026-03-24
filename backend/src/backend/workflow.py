from __future__ import annotations

import json
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from backend.storage import atomic_write_json, slugify


def _unique_workflow_id(workflows_dir: Path, base: str) -> str:
    if not (workflows_dir / base).exists():
        return base
    n = 2
    while (workflows_dir / f"{base}-{n}").exists():
        n += 1
    return f"{base}-{n}"


def _read_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    return json.loads(path.read_text())


def _write_json(path: Path, data: dict[str, Any]) -> None:
    atomic_write_json(path, data)


def _wf_root(project_root: Path, workflow_id: str) -> Path:
    return project_root / "workflows" / workflow_id


# ---------------------------------------------------------------------------
# Workflow CRUD
# ---------------------------------------------------------------------------

def create_workflow(
    project_root: Path,
    sample_ids: list[str],
    name: str | None = None,
) -> dict[str, Any]:
    """Create workflow directory, workflow.json, auto-DataLoader, and item dirs."""
    workflows_dir = project_root / "workflows"
    workflows_dir.mkdir(exist_ok=True)

    display_name = name or "Workflow 1"
    wf_id = _unique_workflow_id(workflows_dir, slugify(display_name, fallback="workflow"))
    wf_dir = workflows_dir / wf_id
    wf_dir.mkdir()
    (wf_dir / "graph").mkdir()
    (wf_dir / "items").mkdir()

    wf_meta: dict[str, Any] = {
        "id": wf_id,
        "name": display_name,
        "sample_ids": list(sample_ids),
        "created": datetime.now(timezone.utc).isoformat(),
    }
    _write_json(wf_dir / "workflow.json", wf_meta)

    # Auto-create DataLoader recipe node
    dl_node: dict[str, Any] = {
        "id": "dataloader_1",
        "type": "DataLoader",
        "params": {},
        "inputs": {},
        "name": None,
        "position": {"x": 100, "y": 100},
    }
    _write_json(wf_dir / "graph" / "dataloader_1.json", dl_node)

    # Create item directories
    for sid in sample_ids:
        item_dir = wf_dir / "items" / sid
        item_dir.mkdir(exist_ok=True)
        _write_json(item_dir / "status.json", {})
        _write_json(item_dir / "overrides.json", {})

    return wf_meta


def list_workflows(project_root: Path) -> list[dict[str, Any]]:
    workflows_dir = project_root / "workflows"
    if not workflows_dir.is_dir():
        return []
    result: list[dict[str, Any]] = []
    for d in sorted(workflows_dir.iterdir()):
        meta_path = d / "workflow.json"
        if d.is_dir() and meta_path.exists():
            result.append(json.loads(meta_path.read_text()))
    return result


def read_workflow(project_root: Path, workflow_id: str) -> dict[str, Any]:
    path = _wf_root(project_root, workflow_id) / "workflow.json"
    if not path.exists():
        raise FileNotFoundError(f"Workflow not found: {workflow_id}")
    return json.loads(path.read_text())


def get_workflow_state(
    project_root: Path,
    workflow_id: str,
    registry: Any,
) -> dict[str, Any]:
    """Full table data: samples, topo-sorted columns, items with per-cell status."""
    from backend.runner import _topo_sort

    wf_dir = _wf_root(project_root, workflow_id)
    wf_meta = read_workflow(project_root, workflow_id)

    # Read recipe nodes and topo-sort for column order
    graph_dir = wf_dir / "graph"
    recipe_nodes: list[dict[str, Any]] = []
    if graph_dir.is_dir():
        for p in sorted(graph_dir.iterdir()):
            if p.suffix == ".json" and not p.name.startswith("."):
                recipe_nodes.append(json.loads(p.read_text()))

    try:
        sorted_nodes = _topo_sort(recipe_nodes)
    except ValueError:
        sorted_nodes = recipe_nodes

    columns = [
        {"node_id": n["id"], "type": n["type"], "name": n.get("name")}
        for n in sorted_nodes
    ]

    # Build items with per-cell status
    items_dir = wf_dir / "items"
    items: list[dict[str, Any]] = []

    item_dirs: list[Path] = []
    if items_dir.is_dir():
        item_dirs = sorted(
            d for d in items_dir.iterdir() if d.is_dir()
        )

    for item_dir in item_dirs:
        item_id = item_dir.name
        # Derive sample_id and sub_index from item_id
        # Root items: bare sample_id (sub_index=None)
        # Expansion items: {sample_id}_{digit} (sub_index=int)
        parts = item_id.rsplit("_", 1)
        if len(parts) == 2 and parts[1].isdigit() and item_id not in wf_meta["sample_ids"]:
            sample_id = parts[0]
            sub_index: int | None = int(parts[1])
        else:
            sample_id = item_id
            sub_index = None

        status_data = _read_json(item_dir / "status.json")
        overrides_data = _read_json(item_dir / "overrides.json")

        cells: dict[str, Any] = {}
        for col in columns:
            nid = col["node_id"]
            cell = status_data.get(nid, {})
            cells[nid] = {
                "status": cell.get("status", "idle"),
                "has_thumb": (item_dir / nid / "thumb.png").exists(),
                "has_overrides": nid in overrides_data and bool(overrides_data[nid]),
                "output_meta": cell.get("output_meta"),
                "error": cell.get("error"),
                "cache_key": cell.get("cache_key"),
            }

        items.append({
            "id": item_id,
            "sample_id": sample_id,
            "sub_index": sub_index,
            "cells": cells,
        })

    return {
        **wf_meta,
        "columns": columns,
        "items": items,
    }


def rename_workflow(project_root: Path, workflow_id: str, name: str) -> None:
    wf_meta = read_workflow(project_root, workflow_id)
    wf_meta["name"] = name
    _write_json(_wf_root(project_root, workflow_id) / "workflow.json", wf_meta)


def delete_workflow(project_root: Path, workflow_id: str) -> None:
    wf_dir = _wf_root(project_root, workflow_id)
    if not wf_dir.exists():
        raise FileNotFoundError(f"Workflow not found: {workflow_id}")
    shutil.rmtree(wf_dir)


# ---------------------------------------------------------------------------
# Sample management
# ---------------------------------------------------------------------------

def add_samples(
    project_root: Path,
    workflow_id: str,
    sample_ids: list[str],
) -> None:
    wf_meta = read_workflow(project_root, workflow_id)
    existing = set(wf_meta["sample_ids"])
    wf_dir = _wf_root(project_root, workflow_id)

    for sid in sample_ids:
        if sid in existing:
            continue
        wf_meta["sample_ids"].append(sid)
        existing.add(sid)
        item_dir = wf_dir / "items" / sid
        item_dir.mkdir(exist_ok=True)
        _write_json(item_dir / "status.json", {})
        _write_json(item_dir / "overrides.json", {})

    _write_json(wf_dir / "workflow.json", wf_meta)


def remove_sample(
    project_root: Path,
    workflow_id: str,
    sample_id: str,
) -> None:
    wf_meta = read_workflow(project_root, workflow_id)
    wf_meta["sample_ids"] = [s for s in wf_meta["sample_ids"] if s != sample_id]
    wf_dir = _wf_root(project_root, workflow_id)
    _write_json(wf_dir / "workflow.json", wf_meta)

    # Delete all item dirs for this sample (root + expansion sub-items)
    items_dir = wf_dir / "items"
    if items_dir.is_dir():
        for d in items_dir.iterdir():
            if d.is_dir() and (d.name == sample_id or d.name.startswith(f"{sample_id}_")):
                shutil.rmtree(d)


# ---------------------------------------------------------------------------
# Per-item overrides
# ---------------------------------------------------------------------------

def get_overrides(
    project_root: Path,
    workflow_id: str,
    item_id: str,
) -> dict[str, Any]:
    path = _wf_root(project_root, workflow_id) / "items" / item_id / "overrides.json"
    return _read_json(path)


def set_override(
    project_root: Path,
    workflow_id: str,
    item_id: str,
    node_id: str,
    params: dict[str, Any],
) -> None:
    path = _wf_root(project_root, workflow_id) / "items" / item_id / "overrides.json"
    data = _read_json(path)
    data[node_id] = params
    _write_json(path, data)


def clear_override(
    project_root: Path,
    workflow_id: str,
    item_id: str,
    node_id: str,
) -> None:
    path = _wf_root(project_root, workflow_id) / "items" / item_id / "overrides.json"
    data = _read_json(path)
    data.pop(node_id, None)
    _write_json(path, data)


# ---------------------------------------------------------------------------
# Per-item execution status
# ---------------------------------------------------------------------------

def read_item_status(
    project_root: Path,
    workflow_id: str,
    item_id: str,
) -> dict[str, Any]:
    path = _wf_root(project_root, workflow_id) / "items" / item_id / "status.json"
    return _read_json(path)


def write_item_cell(
    project_root: Path,
    workflow_id: str,
    item_id: str,
    node_id: str,
    cell: dict[str, Any],
) -> None:
    """Update one node's execution state in the item's status.json."""
    item_dir = _wf_root(project_root, workflow_id) / "items" / item_id
    item_dir.mkdir(parents=True, exist_ok=True)
    path = item_dir / "status.json"
    data = _read_json(path)
    data[node_id] = cell
    _write_json(path, data)
