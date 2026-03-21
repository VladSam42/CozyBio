from __future__ import annotations

import pytest
from pathlib import Path

from backend import storage


@pytest.fixture()
def projects_root(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Redirect PROJECTS_ROOT to a temp directory for test isolation."""
    root = tmp_path / "projects"
    root.mkdir()
    monkeypatch.setattr(storage, "PROJECTS_ROOT", root)
    registry_path = tmp_path / "projects.json"
    monkeypatch.setattr(storage, "REGISTRY_PATH", registry_path)
    monkeypatch.setattr(storage, "COZYBIO_ROOT", tmp_path)
    storage._registry_cache = None
    return root
