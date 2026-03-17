# 2. Load & View — See Your Data in 3D

## What was done

First functional milestone: load a .tif confocal z-stack, convert to OME-Zarr, and view it in 3D via neuroglancer embedded in the Explorer View.

### Backend

- **`backend/src/backend/storage.py`** — Storage layer. `PROJECTS_ROOT = ~/.cozybio/projects/`. Path resolution with traversal guard, atomic JSON writes (write-to-tmp + rename), project creation (`ensure_project` creates dir + `cozybio.json` + `data/` + `nodes/` + `outputs/`), listing, and detail with file enumeration.
- **`backend/src/backend/volume.py`** — Volume import pipeline. `convert_to_zarr()` reads .tif via BioIO (extracts physical pixel sizes, dtype), writes Zarr v2 on disk with OME-NGFF 0.4 `multiscales` metadata (axes, coordinate transforms). Chunking adapts to volume size (max 32×128×128). `load_volume()` orchestrates the conversion within a project's directory structure.
- **`backend/src/backend/main.py`** — Added project CRUD (`POST /api/projects`, `GET /api/projects`, `GET /api/projects/{id}`), volume load trigger (`POST /api/projects/{id}/load`), and Zarr chunk serving (`GET /api/zarr/{project_id}/{path:path}` — serves `.zgroup`/`.zattrs`/`.zarray` as JSON, chunk files as octet-stream).
- **`backend/pyproject.toml`** — Added `bioio-tifffile` dependency, dev deps (`pytest`, `pytest-asyncio`, `httpx`), and `[tool.pytest.ini_options]` config.
- **`backend/tests/conftest.py`** — Shared fixture redirecting `PROJECTS_ROOT` to `tmp_path` for test isolation.
- **`backend/tests/test_storage.py`** — 13 tests: path resolution (happy path + traversal attacks), JSON I/O roundtrip, atomic write cleanup, project creation structure, listing, detail with files.
- **`backend/tests/test_volume.py`** — 6 tests: Zarr output structure, OME-NGFF metadata correctness, data roundtrip fidelity (deterministic array), 16-bit dtype preservation, end-to-end `load_volume`, missing file error.

### Frontend

- **`frontend/vite.config.ts`** — Fixed neuroglancer + Vite integration: added `optimizeDeps.entries` pointing to neuroglancer's three bundle entry points (fixes the codemirror CJS import error), `resolve.conditions` to include only the Zarr datasource, `chunkSizeWarningLimit` for large neuroglancer chunks.
- **`frontend/src/lib/renderer.ts`** — Thin neuroglancer abstraction (the only file that touches neuroglancer APIs). `createRenderer(target)` returns a `RendererHandle` with `setVolumeSource(zarrUrl)`, `getViewer()`, `dispose()`. Hides neuroglancer's native UI chrome, sets default input bindings (mouse rotation/zoom), uses 4-panel layout with volume rendering enabled.
- **`frontend/src/stores/project.ts`** — Zustand store for project state: `projects`, `currentProject`, `activeVolume`, `loading`.
- **`frontend/src/lib/api.ts`** — Added `fetchProjects()`, `fetchProject(id)`, `createProject(name)`, `loadVolume(projectId, path)`.
- **`frontend/src/components/explorer-view.tsx`** — Embeds neuroglancer viewer via ref callback. When `activeVolume` changes, constructs the Zarr URL and calls `setVolumeSource()`. Shows placeholder when no volume is loaded.
- **`frontend/src/components/project-panel.tsx`** — Full project browser: project list with selection, "New Project" dialog (shadcn Dialog + Input + Label), project detail showing data files with load buttons (Tooltip, ScrollArea), loaded volumes indicator. Uses toast notifications (sonner) for success/error feedback.
- **`frontend/src/App.tsx`** — Wrapped with `TooltipProvider` and `Toaster`.
- **`frontend/src/components/ui/sonner.tsx`** — Fixed shadcn-generated component to remove `next-themes` dependency (not applicable to Vite apps).
- **shadcn components installed**: `dialog`, `input`, `label`, `scroll-area`, `tooltip`, `sonner` (in addition to existing `button`).

