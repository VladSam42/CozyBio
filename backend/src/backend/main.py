from __future__ import annotations

import asyncio
import functools
import json
import logging
import os
import queue as stdlib_queue
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel

from backend import storage
from backend import workflow as wf_mod
from backend.runner import run_graph, run_workflow, _workflow_provided_params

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


@app.post("/api/projects")
async def create_project(req: CreateProjectRequest):
    project_id = storage.slugify(req.name, fallback="project")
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
# Pool (sample import / management)
# ---------------------------------------------------------------------------

@app.get("/api/projects/{project_id}/pool")
async def list_pool(project_id: str):
    from backend.pool import list_pool_samples, read_pool_folders
    project_root = storage._project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    samples = list_pool_samples(project_root)
    for s in samples:
        s["thumb_url"] = f"/api/zarr/{project_id}/pool/{s['sample_id']}/thumb.png"
    folder_data = read_pool_folders(project_root)
    return {
        "samples": samples,
        "folders": folder_data["folders"],
        "assignments": folder_data["assignments"],
    }


@app.post("/api/projects/{project_id}/pool/import")
async def import_pool_sample(project_id: str, request: Request):
    from backend.pool import import_sample

    project_root = storage._project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")

    form = await request.form()
    upload = form.get("file")
    if upload is None:
        raise HTTPException(400, "No file provided")

    filename = upload.filename or "unknown"
    file_bytes = await upload.read()

    loop = asyncio.get_event_loop()

    def send_event(evt: dict) -> None:
        evt["project_id"] = project_id
        asyncio.run_coroutine_threadsafe(_broadcast(evt), loop)

    try:
        meta = await asyncio.to_thread(
            import_sample, project_root, filename, file_bytes, send_event=send_event,
        )
    except Exception as e:
        err_evt = {"type": "pool_import_error", "project_id": project_id,
                   "filename": filename, "error": str(e)}
        await _broadcast(err_evt)
        raise HTTPException(422, str(e))

    complete_evt = {"type": "pool_import_complete", "project_id": project_id,
                    "sample": meta}
    await _broadcast(complete_evt)

    meta["thumb_url"] = f"/api/zarr/{project_id}/pool/{meta['sample_id']}/thumb.png"
    return meta


