from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pytest
import zarr

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from backend.volume import write_ome_zarr
from backend.storage import atomic_write_json
from backend.refine import (
    rle_encode,
    rle_decode,
    start,
    get_state,
    done,
    correct_remove,
    correct_add,
    is_refine_active,
    active_sessions,
    _ensure_labels_zarr,
    _refine_dir,
    _corrections_dir,
    _data_zarr_path,
)


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture()
def project(tmp_path: Path):
    """Minimal project with one workflow, one item, and a data.zarr with known labels."""
    wf_id = "wf-1"
    node_id = "seg-1"
    item_id = "sample-a"
    project_root = tmp_path / "proj"

    # Create workflow structure
    graph_dir = project_root / "workflows" / wf_id / "graph"
    graph_dir.mkdir(parents=True)
    items_dir = project_root / "workflows" / wf_id / "items" / item_id / node_id
    items_dir.mkdir(parents=True)

    # DataLoader recipe
    atomic_write_json(graph_dir / "dataloader_1.json", {
        "id": "dataloader_1", "type": "DataLoader",
        "params": {}, "inputs": {},
    })
    # Segment3D recipe referencing DataLoader
    atomic_write_json(graph_dir / f"{node_id}.json", {
        "id": node_id, "type": "Segment3D",
        "params": {}, "inputs": {"volume": {"node": "dataloader_1", "output": "volume"}},
    })
    # Downstream measurement node
    atomic_write_json(graph_dir / "measure-1.json", {
        "id": "measure-1", "type": "MeasureObjects3D",
        "params": {}, "inputs": {"labels": {"node": node_id, "output": "0"}},
    })

    # workflow.json
    atomic_write_json(
        project_root / "workflows" / wf_id / "workflow.json",
        {"id": wf_id, "name": "Test Workflow", "sample_ids": [item_id]},
    )

    # status.json for the item
    status_dir = project_root / "workflows" / wf_id / "items" / item_id
    status_dir.mkdir(parents=True, exist_ok=True)
    atomic_write_json(status_dir / "status.json", {
        node_id: {"status": "complete", "cache_key": "abc", "output_meta": {"num_labels": 2}},
        "measure-1": {"status": "complete", "cache_key": "def", "output_meta": {"some": "data"}},
    })

    # Build a small data.zarr: shape (4, 8, 8) int32
    # Label 1 on slices 0-1, label 2 on slices 2-3
    data_zarr = items_dir / "data.zarr"
    masks = np.zeros((4, 8, 8), dtype=np.int32)
    masks[0, 1:4, 1:4] = 1
    masks[1, 2:6, 2:6] = 1
    masks[2, 0:3, 0:3] = 2
    masks[3, 5:8, 5:8] = 2
    handle = write_ome_zarr(data_zarr, masks.shape, ["z", "y", "x"], [1.0, 1.0, 1.0], np.int32)
    handle.array[:] = masks

    # Clean up active_sessions between tests
    active_sessions.clear()

    return {
        "root": project_root,
        "project_id": "test-proj",
        "wf_id": wf_id,
        "node_id": node_id,
        "item_id": item_id,
        "masks": masks,
    }


# ---------------------------------------------------------------------------
# Spike: zarr sparse store
# ---------------------------------------------------------------------------

class TestZarrSparse:
    def test_labels_zarr_sparse(self, tmp_path: Path):
        """Zarr v2 array with fill_value=0 only creates chunk files for written slices."""
        data_zarr = tmp_path / "data.zarr"
        handle = write_ome_zarr(data_zarr, (8, 16, 16), ["z", "y", "x"], [1.0, 1.0, 1.0], np.int32)
        handle.array[:] = np.ones((8, 16, 16), dtype=np.int32)

        labels_zarr = tmp_path / "labels.zarr"
        arr = _ensure_labels_zarr(data_zarr, labels_zarr)

        chunk_dir = labels_zarr / "0"
        chunk_files_before = list(chunk_dir.glob("*.*.*")) if chunk_dir.exists() else []
        assert len(chunk_files_before) == 0, "No chunks should exist before any write"

        arr[1] = np.ones((16, 16), dtype=np.int32) * 5
        chunk_files_after = list(chunk_dir.glob("*.*.*"))
        assert len(chunk_files_after) > 0, "Chunks should exist after write"

        # z=1 is in z-chunk 0 (chunks are z=32 default, but dim is 8 so chunk covers all).
        # z=6 is also in z-chunk 0 for small arrays. Let's verify unwritten data returns 0.
        readback = np.array(arr[0])
        assert np.all(readback == 0), "Unwritten slices should be zeros"


