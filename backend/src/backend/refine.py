"""Refine session management and correction operations.

Handles Edit mode state, Remove corrections with dual-write to data.zarr + labels.zarr,
RLE mask encoding for undo support, and active-session tracking for cache policy.
"""
from __future__ import annotations

import base64
import json
import logging
from pathlib import Path
from typing import Any

import numpy as np
import zarr
from skimage.draw import polygon as draw_polygon

from backend.storage import atomic_write_json

logger = logging.getLogger(__name__)

# In-memory set of (project_id, wf_id, node_id) with active Edit sessions.
# Used by data.py to switch cache headers from immutable to no-cache.
active_sessions: set[tuple[str, str, str]] = set()

THRESHOLD_ROUND_1 = 10
MIN_IMAGES_ROUND_1 = 2


# ---------------------------------------------------------------------------
# Path helpers
# ---------------------------------------------------------------------------

def _refine_dir(project_root: Path, wf_id: str, node_id: str) -> Path:
    return project_root / "workflows" / wf_id / "refine" / node_id


def _corrections_dir(
    project_root: Path, wf_id: str, node_id: str, item_id: str,
) -> Path:
    return _refine_dir(project_root, wf_id, node_id) / "corrections" / item_id


def _data_zarr_path(
    project_root: Path, wf_id: str, item_id: str, node_id: str,
) -> Path:
    return project_root / "workflows" / wf_id / "items" / item_id / node_id / "data.zarr"


# ---------------------------------------------------------------------------
# RLE encode / decode
# ---------------------------------------------------------------------------

def rle_encode(mask_2d: np.ndarray) -> str:
    """Run-length encode a 2D boolean mask -> base64 string."""
    flat = mask_2d.ravel().astype(bool)
    if len(flat) == 0:
        return base64.b64encode(np.array([], dtype=np.uint32).tobytes()).decode("ascii")
    changes = np.diff(flat.astype(np.int8))
    change_idx = np.flatnonzero(changes)
    runs: list[int] = []
    prev = 0
    for idx in change_idx:
        runs.append(idx + 1 - prev)
        prev = idx + 1
    runs.append(len(flat) - prev)
    # First run is count of False if flat[0] is False, else 0
    if flat[0]:
        runs.insert(0, 0)
    return base64.b64encode(np.array(runs, dtype=np.uint32).tobytes()).decode("ascii")


def rle_decode(encoded: str, shape: tuple[int, int]) -> np.ndarray:
    """Decode a base64 RLE string back to a 2D boolean mask."""
    raw = base64.b64decode(encoded)
    runs = np.frombuffer(raw, dtype=np.uint32)
    flat = np.zeros(shape[0] * shape[1], dtype=bool)
    pos = 0
    val = False  # alternates: False, True, False, True, ...
    for length in runs:
        if val:
            flat[pos : pos + length] = True
        pos += length
        val = not val
    return flat.reshape(shape)


# ---------------------------------------------------------------------------
# labels.zarr management
# ---------------------------------------------------------------------------

def _ensure_labels_zarr(data_zarr_path: Path, labels_zarr_path: Path) -> zarr.Array:
    """Create or open a sparse labels.zarr mirroring data.zarr's metadata."""
    if labels_zarr_path.exists():
        store = zarr.storage.LocalStore(str(labels_zarr_path))
        root = zarr.open_group(store, mode="r+", zarr_format=2)
        return root["0"]

    # Read data.zarr metadata to mirror it
    data_store = zarr.storage.LocalStore(str(data_zarr_path))
    data_root = zarr.open_group(data_store, mode="r", zarr_format=2)
    data_arr = data_root["0"]

    store = zarr.storage.LocalStore(str(labels_zarr_path))
    root = zarr.open_group(store, mode="w", zarr_format=2)

    # Copy OME-NGFF attrs from data.zarr
    root.attrs.update(dict(data_root.attrs))

    arr = root.create_array(
        "0",
        shape=data_arr.shape,
        chunks=data_arr.chunks,
        dtype=data_arr.dtype,
        fill_value=0,
    )
    return arr


def _sync_slice_to_labels(
    data_arr: zarr.Array, labels_arr: zarr.Array, z_index: int,
) -> None:
    """Copy a full XY slice from data.zarr to labels.zarr."""
    labels_arr[z_index] = data_arr[z_index]


