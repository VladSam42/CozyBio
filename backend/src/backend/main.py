from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel

from backend import storage
from backend.runner import run_graph

logger = logging.getLogger(__name__)

app = FastAPI(title="CozyBio")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _get_registry():
    """Lazy import to avoid circular imports with the top-level nodes package."""
    import sys
    repo_root = Path(__file__).resolve().parents[3]
    if str(repo_root) not in sys.path:
        sys.path.insert(0, str(repo_root))
    from nodes import registry
    return registry


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------

@app.get("/api/health")
async def health():
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Node type registry
# ---------------------------------------------------------------------------

@app.get("/api/node-types")
async def get_node_types():
    return _get_registry().list_schemas()


# ---------------------------------------------------------------------------
# Projects
# ---------------------------------------------------------------------------

class CreateProjectRequest(BaseModel):
    name: str
    location: str | None = None


def _slugify(name: str) -> str:
    slug = re.sub(r"\s+", "-", name.lower())
    slug = re.sub(r"[^a-z0-9-]", "", slug)
    slug = re.sub(r"-{2,}", "-", slug)
    return slug.strip("-") or "project"


@app.post("/api/projects")
async def create_project(req: CreateProjectRequest):
    project_id = _slugify(req.name)
    try:
        storage.ensure_project(project_id, req.name, location=req.location)
    except FileExistsError:
        raise HTTPException(409, f"Project '{project_id}' already exists")
    return storage.get_project(project_id)


@app.get("/api/projects")
async def list_projects():
    return storage.list_projects()


@app.get("/api/projects/{project_id}")
async def get_project(project_id: str):
    try:
        return storage.get_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")


@app.delete("/api/projects/{project_id}")
async def delete_project(project_id: str):
    try:
        storage.delete_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")
    return {"ok": True}


# ---------------------------------------------------------------------------
# Open project folder in OS file manager
# ---------------------------------------------------------------------------

@app.post("/api/projects/{project_id}/open-folder")
async def open_project_folder(project_id: str):
    try:
        storage.get_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")

    project_root = storage._project_root(project_id)
    if sys.platform == "darwin":
        subprocess.Popen(["open", str(project_root)])
    elif sys.platform == "win32":
        os.startfile(str(project_root))
    else:
        subprocess.Popen(["xdg-open", str(project_root)])
    return {"ok": True}


# ---------------------------------------------------------------------------
# Node instance CRUD
# ---------------------------------------------------------------------------

class CreateNodeRequest(BaseModel):
    id: str
    type: str
    params: dict[str, Any] = {}
    inputs: dict[str, Any] = {}


class UpdateNodeRequest(BaseModel):
    params: dict[str, Any] | None = None
    inputs: dict[str, Any] | None = None


@app.get("/api/projects/{project_id}/nodes")
async def list_nodes(project_id: str):
    try:
        storage.get_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")
    return storage.list_nodes(project_id)


@app.post("/api/projects/{project_id}/nodes")
async def create_node(project_id: str, req: CreateNodeRequest):
    try:
        storage.get_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")

    reg = _get_registry()
    if req.type not in reg:
        raise HTTPException(422, f"Unknown node type: {req.type}")

    node_path = storage.resolve_path(project_id, f"nodes/{req.id}.json")
    if node_path.exists():
        raise HTTPException(409, f"Node '{req.id}' already exists")

    data = {"id": req.id, "type": req.type, "params": req.params, "inputs": req.inputs}
    storage.write_node(project_id, req.id, data)
    return data


@app.get("/api/projects/{project_id}/nodes/{node_id}")
async def get_node(project_id: str, node_id: str):
    try:
        return storage.read_node(project_id, node_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Node '{node_id}' not found")


@app.put("/api/projects/{project_id}/nodes/{node_id}")
async def update_node(project_id: str, node_id: str, req: UpdateNodeRequest):
    try:
        existing = storage.read_node(project_id, node_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Node '{node_id}' not found")

    if req.params is not None:
        existing["params"] = req.params
    if req.inputs is not None:
        existing["inputs"] = req.inputs
    storage.write_node(project_id, node_id, existing)
    return existing


@app.delete("/api/projects/{project_id}/nodes/{node_id}")
async def delete_node(project_id: str, node_id: str):
    try:
        storage.delete_node(project_id, node_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Node '{node_id}' not found")
    return {"ok": True}


# ---------------------------------------------------------------------------
# Execution
# ---------------------------------------------------------------------------

@app.post("/api/projects/{project_id}/run")
async def run_project(project_id: str):
    try:
        storage.get_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")

    reg = _get_registry()
    events: list[dict] = []
    try:
        statuses = await asyncio.to_thread(
            run_graph, project_id, reg, send_event=events.append,
        )
    except Exception as e:
        raise HTTPException(500, str(e))
    return {"statuses": statuses, "events": events}


# ---------------------------------------------------------------------------
# Native file browse
# ---------------------------------------------------------------------------

class BrowseRequest(BaseModel):
    mode: str = "directory"
    title: str = "Select data source"


@app.post("/api/browse")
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


@app.post("/api/projects/{project_id}/inspect")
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
    from nodes.loaders.load_image import SUPPORTED_EXTENSIONS, _natural_sort_key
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
    return {"axes": axes, "shape": zarray["shape"], "dtype": zarray["dtype"], "pixel_sizes": pixel_sizes}


@app.get("/api/projects/{project_id}/outputs/{node_id}")
async def get_node_output(project_id: str, node_id: str):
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


@app.get("/api/zarr/{project_id}/{path:path}")
async def serve_zarr(project_id: str, path: str):
    """Serve OME-Zarr files from a project's outputs directory."""
    file_path = storage.resolve_path(project_id, f"outputs/{path}")
    if not file_path.is_file():
        raise HTTPException(404, "Chunk not found")

    content = file_path.read_bytes()
    if file_path.name in ZARR_JSON_FILES:
        return Response(content=content, media_type="application/json")
    return Response(content=content, media_type="application/octet-stream")


# ---------------------------------------------------------------------------
# WebSocket
# ---------------------------------------------------------------------------

@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    await ws.accept()
    try:
        while True:
            data = await ws.receive_json()
            await ws.send_json({"echo": data})
    except WebSocketDisconnect:
        pass
