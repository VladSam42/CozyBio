from __future__ import annotations

import json
import re
import shutil
import tempfile
from pathlib import Path
from typing import Any

import numpy as np

from backend.storage import slugify

SUPPORTED_EXTENSIONS = {".tif", ".tiff", ".czi", ".nd2", ".lif", ".zarr"}


def _natural_sort_key(p: Path) -> list[int | str]:
    parts: list[int | str] = []
    for tok in re.split(r"(\d+)", p.name):
        if tok.isdigit():
            parts.append(int(tok))
        else:
            parts.append(tok.lower())
    return parts


def _unique_sample_id(pool_dir: Path, stem: str) -> str:
    """Return a sample_id that doesn't collide with existing pool entries."""
    sample_id = slugify(stem, fallback="sample")
    if not (pool_dir / sample_id).exists():
        return sample_id
    n = 2
    while (pool_dir / f"{sample_id}_{n}").exists():
        n += 1
    return f"{sample_id}_{n}"


def import_sample(
    project_root: Path,
    filename: str,
    file_bytes: bytes,
    *,
    send_event: Any = None,
) -> dict[str, Any]:
    """Import a single file into the pool: BioIO → OME-Zarr → thumbnail → meta.json."""
    from backend.volume import write_ome_zarr

    pool_dir = project_root / "pool"
    pool_dir.mkdir(exist_ok=True)

    stem = Path(filename).stem
    sample_id = _unique_sample_id(pool_dir, stem)
    sample_dir = pool_dir / sample_id
    sample_dir.mkdir()

    fd, tmp_path = tempfile.mkstemp(suffix=Path(filename).suffix)
    try:
        with open(fd, "wb") as f:
            f.write(file_bytes)

        if send_event:
            send_event({"type": "pool_import_progress", "sample_id": sample_id,
                         "step": "reading", "message": f"Reading {filename}"})

        from bioio import BioImage
        img = BioImage(tmp_path)

        raw: np.ndarray = img.data  # always 5D TCZYX
        axes_full = list("tczyx")
        pps = img.physical_pixel_sizes

        scale_map = {
            "t": 1.0, "c": 1.0,
            "z": float(pps.Z) if pps.Z else 1.0,
            "y": float(pps.Y) if pps.Y else 1.0,
            "x": float(pps.X) if pps.X else 1.0,
        }

        keep = [(a, s) for a, s in zip(axes_full, raw.shape) if s > 1]
        if not keep:
            keep = [("y", raw.shape[3]), ("x", raw.shape[4])]

        axes = [a for a, _ in keep]
        shape = [s for _, s in keep]
        scales = [scale_map[a] for a in axes]
        data = raw.reshape(shape)

        channel_names: list[str] = []
        try:
            channel_names = list(img.channel_names) if img.channel_names else []
        except Exception:
            pass

        if send_event:
            send_event({"type": "pool_import_progress", "sample_id": sample_id,
                         "step": "converting", "message": f"Converting to Zarr"})

        zarr_path = sample_dir / "data.zarr"
        handle = write_ome_zarr(zarr_path, shape, axes, scales, data.dtype)
        handle.array[:] = data

        if send_event:
            send_event({"type": "pool_import_progress", "sample_id": sample_id,
                         "step": "thumbnail", "message": "Generating thumbnail"})

        _generate_mip_thumbnail(zarr_path, sample_dir / "thumb.png", axes)

        meta: dict[str, Any] = {
            "sample_id": sample_id,
            "original_filename": filename,
            "axes": axes,
            "shape": shape,
            "dtype": str(data.dtype),
            "channels": channel_names,
            "pixel_sizes": scales,
        }
        (sample_dir / "meta.json").write_text(json.dumps(meta, indent=2))
        return meta

    finally:
        Path(tmp_path).unlink(missing_ok=True)


def _label_rgb(label_id: int) -> tuple[int, int, int]:
    """Deterministic label coloring via Knuth multiplicative hash."""
    h = (label_id * 2654435761) & 0xFFFFFFFF
    r = ((h >> 16) & 0xFF) | 0x40
    g = ((h >> 8) & 0xFF) | 0x40
    b = (h & 0xFF) | 0x40
    return min(r, 255), min(g, 255), min(b, 255)


def _compute_mip(
    zarr_path: Path,
    axes: list[str],
    channel: int | None = None,
) -> np.ndarray:
    """Streaming Z-MIP from a Zarr. Returns raw float32 2D array."""
    import zarr

    store = zarr.open(str(zarr_path), mode="r")
    arr = store["0"]

    base: list[Any] = []
    z_pos: int | None = None
    for i, a in enumerate(axes):
        if a == "c":
            base.append(channel if channel is not None else 0)
        elif a == "t":
            base.append(0)
        elif a == "z":
            base.append(None)
            z_pos = i
        else:
            base.append(slice(None))

    if z_pos is not None:
        z_size = arr.shape[z_pos]
        idx = list(base)
        idx[z_pos] = 0
        mip = arr[tuple(idx)].astype(np.float32)
        for z in range(1, z_size):
            idx[z_pos] = z
            mip = np.maximum(mip, arr[tuple(idx)].astype(np.float32))
    else:
        mip = np.asarray(arr[tuple(base)]).astype(np.float32)

    return mip