# ---------------------------------------------------------------------------
# RLE
# ---------------------------------------------------------------------------

class TestRLE:
    def test_roundtrip(self):
        mask = np.zeros((8, 8), dtype=bool)
        mask[1:4, 2:6] = True
        mask[6, 0:2] = True
        encoded = rle_encode(mask)
        decoded = rle_decode(encoded, mask.shape)
        np.testing.assert_array_equal(decoded, mask)

    def test_all_false(self):
        mask = np.zeros((4, 4), dtype=bool)
        encoded = rle_encode(mask)
        decoded = rle_decode(encoded, mask.shape)
        np.testing.assert_array_equal(decoded, mask)

    def test_all_true(self):
        mask = np.ones((4, 4), dtype=bool)
        encoded = rle_encode(mask)
        decoded = rle_decode(encoded, mask.shape)
        np.testing.assert_array_equal(decoded, mask)

    def test_single_pixel(self):
        mask = np.zeros((8, 8), dtype=bool)
        mask[3, 5] = True
        encoded = rle_encode(mask)
        decoded = rle_decode(encoded, mask.shape)
        np.testing.assert_array_equal(decoded, mask)


# ---------------------------------------------------------------------------
# Session lifecycle
# ---------------------------------------------------------------------------

class TestSessionLifecycle:
    def test_start_creates_state(self, project):
        state = start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        assert state["active"] is True
        assert state["round"] == 0
        assert state["threshold"] == 10
        assert state["trainable_count"] == 0
        assert state["corrected_items"] == {}

        state_path = _refine_dir(project["root"], project["wf_id"], project["node_id"]) / "state.json"
        assert state_path.exists()

    def test_get_state_reads_persisted(self, project):
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        state = get_state(project["root"], project["wf_id"], project["node_id"])
        assert state["active"] is True
        assert state["threshold"] == 10

    def test_get_state_default_when_missing(self, project):
        state = get_state(project["root"], project["wf_id"], project["node_id"])
        assert state["active"] is False

    def test_done_marks_inactive(self, project):
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        done(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        state = get_state(project["root"], project["wf_id"], project["node_id"])
        assert state["active"] is False

    def test_start_is_idempotent(self, project):
        state1 = start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        state2 = start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        assert state1 == state2

    def test_active_sessions_lifecycle(self, project):
        key = (project["project_id"], project["wf_id"], project["node_id"])
        assert key not in active_sessions
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        assert key in active_sessions
        done(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        assert key not in active_sessions

    def test_done_marks_downstream_stale(self, project):
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        done(project["root"], project["project_id"], project["wf_id"], project["node_id"])

        status_path = (
            project["root"] / "workflows" / project["wf_id"]
            / "items" / project["item_id"] / "status.json"
        )
        status = json.loads(status_path.read_text())
        assert status["measure-1"]["status"] == "stale"
        # The seg node itself should NOT be stale
        assert status[project["node_id"]]["status"] == "complete"

    def test_done_preserves_downstream_output_meta(self, project):
        """F4 regression: done() must not wipe output_meta when marking stale."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        done(project["root"], project["project_id"], project["wf_id"], project["node_id"])

        status_path = (
            project["root"] / "workflows" / project["wf_id"]
            / "items" / project["item_id"] / "status.json"
        )
        status = json.loads(status_path.read_text())
        cell = status["measure-1"]
        assert cell["status"] == "stale"
        assert cell["output_meta"] == {"some": "data"}, "output_meta must survive stale marking"
        assert cell["cache_key"] == "def", "cache_key must survive stale marking"


# ---------------------------------------------------------------------------
# Remove correction
# ---------------------------------------------------------------------------

class TestRemoveCorrection:
    def test_remove_zeros_label(self, project):
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        result = correct_remove(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], object_id=1,
        )

        data_path = _data_zarr_path(
            project["root"], project["wf_id"], project["item_id"], project["node_id"],
        )
        store = zarr.storage.LocalStore(str(data_path))
        root = zarr.open_group(store, mode="r", zarr_format=2)
        arr = root["0"]

        # Label 1 was on slices 0 and 1; should now be zeroed
        for z in range(arr.shape[0]):
            slice_data = np.array(arr[z])
            assert not np.any(slice_data == 1), f"Label 1 still present on slice {z}"

        # Label 2 should be untouched
        assert np.any(np.array(arr[2]) == 2)
        assert np.any(np.array(arr[3]) == 2)

        assert result["num_labels"] == 2  # from output_meta (not live scan)
        assert result["correction_id"] == "corr_0000"

    def test_remove_logs_rle(self, project):
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        correct_remove(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], object_id=1,
        )

        log_path = _corrections_dir(
            project["root"], project["wf_id"], project["node_id"], project["item_id"],
        ) / "log.json"
        log = json.loads(log_path.read_text())

        assert len(log) == 1
        entry = log[0]
        assert entry["type"] == "remove"
        assert entry["object_id"] == 1
        assert "0" in entry["mask_rle"]  # slice 0
        assert "1" in entry["mask_rle"]  # slice 1

        # Decode and verify mask matches original label positions
        original_mask_z0 = project["masks"][0] == 1
        decoded = rle_decode(entry["mask_rle"]["0"], original_mask_z0.shape)
        np.testing.assert_array_equal(decoded, original_mask_z0)

    def test_remove_skips_nontrainable_slices(self, project):
        """Without prior trainable corrections, labels.zarr should NOT be created."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        correct_remove(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], object_id=1,
        )

        labels_path = _corrections_dir(
            project["root"], project["wf_id"], project["node_id"], project["item_id"],
        ) / "labels.zarr"
        assert not labels_path.exists(), "labels.zarr should not exist without trainable corrections"

    def test_remove_syncs_trainable_slices(self, project):
        """If a slice already has a trainable correction, Remove should sync it to labels.zarr."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])

        # Manually insert a fake "add" log entry for slice 0 to make it trainable
        corr_dir = _corrections_dir(
            project["root"], project["wf_id"], project["node_id"], project["item_id"],
        )
        corr_dir.mkdir(parents=True, exist_ok=True)
        log_path = corr_dir / "log.json"
        atomic_write_json(log_path, [
            {"id": "corr_fake", "type": "add", "slice_index": 0, "new_label_id": 99, "contour": []},
        ])

        # Also create labels.zarr with that slice
        data_path = _data_zarr_path(
            project["root"], project["wf_id"], project["item_id"], project["node_id"],
        )
        labels_path = corr_dir / "labels.zarr"
        labels_arr = _ensure_labels_zarr(data_path, labels_path)
        # Write the current data slice 0 into labels
        data_store = zarr.storage.LocalStore(str(data_path))
        data_root = zarr.open_group(data_store, mode="r", zarr_format=2)
        labels_arr[0] = np.array(data_root["0"][0])

        # Now do a remove of label 1 — slice 0 has trainable data, so it should sync
        correct_remove(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], object_id=1,
        )

        # Verify labels.zarr slice 0 is updated (label 1 zeroed)
        labels_store = zarr.storage.LocalStore(str(labels_path))
        labels_root = zarr.open_group(labels_store, mode="r", zarr_format=2)
        labels_slice = np.array(labels_root["0"][0])
        assert not np.any(labels_slice == 1), "labels.zarr slice 0 should have label 1 zeroed"

    def test_remove_updates_state(self, project):
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        correct_remove(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], object_id=1,
        )

        state = get_state(project["root"], project["wf_id"], project["node_id"])
        corrected = state["corrected_items"]
        assert project["item_id"] in corrected
        assert corrected[project["item_id"]]["total"] == 1
        assert corrected[project["item_id"]]["trainable"] == 0

    def test_remove_nonexistent_label(self, project):
        """Removing a label that doesn't exist should succeed without logging a correction."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        result = correct_remove(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], object_id=999,
        )

        log_path = _corrections_dir(
            project["root"], project["wf_id"], project["node_id"], project["item_id"],
        ) / "log.json"
        assert not log_path.exists(), "log.json should not be created for nonexistent label"
        assert result["correction_id"] is None
        assert result["num_labels"] == 2  # both labels still present


