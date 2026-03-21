# Phase A — Layout + Pool + Import + DataLoader Refactor

**Goal:** Restructure the UI to the new layout (project tree left, viewer center-top, graph/table center-bottom, config right). Build the sample pool with drag-and-drop import, import-time Zarr conversion (no raw copy), and thumbnail generation. Refactor the DataLoader as a zero-copy read node that references pool Zarr.

---

## Key Decisions

**Pool storage structure.** Each imported sample gets a directory under `pool/{sample_id}/` containing `data.zarr`, `meta.json` (original_filename, axes, shape, dtype, channels, pixel_sizes), and `thumb.png`. No raw copy is kept in the project — the pool Zarr is the single on-disk representation.

**Sample ID collision.** The sample_id is derived from the filename stem (slugified). On collision (e.g., two files named `organoid_001.tif` from different folders), an auto-incrementing suffix is appended: `organoid_001`, `organoid_001_2`, etc.

**Zarr conversion reuses existing infrastructure.** The `write_ome_zarr` function from `volume.py` handles the conversion. All channels are preserved at import time — channel selection happens at the DataLoader node, not at import. The uploaded raw file is deleted after successful conversion.

**DataLoader refactored as zero-copy read node.** Since the import pipeline and pool storage are built here, the DataLoader is updated at the same time. Its `source` param is removed. DataLoader does not write an output Zarr — it returns `output_meta` with a reference (zarr_path + channel index). The runner resolves this reference when providing inputs to downstream nodes. DataLoader's remaining params control how data is presented (channel selection).

**Viewer store replaces explorer store.** Instead of patching the existing explorer store with a temporary pool sample field, build a new viewer store that consumes view specs. It starts with single-layer specs (pool preview). Phase C extends it to multi-layer (overlays). Same store, progressive enhancement — no throwaway work.

**"Open folder" buttons.** Every project-level panel (pool, workflow table, project header) includes a folder icon button that opens the OS file manager at the relevant path. Users can always examine and manage their data outside CozyBio.

**Workspace layout uses react-resizable-panels** (already installed). Outer horizontal group: project tree | center | right panel. Center has an inner vertical group: viewer (top) | workflow table + graph canvas (bottom, switchable/split). Graph canvas is collapsible. Chat becomes a slide-out drawer.

---

## Constraints

- Thumbnail generation must stream slice-by-slice MIP — do not load the full volume into memory.
- Pool Zarr chunks are already servable via the existing `/api/zarr/` route (it serves any path under the project root).
- DataLoader must NOT write a copy of pool data. It stores references only (zero-copy principle).

---

## Phase Goals

At the end of Phase A, a user can:

1. Create a project and see the new layout (project tree left, viewer top, graph/table bottom, config right)
2. Import 5 .tif files via drag-and-drop or file picker — duplicate filenames get auto-suffixed, no raw copy kept
3. See MIP thumbnails appear in the project tree as each import completes
4. Click a sample in the tree to preview it in the neuroglancer viewer
5. Click the "open folder" button to open the project directory in the OS file manager
6. Add a DataLoader node that references pool Zarr (no `source` param, zero-copy, channel selection works)
7. Run DataLoader + SliceVolume on the graph canvas (existing functionality, new layout, new data flow)
8. Resize all panels (tree, viewer/graph-table split, config)

---

## Implementation Summary

Phase A is complete. Here is what was built and how it differs from the original plan.

### What was built

**Backend — Pool system** (`pool.py`, `main.py`, `storage.py`):
- Import pipeline: multipart upload → BioIO read → singleton-dim squeeze → `write_ome_zarr` → streaming MIP thumbnail (256px, channel-0 by axis name) → `meta.json`. Slugified IDs with auto-increment collision handling.
- Pool CRUD: list, delete (with folder assignment cleanup).
- Pool folders: virtual folder system via `_folders.json` (not filesystem). CRUD endpoints for folders + sample-to-folder assignment.
- Import progress streamed via WebSocket (`pool_import_progress`, `pool_import_complete`, `pool_import_error`).

**Backend — Zero-copy DataLoader** (`load_image.py`):
- Rewritten to read `sample_id` + `channel` from params, fetch `meta.json` from pool, return `output_meta` referencing pool Zarr. No output copy written.
- `widget: "pool_sample"` schema hint for dynamic frontend picker.
- SliceVolume updated for channel-awareness (adapts axes/shape/scales from upstream `output_meta.channel`).
- Runner cache check updated to validate `output_meta.zarr_path` for zero-copy nodes.

**Frontend — DaVinci-style toggle bar** (`workspace.tsx`):
- Header is the primary toggle bar: `[Dna] CozyBio [Tree] [Samples] ... [Viewer] [Graph] [Config]`.
- All 5 panels collapsible via `usePanelRef()` + imperative API, visibility tracked with `onResize`.
- Run button and DiagnosticsBadge relocated to a center toolbar (styled PanelSeparator between Viewer and Graph).
- Chat moved to a tab in the Config panel (Sheet overlay removed).
- ConnectionDot removed; connection status folded into DiagnosticsBadge.
- Home, project name, FolderOpen relocated to the master tree header.

**Frontend — VS Code-style master tree** (`project-tree.tsx`):
- File explorer tree with no thumbnails. Sections: Pool (folders + sample leaves) and Workflows (placeholder).
- Top action bar: Home, project name, FolderOpen (opens Finder), Plus (import).
- Context menus: New Folder on Pool section, Rename/Delete on folders, Move to.../Delete on samples.
- Inline rename on folder creation. Drag-and-drop file import.

**Frontend — Viewer store** (`viewer.ts`):
- `ViewSpec` interface decouples data providers from the viewer. Pool preview, node output, and future workflow cells all produce ViewSpecs.
- Replaces the old `explorer.ts` store for data display.

**Frontend — Samples panel placeholder** (`samples-panel.tsx`):
- Empty state: "Drag samples from the tree to create a workflow." Actual 2D table deferred to Phase B.

### Deviations from original plan

- **Panel toggles** were not in the original plan but were added per user feedback to match DaVinci Resolve's panel management pattern.
- **Pool folders** (virtual, metadata-based) were added to support the VS Code-style tree organization. Not originally scoped.
- **Chat as config tab** replaced the original "slide-out drawer" approach.
- **Workflow table** (samples-as-rows, steps-as-columns) is a Phase B placeholder rather than a functional table — the original plan implied more structure here, but the drag-from-tree-to-table flow requires Phase B's work-item system.
