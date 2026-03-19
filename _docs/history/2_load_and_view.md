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

## Phase 1b — Project Start Screen & Creation Wizard

Replaced the always-visible sidebar project list with a Cursor-style start screen and a creation wizard that handles file upload + auto-conversion in one step.

### Backend

- **`backend/src/backend/main.py`** — Added `POST /api/projects/{id}/upload` (multipart file upload). Saves files to `data/`, calls `load_volume()` per file, returns list of volume metadata or per-file errors.

### Frontend

- **`frontend/src/main.tsx`** — Wrapped `<App />` in `<BrowserRouter>` (react-router v7).
- **`frontend/src/App.tsx`** — Replaced monolithic layout with two routes: `/` → `StartScreen`, `/projects/:id` → `Workspace`.
- **`frontend/src/components/workspace.tsx`** (new) — Extracted 3-panel layout. Reads `:id` from URL param, fetches project on mount. Home button navigates back to `/`.
- **`frontend/src/components/start-screen.tsx`** (new) — Full-page landing with CozyBio branding, "New Project" / "Open Recent" buttons, recent projects list (sorted by date). Wizard renders inline on the same page.
- **`frontend/src/components/create-wizard.tsx`** (new) — Two-step wizard: Step 1 names the project, Step 2 provides file picker with per-file status tracking (pending → uploading → converting → ready/error). "Skip" to create empty project, "Open Project" when files are ready.
- **`frontend/src/components/project-panel.tsx`** — Simplified to single-project view: data files, loaded volumes, and "Add Data" button (upload + auto-convert). Removed project list, project switching, and creation dialog.
- **`frontend/src/stores/project.ts`** — Removed `projects` list from store (now local state in StartScreen).
- **`frontend/src/lib/api.ts`** — Added `uploadFiles()` using `FormData` multipart upload.

### Current state

- `/` shows start screen with recent projects. "New Project" opens inline wizard.
- Wizard lets user name project, upload .tif files, and auto-converts them. Navigates to workspace on completion.
- `/projects/:id` loads the workspace with project from URL. Home button returns to start screen.
- "Add Data" button in workspace sidebar uploads + converts additional files.
- Browser back/forward, refresh, and bookmarkable project URLs all work.

## Phase 2a — Node System & DataLoader UX

Replaced the upload-and-convert workflow with a node-based processing graph. Projects now start as name-only, and users build pipelines by adding/configuring nodes on a canvas.

### Node system (backend)

- **`nodes/base.py`** — `CozyNode` ABC defining the node contract (`INPUT_TYPES`, `RETURN_TYPES`, `FUNCTION`, `CATEGORY`). `get_schema()` serializes the definition for the frontend.
- **`nodes/registry.py`** — Singleton `NodeRegistry` for discovering and validating `CozyNode` definitions at startup.
- **`nodes/loaders/load_image.py`** — `DataLoader` node. Loads microscopy data from files/directories/globs via BioIO, writes OME-Zarr. Supports modes: auto, single, time_series, batch. Rich `INPUT_TYPES` with `label`, `description`, `placeholder`, `option_labels`, `visible_when` for conditional field visibility. `data_handling` param lets users reference data in place or copy into the project folder. `limit_range`/`range_start`/`range_end` replace the old cryptic `time_range` string.
- **`backend/src/backend/volume.py`** — Generalized `write_ome_zarr()` accepting any axis combination (2D through TCZYX) with incremental write support via `ZarrHandle`.
- **`backend/src/backend/storage.py`** — Node instance CRUD (`list_nodes`, `read_node`, `write_node`, `delete_node`). Project registry (`~/.cozybio/projects.json`) mapping IDs to absolute paths, enabling custom project locations. `ensure_project` accepts optional `location` parameter.
- **`backend/src/backend/runner.py`** — Graph execution: topological sort, sequential node execution, input resolution from upstream outputs, `status.json` persistence, WebSocket events.
- **`backend/src/backend/main.py`** — New endpoints: node types (`GET /api/node-types`), node CRUD (`/api/projects/{id}/nodes`), graph execution (`POST /api/projects/{id}/run`), path inspection (`POST /api/projects/{id}/inspect`), native OS file picker (`POST /api/browse` via tkinter subprocess), open project folder (`POST /api/projects/{id}/open-folder`). Removed old upload/load endpoints.

