from __future__ import annotations

import csv
import logging
import math
import warnings
from pathlib import Path
from typing import Any

import numpy as np

from nodes.base import CozyNode

logger = logging.getLogger(__name__)


class MeasureObjects3D(CozyNode):
    """Per-object morphology and intensity measurements from 3D label masks."""

    INPUT_TYPES = {
        "required": {
            "labels": ("LABELS", {
                "label": "Labels",
                "description": "Segmentation mask from Segment3D.",
            }),
        },
        "optional": {
            "intensity": ("IMAGE", {
                "label": "Intensity Image",
                "description": "Optional. Enables per-object intensity stats.",
            }),
            "include_volume": ("BOOL", {
                "label": "Volume",
                "default": True,
            }),
            "include_surface_area": ("BOOL", {
                "label": "Surface Area + Sphericity",
                "default": True
            }),
            "include_solidity": ("BOOL", {
                "label": "Solidity",
                "default": True,
            }),
            "include_centroid": ("BOOL", {
                "label": "Centroid",
                "default": True,
            }),
            "include_bbox": ("BOOL", {
                "label": "Bounding Box",
                "default": False,
                "advanced": True,
            }),
        },
    }
    RETURN_TYPES = ("TABLE",)
    FUNCTION = "measure"
    CATEGORY = "measurement"
    DESCRIPTION = "Per-object morphology and intensity measurements from 3D label masks."
    DEFAULT_VIEW = {
        "layers": [
            {"name": "Intensity", "type": "image", "ref": "input.intensity", "optional": True},
            {"name": "Labels", "type": "labels", "ref": "input.labels"},
        ]
    }

    def measure(
        self,
        labels: dict[str, Any],
        *,
        project_root: Path,
        node_id: str,
        output_dir: Path | None = None,
        progress: Any = None,
        intensity: dict[str, Any] | None = None,
        include_volume: bool = True,
        include_surface_area: bool = False,
        include_solidity: bool = True,
        include_centroid: bool = True,
        include_bbox: bool = False,
        **_: Any,
    ) -> tuple[dict[str, Any]]:
        from skimage.measure import regionprops_table
        from backend.volume import load_zarr_array

        out_dir = Path(output_dir) if output_dir else (project_root / "outputs" / node_id)
        out_dir.mkdir(parents=True, exist_ok=True)

        if progress:
            progress(step=0, total=3, message="Loading labels...")

        label_data, label_axes, label_scales = load_zarr_array(
            Path(labels["zarr_path"]),
            list(labels["axes"]),
            list(labels.get("scales", [1.0] * len(labels["axes"]))),
            labels.get("channel"),
        )

        if label_data.max() == 0:
            csv_path = out_dir / "measurements.csv"
            csv_path.write_text("label\n")
            return ({"csv_path": str(csv_path), "num_objects": 0, "columns": ["label"]},)

        # --- Determine which regionprops to compute ---
        props: list[str] = ["label"]
        if include_volume:
            props.append("area")
        if include_solidity:
            props.append("solidity")
        if include_centroid:
            props.append("centroid")
        if include_bbox:
            props.append("bbox")

        # --- Load intensity image if connected ---
        intensity_data: np.ndarray | None = None
        if intensity is not None:
            if progress:
                progress(step=0, total=3, message="Loading intensity image...")
            intensity_data, _, _ = load_zarr_array(
                Path(intensity["zarr_path"]),
                list(intensity["axes"]),
                list(intensity.get("scales", [1.0] * len(intensity["axes"]))),
                intensity.get("channel"),
            )
            if intensity_data.shape != label_data.shape:
                raise ValueError(
                    f"Intensity shape {intensity_data.shape} does not match "
                    f"labels shape {label_data.shape}"
                )

        has_intensity = intensity_data is not None
        if has_intensity:
            props.extend(["mean_intensity", "max_intensity", "min_intensity"])

        if progress:
            progress(step=1, total=3, message="Computing measurements...")

        # --- Compute regionprops ---
        rp_kwargs: dict[str, Any] = {"properties": props}
        if has_intensity:
            rp_kwargs["intensity_image"] = intensity_data

        with warnings.catch_warnings():
            warnings.filterwarnings("ignore", message="Failed to get convex hull")
            warnings.filterwarnings("ignore", message="divide by zero")
            table = regionprops_table(label_data, **rp_kwargs)

        # --- Build rows ---
        n_objects = len(table["label"])
        voxel_volume = float(np.prod(label_scales)) if label_scales else 1.0
        rows: list[dict[str, Any]] = []

        for i in range(n_objects):
            row: dict[str, Any] = {"label": int(table["label"][i])}

            if include_volume:
                voxels = int(table["area"][i])
                row["volume_voxels"] = voxels
                row["volume_um3"] = round(voxels * voxel_volume, 4)

            if include_solidity:
                sol = float(table["solidity"][i])
                row["solidity"] = round(sol, 4) if math.isfinite(sol) else 0.0

            if include_centroid:
                ndim = label_data.ndim
                for d in range(ndim):
                    axis_name = label_axes[d] if d < len(label_axes) else str(d)
                    scale = label_scales[d] if d < len(label_scales) else 1.0
                    row[f"centroid_{axis_name}"] = round(float(table[f"centroid-{d}"][i]) * scale, 2)

            if include_bbox:
                ndim = label_data.ndim
                for d in range(ndim):
                    axis_name = label_axes[d] if d < len(label_axes) else str(d)
                    row[f"bbox_{axis_name}_min"] = int(table[f"bbox-{d}"][i])
                    row[f"bbox_{axis_name}_max"] = int(table[f"bbox-{ndim + d}"][i])

            if has_intensity:
                row["intensity_mean"] = round(float(table["mean_intensity"][i]), 4)
                row["intensity_max"] = round(float(table["max_intensity"][i]), 4)
                row["intensity_min"] = round(float(table["min_intensity"][i]), 4)

            rows.append(row)

        # --- Surface area + sphericity (expensive, per-object marching cubes) ---
        if include_surface_area and n_objects > 0:
            _compute_surface_area(label_data, label_scales, rows, table["label"], progress)

        # --- Intensity median + std (not in regionprops_table) ---
        if has_intensity and n_objects > 0:
            _compute_intensity_extras(label_data, intensity_data, rows, table["label"])

        if progress:
            progress(step=2, total=3, message="Writing CSV...")

        columns = list(rows[0].keys()) if rows else ["label"]
        csv_path = out_dir / "measurements.csv"
        with open(csv_path, "w", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=columns)
            writer.writeheader()
            writer.writerows(rows)

        return ({
            "csv_path": str(csv_path),
            "num_objects": n_objects,
            "columns": columns,
        },)


