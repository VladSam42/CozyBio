# CozyBio — Model Adaptation PRD

## "Fix and Learn": Inline Segmentation Refinement

**Version:** 1.3  
**Date:** March 2026  
**Author:** Product  
**Status:** Draft for development review

---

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

Before Refine mode can work, segmentation overlays must be reworked for correction-grade visibility. The current fully-opaque, saturated masks hide cell morphology and make it impossible to judge boundaries, spot merged cells, or verify dim objects.

**Requirements:**

1. **Display modes** — The existing overlay paints each segmented object in a solid, highly saturated color (visible in the current UI). There must be an outline-only contours (default in Refine mode), semi-transparent tinted fill at adjustable opacity (default 25%, for normal viewing), and solid fill (current behavior, kept as legacy option).
2. **Opacity slider** (0–100%) in the right panel when viewing segmentation results. The contour always remains visible regardless of fill opacity.
3. **Hold-H peek** — temporarily hides the overlay while held, revealing the raw image.
4. **Color palette** — perceptually uniform, desaturated hues that don't compete with common fluorescence channels (DAPI, GFP, RFP). Must pass deuteranopia and protanopia simulation.

Rendering details, palette specification, and interaction design belong in a separate overlay display spec.

---

## 3. Where Refine Mode Lives in the UI

**Model adaptation adds no new panels or tabs.** It modifies the behavior of existing surfaces:

- **Segment3D node** → gains a "Refine" mode toggle
- **Config tab (right panel)** → gains a "Refine" section at the top when Refine mode is active, containing progress, status, the "Improve" action, and session summary
- **Viewer** → gains a small floating tool palette and becomes interactive when Refine mode is active
- **Batch table** → shows propagation status after the model is improved

---

## 4. User Flow

### 4.1 Entry Point: Activating Refine Mode

The user has already run their workflow and is looking at segmentation results. They notice problems — merged cells, missed cells, false positives, over-segmented fragments — and want to fix them.

On top of the Neuroglancer viewer, a "Refine" button appears next to the existing eye icon, *only after the node has completed at least one run*. Clicking it:

1. Changes the node border to an amber/orange accent.
2. Adds a "Refine" section at the top of the **Config tab** (see §4.2).
3. Switches the viewer to correction mode — overlay goes to Outline Only, objects become interactive (hover highlights, click targets), and a **floating tool palette** appears (see §4.3).
4. The cursor changes to reflect the active tool.

### 4.2 Refine Section in Config Tab

When Refine mode is active, a "Refine" section appears at the top of the Config tab, above the node's normal configuration options.

#### Progress

A status block tracking progress toward the minimum required corrections:

```
╔══════════════════════════════════════╗
║  REFINE                               ║
║                                       ║
║  Corrections on this image: 4         ║
║  Corrected images: 1 of 5            ║
║                                       ║
║  ┌──────────────────────────────┐    ║
║  │  ████████░░░░░░░░░░  4 / 10 │    ║
║  └──────────────────────────────┘    ║
║                                       ║
║  Correct at least 10 objects across   ║
║  2 or more images before improving.   ║
║  This gives the model enough          ║
║  examples to learn from.              ║
║                                       ║
╚══════════════════════════════════════╝
```

**Round 1 threshold** is model-dependent — the backend reports the minimum based on the segmentation model's adaptation requirements. For Cellpose-based models, the default is 10 corrections across at least 2 images. The UI displays whatever threshold the backend specifies; the explanatory text and progress bar adapt accordingly.

**Round 2+ threshold** drops significantly. After a successful improvement, the model may be 95% accurate — forcing the user to find errors that don't exist is busywork (Design Principle 4). For subsequent rounds, the threshold is either lowered (e.g., 5 corrections, 1 image) or removed entirely, depending on what the backend reports. If no threshold applies, the "Improve" button is always enabled and the progress block shows only the correction count without a target.

#### Improve Action