### Frontend

- **`frontend/src/stores/graph.ts`** — Zustand store for node graph state (React Flow nodes/edges, schemas, instances, statuses, CRUD actions).
- **`frontend/src/components/workspace.tsx`** — Canvas-centric layout: switchable Canvas/Explorer tabs in center, always-visible Chat panel on right. "Open project folder" button in header.
- **`frontend/src/components/graph-view.tsx`** — `@xyflow/react` canvas with custom node component (status, type, ID) and "Add Node" popover.
- **`frontend/src/components/node-config-panel.tsx`** — Dynamic config form reading schema metadata: labels, descriptions, option_labels for ENUMs, `visible_when` conditional visibility, BOOL toggle via Switch, auto-inspect on source selection (Browse or blur), inline inspect summary with mode suggestions.
- **`frontend/src/components/create-wizard.tsx`** — Simplified to name + optional location (Browse button, path preview).
- **`frontend/src/lib/api.ts`** — Added `fetchNodeTypes`, `fetchNodes`, `createNode`, `updateNode`, `deleteNode`, `runGraph`, `inspectPath`, `browseForPath`, `openProjectFolder`.

### Code review fixes

Post-implementation review identified and fixed several issues:

- **DRY load methods** — Extracted `_extract_channel_and_axes()` helper in `load_image.py`, removing duplicated channel selection + ndim-to-axes logic from `_load_single`, `_load_time_series`, `_load_batch`.
- **Glob copy fix** — `_copy_to_project` now handles glob patterns by resolving via `_collect_files` before copying.
- **Parameterized Browse** — `handleBrowse` in `node-config-panel.tsx` accepts a field `key` parameter instead of hardcoding `"source"`. Auto-inspect scoped to source field only.
- **Error feedback** — Added `toast.error()` in `create-wizard.tsx` catch block for project creation failures.
- **Registry cache** — `storage.py` caches `projects.json` in memory (`_registry_cache`), invalidated on write. Avoids repeated disk reads on every API call.
- **Platform robustness** — `open_project_folder` supports Windows (`os.startfile`). `_inspect_directory` wrapped in `asyncio.to_thread`. Browse script has `try/except` with stderr reporting.
- **Slug sanitization** — `_slugify()` in `main.py` strips non-alphanumeric characters, collapses hyphens. Frontend preview matches backend logic.
- **Architecture docs synced** — `_docs/architecture/nodes.md` updated with current `DataLoader` INPUT_TYPES and `load()` signature.

### UI design overhaul

Replaced the placeholder black-and-white styling with a professional light-mode design for biology researchers.

- **Blue-accented theme** — `frontend/src/index.css` rewritten with a cohesive blue palette: `--primary: oklch(0.5 0.16 250)` (deep blue) for actions, cool-gray backgrounds/foregrounds (`oklch(0.985 0.005 250)` background, `oklch(0.18 0.02 250)` foreground). Removed dark mode CSS (`.dark` block, `@custom-variant dark`). Removed unused `next-themes` dependency.
- **Resizable/collapsible chat panel** — `workspace.tsx` now uses `react-resizable-panels` v4 API directly (`Group`, `Panel`, `Separator`, `useDefaultLayout`, `usePanelRef`). Chat panel is drag-resizable (15%–45%), collapsible to 0% via handle drag, with a header toggle button (`PanelRight` icon). Layout persists via `useDefaultLayout` hook + localStorage. Open/closed state persists separately.
- **Node config panel scroll** — Changed `max-h-[50%]` to `max-h-[50vh]` with `overflow-hidden` so the `ScrollArea` scrolls correctly within viewport bounds.
- **Subtle accents** — `bg-primary/5` tint on the React Flow canvas, `bg-muted/50` on the node config panel header bar.

### Explorer UX fixes

- **Renamed LoadImage → DataLoader** — class, registry mapping, tests, architecture docs, and history all updated. Frontend reads types dynamically so no frontend changes needed.
- **Tab state to store** — moved workspace tab (`canvas`/`explorer`) from local state to `useExplorerStore` so graph-view can switch tabs programmatically.
- **Eye icon on nodes** — completed viewable nodes (IMAGE/LABELS output) show a small `Eye` icon that loads output and switches to Explorer.
- **Gated auto-load** — Explorer only loads output when the tab is active, not in the background.

