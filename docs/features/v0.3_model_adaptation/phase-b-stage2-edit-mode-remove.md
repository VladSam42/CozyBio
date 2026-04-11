# Phase B Stage 2: Edit Mode UI + Remove Tool

First user-visible feature. Wires frontend to Stage 1 backend.

**Phase goals covered:** 1 (enter edit mode), 2 (remove via popover), 4 (viewer refresh <500ms), 5 (progress in config tab), 10 (run button guard).

---

## Deliverables


| #   | Deliverable                                                                                                                                                                  | Goal       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| D1  | `useRefineStore` + API wrappers (start/done/correct/getState)                                                                                                                | Foundation |
| D2  | Edit mode entry — pencil icon in ExplorerView toolbar, gated on Segment3D complete                                                                                           | 1          |
| D3  | `refreshLabelLayers()` on ViewerHandle — invalidates NG chunk caches, camera preserved                                                                                       | 4          |
| D4  | NG click → segment ID — custom EventActionMap with `at:mousedown0` + `at:mousedown2`, reads `segmentSelectionState`. Left-click selects, right-click selects + opens popover | 2          |
| D5  | Contextual popover at click position: [Remove], [Edit boundary] (disabled)                                                                                                   | 2          |
| D6  | Remove interaction — flash red 200ms, POST correct, `refreshLabelLayers`, segment disappears from viewer                                                                     | 2, 4       |
| D7  | Config tab Edit section — progress bar, session summary, Done button                                                                                                         | 5          |
| D8  | Edit mode exit — Done calls POST done, clears NG event map                                                                                                                   | 1          |
| D9  | Run button guard — disable while `useRefineStore.active`                                                                                                                     | 10         |
| D10 | Keyboard shortcuts — Delete/Backspace (remove), Esc (dismiss/exit)                                                                                                           | 2          |
| D11 | WS routing — `refine_correction_applied` → useRefineStore                                                                                                                    | 5          |


---

## Known issues

All resolved. See Implementation History below.

---

## Test Plan


| ID  | Deliverable | Description                                                                                                               | Location                              | Status  |
| --- | ----------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------- |
| T1  | D1          | Store snapshot reflects active/inactive, nodeId, trainable count                                                          | `window.__cozy.stores.refine`         | green   |
| T2  | D2          | `refine.start` handle enters edit mode, returns state with threshold                                                      | Handle: `refine.start`                | green   |
| T3  | D2          | Pencil icon visible only when Segment3D cell complete                                                                     | `data-testid="explorer.editMode"`     | green   |
| T4  | D3          | `viewer.refreshLabelLayers` runs after correction; removed segment disappears from viewer                                 | Handle: `viewer.refreshLabelLayers`   | green   |
| T5  | D4          | Right-click segment in edit mode → popoverTarget in store, left-click → select                                            | `window.__cozy.stores.refine`         | green   |
| T6  | D5          | Popover shows Remove + disabled Edit Boundary when popoverTarget set                                                      | `data-testid="refine.popover"`        | green   |
| T7  | D6          | `refine.removeSegment` POSTs remove, store/session summary updates, segment disappears from viewer                        | Handle: `refine.removeSegment`        | green   |
| T8  | D7          | Edit section visible in Config tab with progress bar when active                                                          | `data-testid="refine.editSection"`    | green   |
| T9  | D7          | Session summary shows per-item correction counts                                                                          | `data-testid="refine.sessionSummary"` | green   |
| T10 | D8          | `refine.done` exits edit mode, clears popover; pencil toggles in/out                                                      | Handle: `refine.done`                 | green   |
| T11 | D9          | `workspace.run` handle disabled when refine active                                                                        | `enabled: false` check                | green   |
| T12 | D11         | WS `refine_correction_applied` updates trainable count                                                                    | Store subscription                    | green   |


---

## Spikes

### refreshLabelLayers (D3)

