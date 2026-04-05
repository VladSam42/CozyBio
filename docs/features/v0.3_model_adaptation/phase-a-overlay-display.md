# Phase A — Segmentation Overlay Display

**Goal:** Make segmentation overlays usable for quality assessment — adjustable opacity, colorblind-safe palette, H-peek.

---

## Key Decisions

**2D overlay opacity via segmentation layer alpha [Type 2] [Decided].** NG's `SegmentationUserLayer.displayState` exposes three alpha trackables — all confirmed in v2.41 source (`segmentation_display_state/frontend.ts`, `sliceview/volume/segmentation_renderlayer.ts`):

| Property | Default | Controls | How to set |
|---|---|---|---|
| `selectedAlpha` | 0.5 | 2D cross-section: alpha for segments in the visible set | `layer.displayState.selectedAlpha.value = N` |
| `notSelectedAlpha` | 0.0 | 2D cross-section: alpha for segments NOT in the visible set | `layer.displayState.notSelectedAlpha.value = N` |
| `objectAlpha` | 1.0 | 3D mesh/skeleton opacity (NOT relevant for current `(3D)` image layer) | `layer.displayState.objectAlpha.value = N` |

For the user-facing opacity slider: set `selectedAlpha` on the segmentation layer (controls 2D cross-section fill). These are `TrackableAlphaValue` (0–1 float) — setting `.value` triggers automatic redraw via `changed` signal.

The `LABELS_3D_SHADER` on the `(3D)` image layer has a separate hard-coded alpha of 0.6. Replace this by interpolating the current `labelOpacity` value into the shader string at layer creation time (in `setLayers`). The 3D shader alpha is baked once on creation and updated only on full layer rebuild — no per-slider-change shader rebuilds or `restoreState` calls. Both opacity paths are independent — 2D cross-section and 3D volume rendering are separate layers.

To find the segmentation layer at runtime: iterate `viewer.layerManager.managedLayers`, find the one where `layer.layer.displayState?.selectedAlpha` exists and name doesn't end with `" (3D)"`.

**Colorblind-safe palette via `segmentStatedColors` [Type 2] [Decided].** NG's default coloring is a hash-based HSV rainbow (`SegmentColorHash` in `segment_color.ts`) — saturated and not colorblind-safe. The 2D shader's color resolution order:

1. **`segmentStatedColors`** — per-segment `Uint64Map` of packed RGBA, checked first via GPU hash table
2. **`segmentDefaultColor`** — single fallback `vec3` for all segments without a stated color
3. **`segmentColorHash`** — hash-based HSV (current behavior)

Pre-compute a 32-color Oklab palette with low chroma (0.04–0.07). For each known segment ID, populate stated colors:

```typescript
const colorMap = layer.displayState.segmentationColorGroupState.value.segmentStatedColors;
for (const id of knownSegmentIds) {
  const c = PALETTE[Number(id) % 32]; // {r, g, b} each 0–255
  colorMap.set(BigInt(id), BigInt(c.r | (c.g << 8) | (c.b << 16) | (0xFF << 24)));
}
```

The 2D shader fully respects `segmentStatedColors` when the map is non-empty — confirmed in `segmentation_renderlayer.ts` (`SegmentStatedColorShaderManager` + `getMappedIdColor` GLSL function). Per-segment alpha can also be encoded in the packed RGBA; when `rgba.a > 0`, the stated alpha overrides `selectedAlpha`.

For the `(3D)` image layer: replace the `sin`-hash shader with a uniform palette array indexed by `id % 32`.

**Segment ID discovery via `max_label_id` in `output_meta` [Type 2] [Decided].** The palette requires knowing segment IDs to populate `segmentStatedColors`. Extend `output_meta` to include `max_label_id` (Segment3D already computes this as `masks.max()`). Frontend assigns `PALETTE[id % 32]` for IDs 1 through `max_label_id` when setting up label layers. No lazy population, no color pops.

