# 3. UI Rebuild — Phase A

Restructured the entire workspace layout, built the sample pool with import-time Zarr conversion, refactored DataLoader as a zero-copy read node, and added DaVinci Resolve-style panel toggles with a VS Code-style file explorer tree.

## Phase A: Layout + Pool + Import + DataLoader Refactor

### Backend

- **`backend/src/backend/pool.py`** (new) — Pool management module. `import_sample()` handles the full pipeline: BioIO read → squeeze singleton dims (axis-name-aware) → `write_ome_zarr` → streaming MIP thumbnail (slice-by-slice, 256px) → `meta.json`. Slugified sample IDs with auto-incrementing collision suffixes (`_2`, `_3`). `list_pool_samples()`, `delete_pool_sample()`. Pool folder management: `_folders.json` stores flat folder list + sample-to-folder assignments. CRUD: `create_pool_folder`, `rename_pool_folder`, `delete_pool_folder`, `move_sample_to_folder`.
- **`backend/src/backend/storage.py`** — `ensure_project` creates `pool/`, `nodes/`, `outputs/` (removed `data/`). `get_project` returns `pool_samples`.
- **`backend/src/backend/runner.py`** — `has_output` check modified: validates `output_meta.zarr_path` for zero-copy nodes instead of checking for physical output files.
- **`backend/src/backend/main.py`** — New endpoints: `POST /api/projects/{id}/pool/import` (multipart upload with WebSocket progress events), `GET /api/projects/{id}/pool` (returns samples + folders + assignments), `DELETE /api/projects/{id}/pool/{sample_id}`. Pool folder CRUD: `POST/PATCH/DELETE /api/projects/{id}/pool/folders`, `PATCH /api/projects/{id}/pool/{sample_id}/folder`. Zarr route fixed for PNG media type.
- **`backend/pyproject.toml`** — Added `pillow>=11.0.0`, `python-multipart>=0.0.18`.
- **`nodes/loaders/load_image.py`** — Rewritten as zero-copy DataLoader. Reads `sample_id` + `channel` params, fetches `meta.json` from pool, returns `output_meta` with reference to pool Zarr (zarr_path + channel index). No output Zarr written. `widget: "pool_sample"` hint for dynamic config UI.
- **`nodes/processing/slice_volume.py`** — Made channel-aware: adapts axes/shape/scales based on upstream `channel`, uses channel index in Zarr selection.

### Frontend

- **`frontend/src/components/workspace.tsx`** — Complete rewrite. Header is now a DaVinci-style toggle bar: `[Dna] CozyBio [Tree] [Samples] ... [Viewer] [Graph] [Config]`. All 5 panels collapsible via `usePanelRef()` + imperative `collapse()`/`expand()` API. Visibility tracked via `onResize` callbacks. Home/project-path/FolderOpen moved to master tree header. Run button + DiagnosticsBadge moved to center toolbar (PanelSeparator styled as toolbar between Viewer and Graph). Chat is a tab in the Config panel (replacing the Sheet overlay). ConnectionDot removed — connection loss surfaces as an error in DiagnosticsBadge popover.
- **`frontend/src/components/project-tree.tsx`** — VS Code-style file explorer tree. No thumbnails. Tree structure: Pool section (expandable folders + sample leaves with FileImage icons) + Workflows section (placeholder). Top action bar: Home, project name, FolderOpen (Finder), Plus (import). Right-click context menus via shadcn ContextMenu: New Folder on Pool, Rename/Delete on folders, Move to.../Delete on samples. Inline rename on folder creation. Drag-and-drop file import retained.
- **`frontend/src/components/samples-panel.tsx`** (new) — Workflow table placeholder. Empty state: "Drag samples from the tree to create a workflow." Ready for Phase B.
- **`frontend/src/stores/viewer.ts`** (new) — Source-agnostic viewer state via `ViewSpec` interface. Replaces `explorer.ts`. Manages layers, meta, contrast, panels, volume mode, playback, position.
- **`frontend/src/stores/project.ts`** — Extended with `poolSamples`, `poolFolders`, `poolAssignments`, `importProgress`. Actions: `fetchPool` (returns samples + folders + assignments), `createFolder`, `renameFolder`, `deleteFolder`, `moveSample`, `setImportStatus`.
- **`frontend/src/stores/graph.ts`** — `node_executed` handler constructs `ViewSpec` from `output_meta` and calls `useViewerStore.getState().setViewSpec()`.
- **`frontend/src/lib/api.ts`** — Added `fetchPool` (full pool data), `importPoolFile`, `deletePoolSample`, `createPoolFolder`, `renamePoolFolder`, `deletePoolFolder`, `moveSampleToFolder`. Updated `Project` and `PoolSample` interfaces.
- **`frontend/src/hooks/use-backend.ts`** — Handles `pool_import_progress`, `pool_import_complete`, `pool_import_error` WebSocket events.
- **`frontend/src/components/explorer-view.tsx`** — Replaced `useExplorerStore` with `useViewerStore`. Reads `viewSpec` for layers and meta.
- **`frontend/src/components/node-config-panel.tsx`** — `FieldRenderer` renders shadcn `Select` for `widget: "pool_sample"`. Removed `border-l` from root (now handled by workspace tab wrapper).

