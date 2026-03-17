from pathlib import Path

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel

from backend import storage
from backend.volume import load_volume

app = FastAPI(title="CozyBio")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------

@app.get("/api/health")
async def health():
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Projects
# ---------------------------------------------------------------------------

class CreateProjectRequest(BaseModel):
    name: str


@app.post("/api/projects")
async def create_project(req: CreateProjectRequest):
    project_id = req.name.lower().replace(" ", "-")
    try:
        storage.ensure_project(project_id, req.name)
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


# ---------------------------------------------------------------------------
# Volume loading
# ---------------------------------------------------------------------------

class LoadVolumeRequest(BaseModel):
    path: str


@app.post("/api/projects/{project_id}/load")
async def load_volume_endpoint(project_id: str, req: LoadVolumeRequest):
    try:
        return load_volume(project_id, req.path)
    except FileNotFoundError as e:
        raise HTTPException(404, str(e))
    except ValueError as e:
        raise HTTPException(422, str(e))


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
        return Response(
            content=content,
            media_type="application/json",
        )
    return Response(
        content=content,
        media_type="application/octet-stream",
    )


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
