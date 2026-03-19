from __future__ import annotations

import numpy as np
import zarr

from backend.volume import write_ome_zarr


class TestWriteOmeZarr:
    def test_2d(self, tmp_path):
        shape = (64, 128)
        handle = write_ome_zarr(
            tmp_path / "test.zarr", shape, ["y", "x"], [0.5, 0.5], np.uint8,
        )
        data = np.random.randint(0, 255, shape, dtype=np.uint8)
        handle.array[:] = data

        root = zarr.open_group(zarr.storage.LocalStore(str(tmp_path / "test.zarr")), mode="r")
        ms = root.attrs["multiscales"]
        assert len(ms[0]["axes"]) == 2
        assert ms[0]["axes"][0]["name"] == "y"
        assert ms[0]["axes"][1]["name"] == "x"
        np.testing.assert_array_equal(root["0"][:], data)

    def test_3d_zyx(self, tmp_path):
        shape = (10, 64, 128)
        handle = write_ome_zarr(
            tmp_path / "test.zarr", shape, ["z", "y", "x"], [2.0, 0.5, 0.5], np.uint16,
        )
        data = np.random.randint(0, 1000, shape, dtype=np.uint16)
        handle.array[:] = data

        root = zarr.open_group(zarr.storage.LocalStore(str(tmp_path / "test.zarr")), mode="r")
        ms = root.attrs["multiscales"]
        assert [a["name"] for a in ms[0]["axes"]] == ["z", "y", "x"]
        assert ms[0]["datasets"][0]["coordinateTransformations"][0]["scale"] == [2.0, 0.5, 0.5]
        np.testing.assert_array_equal(root["0"][:], data)

    def test_4d_tzyx(self, tmp_path):
        shape = (5, 10, 64, 128)
        handle = write_ome_zarr(
            tmp_path / "test.zarr", shape, ["t", "z", "y", "x"], [1.0, 2.0, 0.5, 0.5], np.uint8,
        )
        data = np.random.randint(0, 255, shape, dtype=np.uint8)
        for t in range(5):
            handle.array[t] = data[t]

        root = zarr.open_group(zarr.storage.LocalStore(str(tmp_path / "test.zarr")), mode="r")
        ms = root.attrs["multiscales"]
        axes = [a["name"] for a in ms[0]["axes"]]
        assert axes == ["t", "z", "y", "x"]
        assert ms[0]["axes"][0]["type"] == "time"
        np.testing.assert_array_equal(root["0"][:], data)

    def test_5d_tczyx(self, tmp_path):
        shape = (3, 2, 10, 64, 128)
        handle = write_ome_zarr(
            tmp_path / "test.zarr", shape,
            ["t", "c", "z", "y", "x"],
            [1.0, 1.0, 2.0, 0.5, 0.5],
            np.float32,
        )
        assert handle.array.shape == (3, 2, 10, 64, 128)

    def test_mismatched_axes_raises(self, tmp_path):
        import pytest
        with pytest.raises(ValueError, match="axes length"):
            write_ome_zarr(
                tmp_path / "test.zarr", (10, 64), ["z", "y", "x"], [1, 1, 1], np.uint8,
            )
