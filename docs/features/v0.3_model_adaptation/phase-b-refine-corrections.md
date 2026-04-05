# Phase B — Edit Mode + Corrections

**Goal:** Users enter Edit mode on a completed Segment3D node, make corrections (Remove, Add, Boundary Edit) directly in the viewer. Corrections are dual-written: to `data.zarr` for immediate display, and to a sparse `labels.zarr` that serves as the persistent corrections record and training data for Phase C. The runner freely overwrites `data.zarr`; corrections survive independently.

---

## Key Decisions

**Hybrid approach: NG for display + picking, HTML overlay for drawing [Type 1] [Decided].** NG handles segment display, opacity, colors, hover identification, and data refresh. An absolutely-positioned SVG/Canvas overlay on top of the NG container handles freehand drawing (Add) and contour editing (Boundary Edit). Remove uses NG picking directly with no overlay.

NG's annotation system only supports click-by-click polylines — no freehand/lasso drawing, no polygon type, no contour editing. The hybrid approach avoids fighting NG's input system for drawing while leveraging its strengths for everything else.

```
┌──────────────────────────────────────────────┐
│  ExplorerView                                 │
│  ┌──────────────────────────────────────────┐│
│  │  Neuroglancer (segmentation + image)     ││ ← display, picking, pan/zoom
│  └──────────────────────────────────────────┘│
│  ┌──────────────────────────────────────────┐│
│  │  Edit overlay (SVG, position: absolute)  ││ ← Add: freehand, BoundaryEdit: drag nodes
│  └──────────────────────────────────────────┘│
│  ┌──────────────────┐                        │
│  │ Contextual popover│                       │ ← React, at click point
│  └──────────────────┘                        │
│                                               │
│  Input routing:                               │
│  - Edit mode off → NG defaults (pan/zoom)     │
│  - Click segment → NG picking + popover       │
│  - Click+drag empty → SVG overlay (Add)       │
│  - "Edit boundary" → SVG overlay (contour)    │
└──────────────────────────────────────────────┘
```

**Correction data layer [Type 1] [Decided].** Dual-write architecture: `data.zarr` for immediate display + sparse `labels.zarr` for persistent corrections and training data.

```
workflows/{wf_id}/items/{item_id}/{node_id}/
  data.zarr              # model output — modified in place for display, freely overwritten by runner

workflows/{wf_id}/refine/{node_id}/corrections/{item_id}/
  labels.zarr            # sparse corrections volume — same shape/dtype/chunks as data.zarr
  log.json               # ordered operations with reversal data
```

`labels.zarr` uses the same shape, dtype, and chunk layout as `data.zarr`, but only stores chunks for slices the user has corrected. Missing chunks → NG gets 404 → renders as label 0 → transparent. For 3 corrected slices in a 46-slice volume: ~150-1500 KB on disk instead of duplicating a multi-GB volume.

After each correction:
1. Apply the edit to `data.zarr` in place (immediate display feedback)
2. Write the full corrected slice mask to `labels.zarr` (persistent training data)
3. Log the operation to `log.json`

The runner freely overwrites `data.zarr` on re-runs — corrections survive in `labels.zarr`. `labels.zarr` accumulates corrections across all improvement rounds and is viewable as a separate segmentation layer in the viewer.

Each `log.json` entry stores the operation type + enough parameters to both apply and reverse:

- **Remove:** `{type: "remove", object_id, mask_rle: {slice_idx: base64_rle_bytes}}` — RLE-compressed positions of the removed label across all slices. Undo: restore label values from mask. Redo: zero them.
- **Add:** `{type: "add", slice_index, new_label_id, contour: [[x,y],...]}` — the final contour and assigned label. Undo: zero the label on that slice. Redo: rasterize contour as label.
- **Boundary Edit:** `{type: "boundary_edit", object_id, slice_index, old_contour: [...], new_contour: [...]}` — both contours. Undo: rasterize old contour. Redo: rasterize new contour.

Undo/redo operate on `data.zarr` using stored parameters. After each undo/redo, affected slices are re-synced to `labels.zarr` from `data.zarr`. Label layer refresh (see Layer Refresh section) triggers NG chunk re-fetch after each edit; camera preserved.

**XY slices only for V1 [Type 2] [Decided].** Corrections restricted to XY plane.