# ---------------------------------------------------------------------------
# log.json helpers
# ---------------------------------------------------------------------------

def _read_log(log_path: Path) -> list[dict[str, Any]]:
    if not log_path.exists():
        return []
    return json.loads(log_path.read_text())


def _append_log(log_path: Path, entry: dict[str, Any]) -> None:
    log = _read_log(log_path)
    log.append(entry)
    atomic_write_json(log_path, log)


def _trainable_slices(log: list[dict[str, Any]]) -> set[int]:
    """Return z-indices that have trainable (Add or BoundaryEdit) corrections."""
    slices: set[int] = set()
    for entry in log:
        if entry["type"] in ("add", "boundary_edit"):
            if "slice_index" in entry:
                slices.add(entry["slice_index"])
    return slices


# ---------------------------------------------------------------------------
# state.json management
# ---------------------------------------------------------------------------

def _read_state(state_path: Path) -> dict[str, Any]:
    if not state_path.exists():
        return {}
    return json.loads(state_path.read_text())


def _write_state(state_path: Path, state: dict[str, Any]) -> None:
    atomic_write_json(state_path, state)


# ---------------------------------------------------------------------------
# Session lifecycle
# ---------------------------------------------------------------------------

def start(
    project_root: Path,
    project_id: str,
    wf_id: str,
    node_id: str,
) -> dict[str, Any]:
    """Start or resume an Edit mode session. Returns state."""
    refine = _refine_dir(project_root, wf_id, node_id)
    state_path = refine / "state.json"

    existing = _read_state(state_path)
    if existing.get("active"):
        active_sessions.add((project_id, wf_id, node_id))
        return existing

    refine.mkdir(parents=True, exist_ok=True)
    state: dict[str, Any] = {
        "active": True,
        "round": existing.get("round", 0),
        "threshold": THRESHOLD_ROUND_1,
        "min_images": MIN_IMAGES_ROUND_1,
        "trainable_count": existing.get("trainable_count", 0),
        "corrected_items": existing.get("corrected_items", {}),
    }
    _write_state(state_path, state)
    active_sessions.add((project_id, wf_id, node_id))
    return state


def get_state(
    project_root: Path, wf_id: str, node_id: str,
) -> dict[str, Any]:
    state_path = _refine_dir(project_root, wf_id, node_id) / "state.json"
    state = _read_state(state_path)
    if not state:
        return {"active": False, "round": 0, "threshold": THRESHOLD_ROUND_1,
                "corrected_items": {}, "trainable_count": 0}
    return state


def done(
    project_root: Path,
    project_id: str,
    wf_id: str,
    node_id: str,
) -> None:
    """Exit Edit mode and mark downstream nodes as stale."""
    refine = _refine_dir(project_root, wf_id, node_id)
    state_path = refine / "state.json"
    state = _read_state(state_path)
    state["active"] = False
    _write_state(state_path, state)
    active_sessions.discard((project_id, wf_id, node_id))

    _mark_downstream_stale(project_root, wf_id, node_id)


def _mark_downstream_stale(
    project_root: Path, wf_id: str, node_id: str,
) -> None:
    from backend import workflow as wf_mod
    from backend.runner import _topo_sort, _downstream_of

    graph_dir = f"workflows/{wf_id}/graph"
    # Use project_root directly to read nodes
    nodes_dir = project_root / graph_dir
    if not nodes_dir.is_dir():
        return
    recipe_nodes = []
    for p in sorted(nodes_dir.iterdir()):
        if p.suffix == ".json" and not p.name.startswith("."):
            recipe_nodes.append(json.loads(p.read_text()))

    sorted_nodes = _topo_sort(recipe_nodes)
    downstream = _downstream_of(sorted_nodes, node_id)
    if not downstream:
        return

    items_dir = project_root / "workflows" / wf_id / "items"
    if not items_dir.is_dir():
        return
    for item_dir in items_dir.iterdir():
        if not item_dir.is_dir():
            continue
        item_id = item_dir.name
        status = wf_mod.read_item_status(project_root, wf_id, item_id)
        for ds_nid in downstream:
            existing_cell = status.get(ds_nid, {})
            existing_cell["status"] = "stale"
            wf_mod.write_item_cell(project_root, wf_id, item_id, ds_nid, existing_cell)