### Key architectural decisions

- **Zero-copy principle** — DataLoader and SliceVolume store reading rules (`output_meta`) instead of data copies. Downstream nodes read from source Zarr directly via references.
- **Import-time conversion** — Files are converted to OME-Zarr at import, not at DataLoader execution. Pool always has real thumbnails and instant viewer preview.
- **ViewSpec contract** — Source-agnostic interface between data providers and the viewer. Nodes, pool samples, and future workflow cells all produce ViewSpecs.
- **DaVinci-inspired layout** — Header is the toggle bar. Controls live in their owning panels (Run in graph toolbar, Home in tree header, Chat as a config tab). No clutter in the global header.
- **Pool folders** — Virtual folders stored in `_folders.json` (not filesystem). Flat, no nesting for Phase A. Samples not assigned to a folder appear at Pool root.

## Phase B: Workflow + Work Item Infrastructure

### Backend

- **`backend/src/backend/workflow.py`** (new) — Workflow CRUD: create, list, read, rename, delete. Per-item status and overrides via `items/{item_id}/status.json` and `overrides.json`. Auto-creates DataLoader node on workflow creation. `get_workflow_state()` returns full table data (columns from graph topology, per-cell status/thumb/overrides/output_meta). Shared `slugify` and `atomic_write_json` utilities extracted to `storage.py`.
- **`backend/src/backend/runner.py`** — Refactored for per-item execution. `run_workflow()` loops: for each node in topo order, for each work item, resolve params (defaults < recipe < overrides), check cache, execute. `_run_item` is a module-level function with explicit arguments (no closure bugs). Schema-based injection (`widget: "pool_sample"`). Expansion support: nodes returning `expand` metadata create new work items. `_parent_item_id` strips expansion suffixes for correct upstream cache lookups. Thumbnail generation with fallback: copies pool thumbnails for zero-copy nodes when MIP generation doesn't apply. `_should_skip` helper for scope filtering (cell/row/column).
- **`backend/src/backend/storage.py`** — Node instance CRUD parameterized with `graph_dir` for workflow-scoped operations. Added `slugify()` and `atomic_write_json()` shared utilities.
- **`backend/src/backend/main.py`** — Workflow endpoints: CRUD, sample add/remove, workflow-scoped node CRUD, `POST run` with scope (cell/item/column/all), per-item overrides GET/PUT/DELETE. All use `storage.slugify`.

### Frontend

