from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from backend import storage
from backend.deps import get_registry
from backend.runner import _workflow_provided_params

router = APIRouter(tags=["nodes"])


# ---------------------------------------------------------------------------
# Pydantic models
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
# Diagnostics (shared helpers)
# ---------------------------------------------------------------------------

def diagnose_nodes(nodes: list[dict], reg: Any) -> list[dict]:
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


def validate_graph(project_id: str) -> list[dict]:
    """Return blocking errors that prevent execution. Empty list = OK to run."""
    nodes = storage.list_nodes(project_id)
    reg = get_registry()
    diagnostics = diagnose_nodes(nodes, reg)
    return [d for d in diagnostics
            if d["severity"] == "error" and d["code"] != "execution_error"]


def _diagnose_workflow_nodes(nodes: list[dict], reg: Any) -> list[dict]:
    """Diagnostics for workflow nodes -- skip pool_sample params (workflow-provided)."""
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


# ---------------------------------------------------------------------------
# Node type registry
# ---------------------------------------------------------------------------

@router.get("/api/node-types")
async def get_node_types():
    return get_registry().list_schemas()


# ---------------------------------------------------------------------------
# Standalone node CRUD
# ---------------------------------------------------------------------------

@router.get("/api/projects/{project_id}/nodes")
async def list_nodes(project_id: str):
    try:
        storage.get_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")
    nodes = storage.list_nodes(project_id)
    reg = get_registry()
    diagnostics = diagnose_nodes(nodes, reg)
    return {"nodes": nodes, "diagnostics": diagnostics}


@router.post("/api/projects/{project_id}/nodes")
async def create_node(project_id: str, req: CreateNodeRequest):
    try:
        storage.get_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")

    reg = get_registry()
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


@router.get("/api/projects/{project_id}/nodes/{node_id}")
async def get_node(project_id: str, node_id: str):
    try:
        return storage.read_node(project_id, node_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Node '{node_id}' not found")


@router.put("/api/projects/{project_id}/nodes/{node_id}")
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


@router.delete("/api/projects/{project_id}/nodes/{node_id}")
async def delete_node(project_id: str, node_id: str):
    try:
        storage.delete_node(project_id, node_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Node '{node_id}' not found")
    return {"ok": True}


# ---------------------------------------------------------------------------
# Workflow-scoped node CRUD
# ---------------------------------------------------------------------------

def _wf_graph_dir(wf_id: str) -> str:
    return f"workflows/{wf_id}/graph"


@router.get("/api/projects/{project_id}/workflows/{wf_id}/nodes")
async def list_workflow_nodes(project_id: str, wf_id: str):
    gd = _wf_graph_dir(wf_id)
    nodes = storage.list_nodes(project_id, graph_dir=gd)
    reg = get_registry()
    diagnostics = _diagnose_workflow_nodes(nodes, reg)
    return {"nodes": nodes, "diagnostics": diagnostics}


@router.post("/api/projects/{project_id}/workflows/{wf_id}/nodes")
async def create_workflow_node(project_id: str, wf_id: str, req: CreateNodeRequest):
    reg = get_registry()
    if req.type not in reg:
        raise HTTPException(422, f"Unknown node type: {req.type}")
    gd = _wf_graph_dir(wf_id)
    data = {
        "id": req.id, "type": req.type, "params": req.params, "inputs": req.inputs,
        "name": req.name, "position": req.position,
    }
    storage.write_node(project_id, req.id, data, graph_dir=gd)
    return storage._normalize_node({**data})


@router.put("/api/projects/{project_id}/workflows/{wf_id}/nodes/{node_id}")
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
    recipe = {k: existing[k] for k in ("id", "type", "params", "inputs", "name", "position")}
    storage.write_node(project_id, node_id, recipe, graph_dir=gd)
    return storage._normalize_node({**recipe})


@router.delete("/api/projects/{project_id}/workflows/{wf_id}/nodes/{node_id}")
async def delete_workflow_node(project_id: str, wf_id: str, node_id: str):
    gd = _wf_graph_dir(wf_id)
    try:
        storage.delete_node(project_id, node_id, graph_dir=gd)
    except FileNotFoundError:
        raise HTTPException(404, f"Node '{node_id}' not found")
    return {"ok": True}
