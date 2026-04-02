# CozyBio — Model Adaptation PRD


## 1. Why We're Building This

The single most common complaint from researchers using segmentation tools is not that models are bad — it's that models are *almost* good enough, and there's no easy way to close the gap. One respondent described spending weeks on parameter tuning. The microscopy vendor team told us the issue isn't applying segmentation, it's reliability. Every researcher we've spoken to hits the same wall: the model gets 80% of cells right, but the remaining 20% requires either painful manual curation or starting over with different parameters.

Model adaptation should not feel like "training an AI." It should feel like **proofreading** — the model writes a first draft, the researcher marks it up, and the model learns from the corrections.

### Design Principles

1. **No new workspace.** Adaptation happens inside the existing viewer, right panel, and node graph. We add a mode, not a module.
2. **Corrections are the training data.** Every fix the user makes serves double duty — it immediately fixes the current result *and* teaches the model for future images.
3. **The batch table is the scoreboard.** Users see whether their corrections improved results across the entire pool, not just the current image.
4. **Effort is proportional to error.** If the model is 95% right, the user makes a few corrections. If it's 60% right, they make more. The system never forces the user to do busywork.
5. **Zero jargon.** The interface never says "fine-tune," "training epoch," "learning rate," or "ground truth." The mental model is: fix → improve → apply.

---

## 2. Prerequisite: Segmentation Mask Display Overhaul

Before Edit mode can work, segmentation overlays must be reworked for correction-grade visibility. The current fully-opaque, saturated masks hide cell morphology and make it impossible to judge boundaries, spot merged cells, or verify dim objects.

**Requirements:**

1. **Display modes** — The existing overlay paints each segmented object in a solid, highly saturated color (visible in the current UI). There must be a semi-transparent tinted fill at adjustable opacity (default 25%, for normal viewing) and solid fill (current behavior, kept as legacy option). Edit mode defaults to low-opacity fill.
2. **Opacity slider** (0–100%) in the right panel when viewing segmentation results.
3. **Hold-H peek** — temporarily hides the overlay while held, revealing the raw image.
4. **Color palette** — perceptually uniform, desaturated hues that don't compete with common fluorescence channels (DAPI, GFP, RFP). Must pass deuteranopia and protanopia simulation.

Rendering details, palette specification, and interaction design belong in a separate overlay display spec.

---

## 3. Where Edit Mode Lives in the UI

**Model adaptation adds no new panels or tabs.** It modifies the behavior of existing surfaces:

- **Segment3D node** → gains an "Edit" mode toggle (Tune icon on the node)
- **Config tab (right panel)** → gains an "Edit" section at the top when Edit mode is active, containing progress, status, the "Improve" action, and session summary. Also accessible via "Edit" action in the Segment3D info panel.
- **Viewer** → pencil/edit icon in toolbar; becomes interactive with contextual popovers when Edit mode is active
- **Batch table** → shows propagation status after the model is improved

---

## 4. User Flow

### 4.1 Entry Point: Activating Edit Mode

The user has already run their workflow and is looking at segmentation results. They notice problems — merged cells, missed cells, false positives, over-segmented fragments — and want to fix them.

**Multiple entry points** all activate Edit mode:

- A **pencil/edit icon** in the viewer toolbar (visible when viewing Segment3D output, after at least one run)
- An **"Edit" action** in the Segment3D info panel (Config tab)
- The **Tune icon** on the Segment3D node in the graph

Clicking any entry point:

1. Changes the node border to an amber/orange accent.
2. Adds an "Edit" section at the top of the **Config tab** (see §4.2).
3. Switches the viewer to correction mode — overlay switches to low-opacity fill, objects become interactive (hover highlights, click targets). See §4.3 for the interaction model.

### 4.2 Edit Section in Config Tab

When Edit mode is active, an "Edit" section appears at the top of the Config tab, above the node's normal configuration options.

#### Progress

