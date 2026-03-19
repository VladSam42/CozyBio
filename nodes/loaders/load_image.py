from __future__ import annotations

import re
import shutil
from pathlib import Path
from typing import Any

import numpy as np

from nodes.base import CozyNode

SUPPORTED_EXTENSIONS = {".tif", ".tiff", ".czi", ".nd2", ".lif", ".zarr"}


def _natural_sort_key(p: Path) -> list[int | str]:
    parts: list[int | str] = []
    for tok in re.split(r"(\d+)", p.name):
        if tok.isdigit():
            parts.append(int(tok))
        else:
            parts.append(tok.lower())
    return parts


def _collect_files(source: Path) -> list[Path]:
    """Resolve source to a sorted list of image files."""
    if source.is_file():
        return [source]
    if source.is_dir():
        files = [
            f for f in source.iterdir()
            if f.is_file() and f.suffix.lower() in SUPPORTED_EXTENSIONS
        ]
        return sorted(files, key=_natural_sort_key)
    parent = source.parent
    if parent.is_dir():
        files = sorted(parent.glob(source.name), key=_natural_sort_key)
        return [f for f in files if f.is_file()]
    return []


def _read_single(path: Path) -> tuple[np.ndarray, dict[str, float]]:
    """Read one file via BioIO, return squeezed data and pixel sizes."""
    from bioio import BioImage

    img = BioImage(path)
    data: np.ndarray = np.squeeze(img.data)
    pps = img.physical_pixel_sizes
    scales = {
        "z": float(pps.Z) if pps.Z else 1.0,
        "y": float(pps.Y) if pps.Y else 1.0,
        "x": float(pps.X) if pps.X else 1.0,
    }
    return data, scales


def _extract_channel_and_axes(
    data: np.ndarray,
    scales: dict[str, float],
    channel: int | None,
) -> tuple[np.ndarray, list[str], list[float]]:
    """Apply channel selection, return (data, axes, scale_vals)."""
    if channel is not None and data.ndim >= 3:
        data = data[channel] if data.ndim == 4 else data

    if data.ndim == 2:
        return data, ["y", "x"], [scales["y"], scales["x"]]
    if data.ndim == 3:
        return data, ["z", "y", "x"], [scales["z"], scales["y"], scales["x"]]
    raise ValueError(f"Unexpected shape: {data.shape}")


