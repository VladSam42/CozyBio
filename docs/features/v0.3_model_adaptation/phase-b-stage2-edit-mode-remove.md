# Phase B Stage 2: Edit Mode UI + Remove Tool

First user-visible feature. Wires frontend to Stage 1 backend.

**Phase goals covered:** 1 (enter edit mode), 2 (remove via popover), 4 (viewer refresh <500ms), 5 (progress in config tab), 10 (run button guard).

---

## Deliverables

| # | Deliverable | Goal |
|---|---|---|
| D1 | `useRefineStore` + API wrappers (start/done/correct/getState) | Foundation |
| D2 | Edit mode entry — pencil icon in ExplorerView toolbar, gated on Segment3D complete | 1 |
| D3 | `refreshLabelLayers()` on ViewerHandle — partial restoreState, camera preserved | 4 |
| D4 | NG click → segment ID — custom EventActionMap with `at:mousedown0`, reads `segmentSelectionState` | 2 |
| D5 | Contextual popover at click position: [Remove], [Edit boundary] (disabled) | 2 |
| D6 | Remove interaction — flash red 200ms, POST correct, refreshLabelLayers | 2, 4 |
| D7 | Config tab Edit section — progress bar, session summary, Done button | 5 |
| D8 | Edit mode exit — Done calls POST done, clears NG event map | 1 |
| D9 | Run button guard — disable while `useRefineStore.active` | 10 |
| D10 | Keyboard shortcuts — Delete/Backspace (remove), Esc (dismiss/exit) | 2 |
| D11 | WS routing — `refine_correction_applied` → useRefineStore | 5 |
| D12 | State recovery on reload — GET /state, rehydrate store | 8 |

---

## Test Plan

| ID | Deliverable | Description | Location | Status |
|----|---|---|---|---|
| T1 | D1 | Store snapshot reflects active/inactive, nodeId, trainable count | `window.__cozy.stores.refine` | red |
| T2 | D2 | `refine.start` handle enters edit mode, returns state with threshold | Handle: `refine.start` | red |
| T3 | D2 | Pencil icon visible only when Segment3D cell complete | `data-testid="explorer.editMode"` | red |
| T4 | D3 | `viewer.refreshLabelLayers` triggers chunk re-fetch, camera preserved | Handle: `viewer.refreshLabelLayers` | red |
| T5 | D4 | Click segment in edit mode → popoverTarget in store | `window.__cozy.stores.refine` | red |
| T6 | D5 | Popover shows Remove + disabled Edit Boundary when popoverTarget set | `data-testid="refine.popover"` | red |
| T7 | D6 | `refine.removeSegment` POSTs remove, refreshes layers, updates count | Handle: `refine.removeSegment` | red |
| T8 | D7 | Edit section visible in Config tab with progress bar when active | `data-testid="refine.editSection"` | red |
| T9 | D7 | Session summary shows per-item correction counts | `data-testid="refine.sessionSummary"` | red |
| T10 | D8 | `refine.done` exits edit mode, clears popover | Handle: `refine.done` | red |
| T11 | D9 | `workspace.run` handle disabled when refine active | `enabled: false` check | red |
| T12 | D11 | WS `refine_correction_applied` updates trainable count | Store subscription | red |
| T13 | D12 | After reload with active session, store rehydrates from GET /state | Manual flow | red |

---

## Spikes

### refreshLabelLayers (D3)

**Question:** Does partial `restoreState` on label layers force chunk re-fetch without resetting camera?

**Approach:** Existing `swapLayerSources` calls `viewer.state.restoreState(state)` with full state JSON — camera preserved. `refreshLabelLayers` does the same but doesn't change URLs — the `restoreState` call still tears down + rebuilds ChunkSource objects because NG can't diff layer entries. Browser conditional GETs (ETag) ensure only modified chunks re-transfer.

**Result:** _pending_

### EventActionMap click interception (D4)

**Question:** Does `sliceView.addParent(editMap, POSITIVE_INFINITY)` intercept clicks before NG defaults? How to get screen coordinates?

**Approach:** Phase A spike confirmed EventActionMap priority works. The handler receives an `ActionEvent` — NG event system wraps the native `MouseEvent`. Need to verify access to `event.mouseEvent.clientX/Y` or use the dispatching element's bounding rect + event offset.

**Result:** _pending_

---

## Implementation Steps

### Step 1: Store + API layer

**Files:** `frontend/src/stores/refine.ts` (new), `frontend/src/lib/api.ts` (edit)

Store shape:
```
active, nodeId, currentItemId, round, threshold, minImages,
trainableCount, correctedItems, popoverTarget,
lastCorrectionId (counter for refresh trigger)
```

Actions: `start`, `done`, `removeSegment`, `setPopoverTarget`, `clearPopover`, `handleWsEvent`, `recover`, `reset`

API functions:
- `startRefine(projectId, wfId, nodeId)` → POST .../refine/{node_id}/start
- `doneRefine(projectId, wfId, nodeId)` → POST .../refine/{node_id}/done
- `correctRefine(projectId, wfId, nodeId, itemId, body)` → POST .../refine/{node_id}/items/{item_id}/correct
- `getRefineState(projectId, wfId, nodeId)` → GET .../refine/{node_id}/state

Register `window.__cozy.stores.refine`.

**Status:** pending

### Step 2: ViewerHandle extensions