**Question:** Does partial `restoreState` on label layers force chunk re-fetch without resetting camera?

**Approach:** Existing `swapLayerSources` calls `viewer.state.restoreState(state)` with full state JSON — camera preserved. `refreshLabelLayers` does the same but doesn't change URLs — the `restoreState` call still tears down + rebuilds ChunkSource objects because NG can't diff layer entries. Browser conditional GETs (ETag) ensure only modified chunks re-transfer.

**Result:** Implemented. Initial approach (`restoreState` with same state JSON) was a no-op — NG's `ChunkManager.memoize` caches `ChunkSource` objects by URL, so identical state doesn't trigger re-fetch. Fixed by directly iterating `viewer.chunkManager.memoize.map` and calling `invalidateCache()` on each cached source, which sends RPCs to the chunk worker to re-queue all chunks. Combined with backend `no-cache` + ETag headers, segments now disappear immediately after removal.

### EventActionMap click interception (D4)

**Question:** Does `sliceView.addParent(editMap, POSITIVE_INFINITY)` intercept clicks before NG defaults? How to get screen coordinates?

**Approach:** Phase A spike confirmed EventActionMap priority works. Handler receives action event, reads `segmentSelectionState.selectedSegment` from the segmentation layer. Screen coords extracted from `e.mouseEvent` (NG wraps native MouseEvent). Container-relative coords computed via `getBoundingClientRect()`.

**Result:** Implemented and validated. `enableEditMode` binds both `at:mousedown0` and `at:mousedown2` → `cozy-edit-click` action. Reads `layer.displayState.segmentSelectionState.selectedSegment` (confirmed correct API path from NG source). Left-click selects segment, right-click selects + opens popover. Browser context menu blocked via `contextmenu` event listener during edit mode. Click-away uses capture-phase mousedown to work around NG's stopPropagation.

---

## Implementation Steps

### Step 1: Store + API layer

**Files:** `frontend/src/stores/refine.ts` (new), `frontend/src/lib/api.ts` (edit)

Store shape:

```
active, nodeId, currentItemId, selectedSegmentId, round, threshold, minImages,
trainableCount, correctedItems, popoverTarget,
lastCorrectionSeq (counter for refresh trigger)
```

Actions: `start`, `done`, `removeSegment`, `setPopoverTarget`, `setSelectedSegmentId`, `clearPopover`, `setCurrentItemId`, `handleWsEvent`, `reset`

API functions:

- `startRefine(projectId, wfId, nodeId)` → POST .../refine/{node_id}/start
- `doneRefine(projectId, wfId, nodeId)` → POST .../refine/{node_id}/done
- `correctRefine(projectId, wfId, nodeId, itemId, body)` → POST .../refine/{node_id}/items/{item_id}/correct

Register `window.__cozy.stores.refine`.

**Status:** done

### Step 2: ViewerHandle extensions

**Files:** `frontend/src/lib/viewer/types.ts` (edit), `frontend/src/lib/viewer/neuroglancer.ts` (edit)

New methods on ViewerHandle:

- `refreshLabelLayers()` — invalidates all cached `ChunkSource` objects via `chunkManager.memoize.map` to force chunk re-fetch.
- `enableEditMode(onRightClick, onSelect?)` — addParent EventActionMap to sliceView for mousedown0+2, reads `layer.displayState.segmentSelectionState`. Right-click → onRightClick(id,x,y) + onSelect(id). Left-click → onSelect(id). Also blocks browser contextmenu.
- `disableEditMode()` — remove parent EventActionMap.
- `flashSegment(segmentId, r, g, b, ms)` — temporary color flash via segmentStatedColors.

**Status:** done

### Step 3: Edit mode entry + ExplorerView toolbar

**Files:** `frontend/src/components/explorer-view.tsx` (edit), `frontend/src/hooks/use-backend.ts` (edit)

