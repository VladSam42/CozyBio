from __future__ import annotations

import json
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

PROJECTS_ROOT = Path.home() / ".cozybio" / "projects"


def _project_root(project_id: str) -> Path:
    return PROJECTS_ROOT / project_id


def resolve_path(project_id: str, logical_path: str) -> Path:
    """Map a logical project-relative path to an absolute path.

    Raises ValueError if the resolved path escapes the project directory.
    """
    root = _project_root(project_id)
    resolved = (root / logical_path).resolve()
    if not resolved.is_relative_to(root.resolve()):
        raise ValueError(f"Path traversal blocked: {logical_path}")
    return resolved


def read_json(project_id: str, logical_path: str) -> dict[str, Any]:
    path = resolve_path(project_id, logical_path)
    return json.loads(path.read_text())


def write_json(
    project_id: str, logical_path: str, data: dict[str, Any], *, atomic: bool = True
) -> None:
    path = resolve_path(project_id, logical_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if atomic:
        fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
        try:
            with open(fd, "w") as f:
                json.dump(data, f, indent=2)
            Path(tmp).replace(path)
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise
    else:
        path.write_text(json.dumps(data, indent=2))


def list_dir(project_id: str, logical_path: str = ".") -> list[str]:
    path = resolve_path(project_id, logical_path)
    if not path.is_dir():
        return []
    return sorted(p.name for p in path.iterdir() if not p.name.startswith("."))


def ensure_project(project_id: str, name: str) -> Path:
    """Create project directory structure and cozybio.json. Returns project root."""
    root = _project_root(project_id)
    if root.exists():
        raise FileExistsError(f"Project already exists: {project_id}")
    root.mkdir(parents=True)
    for sub in ("data", "nodes", "outputs"):
        (root / sub).mkdir()
    meta = {
        "name": name,
        "format_version": 1,
        "created": datetime.now(timezone.utc).isoformat(),
    }
    write_json(project_id, "cozybio.json", meta)
    return root


def list_projects() -> list[dict[str, Any]]:
    """Return metadata for every project found under PROJECTS_ROOT."""
    PROJECTS_ROOT.mkdir(parents=True, exist_ok=True)
    projects: list[dict[str, Any]] = []
    for d in sorted(PROJECTS_ROOT.iterdir()):
        meta_path = d / "cozybio.json"
        if d.is_dir() and meta_path.exists():
            meta = json.loads(meta_path.read_text())
            meta["id"] = d.name
            projects.append(meta)
    return projects


def get_project(project_id: str) -> dict[str, Any]:
    """Return project metadata + file listing."""
    meta = read_json(project_id, "cozybio.json")
    meta["id"] = project_id
    meta["data_files"] = list_dir(project_id, "data")
    meta["outputs"] = list_dir(project_id, "outputs")
    return meta