@app.delete("/api/projects/{project_id}/pool/{sample_id}")
async def delete_pool_sample(project_id: str, sample_id: str):
    from backend.pool import delete_pool_sample as _delete

    project_root = storage._project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    try:
        await asyncio.to_thread(_delete, project_root, sample_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Pool sample '{sample_id}' not found")
    return {"ok": True}


class BatchDeleteRequest(BaseModel):
    sample_ids: list[str]


@app.post("/api/projects/{project_id}/pool/delete-batch")
async def delete_pool_samples(project_id: str, req: BatchDeleteRequest):
    from backend.pool import delete_pool_samples as _batch_delete

    project_root = storage._project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    await asyncio.to_thread(_batch_delete, project_root, req.sample_ids)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Pool folders
# ---------------------------------------------------------------------------

class FolderRequest(BaseModel):
    name: str

class MoveSampleRequest(BaseModel):
    folder_id: str | None = None


@app.post("/api/projects/{project_id}/pool/folders")
async def create_folder(project_id: str, body: FolderRequest):
    from backend.pool import create_pool_folder
    project_root = storage._project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    folder = create_pool_folder(project_root, body.name)
    return folder


@app.patch("/api/projects/{project_id}/pool/folders/{folder_id}")
async def rename_folder(project_id: str, folder_id: str, body: FolderRequest):
    from backend.pool import rename_pool_folder
    project_root = storage._project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    try:
        rename_pool_folder(project_root, folder_id, body.name)
    except FileNotFoundError:
        raise HTTPException(404, f"Folder '{folder_id}' not found")
    return {"ok": True}


@app.delete("/api/projects/{project_id}/pool/folders/{folder_id}")
async def delete_folder(project_id: str, folder_id: str):
    from backend.pool import delete_pool_folder
    project_root = storage._project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    delete_pool_folder(project_root, folder_id)
    return {"ok": True}


@app.patch("/api/projects/{project_id}/pool/{sample_id}/folder")
async def move_sample(project_id: str, sample_id: str, body: MoveSampleRequest):
    from backend.pool import move_sample_to_folder
    project_root = storage._project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    try:
        move_sample_to_folder(project_root, sample_id, body.folder_id)
    except FileNotFoundError as e:
        raise HTTPException(404, str(e))
    return {"ok": True}


# ---------------------------------------------------------------------------
# Node instance CRUD
# ---------------------------------------------------------------------------

class CreateNodeRequest(BaseModel):
    id: str
    type: str
    params: dict[str, Any] = {}
    inputs: dict[str, Any] = {}
    name: str | None = None
    position: dict[str, float] | None = None


class UpdateNodeRequest(BaseModel):
    params: dict[str, Any] | None = None
    inputs: dict[str, Any] | None = None
    name: str | None = None
    position: dict[str, float] | None = None


# ---------------------------------------------------------------------------
# Diagnostics
# ---------------------------------------------------------------------------

def _diagnose_nodes(nodes: list[dict], reg: Any) -> list[dict]:
    """Generate diagnostics for all nodes. Pure function, reusable."""
    node_ids = {n["id"] for n in nodes}
    diagnostics: list[dict] = []
    for n in nodes:
        nid = n["id"]
        ntype = n["type"]

        if ntype not in reg:
            diagnostics.append({
                "id": f"{nid}:unknown_type",
                "node_id": nid,
                "severity": "error",
                "code": "unknown_node_type",
                "message": f"The step type '{ntype}' is not available. You can delete this step or check if a plugin needs to be installed.",
            })
            continue

        schema = reg.get(ntype).get_schema()
        for key in schema["inputs"].get("required", {}):
            if key not in n.get("params", {}) and key not in n.get("inputs", {}):
                diagnostics.append({
                    "id": f"{nid}:missing_{key}",
                    "node_id": nid,
                    "severity": "warning",
                    "code": "missing_required_param",
                    "message": f"Required input '{key}' is not configured.",
                })

        for key, val in n.get("inputs", {}).items():
            if isinstance(val, dict) and "node" in val:
                ref = val["node"]
                if ref not in node_ids:
                    diagnostics.append({
                        "id": f"{nid}:missing_upstream_{key}",
                        "node_id": nid,
                        "severity": "error",
                        "code": "missing_upstream",
                        "message": f"This step expects data from another step ('{ref}') that no longer exists.",
                    })

        if n.get("status") == "error" and n.get("error"):
            diagnostics.append({
                "id": f"{nid}:exec_error",
                "node_id": nid,
                "severity": "error",
                "code": "execution_error",
                "message": n["error"],
            })

    return diagnostics


def _validate_graph(project_id: str) -> list[dict]:
    """Return blocking errors that prevent execution. Empty list = OK to run."""
    nodes = storage.list_nodes(project_id)
    reg = _get_registry()
    diagnostics = _diagnose_nodes(nodes, reg)
    return [d for d in diagnostics
            if d["severity"] == "error" and d["code"] != "execution_error"]


@app.get("/api/projects/{project_id}/nodes")
async def list_nodes(project_id: str):
    try:
        storage.get_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")
    nodes = storage.list_nodes(project_id)
    reg = _get_registry()
    diagnostics = _diagnose_nodes(nodes, reg)
    return {"nodes": nodes, "diagnostics": diagnostics}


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

    data = {
        "id": req.id, "type": req.type, "params": req.params, "inputs": req.inputs,
        "name": req.name, "position": req.position,
        "status": "idle", "cache_key": None, "output_meta": None, "error": None,
    }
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
        existing["status"] = "idle"
        existing["cache_key"] = None
        existing["output_meta"] = None
        existing["error"] = None
    if req.inputs is not None:
        existing["inputs"] = req.inputs
        existing["status"] = "idle"
        existing["cache_key"] = None
        existing["output_meta"] = None
        existing["error"] = None
    if req.name is not None:
        existing["name"] = req.name or None
    if req.position is not None:
        existing["position"] = req.position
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
# Workflows
# ---------------------------------------------------------------------------

class CreateWorkflowRequest(BaseModel):
    sample_ids: list[str]
    name: str | None = None

class WorkflowRenameRequest(BaseModel):
    name: str

class AddSamplesRequest(BaseModel):
    sample_ids: list[str]

class SetOverrideRequest(BaseModel):
    params: dict[str, Any]

class RunWorkflowRequest(BaseModel):
    scope: str = "all"
    item_id: str | None = None
    node_id: str | None = None


@app.post("/api/projects/{project_id}/workflows")
async def create_workflow_endpoint(project_id: str, req: CreateWorkflowRequest):
    project_root = storage._project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    wf_meta = wf_mod.create_workflow(project_root, req.sample_ids, req.name)
    reg = _get_registry()
    return wf_mod.get_workflow_state(project_root, wf_meta["id"], reg)


@app.get("/api/projects/{project_id}/workflows")
async def list_workflows(project_id: str):
    project_root = storage._project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    return wf_mod.list_workflows(project_root)


@app.get("/api/projects/{project_id}/workflows/{wf_id}")
async def get_workflow_state(project_id: str, wf_id: str):
    project_root = storage._project_root(project_id)
    try:
        reg = _get_registry()
        return wf_mod.get_workflow_state(project_root, wf_id, reg)
    except FileNotFoundError:
        raise HTTPException(404, f"Workflow '{wf_id}' not found")


@app.patch("/api/projects/{project_id}/workflows/{wf_id}")
async def rename_workflow(project_id: str, wf_id: str, req: WorkflowRenameRequest):
    project_root = storage._project_root(project_id)
    try:
        wf_mod.rename_workflow(project_root, wf_id, req.name)
    except FileNotFoundError:
        raise HTTPException(404, f"Workflow '{wf_id}' not found")
    return {"ok": True}


@app.delete("/api/projects/{project_id}/workflows/{wf_id}")
async def delete_workflow(project_id: str, wf_id: str):
    project_root = storage._project_root(project_id)
    try:
        wf_mod.delete_workflow(project_root, wf_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Workflow '{wf_id}' not found")
    return {"ok": True}


@app.post("/api/projects/{project_id}/workflows/{wf_id}/samples")
async def add_workflow_samples(project_id: str, wf_id: str, req: AddSamplesRequest):
    project_root = storage._project_root(project_id)
    try:
        wf_mod.add_samples(project_root, wf_id, req.sample_ids)
    except FileNotFoundError:
        raise HTTPException(404, f"Workflow '{wf_id}' not found")
    return {"ok": True}


@app.delete("/api/projects/{project_id}/workflows/{wf_id}/samples/{sample_id}")
async def remove_workflow_sample(project_id: str, wf_id: str, sample_id: str):
    project_root = storage._project_root(project_id)
    try:
        wf_mod.remove_sample(project_root, wf_id, sample_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Workflow '{wf_id}' not found")
    return {"ok": True}


# Workflow-scoped node CRUD

def _wf_graph_dir(wf_id: str) -> str:
    return f"workflows/{wf_id}/graph"


def _diagnose_workflow_nodes(nodes: list[dict], reg: Any) -> list[dict]:
    """Diagnostics for workflow nodes — skip pool_sample params (workflow-provided)."""
    node_ids = {n["id"] for n in nodes}
    diagnostics: list[dict] = []
    for n in nodes:
        nid = n["id"]
        ntype = n["type"]
        if ntype not in reg:
            diagnostics.append({
                "id": f"{nid}:unknown_type", "node_id": nid, "severity": "error",
                "code": "unknown_node_type",
                "message": f"The step type '{ntype}' is not available.",
            })
            continue
        schema = reg.get(ntype).get_schema()
        skip = _workflow_provided_params(schema["inputs"])
        for key in schema["inputs"].get("required", {}):
            if key in skip:
                continue
            if key not in n.get("params", {}) and key not in n.get("inputs", {}):
                diagnostics.append({
                    "id": f"{nid}:missing_{key}", "node_id": nid, "severity": "warning",
                    "code": "missing_required_param",
                    "message": f"Required input '{key}' is not configured.",
                })
        for key, val in n.get("inputs", {}).items():
            if isinstance(val, dict) and "node" in val and val["node"] not in node_ids:
                diagnostics.append({
                    "id": f"{nid}:missing_upstream_{key}", "node_id": nid, "severity": "error",
                    "code": "missing_upstream",
                    "message": f"This step expects data from '{val['node']}' that no longer exists.",
                })
    return diagnostics


@app.get("/api/projects/{project_id}/workflows/{wf_id}/nodes")
async def list_workflow_nodes(project_id: str, wf_id: str):
    gd = _wf_graph_dir(wf_id)
    nodes = storage.list_nodes(project_id, graph_dir=gd)
    reg = _get_registry()
    diagnostics = _diagnose_workflow_nodes(nodes, reg)
    return {"nodes": nodes, "diagnostics": diagnostics}


@app.post("/api/projects/{project_id}/workflows/{wf_id}/nodes")
async def create_workflow_node(project_id: str, wf_id: str, req: CreateNodeRequest):
    reg = _get_registry()
    if req.type not in reg:
        raise HTTPException(422, f"Unknown node type: {req.type}")
    gd = _wf_graph_dir(wf_id)
    data = {
        "id": req.id, "type": req.type, "params": req.params, "inputs": req.inputs,
        "name": req.name, "position": req.position,
    }
    storage.write_node(project_id, req.id, data, graph_dir=gd)
    return storage._normalize_node({**data})


@app.put("/api/projects/{project_id}/workflows/{wf_id}/nodes/{node_id}")
async def update_workflow_node(project_id: str, wf_id: str, node_id: str, req: UpdateNodeRequest):
    gd = _wf_graph_dir(wf_id)
    try:
        existing = storage.read_node(project_id, node_id, graph_dir=gd)
    except FileNotFoundError:
        raise HTTPException(404, f"Node '{node_id}' not found")
    if req.params is not None:
        existing["params"] = req.params
    if req.inputs is not None:
        existing["inputs"] = req.inputs
    if req.name is not None:
        existing["name"] = req.name or None
    if req.position is not None:
        existing["position"] = req.position
    # Recipe nodes: strip execution state before writing
    recipe = {k: existing[k] for k in ("id", "type", "params", "inputs", "name", "position")}
    storage.write_node(project_id, node_id, recipe, graph_dir=gd)
    return storage._normalize_node({**recipe})


@app.delete("/api/projects/{project_id}/workflows/{wf_id}/nodes/{node_id}")
async def delete_workflow_node(project_id: str, wf_id: str, node_id: str):
    gd = _wf_graph_dir(wf_id)
    try:
        storage.delete_node(project_id, node_id, graph_dir=gd)
    except FileNotFoundError:
        raise HTTPException(404, f"Node '{node_id}' not found")
    return {"ok": True}


# Overrides

@app.get("/api/projects/{project_id}/workflows/{wf_id}/items/{item_id}/overrides")
async def get_overrides(project_id: str, wf_id: str, item_id: str):
    project_root = storage._project_root(project_id)
    return wf_mod.get_overrides(project_root, wf_id, item_id)


@app.put("/api/projects/{project_id}/workflows/{wf_id}/items/{item_id}/overrides/{node_id}")
async def set_override(project_id: str, wf_id: str, item_id: str, node_id: str, req: SetOverrideRequest):
    project_root = storage._project_root(project_id)
    wf_mod.set_override(project_root, wf_id, item_id, node_id, req.params)
    return {"ok": True}


@app.delete("/api/projects/{project_id}/workflows/{wf_id}/items/{item_id}/overrides/{node_id}")
async def clear_override(project_id: str, wf_id: str, item_id: str, node_id: str):
    project_root = storage._project_root(project_id)
    wf_mod.clear_override(project_root, wf_id, item_id, node_id)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Execution
# ---------------------------------------------------------------------------

_running_projects: set[str] = set()
_running_workflows: dict[tuple[str, str], threading.Event] = {}


@app.post("/api/projects/{project_id}/run")
async def run_project(project_id: str):
    try:
        storage.get_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")

    if project_id in _running_projects:
        raise HTTPException(409, "Execution already in progress")

    errors = _validate_graph(project_id)
    if errors:
        return {"started": False, "errors": errors}

    _running_projects.add(project_id)
    q: stdlib_queue.Queue = stdlib_queue.Queue()
    asyncio.create_task(_run_and_broadcast(project_id, q))
    return {"started": True}


@app.post("/api/projects/{project_id}/workflows/{wf_id}/run")
async def run_workflow_endpoint(project_id: str, wf_id: str, req: RunWorkflowRequest | None = None):
    project_root = storage._project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")

    key = (project_id, wf_id)
    if key in _running_workflows:
        raise HTTPException(409, "Workflow execution already in progress")

    cancel = threading.Event()
    _running_workflows[key] = cancel
    scope = req.scope if req else "all"
    item_id = req.item_id if req else None
    node_id = req.node_id if req else None
    q: stdlib_queue.Queue = stdlib_queue.Queue()
    asyncio.create_task(_run_workflow_and_broadcast(project_id, wf_id, scope, item_id, node_id, q, cancel))
    return {"started": True}


@app.post("/api/projects/{project_id}/workflows/{wf_id}/cancel")
async def cancel_workflow_endpoint(project_id: str, wf_id: str):
    key = (project_id, wf_id)
    cancel = _running_workflows.get(key)
    if not cancel:
        raise HTTPException(404, "No running workflow to cancel")
    cancel.set()
    return {"cancelled": True}


async def _run_and_broadcast(project_id: str, q: stdlib_queue.Queue) -> None:
    try:
        reg = _get_registry()

        def send_event(evt: dict) -> None:
            q.put_nowait(evt)

        loop = asyncio.get_event_loop()
        task = loop.run_in_executor(
            None, functools.partial(run_graph, project_id, reg, send_event=send_event),
        )

        while True:
            try:
                evt = await asyncio.to_thread(q.get, timeout=0.2)
                await _broadcast(evt)
            except stdlib_queue.Empty:
                if task.done():
                    break

        task.result()
    except Exception as e:
        logger.exception("Execution failed for project %s", project_id)
        await _broadcast({
            "type": "execution_error",
            "project_id": project_id,
            "node_id": None,
            "error": str(e),
        })
    finally:
        _running_projects.discard(project_id)
        await _broadcast({"type": "execution_complete", "project_id": project_id})


async def _run_workflow_and_broadcast(
    project_id: str,
    workflow_id: str,
    scope: str,
    item_id: str | None,
    node_id: str | None,
    q: stdlib_queue.Queue,
    cancel: threading.Event | None = None,
) -> None:
    key = (project_id, workflow_id)
    try:
        reg = _get_registry()

        def send_event(evt: dict) -> None:
            q.put_nowait(evt)

        loop = asyncio.get_event_loop()
        task = loop.run_in_executor(
            None,
            functools.partial(
                run_workflow, project_id, workflow_id, reg,
                scope=scope, item_id=item_id, node_id=node_id,
                send_event=send_event, cancel=cancel,
            ),
        )

        while True:
            try:
                evt = await asyncio.to_thread(q.get, timeout=0.2)
                await _broadcast(evt)
            except stdlib_queue.Empty:
                if task.done():
                    break

        task.result()
    except Exception as e:
        logger.exception("Workflow execution failed: %s/%s", project_id, workflow_id)
        await _broadcast({
            "type": "execution_error",
            "project_id": project_id,
            "workflow": workflow_id,
            "node_id": None,
            "error": str(e),
        })
    finally:
        cancelled = cancel.is_set() if cancel else False
        _running_workflows.pop(key, None)
        await _broadcast({
            "type": "workflow_cancelled" if cancelled else "execution_complete",
            "project_id": project_id,
            "workflow": workflow_id,
        })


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


@app.get("/api/projects/{project_id}/outputs/{node_id}")
async def get_node_output(project_id: str, node_id: str):
    # Zero-copy nodes store metadata directly in output_meta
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
ZARR_CACHE_HEADERS = {"Cache-Control": "public, max-age=3600, immutable"}


@app.get("/api/zarr/{project_id}/{path:path}")
async def serve_zarr(project_id: str, path: str, request: Request):
    """Serve any file under the project root (Zarr chunks, thumbnails, etc.)."""
    file_path = storage.resolve_path(project_id, path)
    if not file_path.is_file():
        raise HTTPException(404, "Chunk not found")

    stat = file_path.stat()
    etag = f'"{stat.st_mtime_ns:x}-{stat.st_size:x}"'

    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={**ZARR_CACHE_HEADERS, "ETag": etag})

    content = await asyncio.to_thread(file_path.read_bytes)
    media = (
        "application/json" if file_path.name in ZARR_JSON_FILES
        else "image/png" if file_path.suffix == ".png"
        else "application/octet-stream"
    )
    return Response(content=content, media_type=media, headers={**ZARR_CACHE_HEADERS, "ETag": etag})


# ---------------------------------------------------------------------------
# WebSocket
# ---------------------------------------------------------------------------

_ws_clients: set[WebSocket] = set()


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    await ws.accept()
    _ws_clients.add(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        _ws_clients.discard(ws)


async def _broadcast(event: dict) -> None:
    dead: list[WebSocket] = []
    for ws in _ws_clients:
        try:
            await ws.send_json(event)
        except Exception:
            dead.append(ws)
    for ws in dead:
        _ws_clients.discard(ws)