## Phase 2b — Explorer View: Data Visualization

Wired neuroglancer into the Explorer tab to display OME-Zarr output from any completed node with IMAGE or LABELS output.

### Backend

- **`GET /api/projects/{id}/outputs/{node_id}`** — reads `.zattrs` and `.zarray` from a node's `data.zarr` output, returns axes, shape, dtype, and pixel_sizes. Handles batch output (422) and missing output (404). File I/O wrapped in `asyncio.to_thread`.
- **`volume.py`** — added `"time": "second"` to `_AXIS_UNIT` so time-series OME-Zarr axes include the unit. Without this, neuroglancer computed NaN for field of view.

### Frontend

- **Viewer module** (`frontend/src/lib/viewer/`) — extensible abstraction layer. `ViewerHandle` interface with `setSource`, `setRenderingParams`, `setLayout`, `getAvailableLayouts`, `dispose`. Factory `createViewer(target, axes)` selects NeuroglancerViewer (Z present) or FlatViewer (no Z). Shared `initViewer()` for DRY neuroglancer setup. Debounced `restoreState` for slider interactions.
- **Explorer store** (`frontend/src/stores/explorer.ts`) — manages `viewingNodeId`, `outputInfo`, contrast/opacity/layout, loading/error state, `activeTab`. Duplicate `loadNodeOutput` calls prevented by loading guard. `isNodeViewable` checks schema outputs for IMAGE/LABELS.
- **Explorer view** (`frontend/src/components/explorer-view.tsx`) — neuroglancer embedded via nested container div (outer div has absolute sizing, inner div receives neuroglancer which sets `position: relative`). `viewerInitialized` ref guard prevents React Strict Mode double-initialization. Always-mounted canvas with overlay controls and info bar.

### Key bugs resolved

- **Neuroglancer NaN field of view** — time axis in OME-Zarr had no unit (`"type": "time"` without `"unit": "second"`), causing neuroglancer to produce NaN when mixing unitless time with meter-based spatial dimensions. Fixed in `volume.py`.
- **Neuroglancer `position: relative` override** — `DisplayContext` sets `container.style.position = "relative"` on the target element, which broke our `absolute inset-0` container sizing. Fixed by passing a nested inner div to neuroglancer.
- **React Strict Mode WebGL destruction** — effect cleanup disposed the neuroglancer viewer (destroying WebGL context), then the re-invoked effect got a dead canvas. Fixed with `viewerInitialized` guard and no cleanup return.
- **`restoreState` spam** — multiple rapid calls cancelled chunk fetches before they could complete. Fixed by reducing dependencies and deduplicating calls.

### Current state

- Create project → add DataLoader node → configure source → Run → switch to Explorer → neuroglancer renders 4D (TZYX) cross-sections in 4-panel layout.
- Eye icon on completed nodes jumps directly to Explorer.
- Info bar shows axes, shape, dtype, and voxel sizes.
- Works for 3D (ZYX) single volumes and 4D (TZYX) time series. Batch output shows an informative message.

## Phase 2c — Node UX Overhaul

Rethought how nodes are managed to create a professional, intuitive experience for non-technical biologists. Based on a comparative review of ComfyUI and n8n node management patterns.

### Execution caching + status persistence (backend)

- **`backend/src/backend/runner.py`** — Added execution caching. `_cache_key()` hashes `(type, params, upstream_cache_keys, cache_extra)` — ComfyUI's input-signature approach. Runner skip-if-cached logic: if key matches, `output_meta` exists, and output directory exists on disk, skip execution and reload `output_meta` into the `outputs` dict for downstream nodes. On execution, writes `status`, `cache_key`, `output_meta`, `error` back into the node JSON. Removed `status.json` — each node JSON is now the single source of truth. `_make_progress()` creates a progress callback injected into node functions, sending `node_progress` events. All events include `project_id` for frontend filtering.
- **`nodes/base.py`** — Added `cache_extra(cls, *, project_root, **params) -> str | None` classmethod for external data fingerprinting (e.g. source files changed on disk). Default returns `None`.
- **`nodes/loaders/load_image.py`** — Overrides `cache_extra` to fingerprint source files via stat calls (mtime + size). Calls `progress()` in `_load_time_series` and `_load_batch` for per-file progress. Added `"advanced": True` metadata to `data_handling`, `channel`, `limit_range`, `range_start`, `range_end` for UI grouping.
- **`backend/src/backend/storage.py`** — Added `_normalize_node()` for backward compatibility: old node JSONs lacking new fields (`name`, `position`, `status`, `cache_key`, `output_meta`, `error`) gain defaults on read. Applied in `list_nodes` and `read_node`.