def register_active_sessions(project_root: Path, project_id: str) -> None:
    """Scan all workflows for active refine sessions and populate active_sessions."""
    wf_dir = project_root / "workflows"
    if not wf_dir.is_dir():
        return
    for wf in wf_dir.iterdir():
        refine_dir = wf / "refine"
        if not refine_dir.is_dir():
            continue
        for node_dir in refine_dir.iterdir():
            state_path = node_dir / "state.json"
            if state_path.exists():
                state = _read_state(state_path)
                if state.get("active"):
                    active_sessions.add((project_id, wf.name, node_dir.name))


# ---------------------------------------------------------------------------
# Cache policy
# ---------------------------------------------------------------------------

def is_refine_active(project_id: str, zarr_logical_path: str) -> bool:
    """Check if a zarr path falls under an active Edit session."""
    if not active_sessions:
        return False
    parts = zarr_logical_path.split("/")
    # Pattern: workflows/{wf_id}/items/{item_id}/{node_id}/data.zarr/...
    # Pattern: workflows/{wf_id}/refine/{node_id}/corrections/{item_id}/labels.zarr/...
    if len(parts) < 3 or parts[0] != "workflows":
        return False
    wf_id = parts[1]
    if len(parts) >= 6 and parts[2] == "items":
        # workflows/{wf_id}/items/{item_id}/{node_id}/...
        node_id = parts[4]
        return (project_id, wf_id, node_id) in active_sessions
    if len(parts) >= 4 and parts[2] == "refine":
        # workflows/{wf_id}/refine/{node_id}/...
        node_id = parts[3]
        return (project_id, wf_id, node_id) in active_sessions
    return False


# ---------------------------------------------------------------------------
# Correction: Remove
# ---------------------------------------------------------------------------

def correct_remove(
    project_root: Path,
    wf_id: str,
    node_id: str,
    item_id: str,
    object_id: int,
) -> dict[str, Any]:
    """Remove all voxels of a given label from data.zarr, log RLE mask."""
    data_path = _data_zarr_path(project_root, wf_id, item_id, node_id)
    data_store = zarr.storage.LocalStore(str(data_path))
    data_root = zarr.open_group(data_store, mode="r+", zarr_format=2)
    data_arr = data_root["0"]

    nz = data_arr.shape[0]
    mask_rle: dict[str, str] = {}
    mutated_slices: list[int] = []

    corr_dir = _corrections_dir(project_root, wf_id, node_id, item_id)
    corr_dir.mkdir(parents=True, exist_ok=True)
    log_path = corr_dir / "log.json"
    log = _read_log(log_path)
    trainable_z = _trainable_slices(log)

    labels_zarr_path = corr_dir / "labels.zarr"
    labels_arr = None

    for z in range(nz):
        slice_data = np.array(data_arr[z])
        hit = slice_data == object_id
        if not hit.any():
            continue

        mask_rle[str(z)] = rle_encode(hit)
        slice_data[hit] = 0
        data_arr[z] = slice_data
        mutated_slices.append(z)

        if z in trainable_z:
            if labels_arr is None:
                labels_arr = _ensure_labels_zarr(data_path, labels_zarr_path)
            _sync_slice_to_labels(data_arr, labels_arr, z)

    # Read num_labels from status.json output_meta (avoids full-volume scan)
    num_labels = _get_num_labels(project_root, wf_id, item_id, node_id)

    state_path = _refine_dir(project_root, wf_id, node_id) / "state.json"
    state = _read_state(state_path)

    is_undo_add = any(
        e.get("type") == "add" and e.get("new_label_id") == object_id
        for e in log
    )


    if mask_rle:
        correction_id = f"corr_{len(log):04d}"
        entry: dict[str, Any] = {
            "id": correction_id,
            "type": "remove",
            "object_id": object_id,
            "mask_rle": mask_rle,
        }
        _append_log(log_path, entry)

        corrected = state.get("corrected_items", {})
        item_counts = corrected.get(item_id, {"total": 0, "trainable": 0})

        if is_undo_add:
            state["trainable_count"] = max(state.get("trainable_count", 0) - 1, 0)
            item_counts["total"] = max(item_counts.get("total", 0) - 1, 0)
            item_counts["trainable"] = max(item_counts.get("trainable", 0) - 1, 0)
        else:
            item_counts["total"] = item_counts.get("total", 0) + 1

        corrected[item_id] = item_counts
        state["corrected_items"] = corrected
        _write_state(state_path, state)
    else:
        correction_id = None


    return {
        "correction_id": correction_id,
        "num_labels": num_labels,
        "trainable_count": state.get("trainable_count", 0),
        "corrected_items": state.get("corrected_items", {}),
    }