**H-peek [Type 2] [Decided].** `keydown`/`keyup` listener on `H` toggles all label-related layers invisible via `managedLayer.setVisible(false)`. Already proven by existing `setLabelsVolumeVisible` in `ViewerHandle`. Purely transient — not persisted.

---

## Interaction Spike Results

Source investigation of NG v2.41 answers all four Phase B spike questions. **Result: Plan A (hybrid) — go.**

**1. Click-to-identify: YES.** NG continuously tracks the segment under the cursor via GPU picking. Every mouse move drives a pick request → `mouseState.pickedValue` → `LayerSelectedValues.update()` → `SegmentSelectionState.selectedSegment` (a `bigint`). This is readable at any time without triggering any action — no click needed for identification, just mouse position. `segmentSelectionState.hasSelectedSegment` is `true` whenever the cursor is over a labeled voxel.

**2. Freehand drawing: NO (natively).** NG annotation types: `POINT`, `LINE`, `AXIS_ALIGNED_BOUNDING_BOX`, `ELLIPSOID`, `POLYLINE`. No polygon (closed path), no freehand/lasso. `PlacePolylineTool` uses click-by-click vertex placement, not drag-drawing. **Mitigation:** Use an HTML overlay for drawing interactions (see Phase B).

**3. Custom input handlers: YES.** NG's `EventActionMap` supports parent maps with numeric priority. `viewer.inputEventBindings.sliceView.addParent(myMap, Number.POSITIVE_INFINITY)` overrides all default bindings. Reference: `SelectSegmentsTool` in `segment_select_tools.ts` binds `mousedown0`, reads `segmentSelectionState`, takes action per segment.

**4. Layer refresh: YES.** Calling `restoreState` with updated layer entries tears down `ChunkSource` objects for those layers and rebuilds them, triggering fresh chunk downloads. Combined with server-side conditional caching (ETag-based `no-cache` instead of `immutable`), only modified chunks re-transfer — unchanged chunks get a 304. Camera position preserved.

---

## Interface Contracts

- `ViewerHandle` gains: `setLabelOpacity(opacity: number)` — sets `selectedAlpha` on the 2D segmentation layer (a live trackable — no `restoreState`). The 3D shader alpha is set at layer creation time.
- `ViewerHandle` gains: `setLabelColors(colors: Map<bigint, {r: number, g: number, b: number}>)` — populates `segmentStatedColors` on the segmentation layer.
- `useViewerStore` gains: `labelOpacity: number` (default `0.25`). Persisted in `localStorage` viewer prefs.
- `ExplorerView` toolbar: opacity slider (shown when label layers are present). H-peek listener.
- No new backend endpoints.

---

## Constraints

- Must not break 3D volume rendering of labels — the `(3D)` layer remains, gains opacity control independently.
- Must not break segment picking (`segmentSelectionState`) — the `segmentation` layer stays.
- Same label ID must produce the same color deterministically across sessions and images.
- Background (label ID = 0) must be fully transparent in all modes.

---

## Risks

- **Stated colors map size.** Dense segmentations (1000+ labels) mean 1000+ entries in `segmentStatedColors`. The GPU hash table should handle this, but verify rendering performance with realistic label counts.

---

## Runner Refactor

**Goal:** Restructure `runner.py` into a plan/execute/orchestrate architecture. Prerequisite for Phase C (refine re-segmentation via `plan_single_node`). Also fixes broken `scope=column` and `scope=cell` execution.

**Current problems:**
- `_run_item` is a 135-line, 22-parameter function mixing scope filtering, param resolution, caching, execution, thumbnails, and expansion in one body.
- `outputs` and `upstream_keys` are mutable dicts passed by reference — the function is a method on a hidden object.
- `scope=column/cell` breaks: skipped upstream nodes don't run expansion, so sub-items are never discovered. Skipped nodes with no cached output cause downstream `RuntimeError`.
- `run_graph` (legacy) and `run_workflow` duplicate execution logic with different output paths and event shapes.

