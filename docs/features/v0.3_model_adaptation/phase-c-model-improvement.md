# Phase C — Model Improvement + Propagation

**Depends on:** Phase B (dual-write correction layer with `labels.zarr`, edit state, correction log)

**Goal:** Users click "Improve Segmentation" to fine-tune the model on their corrections, then re-segment **all** images with the improved model (proper 3D stitching). Corrections accumulate in `labels.zarr` across rounds for iterative improvement.

---

## Key Decisions

**Training data from `labels.zarr` [Type 1] [Decided].** At improvement time, the backend reads `log.json` for each corrected item to identify slices with Add or Boundary Edit operations, then reads the corrected 2D label masks from those slices in `labels.zarr` (not `data.zarr` — the runner may have overwritten it). Each mask is paired with the corresponding raw image slice from pool zarr and fed to `cellpose.train.train_seg()`.

Only slices with Add/Boundary Edit corrections are used — Removes and model-generated labels are excluded. If the user only makes Remove corrections, there is no training data and "Improve" stays disabled.

**Per-round training snapshots [Type 1] [Decided].** Before each improvement, snapshot the current `labels.zarr` corrected slices (the ones with trainable corrections) to `refine/{node_id}/training_data/round_N/`. In round 2+, training uses accumulated pairs from all `training_data/round_*` directories. This preserves round 1 training signal even when the user re-corrects the same slices in round 2 on the improved model's output (which overwrites those slices in `labels.zarr`). Storage cost: a few MB per round (2D slices, not full volumes).

**Improvement pipeline (ordered steps):**
1. Snapshot current trainable slices from `labels.zarr` to `training_data/round_N/` (with corresponding raw image slices from pool zarr).
2. Train model on accumulated pairs from all `training_data/round_*/` via `cellpose.train.train_seg()`.
3. Save adapted weights atomically to `models/round_N/` (write to temp, rename).
4. Re-segment all items with adapted model (overwriting `data.zarr`).
5. Update `status.json` per item — `output_meta` including `num_labels`, write new `cache_key`.

No runner-level locking needed. A UI-level guard disables Run during active Edit mode (Phase B). The improvement pipeline runs server-side; if the user exits Edit mode and triggers a normal re-run between steps 4 and 5, the re-run overwrites `data.zarr` again — harmless since `labels.zarr` and training data are independent.

**Adapted model storage and selection [Type 1] [Decided].** Weights saved to `workflows/{wf_id}/refine/{node_id}/models/round_{n}/`. Model selection is entirely Segment3D's responsibility — the runner and executor don't know or care about adapted models.

Segment3D discovers available model versions from the refine models directory (derived from `output_dir` path conventions). The node's config exposes a model version selector (dropdown: "Original", "Improved round 1", etc.) so the user can switch between versions. After improvement, the refine module updates the active model version to the latest round. Normal workflow runs, including new images, use whatever version is currently selected — no runner changes needed.

`cache_extra` on Segment3D fingerprints the active model weights (file hash), ensuring cache invalidation when the model changes.

When loading adapted weights, Cellpose uses `CellposeModel(pretrained_model=str(path))` instead of `CellposeModel(model_type=name)`. The `pretrained_model` path changes some defaults (normalization, diameter estimation) — validate during Phase C spike with the exact Cellpose version in `pyproject.toml`.

**Re-segmentation of ALL items [Type 1] [Decided].** After fine-tuning, the refine module re-segments **every** item — including previously corrected ones. Cellpose 3D produces volumetrically consistent labels via 2D→3D flow stitching; 2D slice corrections break this consistency, so only a full re-segmentation produces correct 3D labels. (Skipping corrected items was rejected — it leaves broken 3D consistency from single-slice edits.)

For each item: load the adapted model, run inference with `do_3D=True`, overwrite `data.zarr`, update `status.json` (including `num_labels` and new `cache_key`). Uses the refactored runner's `plan_single_node` (Phase A) with `skip_cache=True`. The refine module updates the node's active model version before planning — Segment3D then loads the adapted weights on its own.

**Downstream invalidation: stale markers, manual re-run [Type 2] [Decided].** After re-segmentation completes, the backend marks downstream node cells as `stale` in `status.json` for **all items** (every item has new Segment3D output). The batch table shows a stale indicator. The user re-runs downstream nodes manually.

**Corrections accumulate across rounds [Type 1] [Decided].** Round 2 corrections append to existing `log.json` files and update `labels.zarr` with new corrected slices (may overwrite round 1 slices for the same z-index). Training in round 2+ uses accumulated training pairs from all `training_data/round_*` snapshots — this preserves round 1 signal even when the same slices are re-corrected. `log.json` is append-only — previous rounds' entries are never deleted.

