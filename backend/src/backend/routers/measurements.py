from __future__ import annotations

import asyncio
import csv
import io
import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from backend import storage

router = APIRouter(
    prefix="/api/projects/{project_id}/workflows/{workflow_id}",
    tags=["measurements"],
)


def _wf_items_dir(project_id: str, workflow_id: str) -> Path:
    root = storage.project_root(project_id)
    return root / "workflows" / workflow_id / "items"


def _csv_path(project_id: str, workflow_id: str, item_id: str, node_id: str) -> Path:
    items_dir = _wf_items_dir(project_id, workflow_id)
    return items_dir / item_id / node_id / "measurements.csv"


def _parse_csv(path: Path) -> dict[str, Any]:
    """Read CSV and return {columns, rows} with numeric type inference."""
    text = path.read_text()
    reader = csv.DictReader(io.StringIO(text))
    columns = reader.fieldnames or []
    rows: list[list[int | float | str | None]] = []
    for record in reader:
        row: list[int | float | str | None] = []
        for col in columns:
            val = record.get(col, "")
            if val == "":
                row.append(None)
                continue
            try:
                f = float(val)
                row.append(int(f) if f == int(f) else f)
            except (ValueError, OverflowError):
                row.append(val)
        rows.append(row)
    return {"columns": list(columns), "rows": rows}


@router.get("/items/{item_id}/{node_id}/table")
async def get_table(project_id: str, workflow_id: str, item_id: str, node_id: str):
    path = _csv_path(project_id, workflow_id, item_id, node_id)
    if not path.exists():
        raise HTTPException(404, "Measurement CSV not found")
    return await asyncio.to_thread(_parse_csv, path)


@router.get("/items/{item_id}/{node_id}/measurements.csv")
async def get_csv(project_id: str, workflow_id: str, item_id: str, node_id: str):
    path = _csv_path(project_id, workflow_id, item_id, node_id)
    if not path.exists():
        raise HTTPException(404, "Measurement CSV not found")
    content = await asyncio.to_thread(path.read_bytes)
    return Response(
        content=content,
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{item_id}_{node_id}.csv"'},
    )


@router.get("/export/{node_id}")
async def export_merged(project_id: str, workflow_id: str, node_id: str):
    items_dir = _wf_items_dir(project_id, workflow_id)
    if not items_dir.is_dir():
        raise HTTPException(404, "Workflow not found")

    def _merge() -> str | None:
        out = io.StringIO()
        writer: csv.writer | None = None
        header: list[str] | None = None

        for item_dir in sorted(items_dir.iterdir()):
            if not item_dir.is_dir():
                continue
            status_path = item_dir / "status.json"
            if status_path.exists():
                status_data = json.loads(status_path.read_text())
                cell_status = status_data.get(node_id, {}).get("status", "")
                if cell_status not in ("complete", "cached"):
                    continue

            csv_path = item_dir / node_id / "measurements.csv"
            if not csv_path.exists():
                continue

            reader = csv.reader(io.StringIO(csv_path.read_text()))
            file_header = next(reader, None)
            if file_header is None:
                continue

            if header is None:
                header = ["sample_id"] + file_header
                writer = csv.writer(out)
                writer.writerow(header)

            item_id = item_dir.name
            for row in reader:
                writer.writerow([item_id] + row)

        return out.getvalue() if header else None

    merged = await asyncio.to_thread(_merge)
    if merged is None:
        return Response(status_code=204)

    wf_meta_path = items_dir.parent / "workflow.json"
    wf_name = "workflow"
    if wf_meta_path.exists():
        wf_name = json.loads(wf_meta_path.read_text()).get("name", wf_name)
    safe_name = wf_name.replace(" ", "_").replace("/", "_")

    return Response(
        content=merged,
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}_{node_id}.csv"'},
    )