```
╔══════════════════════════════════════╗
║                                       ║
║  [ Improve Segmentation ]             ║
║                                       ║
║  Runs the improved model on all       ║
║  images you haven't corrected.        ║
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

"Reset to original model" is a subtle text link with confirmation: "This will undo the model improvements. Your manual corrections on individual images will be kept. Reset?"

"Done" exits Refine mode and returns to normal viewing. The node's standard configuration remains visible and scrollable below.

### 4.3 Floating Tool Palette (Viewer Overlay)

The tools live **on the viewer** as a compact floating palette — bottom-left corner, avoiding navigation controls (top-left) and scale bar (bottom-center). Four icon buttons in a horizontal row:

```
  ┌─────────────────────────────┐
  │  [✕]  [✚]  [✂]  [⊕]       │
  │   X    A    S    M          │
  └─────────────────────────────┘
```

- **Size:** ~32×32px per button, ~160×48px total including padding.
- **Style:** Semi-transparent background with backdrop blur, matching the viewer's native chrome (scale bar, axis controls).
- **Labels:** Icon only; shortcut letter in small muted text below. Full names in hover tooltips:
  - ✕: "Remove — click an incorrect object to delete it (X)"
  - ✚: "Add — circle a missed cell to add it (A)"
  - ✂: "Split — draw a line through merged cells to separate them (S)"
  - ⊕: "Merge — click fragments of the same cell to combine them (M)"
- **Selection:** Active tool has amber highlight. Only one tool active at a time. Clicking an active tool deselects it. Keyboard shortcuts toggle the same way.
- **Select & Edit mode (no tool active):** When no tool is selected (click active tool to deselect, or press `Esc`), clicking an object **selects it** — showing its measurements in the right panel and enabling **boundary editing**. The selected object's contour becomes an editable path with draggable control nodes at vertices. Interaction follows standard vector-editing conventions:
  - **Click on an edge** between nodes to add a new node at that point.
  - **Drag a node** to reshape the boundary.
  - **Right-click a node** to remove it.
  - Edges between nodes are not directly draggable — the user reshapes the boundary by moving nodes.
  - Click away from the object or press `Esc` to deselect and commit the edit.

  This means boundary adjustment requires no dedicated tool — it's the default behavior whenever the user selects an object. The cursor shows the default pointer in this mode, distinguishing it from tool-specific cursors (e.g., crosshair for Remove).

### 4.4 Making Corrections in the Viewer

When Refine mode is active and a tool is selected, the viewer overlay becomes interactive. All corrections increment the count in the Config tab in real time.

#### Remove (X)

Click a segmented object. It flashes red (~200ms), then disappears. Use for false positives — debris, artifacts, background regions incorrectly segmented.

#### Add (A)

Draw a rough outline around a missed object. The system auto-completes the boundary using the model's image encoder — a loose scribble or even a single click on the cell center is sufficient. Precision is the model's job. The rough stroke appears as a dotted line while drawing; on mouse-up it morphs into a clean contour (~300ms). `Cmd+Z` to retry if wrong.

#### Split (S)

Draw a line through a merged object. The system splits along the line, using the image signal to refine the boundary. Use for under-segmentation — the most common error in dense cell imaging. The line appears as a dashed white stroke; on completion, the single contour becomes two with distinct colors and a brief separation animation (~2px shift and settle).

#### Merge (M)

Click two or more fragments of the same cell to combine them. Each click selects a fragment (highlighted with a shared amber border). Double-click the last fragment or press `Enter` to execute the merge. Use for over-segmentation — the model broke one cell into multiple pieces, especially common in 3D where slice-to-slice continuity fails. On execution, the separate contours dissolve into a single contour with a new color. `Esc` cancels the selection without merging.

#### Boundary Editing (via selection)

Boundary adjustment is not a separate tool — it's the default selection behavior (see §4.3). When no tool is active, clicking an object selects it and exposes its contour as an editable node path. The user drags nodes to reshape the boundary, clicks edges to add nodes, and right-clicks nodes to remove them. This covers the most common fine-grained error: the model found the right cell but drew the contour too tight, too loose, or jagged. Each boundary edit counts as one correction when the user deselects or commits.

#### 3D Behavior

Corrections are applied to the current 2D slice (XY, XZ, or YZ plane). **V1 does not propagate corrections through adjacent slices in real time** — real-time volumetric propagation is a hard unsolved problem and we will not promise it.

Instead, corrections serve dual purpose: (1) they immediately fix the current slice's segmentation, and (2) they become 2D training labels for the model improvement step, which teaches the model to avoid the same class of error across all slices and images globally. Since the underlying model (Cellpose) operates on 2D slices, 2D correction labels are the natural training signal.

**Developer flag — 3D mesh consistency:** When a cell is corrected on a 2D slice, the existing 3D mesh for that object becomes stale. The mesh must either be rebuilt from the updated slice stack or flagged as inconsistent until the next full model re-run. If full mesh rebuilding is not feasible for V1, the corrected cell's 3D representation should be visually marked as approximate and rebuilt during the improvement step.

### 4.5 Undo/Redo

`Cmd+Z` undoes the last correction. `Cmd+Shift+Z` redoes. The undo stack is per image — switching images doesn't affect the previous image's history.

Real-time feedback: correction count and progress bar update on undo/redo. Undone objects reappear (if removed) or disappear (if added) with reversed animations. Target latency: < 50ms.

The edit history persists for the Refine session. "Done" commits all corrections and clears the undo stack.

### 4.6 Improving the Model

When the user clicks "Improve Segmentation," the system disables the Refine tools and the Segment3D node's "Run" button, but **does not lock the rest of the UI**. The user can continue navigating the viewer, switching images in the batch table, and reviewing measurements — all in read-only mode.

**Progress indicators:**

1. A **non-modal banner** at the top of the Config tab's Refine section: "Improving segmentation... Learning from your 11 corrections across 2 images. ~45s remaining [Cancel]"
2. The **Segment3D node** shows an animated progress bar at its bottom edge (consistent with §5).
3. The **tool palette** in the viewer is grayed out and non-interactive.

"Cancel" aborts the improvement with no changes. The user's corrections remain intact.

**After completion:**

The banner transitions to "✓ Segmentation improved — re-running on remaining images..." then dismisses. The batch table begins updating: corrected images keep their corrections (checkmark badge), uncorrected images show a spinner while being re-segmented, then update with new results. Changed object counts flash briefly.

### 4.7 Iterative Refinement

After the first improvement round, the user inspects re-segmented images and corrects remaining errors. The round 2+ threshold is significantly lower than round 1 (see §4.2) — if the model is already 95% accurate, the user shouldn't need to hunt for errors that don't exist.

Typical convergence: **2–3 rounds**, based on the Cellpose 2.0 finding that 3–5 corrected images is generally sufficient.

When satisfied, the user clicks "Done":

- Exits Refine mode and returns the viewer to Tinted Fill overlay
- The Segment3D node shows a green checkmark with a badge (star or tuning-fork) indicating an improved model
- The Refine section disappears from the Config tab
- The improved model becomes the default for this node — future runs use it
- Downstream nodes re-run automatically (see §6.7)

### 4.8 Walkthrough

> **A researcher** loads 5 confocal z-stacks of tumor organoids and runs Segment3D → MeasureObjects3D. Results: 236, 249, 278, 203, 400 objects per patch.
>
> She clicks into patch-0037 and spots problems: a clump where 4 cells read as 1, two debris fragments, a dim edge cell missed entirely, a large cell fragmented into three pieces, and a well-detected cell whose boundary cuts through the cytoplasm.
>
> She clicks "Refine." Progress bar: "0 / 10." She presses `X` and clicks the debris — gone. `S` through the merged clump — 4 separate objects. `A` around the missed cell — contour snaps into place. `M` on the three fragments — click, click, double-click — one cell. She deselects the tool (`Esc`) and clicks a cell whose boundary cuts into the cytoplasm — control nodes appear on the contour and she drags two of them outward to the true cell edge. Progress: "8 / 10."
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
| Refine mode active | Amber/orange border, pulsing glow |
| Model improving | Amber border with animated progress bar at bottom edge |
| Improved model saved | Green checkmark + badge icon (star/tuning-fork) |

Hovering the badge: "Improved model — 2 rounds, 14 corrections."

---

## 6. Edge Cases and Constraints

### 6.1 Re-run Scope After Improvement

After improvement, three categories of images exist:

- **(a) User-corrected images** — the user's corrections are sacred and never overwritten. The improved model does not re-run on these.
- **(b) Model-generated results (not user-corrected)** — always eligible for re-running with the improved model. This includes images that were re-segmented by a previous round's improvement but never manually corrected.
- **(c) Newly corrected images in the current round** — become category (a) after improvement runs.

Key principle: **user corrections are permanent; model-generated results are always replaceable.**

### 6.2 Resetting to the Original Model

"Reset to original model" shows a confirmation: "This will undo the model improvements. Your manual corrections on individual images will be kept, but the model will go back to the original version for all other images. Reset?"

### 6.3 New Images After Improvement

The improved model is the default for this Segment3D node. New images added to the pool are segmented with the improved model automatically.

### 6.4 Improvement Takes Too Long

Target: under 90 seconds for a typical round (5 images, ~200 cells each, GPU). The non-modal banner shows a time estimate and "Cancel" is always available. If the backend detects it will take significantly longer, the estimate updates.

### 6.5 Large 3D Volumes

Corrections are made on the currently loaded slice. The improvement step uses 2D slices extracted from corrected regions as training data, consistent with how the model processes volumetric data. See §4.4 for 3D mesh consistency constraints.

### 6.6 Minimum Correction Threshold

The threshold behavior — model-dependent for round 1, reduced or removed for round 2+ — is fully specified in §4.2. The "Improve" button's enabled/disabled state and the progress bar text adapt to whatever the backend reports.

If the user has enough corrections on only 1 image (round 1), the message reads: "Make corrections on at least one more image. Seeing different examples helps the model generalize."

### 6.7 Downstream Node Invalidation

When Segment3D results change after improvement, downstream nodes (e.g., MeasureObjects3D) have stale data. The system handles this by:

- Auto-rerunning downstream nodes after the improved model finishes re-segmenting, following the existing DAG invalidation pattern.
- Showing an "Updating..." indicator on affected measurement table rows while downstream nodes re-run.
- Reflecting the final state in the batch table only after all downstream nodes complete.

### 6.8 Persistence

Correction state (individual edits, improved model weights, round history) persists in the project file and survives page reload. If the user closes the browser mid-session, they can resume Refine mode where they left off. If closed during an improvement operation, the system either completes the operation server-side or rolls back to the pre-improvement state — the project must never be left inconsistent.

### 6.9 Keyboard Shortcuts

| Key | Action |
|---|---|
| `R` | Toggle Refine mode (when Segment3D node selected) |
| `X` | Toggle Remove tool |
| `A` | Toggle Add tool |
| `S` | Toggle Split tool |
| `M` | Toggle Merge tool |
| `H` (hold) | Temporarily hide overlay |
| `Cmd+Z` | Undo last correction |
| `Cmd+Shift+Z` | Redo |
| `Esc` | Deselect active tool (returns to inspect mode); if no tool active, exit Refine mode |
| `Enter` | Execute merge (when fragments selected with Merge tool) |

---

## 7. Success Metrics

| Metric | Target | How to measure |
|---|---|---|
| Time from first run to improved model | < 8 minutes for 5-image pool | Session recording |
| Corrections needed per pool | < 30 total across all rounds | Correction log |
| User can explain what they did | "I fixed some mistakes and it got better" | Post-session interview |
| Improvement propagation | Corrections on 2 images reduce errors on remaining 3 by ≥50% | Automated benchmarks |
| Adoption | >60% of Segment3D users enter Refine at least once | Product analytics |

---

## 8. Out of Scope (V1)

- **Multi-class refinement** — correcting cell type classifications (T-cell vs. cancer cell). V1 is single-class (object vs. background).
- **Collaborative refinement** — multiple users correcting the same pool.
- **Model sharing/export** — saving improved models as reusable assets (though the checkpoint is saved in the project folder).
- **Automatic quality scoring** — proactively flagging images that need corrections.
- **Real-time 3D propagation** — correcting a cell on one slice and having the fix automatically propagate through adjacent slices. V1 handles this through the model improvement step instead (see §4.4).
