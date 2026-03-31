# CozyBio — UI Rebuild Plan

## Context

CozyBio has a working foundation: DataLoader node, SliceVolume node, neuroglancer-based 3D viewer with custom controls, node graph canvas with execution caching, and a project/start-screen UI. The next step is to refactor the UX toward a **demoable end-to-end pipeline** that would make a biologist sit up: load confocal data, segment nuclei in 3D, measure per-object stats, review results, and export.

Informed by our product discovery (three interviewed researchers, 6 published paper analyses) and design analysis of DaVinci Resolve, Houdini TOPs, and game engine visual scripting.

---

## Target Demo

**An interviewed researcher's pNF1 drug resistance workflow, end-to-end in CozyBio.**

Current process: load confocal z-stacks of drug-treated pNF1 tumor cells, manually count "intact, spherical, evenly stained nuclei" by hand in Volocity ($10K+), switch to ImageJ for fluorescence intensity quantification. Two expensive tools, entirely manual, not reproducible.

**CozyBio demo:** Import 5 tumor spheroid z-stacks → run 3D segmentation → measure per-object fluorescence → review results sample-by-sample → export CSV. Three nodes, one canvas, zero code.

**Demo data:** Zenodo LN18 spheroid LSFM dataset (doi: 10.5281/zenodo.11636385). Cell Tracking Challenge Fluo-N3DH-CE for quick iteration.

---

## Core Concepts

**Sample** — A single BioIO-readable entity (one .czi, .tif, .nd2 file, or one .ome.zarr directory). The atomic unit of data.

**Workflow** — Binds a processing recipe (the node graph) to a set of samples and tracks execution state across all resulting work items. The node graph defines an abstract pipeline for one sample; the workflow instantiates it across many.

**Work Item** — The unit of tracking within a workflow, identified by `(sample_id, sub_index)`. Before any 1→N expansion, each sample has one work item with `sub_index = 0`. After an expansion node (e.g., SliceVolume producing N slices from one volume), new work items are created: `(sample_id, 0), (sample_id, 1), ...`. Each work item independently tracks per-node execution status, parameter overrides, cache keys, and output locations. Downstream nodes execute once per work item. Each sub-item supports independent overrides and caching.

V1 constraint: maximum one expansion point per workflow, enforced at graph validation. Nested expansion requires chaining workflows.

---

## Architectural Decisions

### 1. Layout: All Views Always Visible

The current tabbed Explorer/Graph forces the user to choose between seeing their data and seeing their pipeline. Biologists need both simultaneously: the graph tells them what the pipeline does; the viewer shows what it did to the current sample.

**New layout (DaVinci Resolve-inspired):**

```
┌──────────┬────────────────────────────────────┬──────────────┐
│          │          Viewer (top)               │              │
│ Project  │                                    │  Node Config │
│ Tree     │────────────────────────────────────│  / Properties│
│          │                                    │              │
│  · data  │   Workflow Table / Graph Canvas     │  Recipe      │
│  · wf1   │   (bottom, resizable/switchable)   │  defaults    │
│  · wf2   │                                    │  + overrides │
│          │                                    │              │
└──────────┴────────────────────────────────────┴──────────────┘
Chat: toggleable slide-out overlay
```

- **Project tree** (narrow, ~200px) shows all project data items and workflow entries. Click a workflow to switch context (like selecting a timeline in DaVinci). Drag samples from the tree into the workflow table to add them.
- **Center** is split vertically: neuroglancer viewer (top) and a bottom area that holds the workflow table and/or graph canvas (resizable, switchable emphasis depending on work phase).
- **Right panel** shows config for the selected node. Recipe defaults with override section when a specific work item is selected.
- **Chat** becomes a slide-out drawer, not a permanent panel. Direct manipulation is the primary interaction for the demo; agent integration is designed-for but not the focus.

### 2. Sample Pool & Import-Time Conversion

Data enters the project through the **sample pool**. When files are imported (drag-and-drop or file picker), the backend converts directly to OME-Zarr:

1. BioIO reads the uploaded file, extracts metadata (axes, shape, dtype, channels, pixel sizes)
2. Volume is converted to OME-Zarr in `pool/{sample_id}/`
3. A MIP thumbnail is generated
4. `meta.json` stores the original filename and extracted metadata