### Node instance schema extension

Extended the node instance JSON from `{id, type, params, inputs}` to include:
- `name` — optional user-defined label (null = display type only)
- `position` — canvas coordinates persisted on drag-end
- `status` — `"idle" | "complete" | "error"`, written by runner
- `cache_key` — hash for cache invalidation
- `output_meta` — serializable return value so cached nodes provide outputs to downstream without re-executing
- `error` — error message when `status === "error"`

### Diagnostics system (backend + frontend)

- **`backend/src/backend/main.py`** — `GET /nodes` now returns `{nodes, diagnostics}`. `_diagnose_nodes()` generates structured diagnostics with codes: `unknown_node_type`, `missing_required_param`, `missing_upstream`, `execution_error`. Messages use plain language for biologists. `_validate_graph()` gates execution — blocking errors return `{started: false, errors: [...]}` via HTTP before the background task starts. Concurrent run guard (`_running_projects` set, HTTP 409).
- **`frontend/src/stores/diagnostics.ts`** (new, ~20 lines) — Zustand store holding a flat array of diagnostics. Components use inline selectors for filtering.

### WebSocket execution streaming

- **`backend/src/backend/main.py`** — Replaced echo-only WebSocket with broadcast mechanism (`_ws_clients` set, `_broadcast()`). Background execution uses `stdlib queue.Queue` (thread-safe) to bridge the worker thread and the async event loop. Events: `node_executing`, `node_progress`, `node_cached`, `node_executed`, `execution_error`, `execution_complete`.
- **`frontend/src/hooks/use-backend.ts`** — `ws.onmessage` dispatches to `handleWsEvent`. `ws.onclose` resets `running: false` for error recovery.
- **`frontend/src/stores/graph.ts`** — `handleWsEvent` processes all event types, updates `nodeStatuses` and `nodeProgress`. Filters events by `project_id` via `useProjectStore`. Triggers explorer auto-refresh when a viewed node completes. Fire-and-forget `runGraph` with validation error handling. Toast on execution complete.

### Canvas UX fixes (frontend)

- **`frontend/src/components/graph-view.tsx`** — Schema-driven handles: `<Handle type="target">` only rendered if node has connectable inputs (IMAGE/LABELS/TABLE), `<Handle type="source">` only if node has outputs. DataLoader shows no left handle. Two-line node display: custom name (bold) + type (muted), or just type if no name. Raw node IDs hidden from UI. Diagnostic-driven border styles (dashed red for unknown type, red for errors, amber for warnings). Progress display below status during execution. `onNodeDragStop` persists positions. `onConnect` updates backend inputs on edge creation. `onEdgesDelete` cleans up backend inputs. Visual distinction between "cached" (muted green) and "complete" (green).
- **`frontend/src/components/node-config-panel.tsx`** — Editable "Name" field at top. Diagnostics banner below header with severity-colored messages. Unknown node types replace the form with an explanatory message. Basic/Advanced field sections (Advanced collapsed by default, driven by `"advanced": true` schema metadata). Raw IDs hidden from header.
- **`frontend/src/components/workspace.tsx`** — `DiagnosticsBadge` in header: AlertTriangle icon with count, popover listing each diagnostic with click-to-select-node actions. Run button reflects validation state: shows warning icon + tooltip "Fix N issues before running" when blocking errors exist.
- **`frontend/src/lib/api.ts`** — Extended `NodeInstance` interface with `name`, `position`, `status`, `cache_key`, `output_meta`, `error`. New `Diagnostic` interface. Updated `fetchNodes` and `runGraph` return types.
- **`frontend/src/stores/graph.ts`** — `NodeStatus` type includes `"cached"`. `instanceToFlowNode` reads position and name. `buildEdges` generates edges from `inputs` references. Added `updateNodeName`, `updateNodePosition`, `updateNodeInputs` actions. `removeNode` also filters edges. Dirty propagation: `updateNodeParams` resets status to "idle".

