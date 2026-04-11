# Phase B Stage 3: Add Tool (SVG Overlay + Freehand Drawing)

Introduces the HTML overlay system, coordinate conversion, and the Add correction backend. Users draw outlines around missed cells; the backend rasterizes the polygon as a new label via `skimage.draw.polygon`. Cellpose model-assisted completion deferred to a later stage.

**Phase goals covered:** 3 (draw around missed cells), 4 (viewer refresh <500ms), 5 (trainable count increments on Add).

---

## Deliverables


| #   | Deliverable                                                                                                           | Goal |
| --- | --------------------------------------------------------------------------------------------------------------------- | ---- |
| D1  | `correct_add` backend — polygon rasterization, dual-write to data.zarr + labels.zarr, log, trainable count update     | 3    |
| D2  | Router dispatch for `type: "add"` — validates slice_index + polygon_vertices                                          | 3    |
| D3  | `addSegment` store action — POSTs add correction, updates trainableCount + correctedItems + lastCorrectionSeq         | 3, 5 |
| D4  | SVG drawing overlay component — absolutely positioned over NG, freehand stroke as dotted `<path>`                     | 3    |
| D5  | Pointer routing — empty-space click+drag → overlay drawing; segment click → existing popover (Stage 2)                | 3    |
| D6  | Coordinate conversion — ViewerHandle `getMouseVoxelPosition()`, SVG `pointer-events: none` so NG receives real events | 3    |
| D7  | Drawing → correction flow — stroke complete → POST → refreshLabelLayers → new segment appears                         | 3, 4 |
| D8  | Testing handles + `data-testid` for the add workflow                                                                  | —    |


---

## Test Plan


| ID  | Deliverable | Layer    | Test description                                                                    | Location                                                                 | Status |
| --- | ----------- | -------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------ |
| T1  | D1          | Backend  | `correct_add` rasterizes polygon into `data.zarr` at correct slice, label > 0       | `test_refine.py::TestAddCorrection::test_add_rasterizes_polygon`         | green  |
| T2  | D1          | Backend  | New label ID does not collide with existing labels                                  | `test_refine.py::TestAddCorrection::test_add_unique_label_id`            | green  |
| T3  | D1          | Backend  | Creates `labels.zarr` and writes full corrected slice                               | `test_refine.py::TestAddCorrection::test_add_writes_labels_zarr`         | green  |
| T4  | D1          | Backend  | Log entry shape: `{type: "add", slice_index, new_label_id, contour}`                | `test_refine.py::TestAddCorrection::test_add_logs_entry`                 | green  |
| T5  | D1          | Backend  | `trainable_count` increments by 1 in `state.json`                                   | `test_refine.py::TestAddCorrection::test_add_increments_trainable_count` | green  |
| T6  | D1          | Backend  | `corrected_items` updates: total +1, trainable +1                                   | `test_refine.py::TestAddCorrection::test_add_updates_corrected_items`    | green  |
| T7  | D1          | Backend  | Returns `{correction_id, num_labels, trainable_count}`                              | `test_refine.py::TestAddCorrection::test_add_returns_expected_shape`     | green  |
| T8  | D1          | Backend  | Only target slice modified; other slices unchanged                                  | `test_refine.py::TestAddCorrection::test_add_only_modifies_target_slice` | green  |
| T9  | D1          | Backend  | Polygon with < 3 vertices → raises ValueError                                       | `test_refine.py::TestAddCorrection::test_add_rejects_degenerate_polygon` | green  |
| T10 | D1          | Backend  | Two consecutive adds produce different label IDs                                    | `test_refine.py::TestAddCorrection::test_add_consecutive_unique_ids`     | green  |
| T11 | D3          | Frontend | `refine.addSegment` handle POSTs add, `trainableCount` + `lastCorrectionSeq` update | Handle: `refine.addSegment`                                              | green  |
| T12 | D4          | Frontend | SVG overlay present during edit mode drawing                                        | `data-testid="refine.drawOverlay"`                                       | green  |
| T13 | D6          | Frontend | `getMouseVoxelPosition` returns voxel coords from NG mouseState                     | ViewerHandle method                                                      | green  |


---

## Spikes

### Synthetic MouseEvent forwarding (D6) — RESOLVED

**Question:** Do synthetic `MouseEvent`s dispatched to NG's container element update `viewer.mouseState.position`?

**Result: No.** Synthetic events dispatched to the container do NOT update `mouseState.position`. NG's GPU pick pipeline requires real browser events hitting its internal WebGL panel elements — synthetic events on the outer container never reach the picking code. During testing, `mouseState.position` stayed frozen at the initial click position for the entire drag duration (~17s, 6000+ samples).

**Solution used: Fallback approach.** SVG overlay uses `pointer-events: none`. Real mouse events pass through the SVG to NG's panels, keeping `mouseState.position` live. Drawing captures events via `window`-level `mousemove`/`mouseup` listeners, which fire regardless of event target. No synthetic forwarding or manual affine transform needed.