**Round 2+ threshold reduction [Type 2] [Decided].** Backend reports threshold per round. Round 1: model-dependent minimum (Cellpose: 10 trainable corrections across 2+ images). Round 2+: reduced to 5 corrections from 1 image, or removed entirely. Frontend adapts UI based on whatever the backend reports. Only Add and Boundary Edit corrections count — these produce `labels.zarr` entries the model can learn from. Removes are excluded. The count is global across all images and samples.

**Correction data survives reset [Type 1] [Decided].** "Reset to original model" preserves all correction data but re-segments everything with the original model:
- Deletes adapted model weights (`models/round_*`) and training snapshots (`training_data/round_*`)
- Re-segments all items with original model (overwrites `data.zarr`)
- Clears `cache_key` for all items
- Marks downstream nodes as stale
- Resets refine `state.json` to round 0
- Does NOT delete `log.json` or `labels.zarr` for any item — correction data preserved for future improvement

**Improvement progress via WebSocket [Type 2] [Decided].** New event types:
- `refine_improving` — training in progress (step, total, eta_seconds)
- `refine_improved` — training complete, re-segmentation starting
- `refine_resegmenting` — per-item progress (item_id, items_done, items_total)
- `refine_complete` — all re-segmentation finished, downstream marked stale

---

## Interface Contracts

- `POST .../refine/{node_id}/improve` — `{}` → `{ ok: true }` (async, progress via WebSocket)
- `POST .../refine/{node_id}/improve/cancel` — `{}` → `{ cancelled: true }`
- `POST .../refine/{node_id}/reset` — `{}` → `{ ok: true }` (clears model, re-segments with original, marks downstream stale)
- WebSocket `refine_improving` — `{ project_id, workflow, node_id, step, total, eta_seconds }`
- WebSocket `refine_improved` — `{ project_id, workflow, node_id, round }`
- WebSocket `refine_resegmenting` — `{ project_id, workflow, node_id, item_id, items_done, items_total }`
- WebSocket `refine_complete` — `{ project_id, workflow, node_id, round }`
- Segment3D: discovers adapted models from `refine/{node_id}/models/` via path convention. Config exposes a model version selector. `cache_extra` fingerprints active model weights.
- Node display: Segment3D with adapted model shows a badge icon and tooltip "Improved model — N rounds, M corrections"

---

## Constraints

- Improvement must complete or roll back atomically. Training writes to a temp directory, renames on success.
- Downstream nodes are marked stale, not re-run automatically. User re-runs manually.
- Target: under 90 seconds for a typical improvement round (5 images, ~200 cells, GPU). CPU fallback may be significantly slower — show a warning.
- The improved model is the default for future runs of this node instance. New images use the improved model.

---

## Risks

- **Cellpose `train_seg` API stability.** Less battle-tested than `eval()`. Pin version, test training early in Phase C with the exact Cellpose version in `pyproject.toml`.
- **Training on sparse corrected slices may produce a worse model.** The minimum threshold mitigates this, but if corrections cluster on similar-looking cells, the model may overfit. The iterative loop and "Reset" are safety nets.
- **Re-segmentation of all items takes longer** than re-segmenting only uncorrected ones. For 5 images: ~25-45s extra on GPU. Acceptable given the 3D consistency benefit. Non-modal UI helps. Cancel and progress estimates must be accurate.
- **Remove-only sessions produce no training data.** If a user only removes false positives and never adds or adjusts boundaries, "Improve" has nothing to train on. The progress count stays at 0 since only Add/Boundary Edit count. The UI naturally communicates this — the threshold won't be met until the user makes trainable corrections.
- **Corrected results visually disappear after improvement.** Users may feel their work was discarded. Mitigate with clear messaging: "The model learned from your corrections and re-segmented all images." The batch table's before/after counts confirm the improvement worked. The corrections layer (`labels.zarr`) remains viewable as a reference.
- **Crash during re-segmentation.** Each item is written independently. The adapted model is already saved atomically to `models/round_N/`. Recovery should detect the existing model and skip training, only re-segmenting remaining items.

---

## Phase Goals

At the end of Phase C, a user can:

1. Click "Improve Segmentation" after meeting the correction threshold
2. See training progress in a non-modal banner (~45-90s on GPU)
3. Cancel improvement at any time without losing correction history
4. See ALL images re-segmented with the improved model (proper 3D labels) in the batch table
5. See downstream nodes marked as stale, re-run them manually
6. Make additional corrections and improve again (iterative rounds with reduced thresholds)
7. Reset to the original model — correction logs preserved, all items re-segmented with original model
8. Close and reopen the browser — refine state, correction logs, and adapted model persist
9. Add new images to the pool and have them segmented with the improved model