A status block tracking progress toward the minimum required corrections. The count reflects only **trainable corrections** (Add and Boundary Edit) — these produce entries in `labels.zarr` that the model can learn from. Removes are useful for cleaning up the current view but don't teach the model, so they don't count toward the threshold. The count is **global** across all images and samples.

```
╔══════════════════════════════════════╗
║  EDIT                                 ║
║                                       ║
║  ┌──────────────────────────────┐    ║
║  │  ████████░░░░░░░░░░  4 / 10 │    ║
║  └──────────────────────────────┘    ║
║                                       ║
║  Add or edit at least 10 objects      ║
║  across 2 or more images before       ║
║  improving. This gives the model      ║
║  enough examples to learn from.       ║
║                                       ║
╚══════════════════════════════════════╝
```

**Round 1 threshold** is model-dependent — the backend reports the minimum based on the segmentation model's adaptation requirements. For Cellpose-based models, the default is 10 trainable corrections across at least 2 images. The UI displays whatever threshold the backend specifies; the explanatory text and progress bar adapt accordingly.

**Round 2+ threshold** drops significantly. After a successful improvement, the model may be 95% accurate — forcing the user to find errors that don't exist is busywork (Design Principle 4). For subsequent rounds, the threshold is either lowered (e.g., 5 corrections, 1 image) or removed entirely, depending on what the backend reports. If no threshold applies, the "Improve" button is always enabled and the progress block shows only the correction count without a target.

#### Improve Action

```
╔══════════════════════════════════════╗
║                                       ║
║  [ Improve Segmentation ]             ║
║                                       ║
║  Learns from your corrections and      ║
║  re-runs the model on all images.     ║
║                                       ║
╚══════════════════════════════════════╝
```

Disabled and grayed out until the threshold is met (round 1) or always enabled (round 2+ if threshold is removed). When disabled: "Make more corrections to enable this."

#### Session Summary

```
╔══════════════════════════════════════╗
║  THIS SESSION                         ║
║                                       ║
║  patch-0037: 6 corrections            ║
║  patch-0042: 5 corrections            ║
║  patch-0045: —                        ║
║  patch-0039: —                        ║
║  patch-0055: —                        ║
║                                       ║
║  Model: Original (not yet improved)   ║
║                                       ║
║  [ Reset to original model ]          ║
║  [ Done ]                             ║
╚══════════════════════════════════════╝
```

After improvement, the status updates to "Improved (round 1, 11 corrections)" then "Improved (round 2, 14 corrections)" etc.

"Reset to original model" is a subtle text link with confirmation: "This will undo the model improvements and re-run segmentation with the original model. Your correction history is preserved — you can improve again. Reset?"

"Done" exits Edit mode and returns to normal viewing. The node's standard configuration remains visible and scrollable below.

### 4.3 Contextual Interaction Model (Viewer)

Edit mode uses **contextual interactions** directly in the viewer — no floating tool palette, no tool modes, no tool switching. Actions are triggered by how and where the user clicks.

- **Click a segmented object** → selects it and shows a small **contextual popover** at the click point with actions: **[Remove]** and **[Edit boundary]**. The popover dismisses on click-away or `Esc`.
- **Click empty space and drag** → draws a rough outline around a missed cell. The system auto-completes the boundary using the model's image encoder. The rough stroke appears as a dotted line while drawing; on mouse-up it morphs into a clean contour (~300ms). `Cmd+Z` to retry.
- **"Remove" from popover** → the object flashes red (~200ms), then disappears. Use for false positives — debris, artifacts, background regions incorrectly segmented. Keyboard shortcut: `Delete`/`Backspace` removes the selected object without the popover.
- **"Edit boundary" from popover** → the object's contour becomes an editable path with draggable control nodes at vertices:
  - **Click on an edge** between nodes to add a new node at that point.
  - **Drag a node** to reshape the boundary.
  - **Right-click a node** to remove it.
  - Click away from the object or press `Esc` to commit the edit.

### 4.4 Making Corrections in the Viewer

