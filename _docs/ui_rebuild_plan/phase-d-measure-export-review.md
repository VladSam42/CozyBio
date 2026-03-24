# Phase D — MeasureObjects + Review + Export UI

**Depends on:** Phase C (Segment3D, auto-compose, view specs)

**Goal:** Build MeasureObjects node and export UI actions. Implement the review flow with approve/flag, keyboard navigation, filtering, and sorting. Complete the end-to-end demo pipeline.

---

## Key Decisions

**MeasureObjects has two distinct typed inputs.** It declares LABELS (required) and a single optional IMAGE input for intensity. These are two separate named inputs in `INPUT_TYPES`, not variadic. The graph canvas wires Segment3D → MeasureObjects (LABELS) and DataLoader → MeasureObjects (IMAGE) as two distinct edges. The current node definition system already supports multiple named inputs of different types — this is the same pattern as SliceVolume (which takes IMAGE), just with an additional optional input.

**Multi-input edge wiring is type-aware.** When the user drags a connection, the system matches the source output type (e.g., LABELS from Segment3D) to the first unconnected input of matching type on the target node. Two input handles are rendered vertically on MeasureObjects since it accepts two connectable inputs.

**Morphology is always computed; intensity is conditional.** MeasureObjects always computes shape stats from the label mask (volume, surface area, sphericity, solidity, centroid, bounding box). Intensity stats (mean, max, min per object) are only computed when the IMAGE input is connected. Physical units are derived from the upstream Zarr's pixel scale metadata.

**One intensity channel for V1.** The current node definition system does not support variadic inputs. Multi-channel measurement (e.g., measuring Calcein-AM and EthD-1 in the same pass) can be done by adding the MeasureObjects node twice with different DataLoader channel selections. Indexed inputs (intensity_0, intensity_1) can be added later if the pattern proves too cumbersome.

**Measurement panel appears when a TABLE output is selected.** Shows per-object data in a sortable table. Clicking a row highlights the corresponding segment in the 3D viewer via neuroglancer's segment selection API.

**Review mode is entered by clicking a column header.** This sets the focus column and selects the first item. Keyboard shortcuts: arrow keys navigate, Enter approves, F flags, O opens override, Esc exits. Shortcuts are suppressed when an input field is focused.

**Workflow table sorting by measurement values.** Clicking a MeasureObjects column header sorts rows by a summary metric (e.g., object count). This helps catch segmentation failures — sort ascending and samples with 0 objects appear first.

**Status transitions are validated server-side.** Can't go from pending directly to reviewed. The backend enforces a valid transition graph and broadcasts status changes via WebSocket.

**Export is a UI action, not a node.** MeasureObjects writes a per-item CSV as part of its execution. The UI provides "Download CSV" on individual cells and "Export All" in the workflow toolbar. A backend endpoint merges per-item CSVs into a single file with a sample_id column prepended and returns it as a download. No ExportCSV node on the canvas.

---

## Constraints

- Keyboard shortcuts must not fire when the user is typing in an input field.
- The measurement CSV must serve parsed numeric values (not all-string) so the frontend can sort without client-side type guessing.

---

## Phase Goals

At the end of Phase D, a user can:

1. Build the full demo pipeline: DataLoader → Segment3D → MeasureObjects
2. Wire MeasureObjects to both Segment3D (labels) and DataLoader (intensity) via two separate edges
3. Run the pipeline on multiple samples
4. Click a MeasureObjects cell and see per-object measurements in a sortable table
5. Click a measurement row to highlight that object in the 3D viewer
6. Enter review mode on the Segment3D column and navigate samples with keyboard
7. Approve or flag each sample's segmentation
8. Set an override on a flagged sample (e.g., increase diameter) and re-run that cell only
9. Sort the workflow table by object count
10. Filter to show only flagged or errored items
11. Click "Export All" to download a merged CSV with measurements from all samples

---

## Implemented (Mar 2026)

Phase D was implemented with a scope adjustment: measurement + table/review UX + export shipped, while validation/flagging workflow was intentionally skipped for this demo.

### What shipped

- **`MeasureObjects3D` node (backend)** with required `labels` input and optional `intensity` input, configurable metric toggles, and per-item `measurements.csv` output.
- **Measurement API router** in `backend/src/backend/routers/measurements.py` with endpoints for:
  - per-cell parsed table JSON,
  - per-cell CSV download,
  - merged workflow-level CSV export.
- **Workflow runner support for TABLE outputs** including cache detection for `csv_path` so completed measurement nodes do not re-run unnecessarily.
- **Measurement panel UI** in `cell-info-panel.tsx`: sortable per-object table, row -> segment highlight in Neuroglancer, and usable horizontal scrolling for wide tables.
- **Workflow table export actions** in `samples-panel.tsx`: per-cell CSV from context menu + toolbar "Export" for merged CSV.
- **Graph wiring improvements for multi-input nodes** in `graph-view.tsx` + `graph.ts`: typed target-handle resolution, clearer handle labels, and state update fixes to avoid connection races.
- **Viewer swap stability fixes** (`view-spec.ts`, `neuroglancer.ts`) to preserve camera/orientation when moving between compatible cells/nodes.

### Not shipped in this phase

- Review state machine / approve-flag keyboard workflow from the original draft plan.
