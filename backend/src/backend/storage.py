from __future__ import annotations

import json
import re
import shutil
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

COZYBIO_ROOT = Path.home() / ".cozybio"


def slugify(name: str, fallback: str = "item") -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower())
    return slug.strip("-") or fallback


def atomic_write_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with open(fd, "w") as f:
            json.dump(data, f, indent=2)
        Path(tmp).replace(path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
PROJECTS_ROOT = COZYBIO_ROOT / "projects"
REGISTRY_PATH = COZYBIO_ROOT / "projects.json"


_registry_cache: dict[str, str] | None = None


def _load_registry() -> dict[str, str]:
    """Load the project registry mapping id -> absolute path (cached in memory)."""
    global _registry_cache
    if _registry_cache is not None:
        return _registry_cache
    if REGISTRY_PATH.exists():
        _registry_cache = json.loads(REGISTRY_PATH.read_text())
    else:
        _registry_cache = {}
    return _registry_cache


def _save_registry(registry: dict[str, str]) -> None:
    global _registry_cache
    COZYBIO_ROOT.mkdir(parents=True, exist_ok=True)
    atomic_write_json(REGISTRY_PATH, registry)
    _registry_cache = registry


def _project_root(project_id: str) -> Path:
    registry = _load_registry()
    if project_id in registry:
        return Path(registry[project_id])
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
    if atomic:
        atomic_write_json(path, data)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, indent=2))


def list_dir(project_id: str, logical_path: str = ".") -> list[str]:
    path = resolve_path(project_id, logical_path)
    if not path.is_dir():
        return []
    return sorted(p.name for p in path.iterdir() if not p.name.startswith("."))


def ensure_project(
    project_id: str,
    name: str,
    location: str | None = None,
) -> Path:
    """Create project directory structure and cozybio.json. Returns project root."""
    if location:
        root = Path(location) / project_id
    else:
        root = PROJECTS_ROOT / project_id

    if root.exists():
        raise FileExistsError(f"Project already exists: {project_id}")

    root.mkdir(parents=True)
    for sub in ("pool", "nodes", "outputs"):
        (root / sub).mkdir()

    # Register in the project registry
    registry = _load_registry()
    registry[project_id] = str(root)
    _save_registry(registry)

    meta = {
        "name": name,
        "format_version": 1,
        "created": datetime.now(timezone.utc).isoformat(),
    }
    if location:
        meta["location"] = str(root)
    write_json(project_id, "cozybio.json", meta)
    return root


def list_projects() -> list[dict[str, Any]]:
    """Return metadata for every project in the registry."""
    PROJECTS_ROOT.mkdir(parents=True, exist_ok=True)
    registry = _load_registry()

    # Also discover any projects in default location not yet in registry
    updated = False
    for d in PROJECTS_ROOT.iterdir():
        meta_path = d / "cozybio.json"
        if d.is_dir() and meta_path.exists() and d.name not in registry:
            registry[d.name] = str(d)
            updated = True
    if updated:
        _save_registry(registry)

    projects: list[dict[str, Any]] = []
    for pid, path_str in sorted(registry.items()):
        meta_path = Path(path_str) / "cozybio.json"
        if meta_path.exists():
            meta = json.loads(meta_path.read_text())
            meta["id"] = pid
            projects.append(meta)
    return projects


def get_project(project_id: str) -> dict[str, Any]:
    """Return project metadata + pool/output listing."""
    from backend.pool import list_pool_samples

    meta = read_json(project_id, "cozybio.json")
    meta["id"] = project_id
    meta["pool_samples"] = list_pool_samples(_project_root(project_id))
    meta["outputs"] = list_dir(project_id, "outputs")
    return meta


def delete_project(project_id: str) -> None:
    """Remove a project from the registry and delete its directory."""
    root = _project_root(project_id)
    if not root.exists():
        raise FileNotFoundError(f"Project not found: {project_id}")
    shutil.rmtree(root)
    registry = _load_registry()
    registry.pop(project_id, None)
    _save_registry(registry)


# ---------------------------------------------------------------------------
# Node instance CRUD
# ---------------------------------------------------------------------------

_NODE_DEFAULTS: dict[str, Any] = {
    "name": None,
    "position": None,
    "status": "idle",
    "cache_key": None,
    "output_meta": None,
    "error": None,
}


def _normalize_node(data: dict[str, Any]) -> dict[str, Any]:
    """Ensure all expected fields exist (backward compat for old JSONs)."""
    for key, default in _NODE_DEFAULTS.items():
        data.setdefault(key, default)
    return data


def list_nodes(project_id: str, *, graph_dir: str = "nodes") -> list[dict[str, Any]]:
    """Read all node instance JSON files from the given graph directory."""
    nodes_dir = resolve_path(project_id, graph_dir)
    if not nodes_dir.is_dir():
        return []
    result = []
    for p in sorted(nodes_dir.iterdir()):
        if p.suffix == ".json" and not p.name.startswith("."):
            result.append(_normalize_node(json.loads(p.read_text())))
    return result


def read_node(project_id: str, node_id: str, *, graph_dir: str = "nodes") -> dict[str, Any]:
    return _normalize_node(read_json(project_id, f"{graph_dir}/{node_id}.json"))


def write_node(project_id: str, node_id: str, data: dict[str, Any], *, graph_dir: str = "nodes") -> None:
    write_json(project_id, f"{graph_dir}/{node_id}.json", data)


def delete_node(project_id: str, node_id: str, *, graph_dir: str = "nodes") -> None:
    path = resolve_path(project_id, f"{graph_dir}/{node_id}.json")
    if not path.exists():
        raise FileNotFoundError(f"Node not found: {node_id}")
    path.unlink()