### Test data

Used **Fluo-N3DH-CE** from the Cell Tracking Challenge — C. elegans embryo nuclei, 3D confocal z-stacks (~35 × 512 × 708, uint8). Downloaded to `/tmp/Fluo-N3DH-CE/`, one timepoint (`01/t000.tif`) copied into a test project created via the UI.

## Current state

- `make dev` starts both servers. Creating a project via the UI, copying a .tif into its `data/` folder, and clicking "Load" converts it to OME-Zarr and renders it in the neuroglancer 4-panel view (3 cross-section planes + 3D perspective with volume rendering).
- 19 backend tests pass (13 storage + 6 volume).
- Neuroglancer shows cross-sections (XY, XZ, YZ) and a 3D volume rendering. Mouse controls work (rotate, zoom, pan).
- Projects persist at `~/.cozybio/projects/`. Converted Zarr data persists in `outputs/`.

## Known limitations / next steps to finish Phase 1

### Time dimension handling
The Fluo-N3DH-CE dataset is a time series (t000.tif, t001.tif, ...). Currently we load a single timepoint as a static 3D volume. To properly support this data:
- Project creation should include a **data type selector** (single volume vs. time series vs. batch of independent samples).
- For time series: load all timepoints into a single 4D (TZYX) OME-Zarr with a time axis, and use neuroglancer's time dimension slider for video-style playback.
- For batch of independent samples (e.g. 100 organoids): each file is a separate volume. The Explorer should provide instance browsing (prev/next), not a timeline.
- The `convert_to_zarr` function needs to handle the T dimension from BioIO's 5D (TCZYX) output instead of always squeezing it away.

### Project creation wizard
The current flow requires manually copying .tif files into the project's `data/` folder. A proper creation wizard should:
- Let the user pick files from their filesystem (file input dialog).
- Auto-detect data type from file metadata (BioIO dimensions).
- Trigger conversion/import as part of project creation (or create a LoadVolume node for it — bridges into Phase 2's node system).

---

## Future phases plan

### Phase 2 — Process your data (Node system + Segmentation)
- Node definition API (`INPUT_TYPES`, `RETURN_TYPES`, `FUNCTION`, `CATEGORY`, `RESOURCES`)
- Node registry (discover + register built-in node classes)
- Node instance CRUD (`POST/GET/PUT/DELETE /api/projects/{id}/nodes/{node_id}`)
- Graph resolver (read all node JSON files, follow `inputs` references, topological sort, cycle detection, validation)
- Runner — sequential execution first, then task-based parallel. Cache signatures in `status.json` for incremental re-execution. WebSocket progress events (`node_executing`, `node_executed`, `execution_complete`).
- `LoadVolume` node definition (wraps `convert_to_zarr` from Phase 1)
- `CellposeSegment3D` node definition (runs Cellpose, outputs label mask as OME-Zarr)
- Segmentation overlay in neuroglancer (label layer with segment coloring)
- Frontend: step list + Run button in Explorer sidebar

### Phase 3 — Measure and export (complete MVP User Stories 1 & 2)
- `MeasureIntensity` node (scikit-image `regionprops` over label mask + second channel → CSV)
- Results table view in Explorer (data grid for measurements)
- Object picking (click cell in neuroglancer → highlight row in table)
- CSV export (download button on table view)

### Phase 4 — Talk to it (Agent integration)
- deepagents setup with `CozyBioMiddleware` (domain tools: `create_node`, `edit_node`, `delete_node`, `list_nodes`, `read_status`)
- Chat endpoint (`POST /api/agent/chat`) streaming via WebSocket
- Chat UI wiring (Chat Panel → agent, show tool calls as structured messages)
- System prompt injection (available node types + current project state)