# ---------------------------------------------------------------------------
# Cache policy
# ---------------------------------------------------------------------------

class TestCachePolicy:
    def test_is_refine_active_data_zarr(self):
        active_sessions.clear()
        active_sessions.add(("proj", "wf-1", "seg-1"))
        assert is_refine_active("proj", "workflows/wf-1/items/sample-a/seg-1/data.zarr/0/0.0.0")
        assert not is_refine_active("proj", "workflows/wf-1/items/sample-a/other-node/data.zarr/0/0.0.0")
        assert not is_refine_active("other-proj", "workflows/wf-1/items/sample-a/seg-1/data.zarr/0/0.0.0")
        active_sessions.clear()

    def test_is_refine_active_labels_zarr(self):
        active_sessions.clear()
        active_sessions.add(("proj", "wf-1", "seg-1"))
        assert is_refine_active("proj", "workflows/wf-1/refine/seg-1/corrections/sample-a/labels.zarr/0/0.0.0")
        active_sessions.clear()

    def test_is_refine_active_pool_path(self):
        active_sessions.clear()
        active_sessions.add(("proj", "wf-1", "seg-1"))
        assert not is_refine_active("proj", "pool/sample-a/data.zarr/0/0.0.0")
        active_sessions.clear()

    def test_is_refine_active_empty(self):
        active_sessions.clear()
        assert not is_refine_active("proj", "workflows/wf-1/items/sample-a/seg-1/data.zarr/0/0.0.0")


