from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from backend import storage
from backend.deps import broadcast

router = APIRouter(
    prefix="/api/projects/{project_id}/pool",
    tags=["pool"],
)


@router.get("")
async def list_pool(project_id: str):
    from backend.pool import list_pool_samples, read_pool_folders
    project_root = storage.project_root(project_id)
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


@router.post("/import")
async def import_pool_sample(project_id: str, request: Request):
    from backend.pool import import_sample

    project_root = storage.project_root(project_id)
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
        asyncio.run_coroutine_threadsafe(broadcast(evt), loop)

    try:
        meta = await asyncio.to_thread(
            import_sample, project_root, filename, file_bytes, send_event=send_event,
        )
    except Exception as e:
        err_evt = {"type": "pool_import_error", "project_id": project_id,
                   "filename": filename, "error": str(e)}
        await broadcast(err_evt)
        raise HTTPException(422, str(e))

    complete_evt = {"type": "pool_import_complete", "project_id": project_id,
                    "sample": meta}
    await broadcast(complete_evt)

    meta["thumb_url"] = f"/api/zarr/{project_id}/pool/{meta['sample_id']}/thumb.png"
    return meta


@router.delete("/{sample_id}")
async def delete_pool_sample(project_id: str, sample_id: str):
    from backend.pool import delete_pool_sample as _delete

    project_root = storage.project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    try:
        await asyncio.to_thread(_delete, project_root, sample_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Pool sample '{sample_id}' not found")
    return {"ok": True}


class BatchDeleteRequest(BaseModel):
    sample_ids: list[str]


@router.post("/delete-batch")
async def delete_pool_samples(project_id: str, req: BatchDeleteRequest):
    from backend.pool import delete_pool_samples as _batch_delete

    project_root = storage.project_root(project_id)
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


@router.post("/folders")
async def create_folder(project_id: str, body: FolderRequest):
    from backend.pool import create_pool_folder
    project_root = storage.project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    folder = create_pool_folder(project_root, body.name)
    return folder


@router.patch("/folders/{folder_id}")
async def rename_folder(project_id: str, folder_id: str, body: FolderRequest):
    from backend.pool import rename_pool_folder
    project_root = storage.project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    try:
        rename_pool_folder(project_root, folder_id, body.name)
    except FileNotFoundError:
        raise HTTPException(404, f"Folder '{folder_id}' not found")
    return {"ok": True}


@router.delete("/folders/{folder_id}")
async def delete_folder(project_id: str, folder_id: str):
    from backend.pool import delete_pool_folder
    project_root = storage.project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    delete_pool_folder(project_root, folder_id)
    return {"ok": True}


@router.patch("/{sample_id}/folder")
async def move_sample(project_id: str, sample_id: str, body: MoveSampleRequest):
    from backend.pool import move_sample_to_folder
    project_root = storage.project_root(project_id)
    if not project_root.exists():
        raise HTTPException(404, f"Project '{project_id}' not found")
    try:
        move_sample_to_folder(project_root, sample_id, body.folder_id)
    except FileNotFoundError as e:
        raise HTTPException(404, str(e))
    return {"ok": True}
