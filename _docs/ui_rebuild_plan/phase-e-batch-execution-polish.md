# Phase E — Batch Execution + Polish

**Depends on:** Phase D (all nodes, review flow)

**Goal:** Enable parallel execution across work items, robust progress tracking, error recovery, granular re-run scopes, and demo-quality polish.

---

## Key Decisions

**Parallelism via worker count increase.** The runner's ThreadPoolExecutor (built in Phase B with `max_workers=1`) is increased to 4. GPU nodes are serialized via the existing semaphore. CPU nodes (MeasureObjects for sample 1) run concurrently with GPU nodes (Segment3D for sample 2).

**Cancellation is cooperative.** An interrupt endpoint sets a threading.Event that the runner checks before each task submission and execution. Running tasks finish gracefully; only pending submissions are stopped.

**Granular re-run scopes.** The run API accepts a scope: run everything, one work item (full pipeline), one node across all items, or one cell (one item × one node). The frontend exposes all of these:

- **"Run All" button** — runs everything pending
- **Context menu on a cell** — "Re-run cell"
- **Context menu on a row** — "Re-run sample" (all nodes for this work item)
- **Context menu on a column header** — "Re-run stage" (all items for this node)
- **"Re-run failed" / "Re-run flagged" buttons** — filtered variants of run-all

**Error status preserved until execution starts.** When the user re-runs a failed or flagged item, the status stays as `error` or `flagged` until the runner actually transitions it to `running`. The error message remains visible in the UI — it doesn't flash through `pending`.

**Merged export endpoint.** A backend endpoint reads per-item CSVs from a MeasureObjects node, prepends a sample_id column, concatenates, and returns a single downloadable CSV. Triggered by the "Export All" UI action in the workflow toolbar.

**Graph canvas collapses in review mode** to a breadcrumb bar showing pipeline stage names. This gives more vertical space to the viewer during the review phase. Expandable by clicking or dragging the separator.

**Batch progress in the UI.** During execution: overall progress bar (X/N items), per-cell spinner with progress text (from WebSocket events), and a Cancel button. On completion: toast notification with summary (completed, cached, errored counts).

**Disk space verification.** Profile disk usage on real confocal data during this phase. Verify that zero-copy read nodes (DataLoader, SliceVolume) are not writing unnecessary Zarr copies. Ensure workflow deletion cleans up all `items/` output data.

---

## Constraints

- Error isolation: one item's failure must not stop execution of other items.
- GPU serialization: exactly one Cellpose execution at a time, regardless of worker count.

---

## Phase Goals

At the end of Phase E, a user can:

1. Click "Run All" and see a progress bar with individual cell spinners
2. Watch CPU and GPU tasks overlap (measuring item 1 while segmenting item 2)
3. Cancel a running batch execution
4. See error status on failed items without losing completed results — error message visible until re-run starts
5. Right-click a cell, row, or column header to re-run at that scope
6. Click "Re-run failed" to re-execute only errored items
7. Click "Re-run flagged" to re-execute flagged items after setting overrides
8. Click "Export All" to download a merged CSV across all completed samples
9. See keyboard shortcut help overlay (? key)
10. Complete the full demo script from the main plan document without issues
