from __future__ import annotations

import json
from pathlib import Path

import pytest

from backend.storage import (
    ensure_project,
    get_project,
    list_dir,
    list_projects,
    read_json,
    resolve_path,
    write_json,
)


class TestResolvePath:
    def test_normal_path(self, projects_root: Path) -> None:
        ensure_project("p1", "Test")
        resolved = resolve_path("p1", "data/foo.tif")
        assert resolved == (projects_root / "p1" / "data" / "foo.tif").resolve()

    def test_traversal_blocked(self, projects_root: Path) -> None:
        ensure_project("p1", "Test")
        with pytest.raises(ValueError, match="traversal"):
            resolve_path("p1", "../other/secret")

    def test_traversal_via_double_dots(self, projects_root: Path) -> None:
        ensure_project("p1", "Test")
        with pytest.raises(ValueError, match="traversal"):
            resolve_path("p1", "data/../../other")


class TestJsonIO:
    def test_roundtrip(self, projects_root: Path) -> None:
        ensure_project("p1", "Test")
        data = {"key": "value", "num": 42}
        write_json("p1", "nodes/test.json", data)
        assert read_json("p1", "nodes/test.json") == data

    def test_atomic_write_creates_no_temp_on_success(
        self, projects_root: Path
    ) -> None:
        ensure_project("p1", "Test")
        write_json("p1", "nodes/a.json", {"x": 1})
        nodes_dir = projects_root / "p1" / "nodes"
        assert [f.name for f in nodes_dir.iterdir()] == ["a.json"]

    def test_nested_path_creates_parents(self, projects_root: Path) -> None:
        ensure_project("p1", "Test")
        write_json("p1", "outputs/seg/result.json", {"ok": True})
        assert read_json("p1", "outputs/seg/result.json") == {"ok": True}


class TestEnsureProject:
    def test_creates_structure(self, projects_root: Path) -> None:
        root = ensure_project("my-proj", "My Project")
        assert root.is_dir()
        for sub in ("data", "nodes", "outputs"):
            assert (root / sub).is_dir()
        meta = json.loads((root / "cozybio.json").read_text())
        assert meta["name"] == "My Project"
        assert meta["format_version"] == 1
        assert "created" in meta

    def test_duplicate_raises(self, projects_root: Path) -> None:
        ensure_project("dup", "First")
        with pytest.raises(FileExistsError):
            ensure_project("dup", "Second")


class TestListDir:
    def test_lists_files(self, projects_root: Path) -> None:
        ensure_project("p1", "Test")
        (projects_root / "p1" / "data" / "a.tif").touch()
        (projects_root / "p1" / "data" / "b.tif").touch()
        assert list_dir("p1", "data") == ["a.tif", "b.tif"]

    def test_ignores_dotfiles(self, projects_root: Path) -> None:
        ensure_project("p1", "Test")
        (projects_root / "p1" / "data" / ".hidden").touch()
        (projects_root / "p1" / "data" / "visible.tif").touch()
        assert list_dir("p1", "data") == ["visible.tif"]

    def test_nonexistent_returns_empty(self, projects_root: Path) -> None:
        ensure_project("p1", "Test")
        assert list_dir("p1", "nonexistent") == []


class TestListAndGetProject:
    def test_list_projects(self, projects_root: Path) -> None:
        ensure_project("a", "Alpha")
        ensure_project("b", "Beta")
        projects = list_projects()
        assert len(projects) == 2
        assert projects[0]["id"] == "a"
        assert projects[1]["name"] == "Beta"

    def test_get_project_with_files(self, projects_root: Path) -> None:
        ensure_project("p1", "Test")
        (projects_root / "p1" / "data" / "stack.tif").touch()
        proj = get_project("p1")
        assert proj["id"] == "p1"
        assert proj["name"] == "Test"
        assert proj["data_files"] == ["stack.tif"]