When Edit mode is active, the viewer overlay becomes interactive. Add and Boundary Edit corrections increment the progress count in the Config tab in real time (Removes don't count toward the threshold — they don't produce training data).

#### Remove

Click a segmented object. A contextual popover appears. Click "Remove" (or press `Delete`/`Backspace`). The object flashes red (~200ms), then disappears. Use for false positives — debris, artifacts, background regions incorrectly segmented.

#### Add

Click on empty space (no segment under cursor) and drag a rough outline around a missed object. The system auto-completes the boundary using the model's image encoder — a loose scribble is sufficient. Precision is the model's job. The rough stroke appears as a dotted line while drawing; on mouse-up it morphs into a clean contour (~300ms). `Cmd+Z` to retry if wrong.

#### Boundary Editing

Click an object. Popover appears. Click "Edit boundary." The contour becomes an editable node path. Drag nodes to reshape the boundary, click edges to add nodes, right-click nodes to remove them. This covers the most common fine-grained error: the model found the right cell but drew the contour too tight, too loose, or jagged. Each boundary edit counts as one correction when the user clicks away or presses `Esc` to commit.

#### 3D Behavior

Corrections are applied to the current 2D slice (XY plane for V1). Each correction is written to **two places**: into `data.zarr` for immediate display feedback, and into a separate sparse `labels.zarr` that serves as the persistent corrections record and training data source.

The runner freely overwrites `data.zarr` on re-runs and after improvement — corrections survive in `labels.zarr` independently. Users can view their corrections as a separate segmentation layer, toggled independently of the model's output. `labels.zarr` accumulates corrections across all improvement rounds.

However, 2D corrections break 3D consistency. Cellpose 3D works by running its 2D network on every XY slice, then stitching predictions into volumetrically consistent 3D labels via flow tracking. A correction on slice z=15 only affects that slice — adjacent slices still have the original contours, creating a jagged 3D surface. This is a fundamental limitation: 2D edits cannot produce correct 3D labels.

**Design tradeoff: corrections are training data, not final labels.** Rather than trying to propagate 2D corrections through adjacent slices (an unsolved problem), corrections serve as 2D training signal for Cellpose fine-tuning. When the user clicks "Improve Segmentation," the model learns from the corrected slices, then **re-segments all images from scratch** with proper 3D stitching. The improved model produces volumetrically consistent labels that incorporate what it learned from the corrections — without the 3D inconsistencies that direct editing would introduce.

During the correction phase, the user sees their edits on the current slice immediately. The 3D view may show inconsistencies on corrected cells — this is expected and resolves after improvement. The UX communicates this: corrections are "marking up" the model's draft, not hand-sculpting the final result.

### 4.5 Undo/Redo

`Cmd+Z` undoes the last correction. `Cmd+Shift+Z` redoes. The undo stack is per image — switching images doesn't affect the previous image's history.

Real-time feedback: correction count and progress bar update on undo/redo. Undone objects reappear (if removed) or disappear (if added) with reversed animations. Target latency: < 50ms.

The edit history persists for the Edit session. "Done" commits all corrections and clears the undo stack.

### 4.6 Improving the Model

When the user clicks "Improve Segmentation," the system disables the viewer's edit interactions and the Segment3D node's "Run" button, but **does not lock the rest of the UI**. The user can continue navigating the viewer, switching images in the batch table, and reviewing measurements — all in read-only mode.

**Progress indicators:**

1. A **non-modal banner** at the top of the Config tab's Edit section: "Improving segmentation... Learning from your 11 corrections across 2 images. ~45s remaining [Cancel]"
2. The **Segment3D node** shows an animated progress bar at its bottom edge (consistent with §5).

"Cancel" aborts the improvement with no changes. The user's corrections remain intact.

**After completion:**

The banner transitions to "✓ Segmentation improved — re-running on all images..." then dismisses. The batch table shows a spinner on every image while the improved model re-segments them with proper 3D stitching. All images update with new results — including previously corrected ones, which now have 3D-consistent labels that incorporate what the model learned. Changed object counts flash briefly.