No raw copy is kept in the project. The pool Zarr is the single on-disk representation. The original file remains wherever the user has it. This avoids doubling storage for every sample.

This happens at import time, not at DataLoader execution. Benefits:

- Pool always shows real thumbnails, not loading placeholders
- Previewing samples in the viewer is instant (Zarr is already chunked)
- DataLoader reads pre-converted Zarr — no redundant conversion

**"Open folder" buttons.** Every project-level panel (pool, workflow table, project header) includes a folder icon button that opens the OS file manager at the relevant path. Users can always examine and manage their data outside CozyBio.

**Sample ID collision:** The sample_id is derived from the filename stem (slugified). On collision (e.g., two files named `organoid_001.tif` from different folders), an auto-incrementing suffix is appended: `organoid_001`, `organoid_001_2`, `organoid_001_3`.

**DataLoader is also refactored in Phase A.** Since Phase A builds the import pipeline, the DataLoader is updated at the same time to read from pool Zarr. Its `source` param is removed; channel selection becomes the main parameter.

### 3. Workflow-First Design

There is no standalone "playground" mode. Even when tuning a recipe on a single sample, the user is working within a workflow with one sample. This means:

- The workflow infrastructure (storage, runner, table) is the foundation, not a later add-on
- A new project starts with the sample pool; creating a workflow is the entry to processing
- The three work phases (Build, Batch+Review, Export) are emphasis states of the same workflow, not separate modes

**Creating a workflow is one action, not a ceremony.** User selects samples in the project tree, clicks "New Workflow" (or drags samples into the workflow table area). A workflow is auto-created with a generated name ("Workflow 1"). No naming dialog — the user can rename later from the project tree. The table populates with the selected samples.

**Single-sample experience:** When a workflow has one sample, the table shows one row. The experience is: add nodes to the graph, configure, run, view the result. The table adds minimal overhead but is already in place when the user adds more samples.

**Workflow references pool samples by ID.** The `workflow.json` stores a list of pool sample IDs, not copies of sample data. Adding or removing samples from a workflow is a reference operation — drag from the project tree into the table. If a pool sample is deleted while referenced by a workflow, those work items are marked as orphaned (warning state in the table). Samples can be added to an existing workflow at any time.

**Switching between workflows.** Clicking a workflow in the project tree switches the active context: the table shows that workflow's samples, the graph shows its recipe, and the config panel reflects its nodes. Like switching timelines in DaVinci.

**DataLoader auto-creation.** When a workflow is created, the backend creates a DataLoader node in the workflow's graph directory and includes it in the returned workflow state. The frontend discovers and renders it on the canvas — no special frontend creation logic needed.

### 4. Per-Item Parameter Overrides

Overrides are foundational, not a later addition. Any work item can have custom parameters for any node. **Any parameter in the node schema can be overridden per work item** — numeric values, enum selections (e.g., switching the segmentation model for one difficult sample), boolean flags, all of it.

- Overrides are stored as a **sparse delta** — only changed params, not a full copy
- At execution, params are merged: node definition defaults → recipe values → work item overrides
- Cache key is computed from the final resolved params, so two items with identical resolved params share cache keys regardless of whether values came from recipe or override
- **Recipe change** invalidates all items without an override for that param
- **Override change** invalidates only that item

Per-item overrides are the primary correction mechanism. When automated results are wrong for a specific sample, the user flags it, adjusts parameters for that sample, and re-runs. Manual mask editing (paint, split, merge) is deferred — overrides handle the common case of parameter tuning per sample.

**UX:** The config panel (right) shows two sections: "Recipe" (applies to all items) and "Override" (visible when a specific table cell is selected, shows recipe default with toggle to customize).

### 5. View Spec: The Contract Between Nodes and the Viewer

When the user clicks a workflow table cell, what should the viewer show? A segmentation node should show the label mask overlaid on the input volume. A measurement node should show the labels colored by a metric.