- **`frontend/src/stores/workflow.ts`** (new) — Zustand store for workflow state. `setActiveWorkflow` is the single canonical activation path: fetches workflow state, persists to `localStorage`, and loads graph nodes via `useGraphStore.fetchNodes`. `fetchWorkflowList` auto-restores the last active workflow per project from localStorage. `createWorkflow` also loads graph nodes. WebSocket handler updates cell status in real-time; `execution_complete` triggers toast + state refresh. `getNodeAggregateStatus` provides canvas node coloring. `selectCell` constructs viewer URLs for both pool-referenced and workflow output paths.
- **`frontend/src/components/samples-panel.tsx`** — Workflow table UI. Sample rows × node columns. Status icons, MIP thumbnails (40px in 56px-tall rows), override indicators, error messages. Context menus (shadcn ContextMenu) for re-run cell/row/column. Drag-and-drop from project tree to add samples. Grouped sub-rows for expanded items.
- **`frontend/src/components/project-tree.tsx`** — Workflows section in tree: click to activate, context menus for rename/delete. `handleActivateWorkflow` delegates to `wfSetActive` (graph loading handled in store). Draggable sample rows.
- **`frontend/src/stores/graph.ts`** — Workflow-aware: `rerunNode` accepts optional `workflowId`, routes to workflow-scoped API when present.
- **`frontend/src/components/graph-view.tsx`** — Canvas nodes derive status from `getNodeAggregateStatus` when a workflow is active.
- **`frontend/src/components/node-config-panel.tsx`** — Per-item override section: fetches existing overrides on cell selection, toggle per-parameter, save/clear. Consolidated override state into single object with `useRef`-based change detection to avoid cascading renders.
- **`frontend/src/lib/api.ts`** — Workflow API functions, `CellState.status` typed as union.

### Key architectural decisions

- **Immutable recipe vs mutable execution state** — Node definitions in `graph/` are the recipe; status, cache, output_meta live in `items/{item_id}/status.json`. Overrides in `items/{item_id}/overrides.json`. Three-level param merge: defaults < recipe < overrides.
- **Single activation path** — `setActiveWorkflow` in the workflow store is the canonical method for loading a workflow (samples panel + graph canvas + localStorage persistence). All activation paths (click, create, localStorage restore) go through it.
- **Per-item execution** — Runner loops per-node × per-item with independent caching. Scope filters enable granular re-runs (single cell, single sample, single column).
- **Expansion from day 1** — Work items identified by `{sample_id}` or `{sample_id}_{sub_index}`. `_parent_item_id` resolves lineage for upstream lookups.

### Current state

- 4-panel layout with full workflow support. Create workflows from pool samples, run per-item, view results in table and viewer.
- Workflow table with thumbnails, status icons, override indicators, context menus for granular re-runs.
- Per-item parameter overrides with live fetch and save.
- Workflow persistence: last active workflow auto-restores on page reload via localStorage.
- Canvas nodes reflect workflow execution status. Rerun from canvas context menu works with workflow-scoped API.
- DataLoader thumbnails copied from pool for zero-copy nodes.

## Phase C: Segment3D + Auto-Compose View Specs

### Backend

- **`nodes/segmentation/segment3d.py`** (new) — Cellpose-backed 3D segmentation node. Model enum (`cyto3`, `cyto2`, `cyto`, `nuclei`), downscale factor (1–8, via `scipy.ndimage.zoom`), diameter, flow/cellprob thresholds, `do_3D`, GPU auto-detect. Writes int32 OME-Zarr labels. Returns `output_meta` with `num_labels`, `shape`, `axes`, `dtype`. Heartbeat daemon thread sends elapsed-time progress every 5s during inference.
- **`backend/pyproject.toml`** — Cellpose pinned to `>=3,<4`. v4 only has the large SAM model; v3 provides fast UNet models where downscaling is effective.
- **`backend/src/backend/runner.py`** — Accepts `cancel: threading.Event`, checks between items, emits `workflow_cancelled`. Labels thumbnail generation finds upstream volume for overlay compositing.
- **`backend/src/backend/main.py`** — `POST /cancel` endpoint. `_running_workflows` changed from set to dict (key → cancel Event).

### Frontend