### 4.7 Iterative Improvement

After the first improvement round, the user inspects re-segmented images and corrects remaining errors. The round 2+ threshold is significantly lower than round 1 (see §4.2) — if the model is already 95% accurate, the user shouldn't need to hunt for errors that don't exist.

Typical convergence: **2–3 rounds**, based on the Cellpose 2.0 finding that 3–5 corrected images is generally sufficient.

When satisfied, the user clicks "Done":

- Exits Edit mode and returns the viewer to Tinted Fill overlay
- The Segment3D node shows a green checkmark with a badge (star or tuning-fork) indicating an improved model
- The Edit section disappears from the Config tab
- The improved model becomes the default for this node — future runs use it
- Downstream nodes marked as stale — user re-runs manually (see §6.7)

### 4.8 Walkthrough

> **A researcher** loads 5 confocal z-stacks of tumor organoids and runs Segment3D → MeasureObjects3D. Results: 236, 249, 278, 203, 400 objects per patch.
>
> She clicks into patch-0037 and spots problems: a merged clump, two debris fragments, a dim edge cell missed entirely, and a well-detected cell whose boundary cuts through the cytoplasm.
>
> She clicks the pencil icon on the viewer toolbar. Progress bar: "0 / 10." She clicks a debris fragment — popover appears — "Remove" — gone. She clicks the other debris — Remove — gone. She clicks the merged clump — Remove — then draws rough circles around each of the individual cells where the clump was — contours snap into place. She draws around the missed edge cell — contour snaps. She clicks the cell with the bad boundary — popover — "Edit boundary" — control nodes appear and she drags two of them outward to the true cell edge. Progress: "8 / 10."
>
> She navigates to patch-0042, makes 4 corrections. Progress: "12 / 10 ✓." She clicks "Improve Segmentation." A banner appears in the Config tab; she reviews measurements on another image while waiting. ~45 seconds later: "✓ Segmentation improved."
>
> The batch table updates — patch-0039 jumps from 249 to 263 objects. She clicks through: much better. A few remaining errors on patch-0055 and patch-0039. She corrects them and improves again. All five patches look publication-ready. "Done." Total: ~6 minutes.

---

## 5. Node State Display

| State | Appearance |
|---|---|
| Not yet run | Default (gray border) |
| Run complete | Green checkmark, normal border |
| Edit mode active | Amber/orange border, pulsing glow |
| Model improving | Amber border with animated progress bar at bottom edge |
| Improved model saved | Green checkmark + badge icon (star/tuning-fork) |

Hovering the badge: "Improved model — 2 rounds, 14 corrections."

---

## 6. Edge Cases and Constraints

### 6.1 Re-run Scope After Improvement

After improvement, the improved model **re-segments all images** — including ones the user corrected. This is necessary because Cellpose 3D produces volumetrically consistent labels via 2D→3D stitching; 2D slice corrections cannot replicate this process and would leave corrected items with broken 3D consistency (see §4.4).

The user's corrections are not lost — they are preserved in a separate `labels.zarr` volume that the runner never touches. The improved model has learned from them and should produce better 3D labels that reflect the corrections. If it doesn't get everything right, the user makes a few more corrections in round 2. The corrections layer (`labels.zarr`) accumulates across all rounds and is always viewable independently.

Key principle: **corrections teach the model; the model produces the final 3D labels.**

### 6.2 Resetting to the Original Model

"Reset to original model" shows a confirmation: "This will undo the model improvements and re-run segmentation with the original model. Your correction history is preserved — you can improve again. Reset?" On confirm, adapted model weights are deleted, all items are re-segmented with the original model, and the refine round counter resets to 0.

### 6.3 New Images After Improvement

The improved model is the default for this Segment3D node. New images added to the pool are segmented with the improved model automatically.

### 6.4 Improvement Takes Too Long

Target: under 90 seconds for a typical round (5 images, ~200 cells each, GPU). The non-modal banner shows a time estimate and "Cancel" is always available. If the backend detects it will take significantly longer, the estimate updates.