**View specs** solve this. Each node definition declares a DEFAULT_VIEW that describes what layers the viewer should display, using graph-relative references (e.g., "the upstream volume input" and "this node's label output"). The system resolves these references to concrete Zarr URLs for the specific work item.

The viewer only receives Zarr URLs and layer types — it never knows about graph topology. This decouples nodes from the viewer and enables a future ComposeView node where users manually wire viewer layers.

**Resolving view specs efficiently (open question).** The recommended starting point: the workflow state endpoint includes output Zarr paths per cell, and the node schema (fetched once at startup) includes the DEFAULT_VIEW template. The frontend combines these locally to construct view specs — no per-click backend call. If this proves insufficient for complex graph topologies, add a server-side resolution endpoint later. Precomputing everything is also undesirable with 500+ cells. Profile and decide during implementation.

**Fast sample navigation:** When the user arrows between samples, the view spec structure stays the same but Zarr URLs change. The viewer diffs old vs. new: if only sources changed, swap data without resetting camera. This is critical for the 2-second-per-sample review flow.

### 6. Status & Review Model

Each work item's status for each node follows: **pending → running → done → reviewed / flagged → error**. "Blocked" is derived: a cell is blocked if any upstream cell isn't done. On re-run, status transitions from error/flagged to **running** (not to pending — the error message stays visible until execution actually begins).

**Three work phases** (not separate screens — emphasis states of the same layout):

- **Build:** Single sample, graph canvas is focus. Add nodes, configure, run, inspect, adjust, re-run.
- **Batch + Review:** All samples added, "Run All." Table and viewer take center stage. Enter review mode on a column: navigate items with arrow keys, approve (Enter), flag (F), override (O). 2 seconds on good samples, pause on bad ones.
- **Export:** Review aggregate measurements across all samples. Export merged CSV.

**Re-run scopes.** The run API accepts a scope: run everything, one work item (full pipeline), one node across all items, or one cell (one item × one node). The UI exposes this via: "Run All" button, context menu on cells (re-run cell), context menu on rows (re-run sample), context menu on column headers (re-run stage). "Re-run failed" and "Re-run flagged" are filtered variants.

### 7. Node Contract

Nodes currently receive `project_root` and `node_id` and compute their output path as `project_root / "outputs" / node_id`. With per-item workflow outputs, this path changes.

**The node function signature gains an `output_dir` parameter.** The runner provides the correct output directory for each execution context. Nodes that produce new data write to `output_dir` instead of computing paths themselves. `project_root` and `node_id` remain available for other purposes (e.g., reading pool data). This is an additive change — existing node code just replaces its hardcoded path computation with the provided `output_dir`.

**Zero-copy read nodes** (DataLoader, SliceVolume, future composition nodes) do not write to `output_dir`. They return `output_meta` containing references (Zarr paths + selection rules like channel index or slice coordinates). The runner resolves these references when providing inputs to downstream nodes. This follows the zero-copy principle described in section 10.

### 8. Project Folder Structure

```
my-experiment/
  cozybio.json
  pool/                              # Imported samples (Zarr + thumbnails)
    organoid_001/
      data.zarr/
      meta.json                      # original_filename, axes, shape, dtype, channels, pixel_sizes
      thumb.png
  workflows/
    viability/
      workflow.json                  # Name, sample ID list, timestamp
      graph/                         # Node instance JSONs (the recipe)
        dataloader_1.json
        segment3d_1.json
      items/
        organoid_001__0/             # Work item: sample_id=organoid_001, sub_index=0
          status.json
          overrides.json
          segment3d_1/               # Only compute nodes produce output dirs
            labels.zarr/
            thumb.png
        organoid_001__1/             # After expansion (e.g., SliceVolume)
          ...
```

No `data/` directory — the pool Zarr is the single on-disk representation of each sample. Zero-copy read nodes (DataLoader, SliceVolume) do not create output directories; they store references in `output_meta`. Only nodes that compute new data (Segment3D, MeasureObjects) write to the work item's output directory.

Work item directories are named `{sample_id}__{sub_index}`. Before expansion, all items have `__0`. After an expansion node, new items appear with incrementing sub_index.

### 9. Thumbnails

Two tiers, generated automatically:

- **Import thumbnails** — MIP across Z (or the image itself for 2D), generated during pool import. Displayed in the pool grid. Never invalidated.
- **Output thumbnails** — Generated by the runner after each node completes. For IMAGE output: MIP. For LABELS output: colored mask overlaid on input volume MIP. Displayed in workflow table cells. Invalidated when output is re-run.

**LABELS thumbnails need upstream context.** Generating a colored-mask-on-volume thumbnail requires both the label output and the upstream input volume. The runner must pass enough graph context to the thumbnail generator — either the upstream output paths derived from the node's `inputs` edges, or the resolved view spec.

**Constraint:** Thumbnail generation must not load the full volume into memory. Stream slice-by-slice MIP.

### 10. Disk Space & Zero-Copy Principle

**Foundational rule: if a node doesn't compute or transform data — only reads, slices, selects, or composes — it stores the reading rules, never a data copy.** This mirrors how video editing software handles media: edits are stored as instructions, not as duplicated footage. Zarr's chunked architecture makes this efficient — downstream nodes can read specific channels, slices, or regions from an upstream Zarr without copying the whole volume.

Each sample gets a pool Zarr plus per-workflow output Zarrs only for nodes that produce new data. Nodes that only select or rearrange data (DataLoader, SliceVolume, future ComposeView) store references in their `output_meta` instead of writing new Zarrs. Downstream nodes receive resolved references and read from the source Zarr directly.

**Concrete example:** DataLoader selects channel 0 from a 4-channel pool Zarr. Its `output_meta` is `{zarr_path: "../../pool/sample_001/data.zarr", channel: 0}`. Segment3D receives this reference and reads channel 0 from the pool Zarr. No intermediate Zarr is written.

Disk space constraints:

- **No raw copy at import.** Pool Zarr is the single on-disk representation. Original files stay wherever the user has them.
- **DataLoader is zero-copy.** Output is a reference (zarr_path + channel index), not a new Zarr.
- **Shared pool Zarr.** Multiple workflows referencing the same pool samples share the single pool Zarr — no duplication across workflows.
- **Cleanup on workflow deletion.** Deleting a workflow removes its entire `items/` directory.
- **Lazy output retention** (future). Only keep outputs that downstream nodes or the user actively need. Intermediate outputs could be re-computed on demand.

---

## Nodes to Build

**Segment3D** (segmentation) — Model-agnostic 3D instance segmentation. A `model` enum selects the backend (Cellpose for V1, StarDist later). Model-specific parameters are shown/hidden via conditional visibility. Input: IMAGE (via edge). Output: LABELS (int32 OME-Zarr). Declares GPU resource. Falls back to CPU if no GPU.

Named for the task, not the model. Adding a new segmentation model means adding an enum option and a conditional parameter block, not a new node type.

**MeasureObjects** (measurement) — Unified per-object measurement. Takes LABELS (required) and a single optional IMAGE input for intensity stats. Always computes morphology from the mask: volume, surface area, sphericity, solidity, centroid, bounding box. When the intensity input is connected, computes per-object intensity stats: mean, median, max, min. Output: TABLE (CSV with one row per object).

Replaces the originally planned MeasureIntensity, ClassifyViability, and MeasureMorphology as separate nodes. For V1, one intensity channel is sufficient. Multi-channel measurement can be done by adding the node twice with different inputs, or by extending to indexed inputs (intensity_0, intensity_1) later. The current node definition system does not support variadic inputs.

**DataLoader** (refactored in Phase A) — Zero-copy read node. Does not handle file discovery or Zarr conversion. Reads from the pool's pre-converted Zarr via reference (zarr_path + channel index in `output_meta`). Main param: channel selection. The workflow's sample list determines what to load; DataLoader's params determine how. No output Zarr is written — downstream nodes read directly from the pool.

### Export (UI action, not a node)

Export is a UI action, not a pipeline node. MeasureObjects writes a per-item CSV during execution. The UI provides:

- **"Download CSV" on a MeasureObjects column header** — downloads that item's CSV
- **"Export All" in the workflow toolbar** — a backend endpoint merges per-item CSVs into a single file with a sample_id column prepended and returns it as a download