def correct_add(
    project_root: Path,
    wf_id: str,
    node_id: str,
    item_id: str,
    slice_index: int,
    polygon_vertices: list[list[float]],
) -> dict[str, Any]:
    """Add a new label by rasterizing a polygon into data.zarr."""
    if len(polygon_vertices) < 3:
        raise ValueError("polygon_vertices must contain at least 3 points")

    data_path = _data_zarr_path(project_root, wf_id, item_id, node_id)
    data_store = zarr.storage.LocalStore(str(data_path))
    data_root = zarr.open_group(data_store, mode="r+", zarr_format=2)
    data_arr = data_root["0"]

    corr_dir = _corrections_dir(project_root, wf_id, node_id, item_id)
    corr_dir.mkdir(parents=True, exist_ok=True)
    log_path = corr_dir / "log.json"
    log = _read_log(log_path)

    base_num_labels = _get_num_labels(project_root, wf_id, item_id, node_id)
    prior_adds = sum(1 for entry in log if entry.get("type") == "add")
    new_label_id = base_num_labels + prior_adds + 1

    slice_data = np.array(data_arr[slice_index])
    xs = np.array([point[0] for point in polygon_vertices], dtype=float)
    ys = np.array([point[1] for point in polygon_vertices], dtype=float)
    rr, cc = draw_polygon(ys, xs, shape=slice_data.shape)
    slice_data[rr, cc] = new_label_id
    data_arr[slice_index] = slice_data

    labels_zarr_path = corr_dir / "labels.zarr"
    labels_arr = _ensure_labels_zarr(data_path, labels_zarr_path)
    labels_arr[slice_index] = slice_data

    correction_id = f"corr_{len(log):04d}"
    entry: dict[str, Any] = {
        "id": correction_id,
        "type": "add",
        "slice_index": slice_index,
        "new_label_id": new_label_id,
        "contour": polygon_vertices,
    }
    _append_log(log_path, entry)

    state_path = _refine_dir(project_root, wf_id, node_id) / "state.json"
    state = _read_state(state_path)
    state["trainable_count"] = state.get("trainable_count", 0) + 1

    corrected = state.get("corrected_items", {})
    item_counts = corrected.get(item_id, {"total": 0, "trainable": 0})
    item_counts["total"] = item_counts.get("total", 0) + 1
    item_counts["trainable"] = item_counts.get("trainable", 0) + 1
    corrected[item_id] = item_counts
    state["corrected_items"] = corrected
    _write_state(state_path, state)

    from backend import workflow as wf_mod
    status = wf_mod.read_item_status(project_root, wf_id, item_id)
    cell = status.get(node_id, {})
    output_meta = dict(cell.get("output_meta") or {})
    output_meta["num_labels"] = max(base_num_labels, new_label_id)
    cell["output_meta"] = output_meta
    wf_mod.write_item_cell(project_root, wf_id, item_id, node_id, cell)

    return {
        "correction_id": correction_id,
        "new_label_id": new_label_id,
        "num_labels": max(base_num_labels, new_label_id),
        "trainable_count": state["trainable_count"],
    }


def _get_num_labels(
    project_root: Path, wf_id: str, item_id: str, node_id: str,
) -> int:
    """Read num_labels from the item's status.json output_meta (no volume scan)."""
    from backend import workflow as wf_mod
    status = wf_mod.read_item_status(project_root, wf_id, item_id)
    cell = status.get(node_id, {})
    meta = cell.get("output_meta") or {}
    return meta.get("num_labels", 0)