# ---------------------------------------------------------------------------
# Add correction
# ---------------------------------------------------------------------------

TRIANGLE = [[2.0, 2.0], [2.0, 6.0], [6.0, 4.0]]

class TestAddCorrection:
    def test_add_rasterizes_polygon(self, project):
        """correct_add writes a new label into data.zarr at the given slice."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        result = correct_add(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], slice_index=0, polygon_vertices=TRIANGLE,
        )

        data_path = _data_zarr_path(
            project["root"], project["wf_id"], project["item_id"], project["node_id"],
        )
        store = zarr.storage.LocalStore(str(data_path))
        root = zarr.open_group(store, mode="r", zarr_format=2)
        slice_data = np.array(root["0"][0])

        new_label = result["new_label_id"]
        assert new_label > 0
        assert np.any(slice_data == new_label), "New label should be present on target slice"

        # Rasterized pixels should be inside the triangle
        ys, xs = np.where(slice_data == new_label)
        assert all(y >= 2 and y <= 6 for y in ys)
        assert all(x >= 2 and x <= 6 for x in xs)

    def test_add_unique_label_id(self, project):
        """New label ID must not collide with existing labels (1 and 2 in fixture)."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        result = correct_add(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], slice_index=0, polygon_vertices=TRIANGLE,
        )
        assert result["new_label_id"] > 2, "Must be greater than existing max label (2)"

    def test_add_writes_labels_zarr(self, project):
        """correct_add must create labels.zarr and write the full corrected slice."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        result = correct_add(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], slice_index=0, polygon_vertices=TRIANGLE,
        )

        labels_path = _corrections_dir(
            project["root"], project["wf_id"], project["node_id"], project["item_id"],
        ) / "labels.zarr"
        assert labels_path.exists(), "labels.zarr should be created on Add"

        labels_store = zarr.storage.LocalStore(str(labels_path))
        labels_root = zarr.open_group(labels_store, mode="r", zarr_format=2)
        labels_slice = np.array(labels_root["0"][0])

        assert np.any(labels_slice == result["new_label_id"]), \
            "labels.zarr should contain the new label on the corrected slice"

    def test_add_logs_entry(self, project):
        """Log entry must have type=add, slice_index, new_label_id, and contour."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        correct_add(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], slice_index=0, polygon_vertices=TRIANGLE,
        )

        log_path = _corrections_dir(
            project["root"], project["wf_id"], project["node_id"], project["item_id"],
        ) / "log.json"
        log = json.loads(log_path.read_text())

        assert len(log) == 1
        entry = log[0]
        assert entry["type"] == "add"
        assert entry["slice_index"] == 0
        assert "new_label_id" in entry
        assert entry["new_label_id"] > 0
        assert "contour" in entry
        assert entry["contour"] == TRIANGLE

    def test_add_increments_trainable_count(self, project):
        """trainable_count should increment by 1 after an Add correction."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        state_before = get_state(project["root"], project["wf_id"], project["node_id"])
        assert state_before["trainable_count"] == 0

        correct_add(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], slice_index=0, polygon_vertices=TRIANGLE,
        )

        state_after = get_state(project["root"], project["wf_id"], project["node_id"])
        assert state_after["trainable_count"] == 1

    def test_add_updates_corrected_items(self, project):
        """corrected_items should update both total and trainable counts."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        correct_add(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], slice_index=0, polygon_vertices=TRIANGLE,
        )

        state = get_state(project["root"], project["wf_id"], project["node_id"])
        item_counts = state["corrected_items"][project["item_id"]]
        assert item_counts["total"] == 1
        assert item_counts["trainable"] == 1

    def test_add_returns_expected_shape(self, project):
        """Return value must contain correction_id, num_labels, trainable_count."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        result = correct_add(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], slice_index=0, polygon_vertices=TRIANGLE,
        )

        assert "correction_id" in result
        assert result["correction_id"].startswith("corr_")
        assert "num_labels" in result
        assert "trainable_count" in result
        assert result["trainable_count"] == 1

    def test_add_only_modifies_target_slice(self, project):
        """Slices other than the target must remain unchanged."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])

        data_path = _data_zarr_path(
            project["root"], project["wf_id"], project["item_id"], project["node_id"],
        )
        store_before = zarr.storage.LocalStore(str(data_path))
        root_before = zarr.open_group(store_before, mode="r", zarr_format=2)
        slices_before = [np.array(root_before["0"][z]) for z in range(4)]

        correct_add(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], slice_index=2, polygon_vertices=TRIANGLE,
        )

        store_after = zarr.storage.LocalStore(str(data_path))
        root_after = zarr.open_group(store_after, mode="r", zarr_format=2)
        for z in [0, 1, 3]:
            np.testing.assert_array_equal(
                np.array(root_after["0"][z]), slices_before[z],
                err_msg=f"Slice {z} should be unchanged",
            )

    def test_add_rejects_degenerate_polygon(self, project):
        """A polygon with fewer than 3 vertices should be rejected."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        with pytest.raises(ValueError, match="at least 3"):
            correct_add(
                project["root"], project["wf_id"], project["node_id"],
                project["item_id"], slice_index=0, polygon_vertices=[[1.0, 1.0], [2.0, 2.0]],
            )

    def test_add_consecutive_unique_ids(self, project):
        """Two consecutive adds must produce different, non-colliding label IDs."""
        start(project["root"], project["project_id"], project["wf_id"], project["node_id"])
        r1 = correct_add(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], slice_index=0, polygon_vertices=TRIANGLE,
        )
        second_poly = [[4.0, 4.0], [4.0, 7.0], [7.0, 5.0]]
        r2 = correct_add(
            project["root"], project["wf_id"], project["node_id"],
            project["item_id"], slice_index=0, polygon_vertices=second_poly,
        )

        assert r1["new_label_id"] != r2["new_label_id"]
        assert r2["trainable_count"] == 2