**Files:** `frontend/src/lib/viewer/types.ts` (edit), `frontend/src/lib/viewer/neuroglancer.ts` (edit)

New methods on ViewerHandle:
- `refreshLabelLayers()` — restoreState on full state to force ChunkSource rebuild for label layers. Re-apply opacity + colors in rAF.
- `enableEditMode(cb: (segmentId: number, x: number, y: number) => void)` — addParent EventActionMap to sliceView, reads segmentSelectionState on mousedown0, calls cb with screen coords.
- `disableEditMode()` — remove parent EventActionMap.

**Status:** pending

### Step 3: Edit mode entry + ExplorerView toolbar

**Files:** `frontend/src/components/explorer-view.tsx` (edit), `frontend/src/hooks/use-backend.ts` (edit)

- Pencil icon in toolbar: shown when labels layer present + workflow cell selected + cell status complete
- Click → `useRefineStore.start()` → `enableEditMode(onSegmentClick)`
- Effect: when `refineActive` toggles, enable/disable edit mode on viewer
- WS routing: add `refine_correction_applied` → `useRefineStore.handleWsEvent`

**Status:** pending

### Step 4: Contextual popover + Remove

**Files:** `frontend/src/components/refine-popover.tsx` (new), `frontend/src/components/explorer-view.tsx` (edit)

Popover:
- Absolutely positioned over NG container using `popoverTarget.x/y`
- [Remove] button → flash red (set segmentStatedColors to red packed RGBA for 200ms, restore), call store.removeSegment, dismiss
- [Edit boundary] button → disabled with tooltip "Coming in Stage 4"
- Dismiss: click-away, Esc

Refresh coordination:
- Store has `lastCorrectionId` (incremented on each correction)
- ExplorerView watches `lastCorrectionId` in an effect → calls `handleRef.current.refreshLabelLayers()`
- Keeps store free of viewer references

**Status:** pending

### Step 5: Config tab Edit section

**Files:** `frontend/src/components/refine-edit-section.tsx` (new), `frontend/src/components/workspace.tsx` (edit)

RefineEditSection:
- Progress bar: `trainableCount / threshold`
- Help text: "Add or edit at least N objects across 2+ images"
- Session summary: list corrected items with counts
- Done button → `useRefineStore.done()`

Workspace changes:
- Render `RefineEditSection` above `NodeConfigPanel` when refine active + selected node matches
- Run button: `disabled={running || blockingErrors > 0 || refineActive}`
- Update `useHandle` for `workspace.run`: `enabled: !running && blockingErrors === 0 && !refineActive`

**Status:** pending

### Step 6: Keyboard shortcuts

**Files:** `frontend/src/components/explorer-view.tsx` (edit)

Keydown listener (active only during edit mode):
- `Delete` / `Backspace`: if popoverTarget exists, remove that segment
- `Esc`: if popover open → clearPopover. Else → done (exit edit mode)

**Status:** pending

### Step 7: State recovery on reload

**Files:** `frontend/src/components/workspace.tsx` (edit)

On workspace mount + workflow activation:
- For each Segment3D node in nodeInstances, call `getRefineState()`
- If any returns `active: true`, call `useRefineStore.recover()` to rehydrate

**Status:** pending

### Step 8: Testing handles + data-testid

Handles (useHandle calls):

| Handle ID | Component | Action | Enabled |
|---|---|---|---|
| `refine.start` | ExplorerView | Enter edit mode | Seg3D complete + not active |
| `refine.done` | RefineEditSection | Exit edit mode | refine active |
| `refine.removeSegment` | RefinePopover / ExplorerView | Remove popover target | popoverTarget exists |
| `viewer.refreshLabelLayers` | ExplorerView | Force label re-fetch | labels present |

data-testid attributes:

| testid | Element |
|---|---|
| `explorer.editMode` | Pencil icon button |
| `refine.popover` | Popover container |
| `refine.popover.remove` | Remove button |
| `refine.popover.editBoundary` | Edit boundary button |
| `refine.editSection` | Config tab edit section wrapper |
| `refine.progress` | Progress bar |
| `refine.sessionSummary` | Session summary list |
| `refine.done` | Done button |

**Status:** pending

---

## File Change Summary

| File | Change |
|---|---|
| `frontend/src/stores/refine.ts` | **New** |
| `frontend/src/components/refine-popover.tsx` | **New** |
| `frontend/src/components/refine-edit-section.tsx` | **New** |
| `frontend/src/lib/api.ts` | Add 4 refine API functions |
| `frontend/src/lib/viewer/types.ts` | Add refreshLabelLayers, enableEditMode, disableEditMode |
| `frontend/src/lib/viewer/neuroglancer.ts` | Implement the 3 new methods |
| `frontend/src/components/explorer-view.tsx` | Pencil icon, edit mode effects, popover host, shortcuts |
| `frontend/src/components/workspace.tsx` | Run guard, edit section, state recovery |
| `frontend/src/hooks/use-backend.ts` | Route refine WS events |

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

The key insight: `restoreState` tears down and recreates `ChunkSource` objects for every layer in the restored state. Even if URLs haven't changed, NG doesn't diff — it rebuilds. The browser then makes conditional GET requests (ETag). Unchanged chunks get 304, modified chunks get new data. Backend serves `no-cache` + ETag during active edit sessions (Stage 1).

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
