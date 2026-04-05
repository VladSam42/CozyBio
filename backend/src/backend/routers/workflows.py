from __future__ import annotations

import asyncio
import functools
import logging
import queue as stdlib_queue
import threading
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from backend import storage
from backend import workflow as wf_mod
from backend.deps import get_registry, broadcast
from backend.runner import run_graph, run_workflow
from backend.routers.nodes import validate_graph

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/projects/{project_id}",
    tags=["workflows"],
)


# ---------------------------------------------------------------------------
# Pydantic models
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
    skip_cache: bool = False


# ---------------------------------------------------------------------------
# Workflow CRUD
# ---------------------------------------------------------------------------

@router.post("/workflows")
async def create_workflow_endpoint(project_id: str, req: CreateWorkflowRequest):
    project_root = storage.project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    wf_meta = wf_mod.create_workflow(project_root, req.sample_ids, req.name)
    reg = get_registry()
    return wf_mod.get_workflow_state(project_root, wf_meta["id"], reg)


@router.get("/workflows")
async def list_workflows(project_id: str):
    project_root = storage.project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    return wf_mod.list_workflows(project_root)


@router.get("/workflows/{wf_id}")
async def get_workflow_state(project_id: str, wf_id: str):
    project_root = storage.project_root(project_id)
    try:
        reg = get_registry()
        return wf_mod.get_workflow_state(project_root, wf_id, reg)
    except FileNotFoundError:
        raise HTTPException(404, f"Workflow '{wf_id}' not found")


@router.patch("/workflows/{wf_id}")
async def rename_workflow(project_id: str, wf_id: str, req: WorkflowRenameRequest):
    project_root = storage.project_root(project_id)
    try:
        wf_mod.rename_workflow(project_root, wf_id, req.name)
    except FileNotFoundError:
        raise HTTPException(404, f"Workflow '{wf_id}' not found")
    return {"ok": True}