- **`frontend/src/lib/viewer/neuroglancer.ts`** — Dual-layer trick for labels: segmentation layer (slice overlays + picking) + synthetic image layer with additive volume rendering and GLSL shader (discard label=0, render segments as semi-transparent blobs). `getImageLayer()` skips synthetic layer. `swapLayerSources` updates both layers by name for camera-preserving navigation.
- **`frontend/src/lib/view-spec.ts`** (new) — `resolveViewSpec` reads `DEFAULT_VIEW` from node schemas, resolves graph-relative references to Zarr URLs from workflow cell output_meta. Pure function, no store dependencies.
- **`frontend/src/components/cell-info-panel.tsx`** (new) — Info tab content. Shows cell status, segment count, output shape with axis labels, data type, total voxels. Node-type-agnostic.
- **`frontend/src/components/workspace.tsx`** — Three-tab right panel (Config / Info / Chat). Info auto-activates on cell selection. Run button swaps to red Stop button while running.
- **`frontend/src/stores/graph.ts`** — Handles `workflow_cancelled` event (resets running state).
- **`frontend/src/lib/api.ts`** — `cancelWorkflow()` API call.
- **`frontend/src/hooks/use-backend.ts`** — Routes `workflow_cancelled` to graph store.

### Key architectural decisions

- **Cellpose v3 over v4** — v4's SAM-based `cpsam` is a single 1.2 GB model with fixed internal resolution, making input downscaling ineffective. v3's UNet models (`cyto3` etc.) are smaller and proportionally faster with downscaled input.
- **Dual-layer trick for 3D labels** — Neuroglancer doesn't volume-render segmentation layers. A second image layer with a custom shader provides 3D visibility while the segmentation layer handles slice overlays and picking.
- **Cooperative cancellation** — `threading.Event` checked between items (not mid-inference). Clean, no process killing. Frontend toggles Run/Stop based on `running` state.
- **Frontend-driven view spec resolution** — No per-click backend call. Node schemas provide layer templates; workflow state provides Zarr paths; frontend resolves locally.

### Current state

- End-to-end segmentation: add Segment3D, connect to DataLoader, run, see 3D colored labels overlaid on volume.
- Fast sample navigation with camera preservation via layer-source swapping.
- Stop button for long-running workflows.
- Elapsed-time heartbeat during inference.
- Info tab shows segment count and output metadata per cell.
- Labels thumbnails composited over upstream volume MIP in workflow table.

## Phase D: MeasureObjects3D + Measurement Panel + Export

### Backend

- **`nodes/measurement/measure_objects.py`** (new) — `MeasureObjects3D` node for per-object 3D measurements from labels, with optional intensity-driven stats and configurable metric toggles. Writes per-item `measurements.csv` and exposes object count in `output_meta`.
- **`nodes/measurement/__init__.py`** + **`nodes/__init__.py`** — Node registration for `MeasureObjects3D`.
- **`backend/src/backend/routers/measurements.py`** + router registration in **`backend/src/backend/main.py`** — Modular measurement endpoints for cell table JSON, per-cell CSV, and merged workflow export CSV.
- **`backend/src/backend/runner.py`** — TABLE-aware output handling and cache recognition via `csv_path` existence check.
- **`backend/src/backend/storage.py`** — `project_root` made public and call sites updated for cleaner API boundaries.

### Frontend

- **`frontend/src/components/cell-info-panel.tsx`** — Measurement table view for TABLE cells (sortable columns, row selection -> segment highlight, improved horizontal scroll UX).
- **`frontend/src/components/samples-panel.tsx`** — Export actions (per-cell CSV + workflow-level export), object count display, and stable sorting behavior.
- **`frontend/src/components/graph-view.tsx`** + **`frontend/src/stores/graph.ts`** — Robust multi-input wiring (typed handle targeting, race-condition fixes, better input-handle labeling/layout).
- **`frontend/src/lib/api.ts`** — Measurement API client methods and table data types.
- **`frontend/src/lib/view-spec.ts`** + **`frontend/src/lib/viewer/neuroglancer.ts`** + **`frontend/src/stores/workflow.ts`/`viewer.ts`** — Viewer-state preservation and segment-selection integration for measurement row interactions.
- **`frontend/src/index.css`** — Always-visible thin scrollbar utility used by the measurement table.

### Key outcomes

- End-to-end pipeline shipped: **DataLoader -> Segment3D -> MeasureObjects3D**.
- Users can inspect per-object metrics in-app and export per-item or all-item measurement CSVs.
- Segment highlighting from measurement rows works in the 3D viewer.
- Column ordering and viewer navigation regressions discovered during rollout were fixed.
- Original review/flag validation flow from the draft plan was intentionally deferred for this demo scope.