### Code review fixes

Post-implementation review identified and fixed:
- **Name-clearing bug** — `updateNodeName` now sends raw name string (not `name || null`), allowing users to clear custom names by emptying the field.
- **WebSocket project_id filtering** — `handleWsEvent` checks `event.project_id` against `useProjectStore` to prevent cross-project state corruption.
- **Execution-complete toast** — Restored `toast.success("Execution complete")` that was lost in the fire-and-forget refactor.
- **Dead variable** — Removed unused `targetAndKey` destructuring in `onEdgesDelete`.
- **Misplaced import** — Moved `import functools` from inside `_run_and_broadcast` to top-level imports in `main.py`.
- **Dark mode prefixes** — Removed unused `dark:text-*` classes from diagnostics banners (light-only app).
- **Diagnostic field mapping** — Cleaned `node_id` → `nodeId` mapping to strip the backend field, preventing duplicate keys.
- **Redundant variable** — Replaced `t = len(files)` with already-computed `total` in `_load_time_series`.

### Current state

- Reopening a project shows completed nodes as green immediately — no re-execution needed.
- Running a project skips cached nodes (cache key based on type + params + upstream keys + file fingerprints). Changed files trigger re-execution.
- Real-time per-node progress displayed on canvas during execution (e.g. "Loading frame 5/35").
- Unknown node types show dashed-border warning on canvas and explanatory message in config panel. No fuzzy matching — resolution is explicit.
- Diagnostics badge in header with popover listing all issues. Clickable items select the problematic node.
- Run button visually gated by blocking errors with "Fix N issues" tooltip.
- Node positions persist across sessions. Custom names optionally override type label.
- Edges render from persisted `inputs` references. Edge creation/deletion syncs to backend.
- Basic/Advanced config sections reduce visual noise for non-technical users.

## Phase 2d — SliceVolume Node

First downstream processing node. Extracts a 2D plane from a 3D volume (or 2D+T from 3D+T), enabling node-to-node data flow on the canvas.

### Backend