---

## Implementation Steps

### Step 1: Add backend (`correct_add`)

**Files:** `backend/src/backend/refine.py` (edit), `backend/src/backend/routers/refine.py` (edit)

`correct_add(project_root, wf_id, node_id, item_id, slice_index, polygon_vertices)`:

1. Read `data.zarr[slice_index]`
2. Compute `new_label_id` — read `num_labels` from `output_meta`, count prior add entries in `log.json`, assign `num_labels + add_count + 1`
3. Rasterize polygon: `skimage.draw.polygon(ys, xs)` → set those pixels to `new_label_id` in the slice
4. Write slice back to `data.zarr`
5. `_ensure_labels_zarr` → write full corrected slice to `labels.zarr`
6. Append log: `{id, type: "add", slice_index, new_label_id, contour: polygon_vertices}`
7. Increment `trainable_count` and update `corrected_items` in `state.json`
8. Return `{correction_id, num_labels, trainable_count}`

Router changes:

- Add `elif req.type == "add"` branch
- Validate `slice_index is not None` and `polygon_vertices is not None` and `len(polygon_vertices) >= 3`
- Call `correct_add` via `asyncio.to_thread`

### Step 2: Store action + API

**Files:** `frontend/src/stores/refine.ts` (edit)

New action `addSegment(projectId, wfId, itemId, sliceIndex, polygonVertices)`:

- Calls `correctRefine(projectId, wfId, nodeId, itemId, { type: "add", slice_index, polygon_vertices })`
- On response, updates `trainableCount`, `correctedItems` (both total +1, trainable +1), increments `lastCorrectionSeq`
- Existing `correctRefine` API function already accepts arbitrary body — no API layer changes needed

### Step 3: ViewerHandle extensions

**Files:** `frontend/src/lib/viewer/types.ts` (edit), `frontend/src/lib/viewer/neuroglancer.ts` (edit)

New methods:

- `getMouseVoxelPosition(): [number, number, number] | null` — reads `viewer.mouseState.position` (Float32Array). Returns `[z, y, x]` or null if not active.
- `getNgContainer(): HTMLElement | null` — returns NG's container element for synthetic event forwarding.

### Step 4: SVG overlay component

**Files:** `frontend/src/components/refine-draw-overlay.tsx` (**new**)

Props: `start: DrawStart`, `getViewerHandle: () => ViewerHandle | null`, `axes: string[]`, `onStrokeComplete`, `onCancel`

Behavior:

- Mount-driven: component mounts when `drawStart` is set, unmounts on cancel/complete
- Absolutely positioned `<svg>` with `pointer-events: none` — real events pass through to NG
- `window`-level `mousemove` listener: reads `getMouseVoxelPosition()` for voxel vertices, collects screen points for SVG path rendering
- `window`-level `mouseup` listener (`{ once: true }`): appends final point, calls `finishStroke`
- `finishStroke`: if < 3 unique voxel vertices → `onCancel()`, else → `onStrokeComplete(sliceIndex, vertices)`
- Renders dotted amber `<path>` via SVG. `data-testid="refine.drawOverlay"`

### Step 5: Pointer routing + integration

**Files:** `frontend/src/components/explorer-view.tsx` (edit)

Modify edit mode click routing:

- Existing `enableEditMode` handler fires on `at:mousedown0` — reads `segmentSelectionState.selectedSegment`
- **New logic:** if `selectedSegment === 0n` (no segment under cursor), start overlay drawing instead of selecting/popover
- Pass drawing start event to `RefineDrawOverlay` (activate it, pass initial screen coords)
- On stroke complete callback: call `useRefineStore.getState().addSegment(...)`
- Render `<RefineDrawOverlay>` inside the relative container div alongside `<RefinePopover>`

### Step 6: Testing handles + data-testid

**Handles:**


| Handle ID           | Component    | Action                                       | Enabled                       |
| ------------------- | ------------ | -------------------------------------------- | ----------------------------- |
| `refine.addSegment` | ExplorerView | Add segment with given polygon (bypass draw) | refine active + currentItemId |


`refine.addSegment` accepts `{sliceIndex, polygonVertices}` and calls the store action directly — enables testing the full backend round-trip without simulating mouse drawing.

**data-testid:**


| testid               | Element             |
| -------------------- | ------------------- |
| `refine.drawOverlay` | SVG overlay element |


---

## File Change Summary


| File                                              | Change                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------- |
| `backend/src/backend/refine.py`                   | Add `correct_add` function                                       |
| `backend/src/backend/routers/refine.py`           | Add `type: "add"` dispatch branch with validation                |
| `backend/tests/test_refine.py`                    | Add `TestAddCorrection` class (T1–T10)                           |
| `frontend/src/stores/refine.ts`                   | Add `addSegment` action                                          |
| `frontend/src/lib/viewer/types.ts`                | Add `getMouseVoxelPosition`, `getNgContainer`                    |
| `frontend/src/lib/viewer/neuroglancer.ts`         | Implement the 2 new methods                                      |
| `frontend/src/components/refine-draw-overlay.tsx` | **New** — SVG drawing overlay                                    |
| `frontend/src/components/explorer-view.tsx`       | Pointer routing, overlay integration, `refine.addSegment` handle |