**Architecture: Plan → Execute → Orchestrate.**

Three separated responsibilities:

**1. Task planning** — determine which `(node, item)` pairs to run and in what order. Different execution modes produce different plans.
- `plan_workflow(scope, item_id, node_id)` — full or scoped. Reads `status.json` to discover expansion sub-items and pre-load upstream cache keys (no need to "run" skipped nodes).
- `plan_single_node(node_id, item_ids, skip_cache)` — for refine re-segmentation (Phase C) and any future "re-run one node on all items" needs.

**2. Task execution** — run a single `(node, item)` pair. Stateless given its inputs: resolve params → check cache (unless `skip_cache`) → invoke node function → return result. The reusable core.

**3. Orchestration** — iterate the plan, manage shared state (output results, upstream keys), send WebSocket events, handle cancellation.

**Key data types:**

```python
@dataclass
class Task:
    node_id: str
    item_id: str
    node_instance: dict        # recipe JSON
    node_class: type           # CozyNode subclass
    skip_cache: bool = False
```

**Scope fix:** The planner reads `status.json` to discover expansion sub-items upfront (they have status entries from their creation). It pre-populates upstream cache keys from stored `cache_key` values. The executor only sees tasks that actually need to run — no "skip and load from cache" logic interleaved with execution.

**Constraints:**
- Keep `run_workflow` as a thin wrapper calling `plan_workflow` → `Executor.run()` so router code doesn't change.
- `run_graph` (legacy non-workflow path) stays as-is — it's a separate simpler code path used only for the project-level graph, not worth unifying yet.
- `_make_progress`, `resolve_params`, `_topo_sort` remain as standalone helpers.
- Runner-injected kwargs (`project_root`, `node_id`, `output_dir`, `progress`) are added by the executor, not the planner. Node-specific concerns (e.g., which model weights to load) are handled by the node class itself — the executor doesn't know or care.

---

## Phase Goals

At the end of Phase A:

1. ✅ Adjust segmentation overlay opacity from 0–100% via a slider in the viewer toolbar
2. ✅ Hold H to temporarily hide the segmentation overlay, revealing the raw image
3. ✅ See perceptually distinct, colorblind-accessible label colors that don't wash out fluorescence channels
4. ✅ `scope=column` and `scope=cell` execution works correctly (including with expansion sub-items)
5. ✅ Runner architecture supports custom execution plans (prerequisite for Phase B/C)

---

## Implementation Log

### Goals 1–3: Overlay display (completed)

**New file: `frontend/src/lib/viewer/palette.ts`** — 32-color Oklab palette. Exports `LABEL_PALETTE` (Rgb[]), `PALETTE_GLSL` (GLSL array string for 3D shader), `packRgba()` using BigInt shifts to avoid signed 32-bit overflow.

**`frontend/src/lib/view-spec.ts`** — `resolveViewSpec` reads `output_meta.num_labels` into `ViewSpec.meta.numLabels`.

**`frontend/src/lib/viewer/neuroglancer.ts`**:
- `applyLabelColors(numLabels)` — populates NG `segmentStatedColors` Uint64Map for IDs 1–numLabels using palette.
- `applyLabelOpacity(opacity)` — sets `selectedAlpha.value` on 2D seg layer. `notSelectedAlpha` stays 0.0.
- `labels3dShader(alpha)` — generates GLSL with baked palette array and alpha. Rebuilt on `setLayers`.
- `setLayers` / `swapLayerSources` — `requestAnimationFrame` after `restoreState` reapplies `applyLabelOpacity` + `applyLabelColors`. Both accept `numLabels?`.
- `setLabelsVisible(visible)` — toggles only `(3D)`-suffixed layers (not 2D seg).
- `initViewer` — deletes `keyh`/`keyn` from `getDefaultGlobalBindings()` (NG parent map, not direct bindings). Remaps NG help to `control+keyh`.

