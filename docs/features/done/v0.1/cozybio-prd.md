# CozyBio — Product Requirements Document

## What CozyBio Is

CozyBio is a free, open-source, browser-based visual analysis platform for wet-lab biologists. It replaces legacy tools like ImageJ, IMARIS, and Volocity with a modern, AI-assisted interface that requires no coding. The early focus is 3D imaging workflows for cancer therapy research: patient-derived tumor organoids, CAR-T organoid co-cultures, tumor spheroid immune co-cultures, tumor immune microenvironment, and lipid nanoparticle intracellular delivery.

---

## Discovery

### Sources

Based on direct researcher conversations (an unnamed biologist and three interviewed researchers) and detailed workflow analysis of six published papers spanning patient-derived organoids, vascularized tumor models, CAF-breast cancer co-cultures, plexiform neurofibroma 3D cultures, cortical organoids, and midbrain organoids. Full raw data in `docs/feedback/`.

### Key Insights

**1. ImageJ is the default — and it's manual.** Every lab surveyed uses ImageJ for at least part of their imaging workflow. Tasks performed manually include nuclear segmentation and tracing, fluorescence intensity measurement, cell counting, organoid size measurement, and western blot densitometry. One researcher explicitly said they "count by hand (hate it)." Even well-resourced labs with major collaborators and dedicated imaging cores hand-draw outlines around nuclei in 2026. No lab described a fully automated end-to-end pipeline.

**2. 3D data is acquired but analyzed in 2D.** Multiple groups acquire full confocal z-stacks but collapse them to a single plane for analysis. One interviewed researcher confirmed this is driven by two constraints: 3D acquisition is time-consuming (a bottleneck for screening), and 3D segmentation is harder to run and harder to validate. This pattern appeared consistently across every organoid paper reviewed.

**3. Expensive proprietary tools fill the 3D gap poorly.** Labs that attempt volumetric analysis rely on Volocity or IMARIS — both expensive ($10K+ licenses), click-heavy, not scriptable, and not reproducible. No lab mentioned a free tool that handles 3D segmentation satisfactorily.

**4. Workflows are fragmented across many tools.** A typical pipeline touches 3–6 disconnected tools. Examples: CellProfiler → MATLAB → Python scikit-learn for cell painting; Volocity → ImageJ for fluorescence quantification; IMARIS → Excel/Origin for morphometrics and stats. Researchers manually export, reformat, and re-import data at each handoff.

**5. Coding ability varies sharply.** One researcher said explicitly: "there are biologists like me who don't have much knowledge of coding." She uses R minimally and relies on ImageJ. Peers who do code work in Python, mainly for omics. Cellpose and StarDist exist but haven't been adopted by the labs surveyed — one interviewed researcher said she has "not yet used Cellpose or StarDist" but would be interested. The barrier is accessibility, not awareness.

**6. Qualitative analysis substitutes for quantitative.** When automated tools aren't available, researchers fall back to qualitative descriptions. One interviewed group's study described neutrophil-cancer interactions with arrows and timepoint snapshots rather than quantitative tracking. The cortical organoid paper noted co-localization by visual observation rather than computing standard metrics (Pearson's, Mander's).

**7. Morphometric analysis is underused.** Several papers measure crude shape descriptors (longest axis, area) when richer metrics exist (sphericity, solidity, eccentricity, convex hull ratios). The plexiform neurofibroma group used only "longest axis in 3D." The midbrain organoid group didn't quantify neurite morphology at all. Extracting shape features is possible but too labor-intensive with current tools to do routinely.

### Underserved Niche Challenges

1. **3D instance segmentation of dense organoid structures.** Every paper involved 3D cultures where touching/overlapping nuclei need individual identification. No free tool handles this reliably enough for routine use.
2. **Automated 3D nuclear counting with viability classification.** Multiple labs manually count nuclei co-stained with viability markers (Calcein-AM, caspase-3, Ki67) in 3D volumes — high-volume, repetitive, entirely by hand.
3. **3D co-localization and compartment assignment.** Determining whether a signal is inside a specific structure (nucleus, cytoplasm, organelle) appeared in nearly every paper — currently done by visual inspection or manual z-stack browsing.
4. **Automated morphometric feature extraction from 3D segmentations.** Computing shape descriptors (volume, surface area, sphericity, solidity, elongation) is computationally straightforward but requires custom code or expensive software. No free tool packages this as a turnkey step.
5. **Replacing the IMARIS/Volocity lock-in for volumetric quantification.** These are the only options labs currently use for 3D measurement. Expensive, not reproducible, not automatable.