**No runner-level write lock [Type 1] [Decided].** The runner freely overwrites `data.zarr` — corrections survive in `labels.zarr` independently. A UI-level guard (disable Run button while Edit mode is active) prevents accidental overwrites mid-session. If a re-run does happen (user exits Edit mode first, or changes params), `data.zarr` is overwritten and `labels.zarr` is unaffected.

**Tool set: Remove, Add, Boundary Edit [Type 2] [Decided].** Split and Merge out of scope for V1.

**Refine state persistence [Type 2] [Decided].** Backend persists refine state to `workflows/{wf_id}/refine/{node_id}/state.json`. The `GET .../refine/{node_id}/state` endpoint reads this file — the frontend recovers from it on page reload. State transitions are implicit: the file is updated as a side effect of each API call (`start`, `correct`, `undo`, `done`, `improve`, `reset`). No explicit state machine needed — the combination of `state.json` fields and the existence of `labels.zarr`/`log.json`/`models/` directories is sufficient.

**Config tab Edit section (pre-improvement) [Type 2] [Decided].** In Phase B (before Phase C ships the "Improve" action), the Config tab's Edit section shows: Progress block (correction count + threshold progress), Session Summary (per-item counts), and "Done" button. The "Improve Segmentation" button is absent — it ships with Phase C.

---

## Entry Points

Edit mode can be activated from multiple entry points:

- **Pencil/edit icon** in the ExplorerView toolbar (next to existing viewer controls). Shown when viewing Segment3D output, after at least one run.
- **"Edit" action** in the Segment3D info panel (Config tab).
- **Tune icon** on the Segment3D node in the graph.

All entry points call `POST .../refine/{node_id}/start` and activate Edit mode. Entering Edit mode automatically enables tune mode on the node.

---

## Implementation: Remove

Remove is the simplest interaction — fully NG-native, no overlay needed.

**Frontend flow:**
1. In Edit mode, inject a custom `EventActionMap` via `viewer.inputEventBindings.sliceView.addParent(editEventMap, POSITIVE_INFINITY)`, binding `at:mousedown0`. Add/remove the parent when Edit mode activates/deactivates.
2. On click, read `segmentSelectionState.selectedSegment` (bigint) — continuously updated by NG's GPU pick pipeline on every mouse move.
3. If clicking a segment: show contextual popover at click position with [Remove] and [Edit boundary].
4. "Remove" action (or `Delete`/`Backspace` shortcut): flash the segment red via `segmentStatedColors.set(id, redPackedRGBA)`, restore after ~200ms.
5. POST `{type: "remove", object_id}` to backend.
6. On response, call `handle.refreshLabelLayers()` to re-fetch modified chunks.

**Backend:** Compute RLE mask of the label's voxel positions across all slices. Zero all voxels of that object across ALL slices in `data.zarr`. Re-sync affected slices to `labels.zarr` (only slices that already have trainable corrections). Log `{type: "remove", object_id, mask_rle: {...}}`.

---

## Implementation: Add

Add requires a drawing overlay because NG has no freehand/lasso annotation.

**Frontend flow:**
1. In Edit mode, when user clicks on **empty space** (no segment under cursor — `segmentSelectionState.hasSelectedSegment === false`) and drags, show a transparent `<svg>` element absolutely positioned over the NG container. Set `pointer-events: all` on the SVG, `pointer-events: none` on NG's container — this routes drawing input to the overlay while NG continues rendering underneath.
2. On `pointerdown` → `pointermove` → `pointerup`, capture a freehand stroke. Render as a dotted `<path>` in the SVG.
3. **Coordinate conversion:** On each pointermove, read `viewer.mouseState.position` — NG continuously updates this Float32Array with data-space coordinates at the cursor position (driven by the GPU pick pipeline). Sample these at each event to build polygon vertices in voxel coordinates directly. No manual screen-to-data transform needed.
4. On stroke completion, POST `{type: "add", slice_index, polygon_vertices}` to backend.
5. Backend runs Cellpose `eval()` on cropped image region bounded by polygon (or falls back to polygon rasterization), writes new label into `data.zarr`. Writes the full corrected slice mask to `labels.zarr`. Logs `{type: "add", slice_index, new_label_id, contour: [...]}` with the final contour.
6. On response, call `handle.refreshLabelLayers()` to re-fetch modified chunks.

