from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
import tifffile
import zarr

from backend.storage import ensure_project
from backend.volume import convert_to_zarr, load_volume


@pytest.fixture()
def synthetic_tif(tmp_path: Path) -> Path:
    """Create a small synthetic 3D TIFF for testing."""
    vol = np.random.randint(0, 255, (16, 64, 64), dtype="uint8")
    p = tmp_path / "test_volume.tif"
    tifffile.imwrite(str(p), vol)
    return p


class TestConvertToZarr:
    def test_output_structure(self, synthetic_tif: Path, tmp_path: Path) -> None:
        zarr_path = tmp_path / "out.zarr"
        meta = convert_to_zarr(synthetic_tif, zarr_path)

        assert meta["shape"] == [16, 64, 64]
        assert meta["dtype"] == "uint8"

        assert (zarr_path / ".zgroup").exists()
        assert (zarr_path / ".zattrs").exists()
        assert (zarr_path / "0" / ".zarray").exists()

    def test_ome_ngff_metadata(self, synthetic_tif: Path, tmp_path: Path) -> None:
        zarr_path = tmp_path / "out.zarr"
        convert_to_zarr(synthetic_tif, zarr_path)

        attrs = json.loads((zarr_path / ".zattrs").read_text())
        ms = attrs["multiscales"]
        assert len(ms) == 1
        assert ms[0]["version"] == "0.4"
        assert len(ms[0]["axes"]) == 3
        assert ms[0]["axes"][0]["name"] == "z"

    def test_data_roundtrip(self, tmp_path: Path) -> None:
        vol = np.arange(8 * 32 * 32, dtype="uint16").reshape(8, 32, 32)
        tif_path = tmp_path / "deterministic.tif"
        tifffile.imwrite(str(tif_path), vol)

        zarr_path = tmp_path / "out.zarr"
        convert_to_zarr(tif_path, zarr_path)

        store = zarr.storage.LocalStore(str(zarr_path))
        root = zarr.open_group(store, mode="r", zarr_format=2)
        loaded = root["0"][:]
        np.testing.assert_array_equal(loaded, vol)

    def test_16bit_volume(self, tmp_path: Path) -> None:
        vol = np.random.randint(0, 65535, (10, 48, 48), dtype="uint16")
        tif_path = tmp_path / "uint16.tif"
        tifffile.imwrite(str(tif_path), vol)

        zarr_path = tmp_path / "out.zarr"
        meta = convert_to_zarr(tif_path, zarr_path)
        assert meta["dtype"] == "uint16"


class TestLoadVolume:
    def test_end_to_end(self, projects_root: Path) -> None:
        ensure_project("p1", "Test")
        data_dir = projects_root / "p1" / "data"
        data_dir.mkdir(exist_ok=True)
        vol = np.random.randint(0, 255, (8, 32, 32), dtype="uint8")
        tif_path = data_dir / "stack.tif"
        tifffile.imwrite(str(tif_path), vol)

        meta = load_volume("p1", "data/stack.tif")
        assert meta["shape"] == [8, 32, 32]
        assert meta["zarr_path"] == "outputs/stack/volume.zarr"

        zarr_abs = projects_root / "p1" / "outputs" / "stack" / "volume.zarr"
        assert zarr_abs.exists()

    def test_missing_file_raises(self, projects_root: Path) -> None:
        ensure_project("p1", "Test")
        with pytest.raises(FileNotFoundError):
            load_volume("p1", "data/nonexistent.tif")
