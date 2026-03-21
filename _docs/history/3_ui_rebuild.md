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

### Current state

- 4-panel layout (Tree | Samples | Viewer+Graph | Config) with all panels toggleable from header.
- Import .tif/.czi/.nd2/.lif files via drag-and-drop or file picker. MIP thumbnails generated. Pool samples previewable in neuroglancer viewer.
- DataLoader is zero-copy: references pool Zarr, channel selection works.
- Pool folder management: create, rename, delete folders; move samples between folders via context menus.
- Run button in center toolbar between Viewer and Graph. Diagnostics badge with connection status folded in.
- Chat as a tab in the Config panel. No Sheet overlay.
- 36 backend tests pass.
