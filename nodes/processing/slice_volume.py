from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import zarr

from nodes.base import CozyNode


class SliceVolume(CozyNode):
    INPUT_TYPES = {
        "required": {
            "volume": ("IMAGE", {
                "label": "Input Volume",
                "description": "A 3D or 3D+T volume to extract a 2D slice from.",
            }),
        },
        "optional": {
            "axis": ("ENUM", {
                "label": "Slice Axis",
                "options": ["t", "z", "y", "x"],
                "default": "z",
                "description": "Which axis to slice along.",
            }),
            "index": ("INT", {
                "label": "Slice Position",
                "default": None,
                "placeholder": "All (expand)",
                "description": "Position along the axis. Leave empty to expand into all slices.",
            }),
        },
    }
    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "slice"
    CATEGORY = "processing"
    DESCRIPTION = "Extract a 2D slice from a 3D volume, or a 2D+T slice from a 3D+T time series."
    DEFAULT_VIEW = {
        "layers": [
            {"name": "Slice", "type": "image", "ref": "output.0"},
        ]
    }

    def slice(
        self,
        volume: dict[str, Any],
        *,
        project_root: Path,
        node_id: str,
        output_dir: Path | None = None,
        progress: Any = None,
        axis: str = "z",
        index: int | None = None,
        **_: Any,
    ) -> tuple[dict[str, Any]]:
        out_dir = Path(output_dir) if output_dir else (project_root / "outputs" / node_id)
        out_dir.mkdir(parents=True, exist_ok=True)

        # Expansion mode: slice all positions along the axis
        if index is None:
            return self._expand(volume, axis, out_dir, progress)

        if isinstance(volume, dict) and volume.get("mode") == "batch":
            items = volume["items"]
            batch_dir = out_dir / "batch"
            batch_dir.mkdir(parents=True, exist_ok=True)

            results: list[dict[str, Any]] = []
            for i, item in enumerate(items):
                if progress:
                    name = item.get("source", f"item {i + 1}")
                    progress(step=i + 1, total=len(items), message=f"Slicing {name}")
                result = self._slice_single(item, axis, index, batch_dir / f"{i}.zarr")
                if "source" in item:
                    result["source"] = item["source"]
                results.append(result)

            return ({"mode": "batch", "count": len(results), "items": results},)

        return (self._slice_single(volume, axis, index, out_dir / "data.zarr"),)

    def _expand(
        self,
        volume: dict[str, Any],
        axis: str,
        out_dir: Path,
        progress: Any = None,
    ) -> tuple[dict[str, Any]]:
        """Slice every position along the axis — returns expansion metadata."""
        axes = list(volume["axes"])
        shape = list(volume["shape"])
        channel: int | None = volume.get("channel")

        effective_axes = list(axes)
        effective_shape = list(shape)
        if channel is not None and "c" in effective_axes:
            ci = effective_axes.index("c")
            effective_axes.pop(ci)
            effective_shape.pop(ci)

        if axis not in effective_axes:
            raise ValueError(
                f"Cannot slice along '{axis}' — data only has axes: {', '.join(effective_axes)}"
            )

        axis_idx = effective_axes.index(axis)
        count = effective_shape[axis_idx]

        expand_items: list[dict[str, Any]] = []
        for i in range(count):
            if progress:
                progress(step=i + 1, total=count, message=f"Slicing {axis}={i}")
            result = self._slice_single(volume, axis, i, out_dir / f"{i}.zarr")
            expand_items.append(result)

        return ({"expand": True, "count": count, "items": expand_items},)

    @staticmethod
    def _slice_single(
        volume: dict[str, Any], axis: str, index: int, out_path: Path,
    ) -> dict[str, Any]:
        from backend.volume import write_ome_zarr

        axes: list[str] = list(volume["axes"])
        shape: list[int] = list(volume["shape"])
        scales: list[float] = list(volume.get("scales", [1.0] * len(axes)))
        channel: int | None = volume.get("channel")

        # Apply upstream channel selection (zero-copy DataLoader passes channel in reference)
        if channel is not None and "c" in axes:
            c_idx = axes.index("c")
            axes.pop(c_idx)
            shape.pop(c_idx)
            scales.pop(c_idx)

        if axis not in axes:
            raise ValueError(
                f"Cannot slice along '{axis}' — this data only has axes: {', '.join(axes)}"
            )

        axis_idx = axes.index(axis)
        axis_size = shape[axis_idx]

        if index < 0 or index >= axis_size:
            raise ValueError(
                f"Slice position {index} is out of range for axis '{axis}' (size {axis_size})"
            )

        zarr_path = Path(volume["zarr_path"])
        store = zarr.storage.LocalStore(str(zarr_path))
        root = zarr.open_group(store, mode="r")
        arr = root["0"]

        # Build the full Zarr selection, accounting for channel if present
        src_axes: list[str] = list(volume["axes"])
        sel: list[int | slice] = [slice(None)] * len(src_axes)

        if channel is not None and "c" in src_axes:
            sel[src_axes.index("c")] = channel

        # Map the user-requested slice axis to its position in the source array
        src_axis_idx = src_axes.index(axis)
        sel[src_axis_idx] = index

        data: np.ndarray = arr[tuple(sel)]

        new_axes = [a for i, a in enumerate(axes) if i != axis_idx]
        new_scales = [s for i, s in enumerate(scales) if i != axis_idx]

        handle = write_ome_zarr(out_path, data.shape, new_axes, new_scales, data.dtype)
        handle.array[:] = data

        return {
            "zarr_path": str(out_path),
            "shape": list(data.shape),
            "axes": new_axes,
            "scales": new_scales,
            "dtype": str(data.dtype),
        }