---

## Key UX Flows

### Import & Preview

User drags .tif files onto the pool area or uses the import button. Each file shows a progress indicator (uploading → converting → ready). Thumbnails appear in the project tree as each completes. User clicks a sample in the tree to preview it in the neuroglancer viewer. They can import more files at any time. An "open folder" button opens the project directory in the OS file manager.

### Create Workflow & Build Pipeline

User selects samples in the project tree (or "Select All"), clicks "New Workflow." A workflow is auto-created with a generated name and appears in the tree. The workflow table populates with N rows and one column (DataLoader auto-created). User adds nodes on the graph canvas: Segment3D, MeasureObjects. Wires connections. Configures parameters in the right panel. Runs on one sample to verify. Iterates.

### Batch Run & Review

User clicks "Run All." The table populates with progress indicators as each sample completes. User clicks a column header (e.g., "Segment3D") to enter review mode. Arrow keys navigate between samples; the viewer swaps data while preserving camera position. Enter to approve, F to flag. Flagged samples can have overrides set and be re-run individually.

### Override & Re-run

User selects a flagged cell. The config panel shows the recipe defaults with an override toggle per field. User enables an override (e.g., diameter: 45 instead of recipe's 30), right-clicks → "Re-run Cell." Only that one cell re-executes. Context menus also available on rows (re-run sample) and column headers (re-run stage).

### Export

User clicks "Export All" in the workflow toolbar or "Download CSV" on a MeasureObjects column header. A merged CSV with all measurements across all samples downloads.

---

## What We're NOT Building Yet

- **Label painting and mask editing** (split, merge, paint) — Manual mask editing is deferred. Per-item parameter overrides are the correction mechanism: flag a bad result, override params, re-run. Architecture supports manual mask corrections later (immutable automated output + separate correction layer).
- **ComposeView node** — Auto-compose covers all demo needs.
- **Agent-driven workflow creation** — Chat panel exists as a slide-out drawer but is not the primary interaction path. Direct manipulation is the focus for the demo; agent integration is designed-for.
- **Time series tracking** — Deferred to post-demo.
- **Cross-sample comparison** — Side-by-side viewing deferred.
- **Project migration** — Existing projects from pre-workflow era will not auto-migrate. Migration deferred.

---

## Implementation Phases

| Phase | Goal | Deliverable |
|-------|------|-------------|
| **A** | New layout + sample pool + DataLoader refactor | Project tree, import files, see thumbnails, preview in viewer, graph canvas visible, DataLoader reads from pool |
| **B** | Workflow + work item infrastructure + expansion | Create workflow, run per-item, click cells to view, overrides work, expansion with sub-items |
| **C** | Segment3D + auto-compose viewer | 3D segmentation overlay, flip between samples with camera preserved |
| **D** | MeasureObjects + review + export UI | Full demo pipeline, approve/flag, keyboard review, measurements, export |
| **E** | Batch execution + polish | Parallel run, progress tracking, error recovery, re-run scopes, demo-ready |

See individual phase documents for expanded goals and decisions.

---

## Demo Script (3 minutes)

1. **Open CozyBio.** Start screen → "New Project."
2. **Import.** Drag 5 tumor spheroid z-stacks into the pool. Thumbnails appear. "These are confocal z-stacks of drug-treated tumor spheroids — the same data labs analyze manually in Volocity."
3. **Create workflow.** Select all, "New Workflow." Table appears: 5 rows, one column.
4. **Build pipeline.** Add Segment3D → MeasureObjects on the canvas. Wire connections. 20 seconds.
5. **Run one.** Click first sample's Segment3D cell, run. Viewer: 3D volume with colored nuclei overlaid. Rotate, zoom, slice. "Every nucleus individually identified in 3D."
6. **Inspect.** Click a nucleus → measurement panel shows volume, sphericity, intensity.
7. **Run all.** Table fills with green checks. Arrow-key through samples. "Five samples analyzed in the time it takes to manually count one."
8. **Override.** One sample over-segmented. Flag it, override diameter to 45, re-run just that cell.
9. **Export.** Click "Export All." Merged CSV downloads. "Reproducible, shareable, free."