class DataLoader(CozyNode):
    @classmethod
    def cache_extra(cls, *, project_root: Path, source: str = "", **_: Any) -> str:
        src = Path(source) if Path(source).is_absolute() else project_root / source
        if src.is_file():
            st = src.stat()
            return f"{st.st_mtime_ns}:{st.st_size}"
        if src.is_dir():
            entries = sorted(
                f for f in src.iterdir()
                if f.is_file() and f.suffix.lower() in SUPPORTED_EXTENSIONS
            )
            return ":".join(f"{f.name}:{f.stat().st_mtime_ns}" for f in entries[:100])
        return ""

    INPUT_TYPES = {
        "required": {
            "source": ("PATH", {
                "label": "Data Source",
                "description": "Select a folder or file containing your microscopy images.",
                "placeholder": "Browse or type a path...",
            }),
        },
        "optional": {
            "data_handling": ("ENUM", {
                "label": "Data Handling",
                "description": "Reference keeps data in place (saves disk space). Copy duplicates files into the project folder.",
                "options": ["reference", "copy"],
                "option_labels": {
                    "reference": "Reference in place (recommended)",
                    "copy": "Copy into project folder",
                },
                "default": "reference",
                "advanced": True,
            }),
            "mode": ("ENUM", {
                "label": "Loading Mode",
                "description": "How to interpret the files found at the source.",
                "options": ["auto", "single", "time_series", "batch"],
                "option_labels": {
                    "auto": "Auto-detect (recommended)",
                    "single": "Single volume — load first file only",
                    "time_series": "Time series — stack all files as timepoints (3D+T)",
                    "batch": "Batch — load each file as a separate volume",
                },
                "default": "auto",
            }),
            "channel": ("INT", {
                "label": "Channel",
                "description": "Select a specific channel (0-indexed). Leave empty to use all channels.",
                "placeholder": "All channels",
                "advanced": True,
            }),
            "limit_range": ("BOOL", {
                "label": "Limit file range",
                "description": "Only load a subset of files.",
                "default": False,
                "visible_when": {"mode": ["time_series", "batch"]},
                "advanced": True,
            }),
            "range_start": ("INT", {
                "label": "Start index",
                "default": 0,
                "visible_when": {"limit_range": True},
                "advanced": True,
            }),
            "range_end": ("INT", {
                "label": "End index",
                "description": "Exclusive. Leave empty to load until the last file.",
                "placeholder": "Last",
                "visible_when": {"limit_range": True},
                "advanced": True,
            }),
        },
    }
    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "load"
    CATEGORY = "loaders"
    DESCRIPTION = "Load microscopy data from files, directories, or glob patterns."

    def load(
        self,
        source: str,
        *,
        project_root: Path,
        node_id: str,
        progress: Any = None,
        data_handling: str = "reference",
        mode: str = "auto",
        channel: int | None = None,
        limit_range: bool = False,
        range_start: int | None = None,
        range_end: int | None = None,
    ) -> tuple[dict[str, Any]]:
        src = Path(source)
        if not src.is_absolute():
            src = project_root / src

        if data_handling == "copy":
            src = self._copy_to_project(src, project_root, node_id)

        files = _collect_files(src)
        if not files:
            raise FileNotFoundError(f"No image files found at: {source}")

        resolved_mode = mode
        if resolved_mode == "auto":
            resolved_mode = "time_series" if len(files) > 1 else "single"

        if limit_range and resolved_mode in ("time_series", "batch"):
            files = files[range_start:range_end]

        out_dir = project_root / "outputs" / node_id
        out_dir.mkdir(parents=True, exist_ok=True)

        if resolved_mode == "single":
            return self._load_single(files[0], out_dir, channel)
        elif resolved_mode == "time_series":
            return self._load_time_series(files, out_dir, channel, progress=progress)
        elif resolved_mode == "batch":
            return self._load_batch(files, out_dir, channel, progress=progress)
        else:
            raise ValueError(f"Unknown mode: {mode}")

    @staticmethod
    def _copy_to_project(src: Path, project_root: Path, node_id: str) -> Path:
        dest = project_root / "data" / node_id
        dest.mkdir(parents=True, exist_ok=True)
        if src.is_file():
            target = dest / src.name
            if not target.exists():
                shutil.copy2(src, target)
            return target
        if src.is_dir():
            for f in src.iterdir():
                if f.is_file() and f.suffix.lower() in SUPPORTED_EXTENSIONS:
                    target = dest / f.name
                    if not target.exists():
                        shutil.copy2(f, target)
            return dest
        # Glob pattern — resolve then copy matched files
        files = _collect_files(src)
        for f in files:
            target = dest / f.name
            if not target.exists():
                shutil.copy2(f, target)
        return dest

    def _load_single(
        self, path: Path, out_dir: Path, channel: int | None,
    ) -> tuple[dict[str, Any]]:
        from backend.volume import write_ome_zarr

        data, scales = _read_single(path)
        data, axes, scale_vals = _extract_channel_and_axes(data, scales, channel)

        zarr_path = out_dir / "data.zarr"
        handle = write_ome_zarr(zarr_path, data.shape, axes, scale_vals, data.dtype)
        handle.array[:] = data

        return ({
            "zarr_path": str(zarr_path),
            "shape": list(data.shape),
            "axes": axes,
            "scales": scale_vals,
            "dtype": str(data.dtype),
        },)

    def _load_time_series(
        self, files: list[Path], out_dir: Path, channel: int | None,
        *, progress: Any = None,
    ) -> tuple[dict[str, Any]]:
        from backend.volume import write_ome_zarr

        total = len(files)
        if progress:
            progress(step=1, total=total, message=f"Loading {files[0].name}")

        first_data, scales = _read_single(files[0])
        first_data, axes, scale_vals = _extract_channel_and_axes(
            first_data, scales, channel,
        )

        full_shape = (total, *first_data.shape)
        t_axes = ["t", *axes]
        t_scales = [1.0, *scale_vals]

        zarr_path = out_dir / "data.zarr"
        handle = write_ome_zarr(zarr_path, full_shape, t_axes, t_scales, first_data.dtype)
        handle.array[0] = first_data

        for i, f in enumerate(files[1:], start=1):
            if progress:
                progress(step=i + 1, total=total, message=f"Loading {f.name}")
            frame, _ = _read_single(f)
            frame, _, _ = _extract_channel_and_axes(frame, scales, channel)
            handle.array[i] = frame

        return ({
            "zarr_path": str(zarr_path),
            "shape": list(full_shape),
            "axes": t_axes,
            "scales": t_scales,
            "dtype": str(first_data.dtype),
        },)

    def _load_batch(
        self, files: list[Path], out_dir: Path, channel: int | None,
        *, progress: Any = None,
    ) -> tuple[dict[str, Any]]:
        from backend.volume import write_ome_zarr

        batch_dir = out_dir / "batch"
        batch_dir.mkdir(parents=True, exist_ok=True)

        total = len(files)
        items: list[dict[str, Any]] = []
        for i, f in enumerate(files):
            if progress:
                progress(step=i + 1, total=total, message=f"Loading {f.name}")
            data, scales = _read_single(f)
            data, axes, scale_vals = _extract_channel_and_axes(data, scales, channel)

            zarr_path = batch_dir / f"{f.stem}.zarr"
            handle = write_ome_zarr(zarr_path, data.shape, axes, scale_vals, data.dtype)
            handle.array[:] = data
            items.append({
                "zarr_path": str(zarr_path),
                "shape": list(data.shape),
                "axes": axes,
                "scales": scale_vals,
                "dtype": str(data.dtype),
                "source": f.name,
            })

        return ({
            "mode": "batch",
            "count": len(items),
            "items": items,
        },)
