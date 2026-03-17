from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import zarr

from backend import storage


def convert_to_zarr(tif_path: Path, zarr_path: Path) -> dict[str, Any]:
    """Read a .tif via BioIO, write as Zarr v2 with OME-NGFF 0.4 metadata.

    Returns metadata dict with shape, dtype, and pixel sizes.
    """
    from bioio import BioImage

    img = BioImage(tif_path)

    # BioIO gives (T, C, Z, Y, X) — squeeze to 3D
    data: np.ndarray = np.squeeze(img.data)
    if data.ndim == 2:
        data = data[np.newaxis, :, :]  # treat 2D as single-slice 3D
    if data.ndim != 3:
        raise ValueError(
            f"Expected 3D volume after squeezing, got {data.ndim}D shape {data.shape}"
        )

    pps = img.physical_pixel_sizes
    scale_z = float(pps.Z) if pps.Z else 1.0
    scale_y = float(pps.Y) if pps.Y else 1.0
    scale_x = float(pps.X) if pps.X else 1.0

    _write_ome_zarr(data, zarr_path, (scale_z, scale_y, scale_x))

    return {
        "shape": list(data.shape),
        "dtype": str(data.dtype),
        "pixel_sizes": {"z": scale_z, "y": scale_y, "x": scale_x},
    }


def _write_ome_zarr(
    data: np.ndarray, zarr_path: Path, scales: tuple[float, float, float]
) -> None:
    """Write a 3D numpy array as single-resolution OME-Zarr v2."""
    z, y, x = data.shape
    chunks = (
        min(32, z),
        min(128, y),
        min(128, x),
    )

    store = zarr.storage.LocalStore(str(zarr_path))
    root = zarr.open_group(store, mode="w", zarr_format=2)
    root.attrs["multiscales"] = [
        {
            "version": "0.4",
            "name": "volume",
            "axes": [
                {"name": "z", "type": "space", "unit": "micrometer"},
                {"name": "y", "type": "space", "unit": "micrometer"},
                {"name": "x", "type": "space", "unit": "micrometer"},
            ],
            "datasets": [
                {
                    "path": "0",
                    "coordinateTransformations": [
                        {"type": "scale", "scale": list(scales)}
                    ],
                }
            ],
        }
    ]
    arr = root.create_array("0", shape=data.shape, chunks=chunks, dtype=data.dtype)
    arr[:] = data


def load_volume(project_id: str, data_path: str) -> dict[str, Any]:
    """Convert a data file to OME-Zarr within a project. Returns volume metadata."""
    tif_abs = storage.resolve_path(project_id, data_path)
    if not tif_abs.exists():
        raise FileNotFoundError(f"Data file not found: {data_path}")

    stem = tif_abs.stem
    zarr_logical = f"outputs/{stem}/volume.zarr"
    zarr_abs = storage.resolve_path(project_id, zarr_logical)
    zarr_abs.parent.mkdir(parents=True, exist_ok=True)

    meta = convert_to_zarr(tif_abs, zarr_abs)
    meta["zarr_path"] = zarr_logical
    meta["source"] = data_path
    return meta