---

## UX Model

### Core Interaction Model

Under the hood, the system uses a node-based processing graph — the most customizable and extensible representation. But the default user experience hides this complexity entirely. Users interact with their data visually through an explorer, converse with an AI agent via chat, and see their workflow as a linear step list. The node graph is always available as an advanced view for power users or debugging, but never required.

Configuration happens through conversation, not parameter panels. The user says "segment the nuclei." The agent creates the appropriate processing steps, sets parameters based on image metadata, and runs the pipeline. The user says "it's merging the touching ones" and the agent adjusts parameters and reruns. The user never sees a 15-parameter form.

The project is a folder of human-readable files — pipeline definition, input data, and outputs all live together. Copy the folder, share it with a collaborator, or re-run it on new data.

### Result Review & Correction

Automated results are a starting point, not a final answer. After each processing step, users can visually inspect results in the Explorer: rotate the 3D volume, toggle segmentation overlays, click individual objects to check measurements. If the automated result is wrong — a merged nucleus, a missed cell, a misclassified object — users can manually correct it directly in the viewer.

The model is similar to CVAT: the system pre-labels, the user reviews and finalizes. This is critical because:
- Researchers need to trust results before publishing. Visual verification at every step builds that trust.
- No segmentation model is perfect. The ability to catch and fix errors is what makes the tool usable for real science.
- We are not a model training or fine-tuning app. We apply existing models and give users the tools to verify and correct their output.

### Batch Processing

The system supports both single-image interactive exploration and batch processing of multiple images through the same pipeline. Real labs process 10–100+ images per experiment. "Segment the nuclei in all the images in this folder" is a day-one request. Once a user builds and validates a pipeline on a single image, they can run it across an entire dataset. Batch runs execute with parallelization where the hardware allows.

### Four Main Views

1. **Explorer View** — The primary view. The user's data is always front and center. After each step, the user can inspect results: rotate the 3D volume, toggle segmentation overlays, click individual cells to see measurements. Supports manual correction of automated results. Adapts to the stage of analysis (volume viewer, table viewer, chart viewer).

2. **Node Graph View** — The full directed acyclic graph of processing nodes. By default, users don't need this — the agent builds and manages the graph. Advanced users can open it to inspect, manually edit, or extend the pipeline.

3. **Chat Interface** — The agentic interface. The user describes what they want in natural language, the agent builds or modifies the pipeline, runs it, and presents results. Also used for iterative refinement ("the segmentation is too aggressive," "measure a different channel").

4. **Project Explorer** — A file browser / project management panel. Shows the project folder structure, lists available projects, and allows importing new data files. Also provides access to the app-level custom node library and model files.

---

## User Stories

### V1 (MVP)

**User Story 1 — 3D Nuclear Segmentation & Counting**

*As a* wet-lab biologist working with 3D tumor organoids,
*I want to* load a confocal z-stack and automatically segment and count individual nuclei in the full 3D volume,
*so that* I don't have to manually trace nuclei one-by-one in ImageJ or collapse my data to a single 2D plane.

**Discovery evidence:** One interviewed group manually segmented nuclei in ImageJ for γH2AX quantification. Another interviewed group manually counted nuclei in Volocity. The midbrain organoid group counted FOXP1+, SOX2+, Ki67+ cells by hand across dozens of fields of view. Every single lab surveyed performs this task manually. An interviewed researcher confirmed that 3D segmentation difficulty is a primary reason labs fall back to 2D analysis.

**Acceptance criteria:** User loads a .tif/.czi z-stack → tells the agent to segment nuclei → sees per-object labels overlaid in the 3D explorer → gets a total count → can visually review and correct individual labels → can export count and label mask.

**User Story 2 — Per-Object Fluorescence Intensity Measurement**

*As a* researcher who has segmented cells or nuclei from a confocal z-stack,
*I want to* measure the mean fluorescence intensity of a second channel within each segmented object,
*so that* I can quantify marker expression (e.g., γH2AX, drug response markers) per cell without drawing ROIs by hand in ImageJ.

**Discovery evidence:** One interviewed researcher measured LOX and Pgp fluorescence in ImageJ with manual ROI selection. The cortical organoid group quantified γH2AX foci intensity, Nestin, MAP2, GFAP, and synapsin levels manually across dozens of conditions. The midbrain organoid group performed the same process for GCase, LAMP1, and multiple differentiation markers.

