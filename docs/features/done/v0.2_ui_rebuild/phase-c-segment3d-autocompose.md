# Phase C — Segment3D + Auto-Compose View Specs

**Depends on:** Phase B (workflow infrastructure, per-item runner)

**Goal:** Build the Segment3D node with Cellpose backend. Implement auto-compose view spec resolution so segmentation results display as colored overlays on the input volume. Enable fast sample-to-sample navigation with camera preservation.

---

## Key Decisions

**Segment3D is model-agnostic.** The `model` enum (Cellpose for V1) selects the backend. Model-specific parameters use conditional visibility (`visible_when`). Adding StarDist later means adding an enum option and a parameter block, not a new node type.

**GPU auto-detection with CPU fallback.** Cellpose checks for CUDA and MPS via PyTorch. If no GPU is available, falls back to CPU with a toast warning about expected runtime. No configuration needed from the user.

**Labels are written as int32 OME-Zarr.** Neuroglancer's segmentation layer type automatically assigns distinct colors per label ID. No custom coloring logic needed.

**View spec resolution: frontend-driven from cached data.** The workflow state endpoint (built in Phase B) already returns output Zarr paths per cell. Node schemas (fetched once at startup) include DEFAULT_VIEW templates. The frontend combines these locally: it reads the template's layer structure (types, opacities, graph-relative references like `"input.volume"`), resolves references to concrete Zarr paths using the cell data from the workflow state, and constructs view specs without a per-click backend call. If this approach proves insufficient for complex topologies, a server-side fallback endpoint can be added later.

**View spec diffing for fast navigation.** When navigating between samples, the frontend compares old and new view specs. If the layer structure is identical (same count, same types) and only URLs changed, it swaps neuroglancer layer sources without destroying camera state. If structure changed, a full viewer rebuild is needed.

**Viewer handle extended with source swapping.** The viewer abstraction layer gets a method to update an existing layer's source URL without touching other state. This is the critical piece for the 2-second review flow.

**LABELS thumbnails need upstream context.** Generating a colored-mask-on-volume thumbnail requires both the label output and the upstream input volume. The runner must pass the node's `inputs` graph edges (or the resolved upstream output paths) to the thumbnail generator so it can find the volume to use as backdrop.

---

## Constraints

- View spec resolution must work for any graph topology, not just DataLoader → Segment3D.
- Camera preservation during source swapping is critical for the review UX. Test with rapid arrow-key navigation.
- The existing `visible_when` system in the config panel already handles conditional params — verify it works with Segment3D's schema.
- **Model download on first run.** Cellpose downloads model weights (~50–200 MB) on first use. This must report progress to the user — intercept or surface download status via WebSocket progress events. A frozen UI during silent download is unacceptable.
- **OOM and runtime errors.** Cellpose OOM must be caught and surfaced as a user-readable error (not a raw traceback). The error message should suggest actionable next steps (e.g., "Try CPU mode" or "Reduce volume size"). This is part of the general execution error handling, not a separate system.

---

## Phase Goals

At the end of Phase C, a user can:

1. Add a Segment3D node to the graph, wire it to DataLoader, and configure Cellpose parameters
2. Run the pipeline and see a 3D segmentation overlay (colored labels on the input volume) in the viewer
3. Navigate between samples using arrow keys or table clicks — camera position and zoom preserved
4. See distinct colors per segmented object in all viewer panels (cross-sections + 3D)
5. See output thumbnails for segmentation (colored mask overlaid on volume MIP) in table cells
6. See model-specific parameters show/hide when switching the model selector

---

## Implementation Summary

### Cellpose Integration & API

Shipped with **Cellpose v3** (`>=3,<4`). v4 was initially attempted but only ships the large SAM-based `cpsam` model (~1.2 GB, 20+ min inference on typical volumes). v3 provides fast UNet models (`cyto3`, `cyto2`, `cyto`, `nuclei`) where downscaling yields proportional speedups. Key API: `CellposeModel(model_type=name, gpu=gpu)` with `z_axis=0` for 3D data and 3-value return unpacking.

`segment3d.py` exposes `cellpose_model` enum, `diameter`, `flow_threshold`, `cellprob_threshold`, `do_3D`, and `downscale` (1–8). Downscaling uses `scipy.ndimage.zoom` before inference and nearest-neighbor upscale after, cutting inference from minutes to seconds on large volumes.

### 3D Volume Rendering of Segments

Neuroglancer v2.41 doesn't support volume rendering on segmentation layers. Solved with a **dual-layer trick**: each `labels` spec emits both a `segmentation` layer (for slice overlays and segment picking) and a synthetic `image` layer with additive volume rendering and a GLSL shader that discards background (label=0) and renders segment voxels as semi-transparent blobs. `getImageLayer()` skips the synthetic layer so contrast controls still target the real image.

### Progress & Cancellation

- **Heartbeat thread** in `_run_cellpose`: daemon thread fires every 5s during `eval()`, sending elapsed-time progress messages ("Running segmentation... (1m 15s)").
- **Stop button**: backend stores a `threading.Event` per running workflow. `POST /cancel` sets it; runner checks `cancel.is_set()` between items and emits `workflow_cancelled`. Frontend swaps the Run button for a red Stop button while running.

### Info Tab

New **Info** tab in the right-side panel (alongside Config and Chat). Auto-activates on cell selection. Displays cell status, segment count (`num_labels` from output_meta), output shape with axis labels, data type, and total voxel count. Designed to be node-type-agnostic — any node's output_meta fields are shown.

### Auto-Compose View Specs

`resolveViewSpec` in `frontend/src/lib/view-spec.ts` reads `DEFAULT_VIEW` from node schemas, resolves graph-relative references (`input.volume`) to concrete Zarr URLs using workflow cell output_meta, and constructs multi-layer ViewSpecs. `swapLayerSources` in the viewer handle diffs layer structure and swaps URLs without destroying camera state when navigating between samples.