def _generate_mip_thumbnail(
    zarr_path: Path,
    out_path: Path,
    axes: list[str],
    size: int = 256,
) -> None:
    """Generate a MIP thumbnail from a volume Zarr."""
    from PIL import Image

    mip = _compute_mip(zarr_path, axes)
    lo, hi = float(mip.min()), float(mip.max())
    if hi - lo > 0:
        mip = (mip - lo) / (hi - lo) * 255
    else:
        mip = np.zeros_like(mip)
    pil_img = Image.fromarray(mip.astype(np.uint8))
    pil_img.thumbnail((size, size))
    pil_img.save(str(out_path))


def _generate_labels_thumbnail(
    labels_zarr_path: Path,
    volume_zarr_path: Path,
    out_path: Path,
    labels_axes: list[str],
    volume_axes: list[str],
    channel: int | None = None,
    size: int = 256,
) -> None:
    """Generate a colored labels overlay on a grayscale volume MIP."""
    from PIL import Image

    vol_mip = _compute_mip(volume_zarr_path, volume_axes, channel)
    lo, hi = float(vol_mip.min()), float(vol_mip.max())
    if hi - lo > 0:
        vol_gray = ((vol_mip - lo) / (hi - lo) * 255).astype(np.uint8)
    else:
        vol_gray = np.zeros_like(vol_mip, dtype=np.uint8)

    lab_mip = _compute_mip(labels_zarr_path, labels_axes).astype(np.int32)

    rgb = np.stack([vol_gray] * 3, axis=-1).astype(np.float32)
    mask = lab_mip > 0
    if mask.any():
        unique_labels = np.unique(lab_mip[mask])
        color_map = np.zeros((int(unique_labels.max()) + 1, 3), dtype=np.float32)
        for lid in unique_labels:
            color_map[lid] = _label_rgb(int(lid))

        label_rgb = color_map[lab_mip]
        alpha = 0.5
        rgb[mask] = alpha * label_rgb[mask] + (1 - alpha) * rgb[mask]

    pil_img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8))
    pil_img.thumbnail((size, size))
    pil_img.save(str(out_path))


def list_pool_samples(project_root: Path) -> list[dict[str, Any]]:
    """Read all pool/*/meta.json, sorted by original_filename."""
    pool_dir = project_root / "pool"
    if not pool_dir.is_dir():
        return []
    samples: list[dict[str, Any]] = []
    for d in sorted(pool_dir.iterdir()):
        meta_path = d / "meta.json"
        if d.is_dir() and meta_path.exists():
            samples.append(json.loads(meta_path.read_text()))
    return sorted(samples, key=lambda s: s.get("original_filename", ""))


def delete_pool_sample(project_root: Path, sample_id: str) -> None:
    sample_dir = project_root / "pool" / sample_id
    if not sample_dir.exists():
        raise FileNotFoundError(f"Pool sample not found: {sample_id}")
    shutil.rmtree(sample_dir)
    data = read_pool_folders(project_root)
    if sample_id in data["assignments"]:
        del data["assignments"][sample_id]
        write_pool_folders(project_root, data)


def delete_pool_samples(project_root: Path, sample_ids: list[str]) -> None:
    data = read_pool_folders(project_root)
    changed = False
    for sid in sample_ids:
        sample_dir = project_root / "pool" / sid
        if sample_dir.exists():
            shutil.rmtree(sample_dir)
        if sid in data["assignments"]:
            del data["assignments"][sid]
            changed = True
    if changed:
        write_pool_folders(project_root, data)


# ---------------------------------------------------------------------------
# Pool folder management
# ---------------------------------------------------------------------------

_FOLDERS_FILE = "_folders.json"


def _empty_folders() -> dict[str, Any]:
    return {"folders": [], "assignments": {}}


def read_pool_folders(project_root: Path) -> dict[str, Any]:
    path = project_root / "pool" / _FOLDERS_FILE
    if not path.exists():
        return _empty_folders()
    try:
        return json.loads(path.read_text())
    except (json.JSONDecodeError, KeyError):
        return _empty_folders()


def write_pool_folders(project_root: Path, data: dict[str, Any]) -> None:
    pool_dir = project_root / "pool"
    pool_dir.mkdir(exist_ok=True)
    (pool_dir / _FOLDERS_FILE).write_text(json.dumps(data, indent=2))


def create_pool_folder(project_root: Path, name: str) -> dict[str, str]:
    import uuid
    data = read_pool_folders(project_root)
    folder = {"id": f"f_{uuid.uuid4().hex[:8]}", "name": name}
    data["folders"].append(folder)
    write_pool_folders(project_root, data)
    return folder


def rename_pool_folder(project_root: Path, folder_id: str, new_name: str) -> None:
    data = read_pool_folders(project_root)
    for f in data["folders"]:
        if f["id"] == folder_id:
            f["name"] = new_name
            write_pool_folders(project_root, data)
            return
    raise FileNotFoundError(f"Folder not found: {folder_id}")


def delete_pool_folder(project_root: Path, folder_id: str) -> None:
    data = read_pool_folders(project_root)
    data["folders"] = [f for f in data["folders"] if f["id"] != folder_id]
    data["assignments"] = {
        sid: fid for sid, fid in data["assignments"].items() if fid != folder_id
    }
    write_pool_folders(project_root, data)


def move_sample_to_folder(
    project_root: Path, sample_id: str, folder_id: str | None,
) -> None:
    data = read_pool_folders(project_root)
    if folder_id is None:
        data["assignments"].pop(sample_id, None)
    else:
        if not any(f["id"] == folder_id for f in data["folders"]):
            raise FileNotFoundError(f"Folder not found: {folder_id}")
        data["assignments"][sample_id] = folder_id
    write_pool_folders(project_root, data)
