from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from backend import refine as refine_mod
from backend import storage
from backend.deps import broadcast

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/projects/{project_id}/workflows/{wf_id}/refine",
    tags=["refine"],
)


class CorrectionRequest(BaseModel):
    type: str
    object_id: int | None = None
    slice_index: int | None = None
    polygon_vertices: list[list[float]] | None = None
    updated_vertices: list[list[float]] | None = None


@router.post("/{node_id}/start")
async def start_refine(project_id: str, wf_id: str, node_id: str):
    project_root = storage.project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    state = refine_mod.start(project_root, project_id, wf_id, node_id)
    return state


@router.get("/{node_id}/state")
async def get_refine_state(project_id: str, wf_id: str, node_id: str):
    project_root = storage.project_root(project_id)
    return refine_mod.get_state(project_root, wf_id, node_id)


@router.post("/{node_id}/done")
async def done_refine(project_id: str, wf_id: str, node_id: str):
    project_root = storage.project_root(project_id)
    await asyncio.to_thread(refine_mod.done, project_root, project_id, wf_id, node_id)
    return {"ok": True}


@router.post("/{node_id}/items/{item_id}/correct")
async def correct(
    project_id: str, wf_id: str, node_id: str, item_id: str, req: CorrectionRequest,
):
    project_root = storage.project_root(project_id)

    state = refine_mod.get_state(project_root, wf_id, node_id)
    if not state.get("active"):
        raise HTTPException(409, "No active Edit session — call /start first")

    if req.type == "remove":
        if req.object_id is None:
            raise HTTPException(422, "object_id required for remove")
        result = await asyncio.to_thread(
            refine_mod.correct_remove,
            project_root, wf_id, node_id, item_id, req.object_id,
        )
    elif req.type == "add":
        if req.slice_index is None:
            raise HTTPException(422, "slice_index required for add")
        if req.polygon_vertices is None:
            raise HTTPException(422, "polygon_vertices required for add")
        if len(req.polygon_vertices) < 3:
            raise HTTPException(422, "polygon_vertices must contain at least 3 points")
        result = await asyncio.to_thread(
            refine_mod.correct_add,
            project_root, wf_id, node_id, item_id, req.slice_index, req.polygon_vertices,
        )
    else:
        raise HTTPException(422, f"Unsupported correction type: {req.type}")

    await broadcast({
        "type": "refine_correction_applied",
        "project_id": project_id,
        "workflow": wf_id,
        "node_id": node_id,
        "item_id": item_id,
        "trainable_count": result["trainable_count"],
    })
    return result