**Key detail — `viewer.mouseState.position`:** This is a `Float32Array` matching the coordinate space rank (e.g., `[z, y, x]` for 3D data). The pick pipeline updates it on every mouse move while `mouseState.active === true`. When the SVG overlay captures pointer events, NG's own mousemove handler won't fire, so `mouseState.position` will be stale. **Fix:** Forward `pointermove` events to NG's container element as synthetic events (via `container.dispatchEvent(new MouseEvent(...))`), or use a dual-layer approach: set `pointer-events: none` on the overlay during moves and capture via a window-level `pointermove` listener — this lets both the overlay and NG see the events.

**Alternative for coordinate conversion (if mouseState approach is unreliable):** Read the slice view's projection parameters from NG (`SliceViewPanel.navigationState` → `projectionParameters`) and compute the screen → data transform manually. The slice view uses an affine transform from viewport pixels to data coordinates.

---

## Implementation: Boundary Edit

Boundary Edit requires backend contour extraction + SVG overlay for node dragging.

**Frontend flow:**
1. User clicks a segment in Edit mode → popover appears → user clicks "Edit boundary."
2. Read `segmentSelectionState.selectedSegment`, GET `.../refine/{node_id}/items/{item_id}/contour?object_id=N&slice_index=Z` from backend.
3. Backend extracts contour from `data.zarr` slice via `skimage.measure.find_contours` on the binary mask, simplifies with `skimage.measure.approximate_polygon`, returns vertices in voxel coordinates.
4. Frontend renders the contour as an SVG `<path>` with draggable circle nodes at vertices. The SVG overlay is positioned over the NG container.
5. **Viewport sync:** When the user pans/zooms in NG, the SVG overlay must update. Subscribe to `viewer.navigationState.changed` (or more specifically the slice view's projection parameters) and reproject overlay coordinates on each change. Only relevant in slice view panels — disable boundary editing in the 3D panel.
6. User drags nodes to reshape the boundary. On commit (click away or Esc), POST `{type: "boundary_edit", object_id, slice_index, updated_vertices}` to backend.
7. Backend rasterizes new contour into `data.zarr`. Writes the full corrected slice mask to `labels.zarr`. Logs `{type: "boundary_edit", object_id, slice_index, old_contour: [...], new_contour: [...]}`. Frontend calls `handle.refreshLabelLayers()`.

**Coordinate conversion (data ↔ screen):** The same `viewer.mouseState.position` approach works for reading drag positions. For projecting contour vertices onto the SVG: the slice view uses a known affine transform (position + orientation + zoom → viewport pixels). Extract these from the slice view's `projectionParameters` to compute the forward transform.

---

## Implementation: Layer Refresh

Two-layer approach: server-side conditional caching + client-side layer rebuild.

**Backend:** During Edit mode, the zarr endpoint serves label layer chunks with `Cache-Control: no-cache` and `ETag` (instead of the default `immutable`). After an in-place edit, the chunk file's `mtime` changes → `ETag` changes → browser re-fetches the new data. Unchanged chunks (the vast majority) get a `304 Not Modified` — just a round-trip header, no body. The ETag infrastructure already exists on the endpoint; only the `Cache-Control` header needs to switch per-request based on whether the path falls under an active Edit session.

**Frontend:** After each correction response, call `handle.refreshLabelLayers()`. This calls `restoreState` on only the segmentation + 3D label layer entries (not the full viewer state), causing NG to tear down and rebuild `ChunkSource` objects for those layers. NG then re-requests visible chunks — browser conditional GETs handle the rest. Image layers are untouched.

**Why not URL cache-busting (`?v=N`)?** NG's zarr driver appends sub-paths to the source URL for metadata and chunk fetches. Query parameters in the base URL risk path corruption (`data.zarr?v=1/.zarray` vs `data.zarr/.zarray?v=1`). The conditional cache approach avoids URL manipulation entirely — same URL, standard HTTP caching, per-chunk efficiency via ETags. Just need to make sure we remove immutability for caching (currently `ZARR_CACHE_HEADERS = {"Cache-Control": "public, max-age=3600, immutable"}`).

---

## Interface Contracts

- `POST .../refine/{node_id}/start` → `{ threshold, corrected_items }`
- `POST .../refine/{node_id}/items/{item_id}/correct` — `{ type, slice_index, payload }` → `{ correction_id, num_labels, trainable_count }`
- `POST .../refine/{node_id}/items/{item_id}/undo` → `{ trainable_count, num_labels }`
- `GET .../refine/{node_id}/items/{item_id}/contour?object_id=N&slice_index=Z` → `{ vertices: [[x,y],...] }`
- `GET .../refine/{node_id}/state` → `{ active, round, threshold, corrected_items, trainable_count }`
- `POST .../refine/{node_id}/done` → `{ ok }` (marks downstream stale, clears undo data)
- WebSocket: `refine_correction_applied` — `{ project_id, workflow, node_id, item_id, trainable_count }`

All `trainable_count` values are **global** (across all items/images) and count only Add and Boundary Edit corrections. Removes are applied but don't increment the count.
- `ViewerHandle` gains: `refreshLabelLayers()` — rebuilds `ChunkSource` for segmentation + 3D label layers via `restoreState` on those layer entries only, triggering re-fetch of visible chunks.
- Backend zarr endpoint: serves label chunks with `Cache-Control: no-cache` + `ETag` during active Edit (instead of `immutable`). Unchanged chunks → 304, modified chunks → new data.
- Store: `useRefineStore` — `active`, `nodeId`, `currentItemId`, `trainableCount` (global), `threshold`, `round`, `popoverTarget: {segmentId, position} | null`, `sessionSummary`, `showCorrectionsLayer`
- Corrections layer: `labels.zarr` served via `/api/zarr/` as a second segmentation layer, toggled independently in the viewer. Shown when Edit mode is active; toggle persists in `useRefineStore`.
- UI guard: Run button disabled while Edit mode is active (prevents accidental overwrite of `data.zarr` mid-session)

---

## Constraints

- `data.zarr` is the runner's territory — modified in place by corrections for display, freely overwritten by re-runs and improvement.
- `labels.zarr` is the persistent corrections volume — sparse, only stores chunks for corrected slices. Never touched by the runner. Accumulates across all improvement rounds. Serves as training data source (Phase C) and viewable corrections layer.
- `log.json` is the permanent record of corrections — never deleted. Each entry contains full reversal data (RLE masks for Remove, contour vertices for Add/Boundary Edit). Used by Phase C to identify which slices in `labels.zarr` have trainable corrections.
- Undo: reverse the operation in `data.zarr` using stored parameters, re-sync affected slices to `labels.zarr`. Redo: re-apply the operation, re-sync. Per-item stack, persists across reload, cleared on "Done."
- After "Done," backend marks downstream cells as `stale`. User re-runs downstream nodes manually.
- Corrections restricted to XY slices for V1.
- Keyboard shortcuts: E (toggle Edit mode), Delete/Backspace (remove selected), Esc (dismiss popover / exit boundary editing / exit Edit mode), H (peek), Cmd+Z (undo), Cmd+Shift+Z (redo).

---

## Risks

- **SVG overlay viewport sync.** When user pans/zooms in NG, the overlay contour nodes must reproject. If NG's projection parameters aren't easily extractable, fallback: hide the overlay during navigation and re-render on `navigationState.changed` settle.
- **`mouseState.position` with overlay.** When the SVG overlay captures pointer events, NG's mousemove handler won't fire, staling `mouseState.position`. Validate the synthetic event forwarding approach early. Fallback: manual screen-to-data coordinate transform using the slice view's affine.
- **Add tool model-assisted completion** depends on Cellpose producing useful predictions from small crops. Fallback polygon rasterization must be solid.
- **Undo mask storage.** Remove stores RLE-compressed label masks (all slices where the label has voxels). For a label spanning 30 z-slices, ~10-50 KB. Add/Boundary Edit store only contour vertices (~1-2 KB each). For 30 corrections, total log size ~1-5 MB. Negligible. Cleared on "Done." Note: only snapshot chunks where the label actually has nonzero voxels — requires a scan but avoids storing empty slices.
- **`labels.zarr` display after improvement.** After improvement overwrites `data.zarr`, the corrections layer still shows the old corrections (different label IDs, potentially misaligned boundaries). This is expected and informative — users can compare their corrections to the improved model's output. The UX should label this layer clearly as "My corrections" to avoid confusion.

---

## Phase Goals

At the end of Phase B, a user can:

1. Click "Edit" on a completed Segment3D node (via viewer toolbar, info panel, or node Tune icon) to enter Edit mode
2. Click an object and use the contextual popover to remove false positives or edit boundaries
3. Click+drag on empty space to draw around missed cells and have them auto-completed
4. See corrections reflected in the viewer within ~500ms
5. See correction count and progress toward threshold in the Config tab
6. Undo/redo corrections with Cmd+Z / Cmd+Shift+Z
7. Navigate between images in the batch table, making corrections on multiple images
8. Click "Done" to exit Edit mode — correction log persists across page reload
9. View corrections as a separate layer ("My corrections") independently of the model's output
10. Re-run the workflow normally — corrections survive in `labels.zarr` (Run button disabled during active Edit to prevent mid-session overwrites)

---

## Implementation Stages

Phase B is split into 5 sequential stages. Each produces a testable increment. Linear dependency: 1 → 2 → 3 → 4 → 5.

### ✅ Stage 1: Refine Backend Infrastructure

Pure backend — no frontend changes.

**Build:**
- Refine router: `POST .../refine/{node_id}/start`, `GET .../refine/{node_id}/state`, `POST .../refine/{node_id}/done`
- Correction endpoint: `POST .../refine/{node_id}/items/{item_id}/correct` with `type` dispatch (Remove only)
- Data layer: `state.json` persistence, `log.json` creation, `labels.zarr` initialization (mirror shape/dtype/chunks from `data.zarr`, sparse — only write touched chunks)
- Remove backend: scan label voxels across slices → zero in `data.zarr` → compute RLE mask → write log entry → sync affected slices to `labels.zarr`
- Zarr cache policy: switch `data.py` from `immutable` to `no-cache` + ETag for chunk paths under active refine sessions
- WebSocket: broadcast `refine_correction_applied`

**Validate with:** curl/httpie — POST a remove, verify `data.zarr` modified, `labels.zarr` has corrected slice, `log.json` has RLE entry, chunk re-fetch returns new ETag.

**Spike first:** Confirm zarr-python can write individual chunks to a sparse store (`write_empty_chunks=False`) without initializing the full array.

**Implementation Log (done):**
- `backend/src/backend/refine.py` — Core module: path helpers, RLE encode/decode, `_ensure_labels_zarr` (mirrors data.zarr metadata, sparse fill_value=0), session lifecycle (`start`/`get_state`/`done`), `correct_remove` (scan+zero+RLE+log+sync), `is_refine_active` cache policy check, `register_active_sessions` for restart rehydration, `_get_num_labels` reads from `output_meta` instead of full-volume scan.
- `backend/src/backend/routers/refine.py` — Router: all 4 endpoints, `CorrectionRequest` model, session-active guard (409 if inactive), `asyncio.to_thread` for IO-heavy ops, WS broadcast.
- `backend/src/backend/routers/data.py` — `_zarr_cache_headers()`: `no-cache`+ETag when `is_refine_active`, else `immutable`.
- `backend/src/backend/main.py` — `lifespan` hook calls `register_active_sessions` on startup; refine router registered.
- `backend/tests/test_refine.py` — 23 tests: sparse zarr behavior, RLE roundtrips, session lifecycle, remove (zeroing/RLE/log/sync/state), downstream stale with output_meta preservation, cache path parsing.
- Bugs found via preventive debug: (F1) `_count_labels` full-volume scan removed — reads `output_meta.num_labels` instead; (F3) corrections accepted without active session — added 409 guard; (F4) `done()` wiped downstream `output_meta` — now merges status into existing cell; (F2) `active_sessions` lost on restart — added lifespan rehydration.

### Stage 2: Edit Mode UI + Remove Tool

First user-visible feature. Wires frontend to Stage 1.

**Build:**
- `useRefineStore` — `active`, `nodeId`, `currentItemId`, `trainableCount`, `threshold`, `round`, `popoverTarget`, `sessionSummary`
- Edit mode entry/exit — pencil icon in ExplorerView toolbar (gated on Segment3D output). Calls `POST .../refine/{node_id}/start`
- `refreshLabelLayers()` on `ViewerHandle` — partial `restoreState` on segmentation + 3D label layer entries only, forcing NG to re-request visible chunks. Camera preserved
- Custom `EventActionMap` — `addParent(editEventMap, POSITIVE_INFINITY)` binding `at:mousedown0`, reads `segmentSelectionState.selectedSegment`. Add/remove parent on edit mode toggle
- NG click → store wiring (currently one-way store→viewer; this stage adds click-from-NG-to-store)
- Contextual popover — React component at click position with [Remove] and [Edit boundary] (boundary disabled until Stage 4). Dismiss on click-away/Esc
- Remove interaction — flash red via `segmentStatedColors`, restore after 200ms, POST, call `refreshLabelLayers()`
- Config tab Edit section — progress block (trainable count / threshold), session summary, "Done" button. No "Improve" (Phase C)
- Run button guard — disable while `useRefineStore.active`
- Shortcuts: `Delete`/`Backspace` (remove selected), `Esc` (dismiss popover / exit edit mode)

**Spike first:** Verify partial `restoreState` on label layers forces chunk re-fetch without resetting camera. The existing `swapLayerSources` already does full `restoreState` — study how it preserves camera and apply the same pattern.

### Stage 3: Add Tool (SVG Overlay + Freehand Drawing)

Introduces the HTML overlay system and coordinate conversion.

**Build:**
- SVG overlay component — absolutely positioned over NG container. `pointer-events: all` on SVG, `pointer-events: none` on NG during drawing
- Pointer routing — click empty space + drag → overlay activates (freehand). Click segment → NG picking (Stage 2 popover)
- Coordinate conversion — sample `viewer.mouseState.position` (Float32Array, GPU pick pipeline) at each `pointermove` for voxel-coordinate vertices. Forward synthetic `MouseEvent`s to NG container to keep `mouseState` updating while overlay captures events
- Freehand stroke — `pointerdown` → `pointermove` → `pointerup`, render dotted `<path>` in SVG
- Add backend — receives `{type: "add", slice_index, polygon_vertices}`, runs Cellpose `eval()` on cropped region (fallback: polygon rasterization), writes new label to `data.zarr` + `labels.zarr`, logs entry
- Progress — Add increments trainable count (Remove doesn't)

**Spike first:** Validate that synthetic `MouseEvent`s dispatched to NG's container update `mouseState.position`. If not, implement the fallback: manual screen→data transform via the slice view's `projectionParameters` affine.

### Stage 4: Boundary Edit Tool

Builds on Stage 3's overlay and coordinate conversion.

**Build:**
- Contour endpoint — `GET .../refine/{node_id}/items/{item_id}/contour?object_id=N&slice_index=Z`. Backend extracts via `skimage.measure.find_contours` + `approximate_polygon`, returns voxel vertices
- Contour overlay — SVG `<path>` with draggable circle nodes at vertices. Data→screen projection via inverse of Stage 3's transform
- Node interaction — drag to reshape, click edge to add node, right-click to remove node, click away/Esc to commit
- Viewport sync — subscribe to `viewer.navigationState.changed`, reproject overlay coordinates on pan/zoom. Fallback: hide overlay during navigation, re-render on settle
- Boundary Edit backend — rasterize new contour into `data.zarr`, write full corrected slice to `labels.zarr`, log with `old_contour` + `new_contour`
- Enable "Edit boundary" in Stage 2's popover

### Stage 5: Undo/Redo + Corrections Layer + Polish

Cross-cutting concerns and finish.

**Build:**
- Undo/redo backend — `POST .../refine/{node_id}/items/{item_id}/undo`. Read `log.json` tail, reverse in `data.zarr` using stored params (RLE mask restore for Remove, contour rasterize for Add/Boundary Edit), re-sync to `labels.zarr`
- Undo/redo frontend — `Cmd+Z` / `Cmd+Shift+Z`. Per-item stack. Progress count updates on undo/redo
- Corrections layer — `labels.zarr` as second segmentation layer in viewer, toggled via `useRefineStore.showCorrectionsLayer`
- State persistence — `GET .../refine/{node_id}/state` recovery on reload, rehydrate `useRefineStore`
- Remaining shortcuts — `E` (toggle edit mode), full `Esc` chain
- Edge cases — item navigation during edit mode, popover positioning near viewport edges
