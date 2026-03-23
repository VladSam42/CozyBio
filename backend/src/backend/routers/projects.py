from __future__ import annotations

import os
import subprocess
import sys

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from backend import storage

router = APIRouter(prefix="/api/projects", tags=["projects"])


class CreateProjectRequest(BaseModel):
    name: str
    location: str | None = None


@router.post("")
async def create_project(req: CreateProjectRequest):
    project_id = storage.slugify(req.name, fallback="project")
    try:
        storage.ensure_project(project_id, req.name, location=req.location)
    except FileExistsError:
        raise HTTPException(409, f"Project '{project_id}' already exists")
    return storage.get_project(project_id)


@router.get("")
async def list_projects():
    return storage.list_projects()


@router.get("/{project_id}")
async def get_project(project_id: str):
    try:
        return storage.get_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")


@router.delete("/{project_id}")
async def delete_project(project_id: str):
    try:
        storage.delete_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")
    return {"ok": True}


@router.post("/{project_id}/open-folder")
async def open_project_folder(project_id: str):
    try:
        storage.get_project(project_id)
    except FileNotFoundError:
        raise HTTPException(404, f"Project '{project_id}' not found")

    project_root = storage.project_root(project_id)
    if sys.platform == "darwin":
        subprocess.Popen(["open", str(project_root)])
    elif sys.platform == "win32":
        os.startfile(str(project_root))
    else:
        subprocess.Popen(["xdg-open", str(project_root)])
    return {"ok": True}