@router.delete("/workflows/{wf_id}")
async def delete_workflow(project_id: str, wf_id: str):
    project_root = storage.project_root(project_id)
    try:
        wf_mod.delete_workflow(project_root, wf_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Workflow '{wf_id}' not found")
    return {"ok": True}


@router.post("/workflows/{wf_id}/samples")
async def add_workflow_samples(project_id: str, wf_id: str, req: AddSamplesRequest):
    project_root = storage.project_root(project_id)
    try:
        wf_mod.add_samples(project_root, wf_id, req.sample_ids)
    except FileNotFoundError:
        raise HTTPException(404, f"Workflow '{wf_id}' not found")
    return {"ok": True}


@router.delete("/workflows/{wf_id}/samples/{sample_id}")
async def remove_workflow_sample(project_id: str, wf_id: str, sample_id: str):
    project_root = storage.project_root(project_id)
    try:
        wf_mod.remove_sample(project_root, wf_id, sample_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Workflow '{wf_id}' not found")
    return {"ok": True}


# ---------------------------------------------------------------------------
# Overrides
# ---------------------------------------------------------------------------

@router.get("/workflows/{wf_id}/items/{item_id}/overrides")
async def get_overrides(project_id: str, wf_id: str, item_id: str):
    project_root = storage.project_root(project_id)
    return wf_mod.get_overrides(project_root, wf_id, item_id)


@router.put("/workflows/{wf_id}/items/{item_id}/overrides/{node_id}")
async def set_override(project_id: str, wf_id: str, item_id: str, node_id: str, req: SetOverrideRequest):
    project_root = storage.project_root(project_id)
    wf_mod.set_override(project_root, wf_id, item_id, node_id, req.params)
    return {"ok": True}


@router.delete("/workflows/{wf_id}/items/{item_id}/overrides/{node_id}")
async def clear_override(project_id: str, wf_id: str, item_id: str, node_id: str):
    project_root = storage.project_root(project_id)
    wf_mod.clear_override(project_root, wf_id, item_id, node_id)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Execution
# ---------------------------------------------------------------------------

_running_projects: set[str] = set()
_running_workflows: dict[tuple[str, str], threading.Event] = {}


@router.post("/run")
async def run_project(project_id: str):
    try:
        storage.get_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")

    if project_id in _running_projects:
        raise HTTPException(409, "Execution already in progress")

    errors = validate_graph(project_id)
    if errors:
        return {"started": False, "errors": errors}

    _running_projects.add(project_id)
    q: stdlib_queue.Queue = stdlib_queue.Queue()
    asyncio.create_task(_run_and_broadcast(project_id, q))
    return {"started": True}


@router.post("/workflows/{wf_id}/run")
async def run_workflow_endpoint(project_id: str, wf_id: str, req: RunWorkflowRequest | None = None):
    project_root = storage.project_root(project_id)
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
    skip_cache = req.skip_cache if req else False
    q: stdlib_queue.Queue = stdlib_queue.Queue()
    asyncio.create_task(_run_workflow_and_broadcast(project_id, wf_id, scope, item_id, node_id, q, cancel, skip_cache=skip_cache))
    return {"started": True}


@router.post("/workflows/{wf_id}/cancel")
async def cancel_workflow_endpoint(project_id: str, wf_id: str):
    key = (project_id, wf_id)
    cancel = _running_workflows.get(key)
    if not cancel:
        raise HTTPException(404, "No running workflow to cancel")
    cancel.set()
    return {"cancelled": True}


# ---------------------------------------------------------------------------
# Execution helpers
# ---------------------------------------------------------------------------

async def _run_and_broadcast(project_id: str, q: stdlib_queue.Queue) -> None:
    try:
        reg = get_registry()

        def send_event(evt: dict) -> None:
            q.put_nowait(evt)

        loop = asyncio.get_event_loop()
        task = loop.run_in_executor(
            None, functools.partial(run_graph, project_id, reg, send_event=send_event),
        )

        while True:
            try:
                evt = await asyncio.to_thread(q.get, timeout=0.2)
                await broadcast(evt)
            except stdlib_queue.Empty:
                if task.done():
                    break

        task.result()
    except Exception as e:
        logger.exception("Execution failed for project %s", project_id)
        await broadcast({
            "type": "execution_error",
            "project_id": project_id,
            "node_id": None,
            "error": str(e),
        })
    finally:
        _running_projects.discard(project_id)
        await broadcast({"type": "execution_complete", "project_id": project_id})


async def _run_workflow_and_broadcast(
    project_id: str,
    workflow_id: str,
    scope: str,
    item_id: str | None,
    node_id: str | None,
    q: stdlib_queue.Queue,
    cancel: threading.Event | None = None,
    *,
    skip_cache: bool = False,
) -> None:
    key = (project_id, workflow_id)
    try:
        reg = get_registry()

        def send_event(evt: dict) -> None:
            q.put_nowait(evt)

        loop = asyncio.get_event_loop()
        task = loop.run_in_executor(
            None,
            functools.partial(
                run_workflow, project_id, workflow_id, reg,
                scope=scope, item_id=item_id, node_id=node_id,
                skip_cache=skip_cache,
                send_event=send_event, cancel=cancel,
            ),
        )

        while True:
            try:
                evt = await asyncio.to_thread(q.get, timeout=0.2)
                await broadcast(evt)
            except stdlib_queue.Empty:
                if task.done():
                    break

        task.result()
    except Exception as e:
        logger.exception("Workflow execution failed: %s/%s", project_id, workflow_id)
        await broadcast({
            "type": "execution_error",
            "project_id": project_id,
            "workflow": workflow_id,
            "node_id": None,
            "error": str(e),
        })
    finally:
        cancelled = cancel.is_set() if cancel else False
        _running_workflows.pop(key, None)
        await broadcast({
            "type": "workflow_cancelled" if cancelled else "execution_complete",
            "project_id": project_id,
            "workflow": workflow_id,
        })