**Acceptance criteria:** User tells the agent to measure intensity in a selected channel → gets a table of per-object mean/median/max/integrated intensity → can inspect per-cell values by clicking objects in the explorer → can export as .csv.

Together these two stories create the smallest pipeline that replaces the most common manual ImageJ workflow: **load z-stack → segment nuclei in 3D → measure marker intensity per nucleus → export results.**

### Future Core Stories

**User Story 3 — 3D Co-localization / Compartment Assignment**

*As a* researcher staining organoids with multiple markers,
*I want to* determine whether signal from one channel falls inside structures segmented from another channel,
*so that* I can prove spatial overlap quantitatively rather than asserting it from visual inspection.

**Evidence:** The cortical organoid group assessed caspase-3/Nestin co-localization by eye. The midbrain organoid group manually browsed z-stacks to assess GCase/LAMP1 overlap. One interviewed group's study described neutrophil-tumor interactions qualitatively with arrows. Maps directly to the LNP delivery use case.

**User Story 4 — Automated 3D Morphometric Feature Extraction**

*As a* researcher studying how a drug or condition changes cell shape,
*I want to* automatically extract a panel of shape descriptors (volume, surface area, sphericity, solidity, elongation, eccentricity) from 3D-segmented objects,
*so that* I can detect subtle morphological changes without reducing my analysis to a single crude metric.

**Evidence:** The plexiform neurofibroma group used only "longest axis" as their shape descriptor. One interviewed group measured only nuclear area. The breast cancer CAF group extracted morphometrics through IMARIS menus one feature at a time.

**User Story 5 — Cell Viability Classification from Multi-Channel Data**

*As a* researcher treating organoids with a drug,
*I want to* classify each segmented cell as live or dead based on viability marker co-staining,
*so that* I get an automated survival count instead of manually identifying viable nuclei one by one.

**Evidence:** The plexiform neurofibroma group defined viability by manually identifying nuclei that were simultaneously spherical, evenly stained, and co-localized with Calcein-AM — entirely by hand in Volocity. The cortical organoid group counted cleaved caspase-3+ cells manually.

**User Story 6 — Organoid Growth Tracking Over Time**

*As a* researcher running a longitudinal experiment,
*I want to* load a time series and automatically measure organoid diameter or area at each timepoint,
*so that* I can generate growth curves without manually measuring each organoid in each frame.

**Evidence:** The midbrain organoid group generated growth curves by manually measuring organoid diameter over time in ImageJ. The cortical organoid group did the same across multiple treatment conditions.

**User Story 7 — Reproducible Pipeline Save/Share/Replay**

*As a* researcher who has built a working analysis pipeline,
*I want to* save the full pipeline with its parameters and re-run it on new datasets or share it with collaborators,
*so that* my analysis is reproducible and doesn't require anyone to re-click through menus or re-write scripts.

**Evidence:** Every paper reviewed used a different ad-hoc combination of tools. No workflow was described in a way that could be directly reproduced by another lab. One interviewed group used different tools for the same task across experiments simply because the pipeline hadn't been set up yet at the time of the earlier experiment.

---

## Delivery

The MVP ships as an **installer script** (.bat for Windows, .sh for macOS/Linux), following the model proven by ComfyUI and Automatic1111. On first run, the script downloads miniconda into the app folder, creates an isolated Python environment, installs all dependencies, starts the FastAPI server, and opens the user's default browser to localhost. First launch takes ~5–10 minutes; subsequent launches take seconds. No system-wide installation, no Docker, no admin privileges required.

This approach has near-zero packaging overhead, letting development effort focus entirely on the product. The architecture is structured so that wrapping in Tauri or Electron later for a polished desktop app requires zero product code changes.

---

## Data Privacy

CozyBio's primary users are academic researchers who publish their data openly. The AI agent sends project context (file metadata, parameter values, error messages, and potentially image data when needed to make good workflow decisions) to the configured LLM provider. The user is shown a clear warning at first run explaining what data is sent externally. Beyond that, data privacy compliance is the responsibility of the individual researcher and their institution — it is not CozyBio's concern and not something we build around.

Local-only mode via Ollama (or similar) is supported through the LLM provider abstraction, so researchers with data sensitivity constraints can use CozyBio without any data leaving the machine.