**`frontend/src/lib/viewer/types.ts`** — `ViewerHandle` gained `setLabelOpacity`, `setLabelColors`. `setLayers`/`swapLayerSources` accept optional `numLabels`.

**`frontend/src/stores/viewer.ts`** — `labelOpacity` state (default 0.25), persisted in `localStorage` prefs. `ViewSpec.meta` includes `numLabels?`.

**`frontend/src/components/explorer-view.tsx`**:
- Opacity slider (Popover + Slider) in toolbar, wired to `useViewerStore.labelOpacity`, synced via `setLabelOpacity` effect.
- 3D label visibility toggle button.
- H-peek: `keydown` → `setLabelsVisible(false)` + `setLabelOpacity(0)`; `keyup` → restore both. Guards: `repeat`, modifier keys, input elements.

### Goals 4–5: Runner refactor (completed)

**`backend/src/backend/runner.py`** — replaced monolithic `_run_item` (22-param, 157-line function) with Plan/Execute/Orchestrate architecture. Deleted `_run_item` and `_should_skip`.

*Data types:* `Task` dataclass (`node_id`, `item_id`, `node_instance`, `node_class`, `skip_cache`, `extra_kwargs`). `ExecutionContext` dataclass (shared env: `project_root`, `project_id`, `workflow_id`, `root_sample_ids`, `send_event`, `cancel`).

*Planning:*
- `plan_workflow(project_id, project_root, workflow_id, registry, scope, item_id, node_id, skip_cache)` — iterates sorted nodes x active items. Scope-aware: in-scope pairs become `Task`s, out-of-scope pairs preloaded from `status.json`. `_discover_expansion()` reads expansion metadata and preloads sub-item outputs. Returns `(tasks, preloaded_outputs, preloaded_keys)`.
- `plan_single_node(...)` — Phase C hook. One `Task` per item, preloads upstream from `status.json`.
- `_in_scope()` accepts optional `downstream_nids` set for downstream inclusion.
- `_downstream_of(sorted_nodes, target_node_id)` — forward DAG traversal returning all strictly-downstream node IDs.

*Execution:* `WorkflowExecutor` class. `preload()` seeds `outputs`/`upstream_keys` from planner. `run(tasks)` emits `node_queued` events for all tasks upfront, then iterates with cancel checks. `_execute_task()` handles params, cache check (skippable), invocation, status writes, events, thumbnails, expansion. `_splice_expansion()` replaces parent-item tasks with sub-item copies. `_send()` enriches events with `project_id`/`workflow`.

*Public API:* `run_workflow()` unchanged signature + new `skip_cache: bool`. Thin wrapper: `plan_workflow` → `WorkflowExecutor.preload` → `WorkflowExecutor.run`.

**`backend/src/backend/routers/workflows.py`** — `RunWorkflowRequest` gained `skip_cache: bool`. Propagated through `run_workflow_endpoint` → `_run_workflow_and_broadcast` → `run_workflow`.

**`frontend/src/lib/api.ts`** — `RunScope` gained `skip_cache?: boolean`.

**`frontend/src/stores/graph.ts`** — `rerunNode` passes `skip_cache: true` with `scope: "column"`.

**`frontend/src/components/samples-panel.tsx`** — "Re-run column", "Re-run sample", "Re-run selected cell" all pass `skip_cache: true`. Added `queued` entry to `STATUS_ICON` (blue clock).

**`frontend/src/stores/workflow.ts`** — `handleWsEvent` handles `node_queued` → sets cell status `"queued"`. `getNodeAggregateStatus` treats `"queued"` as running.

**`frontend/src/hooks/use-backend.ts`** — `node_queued` added to WS event routing list.

**`backend/tests/test_runner.py`** — added `TestPlanWorkflow` (scope=all, expansion discovery, scope=column preloading, scope=column+expansion), `TestWorkflowExecutor` (basic execution, cancellation, preload), `TestPlanSingleNode` (skip_cache+extra_kwargs, parent upstream preloading). 15 total tests.