def _compute_surface_area(
    label_data: np.ndarray,
    scales: list[float],
    rows: list[dict[str, Any]],
    label_ids: np.ndarray,
    progress: Any = None,
) -> None:
    from skimage.measure import marching_cubes, mesh_surface_area

    spacing = tuple(scales) if scales else (1.0,) * label_data.ndim
    n = len(label_ids)

    for idx, lid in enumerate(label_ids):
        lid_int = int(lid)
        if progress and idx % 50 == 0:
            progress(step=1, total=3, message=f"Surface area {idx + 1}/{n}...")

        mask = (label_data == lid_int).astype(np.uint8)
        slices = _tight_slices(mask)
        cropped = mask[slices]

        # Pad by 1 to ensure closed surface for marching cubes
        padded = np.pad(cropped, 1)
        try:
            verts, faces, _, _ = marching_cubes(padded, level=0.5, spacing=spacing)
            sa = float(mesh_surface_area(verts, faces))
        except (RuntimeError, ValueError):
            sa = 0.0

        rows[idx]["surface_area_um2"] = round(sa, 4)

        vol = rows[idx].get("volume_um3", rows[idx].get("volume_voxels", 0))
        if sa > 0 and vol > 0:
            rows[idx]["sphericity"] = round(
                (math.pi ** (1 / 3) * (6 * vol) ** (2 / 3)) / sa, 4
            )
        else:
            rows[idx]["sphericity"] = 0.0


def _compute_intensity_extras(
    label_data: np.ndarray,
    intensity_data: np.ndarray,
    rows: list[dict[str, Any]],
    label_ids: np.ndarray,
) -> None:
    from scipy.ndimage import labeled_comprehension

    ids = label_ids.astype(int)
    medians = labeled_comprehension(intensity_data, label_data, ids, np.median, float, 0.0)
    stds = labeled_comprehension(intensity_data, label_data, ids, np.std, float, 0.0)
    for idx in range(len(ids)):
        rows[idx]["intensity_median"] = round(float(medians[idx]), 4)
        rows[idx]["intensity_std"] = round(float(stds[idx]), 4)


def _tight_slices(mask: np.ndarray) -> tuple[slice, ...]:
    """Return minimal bounding slices for nonzero region."""
    coords = np.argwhere(mask)
    if len(coords) == 0:
        return tuple(slice(0, 1) for _ in range(mask.ndim))
    mins = coords.min(axis=0)
    maxs = coords.max(axis=0) + 1
    return tuple(slice(lo, hi) for lo, hi in zip(mins, maxs))