- Pencil icon in toolbar: shown when labels layer present + workflow cell selected + cell status complete
- Click → toggles edit mode: `useRefineStore.start()` or `useRefineStore.done()` depending on current state
- Effect: when `refineActive` toggles, enable/disable edit mode on viewer
- WS routing: add `refine_correction_applied` → `useRefineStore.handleWsEvent`

**Status:** done

### Step 4: Contextual popover + Remove

**Files:** `frontend/src/components/refine-popover.tsx` (new), `frontend/src/components/explorer-view.tsx` (edit)

Popover:

- Absolutely positioned over NG container using `popoverTarget.x/y`
- [Remove] button → flash red (set segmentStatedColors to red packed RGBA for 200ms, restore), call store.removeSegment, dismiss
- [Edit boundary] button → disabled with tooltip "Coming in Stage 4"
- Dismiss: click-away, Esc

Refresh coordination:

- Store has `lastCorrectionSeq` (incremented on each correction)
- ExplorerView watches `lastCorrectionSeq` in an effect → calls `handleRef.current.refreshLabelLayers()`
- Keeps store free of viewer references

**Status:** done

### Step 5: Config tab Edit section

**Files:** `frontend/src/components/refine-edit-section.tsx` (new), `frontend/src/components/workspace.tsx` (edit)

RefineEditSection:

- Selected segment id (from refine store)
- Progress bar: `trainableCount / threshold`
- Help text: "Add or edit at least N objects across 2+ images"
- Session summary: list corrected items with counts
- Done button → `useRefineStore.done()`

Workspace changes:

- Render `RefineEditSection` above `NodeConfigPanel` when refine active + selected node matches
- Run button: `disabled={running || blockingErrors > 0 || refineActive}`
- Update `useHandle` for `workspace.run`: `enabled: !running && blockingErrors === 0 && !refineActive`

**Status:** done

### Step 6: Keyboard shortcuts

**Files:** `frontend/src/components/explorer-view.tsx` (edit)

Keydown listener (active only during edit mode):

- `Delete` / `Backspace`: if popoverTarget exists, remove that segment
- `Esc`: if popover open → clearPopover. Else → done (exit edit mode)

**Status:** done

### Step 7: Testing handles + data-testid

Handles (useHandle calls):


| Handle ID                   | Component                    | Action                        | Enabled                  |
| --------------------------- | ---------------------------- | ----------------------------- | ------------------------ |
| `refine.start`              | ExplorerView                 | Toggle edit mode (enter/exit) | Seg3D complete OR active |
| `refine.done`               | RefineEditSection            | Exit edit mode                | refine active            |
| `refine.removeSegment`      | RefinePopover / ExplorerView | Remove popover target         | popoverTarget exists     |
| `viewer.refreshLabelLayers` | ExplorerView                 | Force label re-fetch          | labels present           |


data-testid attributes:


| testid                        | Element                         |
| ----------------------------- | ------------------------------- |
| `explorer.editMode`           | Pencil icon button              |
| `refine.popover`              | Popover container               |
| `refine.popover.remove`       | Remove button                   |
| `refine.popover.editBoundary` | Edit boundary button            |
| `refine.editSection`          | Config tab edit section wrapper |
| `refine.progress`             | Progress bar                    |
| `refine.sessionSummary`       | Session summary list            |
| `refine.done`                 | Done button                     |


**Status:** done

---

## File Change Summary


| File                                              | Change                                                  |
| ------------------------------------------------- | ------------------------------------------------------- |
| `frontend/src/stores/refine.ts`                   | **New**                                                 |
| `frontend/src/components/refine-popover.tsx`      | **New**                                                 |
| `frontend/src/components/refine-edit-section.tsx` | **New**                                                 |
| `frontend/src/lib/api.ts`                         | Add 4 refine API functions                              |
| `frontend/src/lib/viewer/types.ts`                | Add refreshLabelLayers, enableEditMode, disableEditMode |
| `frontend/src/lib/viewer/neuroglancer.ts`         | Implement the 3 new methods                             |
| `frontend/src/components/explorer-view.tsx`       | Pencil icon, edit mode effects, popover host, shortcuts |
| `frontend/src/components/workspace.tsx`           | Run guard, edit section                                 |
| `frontend/src/hooks/use-backend.ts`               | Route refine WS events                                  |