### 6.5 Large 3D Volumes

Corrections are made on the currently loaded XY slice and written to both `data.zarr` (display) and a sparse `labels.zarr` (persistent record). `labels.zarr` uses the same volume shape but only stores chunks for corrected slices — a few hundred KB per corrected slice instead of duplicating multi-GB volumes. The improvement step reads training data from `labels.zarr`, then re-segments all volumes from scratch with proper 3D stitching. See §4.4 for the 3D consistency rationale.

### 6.6 Minimum Correction Threshold

The threshold counts only **trainable corrections** (Add and Boundary Edit) globally across all images. Removes don't count — they clean up the display but don't produce `labels.zarr` entries the model can learn from. The threshold behavior — model-dependent for round 1, reduced or removed for round 2+ — is fully specified in §4.2. The "Improve" button's enabled/disabled state and the progress bar text adapt to whatever the backend reports.

If the user has enough corrections on only 1 image (round 1), the message reads: "Make corrections on at least one more image. Seeing different examples helps the model generalize."

### 6.7 Downstream Node Invalidation

After improvement, all items have new Segment3D output, so all downstream cells are stale. The system marks downstream cells as `stale` in `status.json` and shows a stale indicator in the batch table. The user re-runs downstream nodes manually. This avoids a cascade of automatic re-runs that could take minutes for large pools with measurement nodes.

### 6.8 Persistence

Correction log, `labels.zarr` corrections, adapted model weights, and round history persist in the project folder and survive page reload. Corrections are preserved in `labels.zarr` independently of `data.zarr` — even if the runner overwrites `data.zarr` (re-run, improvement), the corrections layer remains viewable. If the user closes the browser mid-session, they can resume Edit mode where they left off. If closed during an improvement operation, the system either completes the operation server-side or rolls back to the pre-improvement state — the project must never be left inconsistent.

### 6.9 Keyboard Shortcuts

| Key | Action |
|---|---|
| `E` | Toggle Edit mode (when Segment3D node selected) |
| `Delete` / `Backspace` | Remove selected object (faster alternative to popover) |
| `H` (hold) | Temporarily hide overlay |
| `Cmd+Z` | Undo last correction |
| `Cmd+Shift+Z` | Redo |
| `Esc` | Dismiss popover / exit boundary editing / exit Edit mode |

---

## 7. Success Metrics

| Metric | Target | How to measure |
|---|---|---|
| Time from first run to improved model | < 8 minutes for 5-image pool | Session recording |
| Corrections needed per pool | < 30 total across all rounds | Correction log |
| User can explain what they did | "I fixed some mistakes and it got better" | Post-session interview |
| Improvement propagation | Corrections on 2 images reduce errors on remaining 3 by ≥50% | Automated benchmarks |
| Adoption | >60% of Segment3D users enter Edit mode at least once | Product analytics |

---

## 8. Out of Scope (V1)

- **Multi-class refinement** — correcting cell type classifications (T-cell vs. cancer cell). V1 is single-class (object vs. background).
- **Collaborative refinement** — multiple users correcting the same pool.
- **Model sharing/export** — saving improved models as reusable assets (though the checkpoint is saved in the project folder).
- **Automatic quality scoring** — proactively flagging images that need corrections.
- **Real-time 3D propagation** — correcting a cell on one slice and having the fix automatically propagate through adjacent slices. Corrections are 2D training signal; proper 3D labels are produced by the improved model during re-segmentation (see §4.4).
- **Outline-only rendering** — contour-only display mode (no fill). Requires custom shader work in neuroglancer. V1 uses low-opacity tinted fill instead.
- **Split tool** — drawing a line through merged cells to separate them. V1 relies on Remove + Add for under-segmentation (remove the merged object, add individual cells).
- **Merge tool** — clicking fragments to combine them. V1 relies on Remove + Add for over-segmentation (remove fragments, add one correct cell).
