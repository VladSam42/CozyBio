from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import zarr

from backend import storage

_AXIS_TYPE = {"t": "time", "c": "channel", "z": "space", "y": "space", "x": "space"}
_AXIS_UNIT = {"space": "micrometer", "time": "second"}

_DEFAULT_CHUNKS: dict[str, int] = {"t": 1, "c": 1, "z": 32, "y": 128, "x": 128}


@dataclass
class ZarrHandle:
    """Handle returned by write_ome_zarr for incremental writes."""
    root: zarr.Group
    array: zarr.Array


def write_ome_zarr(
    zarr_path: Path,
    shape: tuple[int, ...] | list[int],
    axes: list[str],
    scales: list[float],
    dtype: np.dtype | type | str,
) -> ZarrHandle:
    """Create an OME-Zarr v2 store with given axes and return a handle for writing data.

    The caller writes data into handle.array (supports slicing for incremental writes).
    """
    if len(axes) != len(shape):
        raise ValueError(f"axes length ({len(axes)}) != shape length ({len(shape)})")
    if len(scales) != len(axes):
        raise ValueError(f"scales length ({len(scales)}) != axes length ({len(axes)})")

    chunks = tuple(min(_DEFAULT_CHUNKS.get(a, 128), s) for a, s in zip(axes, shape))

    store = zarr.storage.LocalStore(str(zarr_path))
    root = zarr.open_group(store, mode="w", zarr_format=2)

    ome_axes = []
    for a in axes:
        axis_entry: dict[str, str] = {"name": a, "type": _AXIS_TYPE.get(a, "space")}
        unit = _AXIS_UNIT.get(axis_entry["type"])
        if unit:
            axis_entry["unit"] = unit
        ome_axes.append(axis_entry)

    root.attrs["multiscales"] = [
        {
            "version": "0.4",
            "name": "data",
            "axes": ome_axes,
            "datasets": [
                {
                    "path": "0",
                    "coordinateTransformations": [
                        {"type": "scale", "scale": scales}
                    ],
                }
            ],
        }
    ]

    arr = root.create_array("0", shape=tuple(shape), chunks=chunks, dtype=dtype)
    return ZarrHandle(root=root, array=arr)


# ---------------------------------------------------------------------------
# Legacy wrappers (used by existing tests)
# ---------------------------------------------------------------------------

def convert_to_zarr(tif_path: Path, zarr_path: Path) -> dict[str, Any]:
    """Read a .tif via BioIO, write as Zarr v2 with OME-NGFF 0.4 metadata."""
    from bioio import BioImage

    img = BioImage(tif_path)
    data: np.ndarray = np.squeeze(img.data)
    if data.ndim == 2:
        data = data[np.newaxis, :, :]
    if data.ndim != 3:
        raise ValueError(
            f"Expected 3D volume after squeezing, got {data.ndim}D shape {data.shape}"
        )

    pps = img.physical_pixel_sizes
    scale_z = float(pps.Z) if pps.Z else 1.0
    scale_y = float(pps.Y) if pps.Y else 1.0
    scale_x = float(pps.X) if pps.X else 1.0

    handle = write_ome_zarr(
        zarr_path, data.shape, ["z", "y", "x"], [scale_z, scale_y, scale_x], data.dtype,
    )
    handle.array[:] = data

    return {
        "shape": list(data.shape),
        "dtype": str(data.dtype),
        "pixel_sizes": {"z": scale_z, "y": scale_y, "x": scale_x},
    }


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