---

## Technical Notes

### Polygon rasterization

`skimage.draw.polygon` for direct rasterization — deterministic, fast, no model dependency. Cellpose model-assisted completion (auto-completing a rough stroke into a clean contour) is deferred; when added later, it layers on top of the same `correct_add` function with the same polygon input, just replacing the rasterization step with a Cellpose `eval()` call on the cropped image region.

### Label ID assignment

New label ID computed as: `output_meta.num_labels + count_of_prior_add_entries + 1`. This avoids a full-volume scan while guaranteeing uniqueness — removed labels still "occupy" their IDs, and each add entry consumes exactly one new ID. Read `num_labels` from `status.json` output_meta (same as `correct_remove`), count add entries by scanning `log.json`.

### Coordinate systems

Frontend sends polygon vertices as `[[x, y], [x, y], ...]` in voxel coordinates (from `mouseState.position`, which is in data-space). Backend receives these directly. For `skimage.draw.polygon(rows, cols)`, rows = y, cols = x — the conversion is a swap.

### Pointer routing details

The `enableEditMode` handler binds `at:mousedown0` and reads `segmentSelectionState.selectedSegment`. When segment = `0n` (no segment under cursor), the `onEmptyClick` callback fires, capturing the initial voxel position and mounting the SVG overlay via `setDrawStart(...)`.

The SVG overlay uses `pointer-events: none` so real mouse events pass through to NG's panels, keeping `mouseState.position` live. Drawing captures events via `window`-level listeners (`mousemove`, `mouseup` with `{ once: true }`). On each move, `getMouseVoxelPosition()` reads the continuously-updated `mouseState.position` for voxel-coordinate vertices. The NG container gets `cursor: crosshair` (with `!important` on children) while drawing is active.

### labels.zarr on first add

Unlike Remove (which only syncs to `labels.zarr` if the slice already has trainable corrections), Add always creates/writes `labels.zarr` — every Add is a trainable correction by definition. The `_ensure_labels_zarr` call happens unconditionally in `correct_add`.

---

## Implementation Log (done)

- `backend/src/backend/refine.py` — `correct_add`: polygon rasterization via `skimage.draw.polygon`, unique label ID from `output_meta.num_labels + prior_add_count + 1`, dual-write to `data.zarr` + `labels.zarr`, log entry, trainable_count + corrected_items update, `output_meta.num_labels` sync. Also: `correct_remove` now detects undo-of-add (checks log for prior add with matching `new_label_id`) — decrements trainable_count/total/trainable instead of incrementing. Returns `corrected_items` in response.
- `backend/src/backend/routers/refine.py` — `type: "add"` dispatch branch with `slice_index`/`polygon_vertices` validation (422 on missing or < 3 points).
- `backend/tests/test_refine.py` — `TestAddCorrection` class with 10 tests (T1–T10). All 33 tests green.
- `frontend/src/stores/refine.ts` — `addSegment` action. `removeSegment` updated to use backend's `corrected_items` response (authoritative counts) instead of optimistic `total + 1`.
- `frontend/src/lib/viewer/types.ts` — `EmptyClickCallback` type, `getMouseVoxelPosition()`, `getNgContainer()` on `ViewerHandle`, `onEmptyClick` param on `enableEditMode`.
- `frontend/src/lib/viewer/neuroglancer.ts` — Implemented `getMouseVoxelPosition` (reads `viewer.mouseState.position`), `getNgContainer` (returns target element). `enableEditMode` routes empty-space left-clicks to `onEmptyClick`.
- `frontend/src/components/refine-draw-overlay.tsx` — **New.** Mount-driven SVG overlay with `pointer-events: none`, window-level mouse listeners, voxel vertex collection via `getMouseVoxelPosition()`, freehand dotted-path rendering.
- `frontend/src/components/explorer-view.tsx` — `drawStart` state, `onEmptyClick` callback in `enableEditMode`, `RefineDrawOverlay` integration, `commitAddSegment` / `handleStrokeComplete` / `handleDrawCancel` callbacks, crosshair cursor during drawing, `refine.addSegment` + `viewer.getMouseVoxelPosition` testing handles, Escape key support for draw cancel.
- Bugs found and fixed: (1) SVG overlay with `pointer-events: auto` blocked real events from reaching NG panels — `mouseState.position` frozen during entire drag, all vertices identical, stroke always cancelled. Fix: `pointer-events: none` on SVG, removed synthetic event forwarding. (2) Removing a manually-added label treated as new correction (trainable_count unchanged, total +1). Fix: `correct_remove` checks log for prior add matching the object_id, decrements counts on undo-add. Frontend uses backend's authoritative `corrected_items`.