No backend changes needed — Stage 1 is complete.

---

## Technical Notes

### Popover positioning

The popover is absolutely positioned inside ExplorerView's container div (not NG's container). On segment click, the EventActionMap handler provides `clientX/Y` from the MouseEvent. Convert to container-relative coords via `container.getBoundingClientRect()`. Store these in `popoverTarget.x/y`.

### Flash animation

To flash a segment red on remove:

1. Get the segmentation layer's `segmentStatedColors` map
2. Store the current color for the segment ID
3. Set to red packed RGBA: `packRgba(255, 60, 60, 255)`
4. After 200ms timeout, restore original color (or remove the override to fall back to palette)

### refreshLabelLayers without URL change

NG's `ChunkManager` uses a `StringMemoize` to cache `ChunkSource` instances by URL+options. `restoreState` with the same URLs is a no-op — it reuses the cached sources. The fix: iterate `viewer.chunkManager.memoize.map` and call `invalidateCache()` on each entry, which sends an RPC to the chunk worker to re-queue all chunks. The browser then makes conditional GET requests (ETag). Unchanged chunks get 304, modified chunks get fresh data. Backend serves `no-cache` + ETag during active edit sessions (Stage 1).

### Edit mode and item navigation

When user clicks a different item in the batch table during edit mode:

- `useRefineStore.currentItemId` updates
- Popover dismisses (different item = different context)
- Edit mode stays active (same node, different item)
- The viewer shows the new item's data.zarr with fresh chunks

### Store↔Viewer communication pattern

The store NEVER holds a viewer reference. Communication is one-directional via effects:

- Store state change → React effect in ExplorerView → ViewerHandle method call
- NG event (click) → EventActionMap callback → store action

This matches the existing pattern (viewer store → effects → handleRef.current).

---

## Implementation History

### v1 — Initial implementation

All deliverables D1–D11 implemented. Edit mode, popover, remove interaction, config section, keyboard shortcuts, and WS routing all functional. Two known issues: viewer did not visually refresh after remove, and backend logged redundant corrections for already-removed segments.

### v2 — Fix viewer refresh after remove (D3, D6)

**Root cause:** `refreshLabelLayers()` called `viewer.state.restoreState(viewer.state.toJSON())`, which is a no-op. NG's `ChunkManager.memoize` (`StringMemoize`) globally caches `ChunkSource` objects keyed by URL+options. Restoring identical state reuses the cached, stale sources — no chunk re-fetch occurs.

**Approaches that failed:**
- `restoreState` with same state JSON — no-op
- Iterating `managedLayer.layer.renderLayers` for `ChunkSource` — `getSources()` requires internal NG options
- Two-phase `restoreState` (remove layers then re-add) — `StringMemoize` still holds cached sources

**Fix:** Directly iterate `viewer.chunkManager.memoize.map` and call `invalidateCache()` on each cached `ChunkSource`. This sends RPCs to the chunk worker to re-queue all chunks for re-download. Combined with backend `Cache-Control: no-cache` + ETag, modified chunks are served fresh.

**Files changed:**
- `frontend/src/lib/viewer/neuroglancer.ts` — rewrote `refreshLabelLayers()` to use memoize map invalidation
- `backend/src/backend/refine.py` — skip logging + state update when `correct_remove` finds no voxels to zero (prevents redundant corrections)
- `backend/tests/test_refine.py` — updated `test_remove_nonexistent_label` to match new behavior (`correction_id: None`, no log entry created)

**Tests:** T4 and T7 now green. All 12 tests pass.