- **`nodes/processing/slice_volume.py`** (new) — `SliceVolume` node. Takes an `IMAGE` input (via edge connection), slices along a user-chosen axis (`t`, `z`, `y`, `x`) at a given index. Zarr-native: reads upstream zarr, extracts the slice with numpy indexing, writes a new OME-Zarr with reduced axes. Batch-aware: iterates over batch items internally with progress reporting. Propagates physical scales (drops the sliced axis's scale value). User-friendly errors for invalid axis or out-of-bounds index.
- **`nodes/processing/__init__.py`** (new) — Exports `NODE_CLASS_MAPPINGS` with `SliceVolume`.
- **`nodes/__init__.py`** — Registers processing nodes alongside loaders.
- **`nodes/loaders/load_image.py`** — Added `"scales"` to output_meta in all three load methods (`_load_single`, `_load_time_series`, `_load_batch`) so downstream nodes can propagate correct physical coordinates.

### Frontend

- **`frontend/src/components/node-config-panel.tsx`** — Config panel now skips connectable types (`IMAGE`, `LABELS`, `TABLE`) from rendering as form fields. These inputs are wired exclusively via canvas edges.

### Design decisions

- **Receiver slices, not sender** (ComfyUI pattern). DataLoader outputs full data unchanged. SliceVolume is a separate downstream node that decides what to extract.
- **No runner changes needed.** Batch handling is node-internal (Option A), avoiding premature engine complexity.
- **No frontend changes needed for node discovery.** The schema-driven system auto-discovers `SliceVolume` via `/api/node-types`, and `IMAGE` is already in `CONNECTABLE_TYPES`.

### Current state

- DataLoader → SliceVolume pipeline works end-to-end: load 3D+T data, slice at z=17, view 2D+T result in Explorer.
- SliceVolume appears in the "Add Node" menu, shows input handle (left) for edge connection, and output handle (right) for further downstream nodes.
- Config panel shows only `axis` and `index` fields — the `volume` input is edge-only, not a confusing text field.

## Phase 2e — Explorer UX: Biologist-Friendly Viewer Controls

Overhauled the Explorer View to hide neuroglancer's complex UI and expose intuitive controls for non-technical biologists. Focused on correct 4D data handling and volume rendering.

### Viewer abstraction (`frontend/src/lib/viewer/`)

- **`types.ts`** — `ViewerHandle` interface: `setSource`, `setDimensionPosition`, `getPosition`, `setPlayback`, `isPlaying`, `setContrast`, `getContrast`, `setOpacity`, `setPanels`, `setVolumeMode`, `showScreenshotDialog`, `captureCanvas`, `getState`, `onPositionChange`, `dispose`. `ViewerSnapshot` captures full state for future agent integration. `VolumeMode` type: `"off" | "on" | "max" | "min"`.
- **`neuroglancer.ts`** — Full `ViewerHandle` implementation. `makeMinimalViewer` with all UI chrome disabled. `panelsToLayout` maps panel combinations to NG layout strings (`"xy"`, `"xy-3d"`, `"4panel"`, etc.) with `"4panel"` fallback for unsupported combos. Position change notifications throttled via `requestAnimationFrame`.

### 4D display dimension fix

For 4D data `[t,z,y,x]`, neuroglancer defaults display dimensions to `[t,z,y]` (first 3), treating time as a spatial axis. Fixed with a deferred correction pattern:

- `setSource` stores desired spatial axes in `pendingSpatialAxes`
- `coordinateSpace.changed` listener fires when data loads and coordinate space is populated
- Calls `viewer.displayDimensions.restoreState(["z","y","x"])` to correct the mapping
- Calls `viewer.projectionScale.reset()` to recalculate perspective zoom for spatial scale (initial zoom computed for time-scale was 2^32 vs correct ~1024)
- Toggles `volumeRenderingMode` OFF→MAX to force volume render layer to recompute sources with corrected display dimensions

### Volume rendering

- MIP (maximum intensity projection) enabled by default for 3D+ data
- Box icon toggle in toolbar switches between `"max"` and `"off"` modes
- Volume mode persisted in explorer store and synced to viewer

### Explorer controls (`frontend/src/components/explorer-view.tsx`)

- **Panel toggle bar** — XY/XZ/YZ/3D buttons, each toggleable. Only Z-dependent panels shown when data has Z axis.
- **Contrast popover** — Dual-handle slider with dtype-aware range (uint8: 0–255, float32: 0–1).
- **Dimension sliders** — Z and T sliders with current/max readout. T slider includes play/pause button for time-series playback. NG position updates debounced (120ms) to avoid flooding chunk requests during scrubbing.
- **Screenshot button** — Triggers neuroglancer's built-in screenshot dialog.
- **Info bar** — Axes × shape, dtype, voxel sizes.

### CSS overrides (`frontend/src/index.css`)

`makeMinimalViewer` doesn't hide all native UI. Added CSS to hide remaining elements:
```css
.neuroglancer-data-panel-layout-controls,
.neuroglancer-display-dimensions-widget {
  display: none !important;
}
```

### Current state

- 3D data: XY + 3D perspective with volume rendering (MIP point cloud). Z slider navigates slices.
- 4D data: Same view with additional T slider and play/pause. Display dimensions correctly set to [z,y,x], time navigable via slider.
- Panel toggles, contrast, volume rendering toggle, and screenshot all functional.
- All controls exposed via `ViewerHandle` interface for future agent integration.

## Known limitations / next steps

### shadcn resizable wrapper outdated
The shadcn `resizable.tsx` component was generated for `react-resizable-panels` v2 API but v4 is installed. The workspace bypasses the wrapper and imports directly from `react-resizable-panels`. The shadcn wrapper should either be updated to match v4 or removed.

---

## Future phases plan

### Phase 2 — Process your data (Segmentation)
- `CellposeSegment3D` node definition (runs Cellpose, outputs label mask as OME-Zarr)
- Segmentation overlay in neuroglancer (label layer with segment coloring)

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
