from __future__ import annotations

import asyncio
import json
import logging
import subprocess
import sys
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel

from backend import storage

logger = logging.getLogger(__name__)

router = APIRouter(tags=["data"])


# ---------------------------------------------------------------------------
# Native file browse
# ---------------------------------------------------------------------------

class BrowseRequest(BaseModel):
    mode: str = "directory"
    title: str = "Select data source"


@router.post("/api/browse")
async def browse(req: BrowseRequest):
    path = await asyncio.to_thread(_open_dialog, req.mode, req.title)
    return {"path": path}


_BROWSE_SCRIPT = """\
import sys
try:
    import tkinter as tk
    from tkinter import filedialog
    root = tk.Tk()
    root.withdraw()
    root.attributes('-topmost', True)
    if sys.argv[1] == 'directory':
        result = filedialog.askdirectory(title=sys.argv[2])
    else:
        result = filedialog.askopenfilename(title=sys.argv[2])
    root.destroy()
    print(result or '')
except Exception as e:
    print('', flush=True)
    print(str(e), file=sys.stderr, flush=True)
    sys.exit(1)
"""


def _open_dialog(mode: str, title: str) -> str | None:
    result = subprocess.run(
        [sys.executable, "-c", _BROWSE_SCRIPT, mode, title],
        capture_output=True, text=True, timeout=120,
    )
    if result.returncode != 0:
        logger.warning("Browse dialog failed: %s", result.stderr.strip())
        return None
    path = result.stdout.strip()
    return path or None


# ---------------------------------------------------------------------------
# File inspection
# ---------------------------------------------------------------------------

class InspectRequest(BaseModel):
    path: str


@router.post("/api/projects/{project_id}/inspect")
async def inspect_path(project_id: str, req: InspectRequest):
    """Inspect a file or directory via BioIO without converting."""
    src = Path(req.path)
    if not src.is_absolute():
        try:
            src = storage.resolve_path(project_id, req.path)
        except ValueError:
            raise HTTPException(400, "Invalid path")

    if not src.exists():
        raise HTTPException(404, f"Path not found: {req.path}")

    if src.is_file():
        return await asyncio.to_thread(_inspect_file, src)

    if src.is_dir():
        return await asyncio.to_thread(_inspect_directory, src)

    raise HTTPException(400, f"Not a file or directory: {req.path}")


def _inspect_file(path: Path) -> dict[str, Any]:
    from bioio import BioImage
    img = BioImage(path)
    return {
        "type": "file",
        "name": path.name,
        "shape": list(img.shape),
        "dims": list(img.dims.order),
        "dtype": str(img.dtype),
        "pixel_sizes": {
            "z": float(img.physical_pixel_sizes.Z) if img.physical_pixel_sizes.Z else None,
            "y": float(img.physical_pixel_sizes.Y) if img.physical_pixel_sizes.Y else None,
            "x": float(img.physical_pixel_sizes.X) if img.physical_pixel_sizes.X else None,
        },
        "channel_names": img.channel_names if hasattr(img, "channel_names") else None,
    }


def _inspect_directory(path: Path) -> dict[str, Any]:
    from backend.pool import SUPPORTED_EXTENSIONS, _natural_sort_key
    files = sorted(
        [f for f in path.iterdir() if f.is_file() and f.suffix.lower() in SUPPORTED_EXTENSIONS],
        key=_natural_sort_key,
    )
    result: dict[str, Any] = {
        "type": "directory",
        "path": str(path),
        "file_count": len(files),
        "files": [f.name for f in files[:10]],
    }
    if files:
        sample = _inspect_file(files[0])
        result["sample"] = sample
        if len(files) > 10:
            result["files_truncated"] = True
    return result


# ---------------------------------------------------------------------------
# Node output metadata
# ---------------------------------------------------------------------------

def _read_zarr_metadata(zarr_dir: Path) -> dict[str, Any]:
    zattrs = json.loads((zarr_dir / ".zattrs").read_text())
    multiscales = zattrs.get("multiscales", [{}])[0]
    axes = [a["name"] for a in multiscales.get("axes", [])]
    first_ds = multiscales.get("datasets", [{}])[0]
    zarray = json.loads((zarr_dir / first_ds.get("path", "0") / ".zarray").read_text())
    pixel_sizes: dict[str, float] = {}
    for t in first_ds.get("coordinateTransformations", []):
        if t.get("type") == "scale":
            for axis, scale in zip(axes, t["scale"]):
                pixel_sizes[axis] = scale
    return {"axes": axes, "shape": zarray["shape"], "dtype": zarray["dtype"], "pixel_sizes": pixel_sizes, "chunks": zarray.get("chunks", [])}


@router.get("/api/projects/{project_id}/outputs/{node_id}")
async def get_node_output(project_id: str, node_id: str):
    try:
        node = storage.read_node(project_id, node_id)
        meta = node.get("output_meta")
        if meta and "shape" in meta and "axes" in meta:
            if isinstance(meta.get("pixel_sizes"), list):
                meta["pixel_sizes"] = dict(zip(meta["axes"], meta["pixel_sizes"]))
            return meta
    except FileNotFoundError:
        pass

    zarr_dir = storage.resolve_path(project_id, f"outputs/{node_id}/data.zarr")
    if not zarr_dir.exists():
        batch_dir = storage.resolve_path(project_id, f"outputs/{node_id}/batch")
        if batch_dir.exists():
            items = [d.name for d in sorted(batch_dir.iterdir()) if d.suffix == ".zarr"]
            raise HTTPException(422, f"Batch output with {len(items)} items — not yet viewable")
        raise HTTPException(404, "No output found for this node")
    return await asyncio.to_thread(_read_zarr_metadata, zarr_dir)


# ---------------------------------------------------------------------------
# Zarr chunk serving
# ---------------------------------------------------------------------------

ZARR_JSON_FILES = {".zgroup", ".zattrs", ".zarray"}
_CACHE_IMMUTABLE = {"Cache-Control": "public, max-age=3600, immutable"}
_CACHE_NO_CACHE = {"Cache-Control": "no-cache"}


def _zarr_cache_headers(project_id: str, path: str) -> dict[str, str]:
    from backend.refine import is_refine_active
    if is_refine_active(project_id, path):
        return _CACHE_NO_CACHE
    return _CACHE_IMMUTABLE


@router.get("/api/zarr/{project_id}/{path:path}")
async def serve_zarr(project_id: str, path: str, request: Request):
    """Serve any file under the project root (Zarr chunks, thumbnails, etc.)."""
    file_path = storage.resolve_path(project_id, path)
    if not file_path.is_file():
        raise HTTPException(404, "Chunk not found")

    stat = file_path.stat()
    etag = f'"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
    cache = _zarr_cache_headers(project_id, path)

    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={**cache, "ETag": etag})

    content = await asyncio.to_thread(file_path.read_bytes)
    media = (
        "application/json" if file_path.name in ZARR_JSON_FILES
        else "image/png" if file_path.suffix == ".png"
        else "application/octet-stream"
    )
    return Response(content=content, media_type=media, headers={**cache, "ETag": etag})
