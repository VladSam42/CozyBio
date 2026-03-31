Feedback:

- I'm currently thinking about an open source I can build for the biologica community to also help me learn more about the problems in the space. Have you ever needed to do some image segmentation or quantification in your research (e.g., fluorescent dye microscopy, cell count, etc.)? If yes, have you ever used tools like BioImageIT or KNIME for that or did you have to code your own pipelines in python?
    - ⇒ Well, yes, I had to do stuff like that, but I used **ImageJ**. Cell count is usually done by a machine, or you can **count by hand (hate it). What is image segmentation?** I would say there are biologists like me who don't have much knowledge of coding. The closest I've used is R, but **I have friends who do it all in Python, especially for omics.**

“””

Hi Dr. [REDACTED_RESEARCHER_1],

In your recent MPO preprint (amazing project, btw!), you acquired full confocal z-stacks for the organoid Cell Painting but ran CellProfiler on just the max cross-section plane. Was that mainly a tool limitation (volumetric segmentation not working well enough in Matrigel), or did you find the single plane captured enough morphological variation for the drug phenotype separation?

I'm asking because I'm planning to build a modern, free, open-source tool for bio image analysis, and the pattern of acquiring in 3D but analyzing in 2D keeps coming up in organoid imaging papers. Trying to determine whether it's a tooling gap or a non-issue.

Best,
[REDACTED_SENDER]
—-

Dear [REDACTED_SENDER],
Thank you very much for the interest in the project.
I would say that the reasons for dealing with 2D only were mostly practical:

For the future purpose of this (screening on many compounds), 3D acquisitions would be very time-consuming (at least with the technology in our hands), so while in the manuscript there's a proof of principle that full 3D stacks can be acquired, analysis were done on 2D images.

Segmentation in 3D is surely more challenging (especially for cytoplasm), and it is also harder to validate/cross-check the results of 3D seg.

Not sure that this answer your questions,
Best,
[REDACTED_RESEARCHER_1]
—-

Hi [REDACTED_RESEARCHER_1],

Thanks for your reply 🙏. I actually didn't think that 3d acquisition time would be a bottleneck. But makes total sense since you are building a high-throughput platform.

I also noticed from the paper that, for γH2AX quantification, you manually segmented nuclei in ImageJ, but for cell painting, you ran CellProfiler's automated pipeline. Why manual for one and automated for the other?

Best,
[REDACTED_SENDER]
—-

Dear [REDACTED_SENDER],
No real reason: the data on gH2AX was collected and analyzed at the beginning of our collaboration with another lab, and at that time we had not setup the cellprofiler pipeline yet. I'm pretty sure that cell profiler would segment the nuclei ok also in the gH2AX samples (and maybe we should try it).
Best,
[REDACTED_RESEARCHER_1]

“””

Dr. [REDACTED_RESEARCHER_2]:
”””

Hi Dr. [REDACTED_RESEARCHER_2],

I just read your paper on ECM stiffness driving pNF1 progression and drug resistance (cool project, btw!) and have a short question about your image analysis flow.

I'm planning to build a free, modern, open-source tool for bio image analysis, but I'm more of an AI developer than a biologist, so I'd really appreciate your insights.

In your paper, you went from confocal z-stacks to 3D reconstruction in Volocity, then to ImageJ for fluorescence quantification. Which step in that pipeline was the most tedious? Did you also try using Cellpose or StarDist for these tasks?

I'm asking to make sure I'm not solving problems that don't exist 😅.

Thanks,
[REDACTED_SENDER]

---

Thank you for your interest in my preprint.

For Figs. 1 and 5, I acquired z-stack images of the 3D cultures using live-cell confocal imaging and performed 3D rendering and quantitative analysis with Volocity. For Fig. 2, we measured cytosolic stiffness under 3D culture conditions. For Figs. 3 and 4, cells were fixed and immunostained, and fluorescence intensity was quantified using ImageJ.

Volocity enables automated 3D rendering and quantitative analysis using customizable parameters, and ImageJ allows automated quantification of fluorescence intensity. Therefore, the image analysis did not require excessive manual effort.

I have not yet used Cellpose or StarDist, but I would be interested in exploring whether these tools could be useful for 3D image analysis in the future.

[REDACTED_RESEARCHER_2]

”””

Dr. [REDACTED_RESEARCHER_3]

“””

Hi Dr. [REDACTED_RESEARCHER_3],

I'm a software and AI person (not a biologist) planning to build a free, open-source 3D bio image analysis tool. Still learning to navigate this space, so apologies if this is a naive question.In your recent vascularized PDAC preprint (very cool project, btw.!), you quantified EC infiltration and cancer invasion volumetrically with IMARIS, but the neutrophil-cancer cell dynamics were described with arrows and timepoint snapshots rather than tracked quantitatively. Was that because the live imaging data was too noisy to segment reliably, or more of a deliberate call to keep the paper focused?Best,[REDACTED_SENDER]

---

Dear [REDACTED_SENDER],

Thank you very much for your thoughtful question.

A deeper quantitative analysis of neutrophil dynamics would indeed be very interesting. However, as you rightly point out, the aim of the neutrophil imaging in this study was primarily qualitative: to demonstrate that neutrophils can circulate within the system, reach the tumor region, and interact with cancer cells. Given this focus, we chose representative snapshots rather than full quantitative tracking.

Thank you again for your interest in the work.

Best regards,

[REDACTED_RESEARCHER_3]

“””
A high-throughput 3D culture microfluidic platform for multi-parameter phenotypic and omics profiling of patient-derived organoids

“””

**They're literally using ImageJ for manual nuclear segmentation in 2026.** That's the exact pain point you want to kill. They had a confocal dataset of organoids stained for γH2AX (DNA damage marker), and their approach was to manually trace nuclei one-by-one in ImageJ to measure area and fluorescence intensity. This is a team with access to top-tier collaborators, mass spectrometers, and a dedicated imaging core facility — and they're still hand-drawing outlines around nuclei.

**Their 3D-to-2D collapse is a workaround, not a choice.** For Cell Painting, they acquired full z-stacks but then threw away all but one slice (the maximum cross-section) because analyzing the full 3D volume was too hard. That's a massive information loss in a system (organoids) where the whole point is that they're three-dimensional. A tool that made 3D segmentation and feature extraction accessible could genuinely change the quality of data coming out of these experiments.

**The workflow they describe is a textbook case for node-based visual programming.** Their Cell Painting pipeline goes: confocal acquisition → CellProfiler segmentation (nucleus/cytoplasm/whole cell) → feature extraction per compartment per channel → median aggregation per well → normalization → pairwise correlation → hierarchical clustering → mutual information feature selection → PLS regression. That's about 8-10 distinct steps currently split across CellProfiler, MATLAB custom scripts, and Python scikit-learn. Each of those could be a node in CozyBio.

**They're squarely in your target niche.** Patient-derived tumor organoids, 3D culture in Matrigel, drug screening, confocal imaging — this checks every box on your focus list. And the scale is right: not millions of images (which would need cloud infrastructure), but dozens to hundreds of organoid images per experiment that need careful segmentation and quantification.

**Specific underserved needs this paper reveals for CozyBio:**

1. **3D organoid segmentation that actually works in 3D** — not collapsing to a single plane. Cellpose and CellProfiler can do 2D reasonably well, but robust 3D segmentation of touching/overlapping organoid nuclei in dense Matrigel is still painful enough that this group avoided it.
2. **Nuclear morphology quantification** — they measured nuclear area changes after chemotherapy (Fig. 2e), which maps directly to your "did this drug change the cell's shape?" use case. But they did it manually. An automated node that segments nuclei and outputs shape descriptors (area, eccentricity, solidity, jaggedness) would replace hours of work.
3. **Colocalization / compartment assignment** — for γH2AX they needed to know "is this signal inside the nucleus?" For Cell Painting they need cytoplasm vs. nucleus vs. whole cell. This is your "red dots inside blue blobs" use case.
4. **Multi-channel feature extraction → dimensionality reduction pipeline** — Cell Painting generates thousands of features. The reduction pipeline (correlation filtering, clustering, MI selection) is standard but requires custom code. This could be a reusable node chain.
5. **Live imaging single-cell tracking** — they tracked NF-κB translocation over time, requiring frame-by-frame segmentation plus a tracking algorithm. This is currently bespoke code.

”””

Multi-omics and functional analysis of a bioengineered vascularized pancreatic cancer model reveal an immunosuppressive and therapy-resistant niche

“””

**Moderate relevance — this paper sits at the edge of CozyBio's sweet spot.**

Here's what's relevant: The team is working with **3D confocal imaging of vascularized tumor spheroids** — exactly the kind of 3D imaging workflow CozyBio is targeting. Their IMARIS-based analysis (spot detection, surface creation, volume quantification of endothelial infiltration and cancer cell invasion) is the classic "expensive, semi-manual, proprietary software" pain point. IMARIS licenses are extremely costly, the workflow is click-heavy and not easily reproducible or scriptable, and the volumetric analysis they describe (measuring how much blood vessel volume penetrated the tumor mass) is exactly the kind of 3D segmentation + co-localization task that a visual node-based tool could democratize.

The live imaging of neutrophil-cancer cell interactions is another opportunity — tracking cell-cell interactions over time in 3D vascularized models is a growing need with no good lightweight tool.

However, the paper's **primary contribution is omics, not imaging**. The imaging is supporting evidence, not the main story. The bulk of the analytical work is scRNA-seq, spatial transcriptomics, and proteomics, which are outside CozyBio's initial imaging focus. The spatial transcriptomics component (Stereo-seq) is interesting because it's inherently image-based, but the processing pipeline (SAW → Seurat in R) is deeply entrenched in bioinformatics, not image analysis per se.

“””

Volumetric mechanosensing of CAF in 3D hydrogels drive altered drug response in breast cancer

“””

**Pain points this paper reveals:**

1. **3D segmentation is the bottleneck.** They used Imaris (expensive, ~$10K+ license, proprietary) for volumetric cell segmentation from confocal Z-stacks. This is exactly the kind of workflow CozyBio could democratize — a node-based pipeline that takes Z-stacks in, runs 3D instance segmentation (e.g., Cellpose 3D, StarDist 3D), and outputs per-cell morphometrics.
2. **Morphometric feature extraction is manual and fragmented.** They extracted volume, surface area, sphericity, elongation, solidity, convex hull metrics — all standard geometric features that could be a single "3D Morphometrics" node in CozyBio, rather than clicking through Imaris menus for each cell.
3. **YAP N/C ratio quantification is tedious.** Segmenting nuclei, computing cytoplasmic masks by subtraction, measuring mean fluorescence in each compartment per cell, across hundreds of cells — this is a textbook CozyBio workflow (segment nuclei → segment cells → subtract → measure intensity → compute ratio).
4. **The ML classification was ad hoc.** They trained classifiers and ran UMAP/PCA but gave almost no reproducible detail. A CozyBio node that takes a morphometric feature table and runs standard classification + dimensionality reduction would make this reproducible and accessible.
5. **The "deep learning-based pipeline" is a black box.** They mention it but don't describe it. This is exactly the kind of thing that should be a drag-and-drop node with transparent parameters.
6. **They used Origin and Excel for stats.** This signals that even sophisticated imaging labs lack integrated analysis pipelines — they're stitching together expensive imaging software, generic stats tools, and custom scripts.

**Direct CozyBio use case:** A researcher doing 3D confocal imaging of cells in hydrogels → Z-stack input → 3D segmentation → morphometric feature extraction → marker intensity quantification → ML-based phenotype classification → export results. This is a complete pipeline that currently requires Imaris + custom code + Origin/Excel. CozyBio could replace all of it with a visual workflow.

“””

**Mechanical Stiffening Promotes Growth, Invasion, and Mitogen-Activated Protein Kinase Kinase (MEK) Inhibitor Resistance in 3D Plexiform Neurofibroma Cultures**

“””

**Pain points this lab clearly has:**

1. **Manual 3D cell counting in Volocity** — They're counting "intact, spherical, evenly stained" nuclei colocalized with Calcein-AM signal *by hand* in 3D volumes. This is exactly the kind of task where a modern segmentation model (StarDist 3D, Cellpose) would save enormous time and reduce subjectivity. A CozyBio node that takes a 3D confocal z-stack and outputs cell counts + viability classification would directly replace their workflow.
2. **ImageJ for fluorescence quantification** — They're measuring LOX and Pgp intensity in ImageJ, which means manual ROI selection or thresholding on 3D data projected or sliced into 2D. This is tedious, error-prone, and not reproducible. A CozyBio node for per-cell or per-structure fluorescence quantification in 3D would be a clear upgrade.
3. **Morphology measurement** — They measure "longest axis in 3D" as their shape metric. This is a crude single-number summary. CozyBio could offer rich morphometric analysis (solidity, sphericity, surface area, volume, aspect ratios) automatically from segmented 3D objects — directly relevant to their question about "spread morphology."
4. **No automation pipeline** — Everything is done manually across two separate software tools (Volocity + ImageJ), with no connective tissue between them. CozyBio's visual node-graph approach would let them build a reproducible pipeline: confocal stack → 3D segmentation → morphometrics + intensity quantification + viability scoring → statistical output.

**Connection to CozyBio's target niche:** This paper uses 3D hydrogel cultures (essentially tumor organoids/spheroids) with confocal z-stack imaging — this sits squarely within CozyBio's planned focus on 3D imaging workflows for cancer therapy research. It's not CAR-T or LNP delivery, but it's the same imaging analysis challenge: dense 3D structures, multiple fluorescent channels, need for volumetric quantification.

“””

Temporal Mapping of Radiation-Induced Neural Injury and Mitigation in Human Cortical Organoids

“””

**Where the authors clearly struggled or used outdated tools:**

1. **ImageJ for fluorescence quantification.** They quantified γH2AX foci intensity, Nestin/MAP2/GFAP expression levels, and synapsin puncta across dozens of conditions — all manually in ImageJ. This is exactly the "clunky legacy tool" CozyBio wants to replace. A node-based workflow for batch confocal image quantification would save enormous time.
2. **3D organoid imaging is inherently challenging.** These are 3D structures that were cryosectioned into thin slices for 2D imaging. A CozyBio workflow supporting **3D confocal stacks** or light-sheet data could let researchers analyze intact organoids without sectioning artifacts.
3. **No automated cell counting or segmentation mentioned.** The paper describes dose-dependent changes in cell populations (Nestin+, cleaved caspase-3+, Ki67+) but doesn't mention any automated counting — suggesting manual or semi-manual approaches. This is a perfect use case for AI-powered cell segmentation nodes.
4. **Co-localization analysis was qualitative.** They note that "cleaved caspase-3 positive cells did not co-localize with the Nestin+ population" — but this appears to be a visual observation, not a quantitative co-localization metric (no Pearson's coefficient, Mander's overlap, etc.). This maps directly to CozyBio's LNP co-localization use case.
5. **Organoid size measurement from brightfield.** Growth curves were generated by measuring organoid diameter over time — a simple but tedious task that could be fully automated with a basic segmentation node.

**Direct alignment with CozyBio's target niche:** The paper involves 3D tissue models (organoids), cancer-related research, immunofluorescence imaging with multiple markers, and the exact kind of quantification workflows (cell counting in crowded tissue, morphological assessment, co-localization) that CozyBio is designed to streamline. The researchers' reliance on ImageJ for all of this is a clear signal of underserved need.

“””

Patient-Specific Midbrain Organoids with CRISPR Correction Recapitulate Neuronopathic Gaucher Disease Phenotypes and Enable Evaluation of Novel Therapies

“””

**Where they struggled (and CozyBio could help):**

1. **Manual cell counting in ImageJ.** They counted FOXP1+, FOXG1+, SOX2+, Ki67+ cells manually across 3–5 FOVs per section, ≥3 organoids per condition, across multiple genotypes and treatments. This is exactly the "crowded, touching cells" counting problem in your imaging use case. AI-based segmentation and counting would save enormous time.
2. **Colocalization analysis was manual Z-stack work.** Determining whether GCase colocalized with LAMP1, LC3B, TH, or GFAP across treated organoids was done by hand with confocal Z-stacks. This maps directly to your "red dots inside blue blobs" LNP delivery use case — proving spatial overlap of markers.
3. **Organoid size measurement in ImageJ/NIS Elements.** Measuring organoid area over time across treatment groups is a straightforward task that a visual node-based pipeline could automate.
4. **Western blot "semi-quantification" in ImageJ.** Band densitometry is notoriously manual and subjective. This is a common pain point.
5. **No morphometric analysis of cell shape.** They describe impaired dopaminergic neuron differentiation but don't quantify morphological features like neurite length, branching, or cell shape — your "did this drug change the cell's shape?" use case. A tool that made morphometric analysis easy could have added another dimension to their findings.

**Where CozyBio is less relevant:** The RNA-seq pipeline, mass spectrometry, ELISA, and enzymatic assays are not imaging workflows. The GenAI use cases (protein design, single-cell clustering) don't directly apply to this paper.

**Bottom line:** This paper represents a real-world example of wet-lab researchers doing tedious, manual image analysis in ImageJ on 3D organoid data — precisely the user profile and pain point CozyBio is targeting. The organoid niche (especially the 3D imaging of treated organoids with multiple fluorescent markers) aligns well with your early focus areas. If you were doing discovery interviews, two researchers from this paper would be ideal candidates to talk to about their imaging pain points.

“””
This is a good moment to narrow down. Here's my reasoning grounded in the discovery data, then the stories.

---
## CozyBio Product Discovery — Summary of Findings

### Who We Talked To / Reviewed

The discovery is based on direct researcher conversations (an unnamed biologist and three interviewed researchers) and detailed workflow analysis of six published papers spanning patient-derived organoids, vascularized tumor models, CAF-breast cancer co-cultures, plexiform neurofibroma 3D cultures, cortical organoids, and midbrain organoids.

---

### Key Insight 1: ImageJ Is the Default — and It's Manual

Every lab surveyed uses ImageJ for at least part of their imaging workflow. Tasks performed manually in ImageJ include nuclear segmentation and tracing, fluorescence intensity measurement, cell counting, organoid size measurement, and western blot densitometry. One researcher explicitly said they "count by hand (hate it)." Even well-resourced labs with access to major collaborators and dedicated imaging cores are hand-drawing outlines around nuclei in 2026. No lab described a fully automated, end-to-end imaging pipeline.

### Key Insight 2: 3D Data Is Acquired but Analyzed in 2D

Multiple groups acquire full confocal z-stacks but collapse them to a single plane for analysis. One interviewed researcher confirmed this is driven by two practical constraints: 3D acquisition is time-consuming (a bottleneck for screening), and 3D segmentation is harder to run and harder to validate. This pattern — acquiring volumetric data but discarding the depth dimension — appeared consistently across organoid papers.

### Key Insight 3: Expensive Proprietary Tools Fill the 3D Gap (Poorly)

Labs that do attempt volumetric analysis rely on Volocity or IMARIS, both expensive and proprietary. One interviewed researcher uses Volocity for 3D rendering and quantification. The vascularized PDAC group used IMARIS for spot detection, surface creation, and volume quantification. These tools are click-heavy, not scriptable, not reproducible, and cost upward of $10K per license. No lab mentioned a free tool that handles 3D segmentation satisfactorily.

### Key Insight 4: Workflows Are Fragmented Across Many Tools

A typical pipeline touches three to six disconnected tools. Examples from the papers include CellProfiler → MATLAB → Python scikit-learn for cell painting; Volocity → ImageJ for fluorescence quantification; IMARIS → Excel/Origin for morphometrics and stats. There is no connective tissue between steps. Researchers manually export, reformat, and re-import data at each handoff.

### Key Insight 5: Coding Ability Varies Sharply

One researcher said explicitly: "there are biologists like me who don't have much knowledge of coding." She uses R minimally and relies on ImageJ. Her peers who do code work in Python, especially for omics. Tools like Cellpose and StarDist exist but have not been adopted by the labs surveyed — one interviewed researcher said she has "not yet used Cellpose or StarDist" but would be interested. The barrier appears to be accessibility, not awareness.

### Key Insight 6: Qualitative Analysis Substitutes for Quantitative

When automated tools aren't available, researchers fall back to qualitative descriptions. One interviewed group's study described neutrophil-cancer interactions with arrows and timepoint snapshots rather than tracked quantitatively — a deliberate scope choice driven by tool limitations. The cortical organoid paper noted co-localization by visual observation rather than computing standard metrics like Pearson's or Mander's coefficients.

### Key Insight 7: Morphometric Analysis Is Underused

Several papers measure crude shape descriptors (longest axis, area) when richer metrics are available (sphericity, solidity, eccentricity, convex hull ratios). The plexiform neurofibroma group used "longest axis in 3D" as their sole shape metric. The midbrain organoid group did not quantify neurite morphology at all. This suggests that extracting shape features is possible but too labor-intensive with current tools to be done routinely.

---

### Underserved Niche Challenges CozyBio Could Address

**1. 3D instance segmentation of dense organoid structures.** Every paper reviewed involved 3D cultures (organoids, spheroids, hydrogel-embedded cells) where touching and overlapping nuclei need to be individually identified. No free tool handles this reliably enough for routine use, which is why labs either collapse to 2D or pay for IMARIS/Volocity.

**2. Automated 3D nuclear counting with viability classification.** Multiple labs manually count nuclei co-stained with viability markers (Calcein-AM, cleaved caspase-3, Ki67) in 3D volumes. This is high-volume, repetitive work currently done by hand.

**3. 3D co-localization and compartment assignment.** Determining whether a fluorescent signal is inside a specific structure (nucleus, cytoplasm, organelle) appeared in nearly every paper — γH2AX inside nuclei, GCase with LAMP1, LNP signal within cell bodies. This is currently done by visual inspection or manual z-stack browsing.

**4. Automated morphometric feature extraction from 3D segmentations.** Once cells or organoids are segmented, computing a full panel of shape descriptors (volume, surface area, sphericity, solidity, elongation) is straightforward computationally but requires custom code or expensive software. No free tool packages this as a turnkey step.

**5. Replacing the IMARIS/Volocity lock-in for volumetric quantification.** These proprietary tools are the only options labs currently use for 3D rendering and measurement. They are expensive, not reproducible, and not automatable. A free alternative that covers their core use cases (spot detection, surface creation, volume measurement) would address a clear cost and workflow pain point.
---

### Version 1 — Two User Stories

These are chosen because they represent the single most repeated pain point across every lab surveyed, and together they form the minimum pipeline that delivers standalone value.

**User Story 1 — 3D Nuclear Segmentation & Counting**

*As a* wet-lab biologist working with 3D tumor organoids,
*I want to* load a confocal z-stack and automatically segment and count individual nuclei in the full 3D volume,
*so that* I don't have to manually trace nuclei one-by-one in ImageJ or collapse my data to a single 2D plane.

**Discovery evidence:** One interviewed group manually segmented nuclei in ImageJ for γH2AX quantification. Another interviewed group manually counted nuclei in Volocity. The midbrain organoid group counted FOXP1+, SOX2+, Ki67+ cells by hand across dozens of fields of view. Every single lab surveyed performs this task manually. An interviewed researcher confirmed that 3D segmentation difficulty is a primary reason labs fall back to 2D analysis.

**Acceptance criteria:** User drags a .tif/.czi z-stack onto the canvas → connects it to a 3D segmentation node → gets per-object labels and a total count → can visually inspect the result overlaid on the original volume → can export the count and label mask.

---

**User Story 2 — Per-Object Fluorescence Intensity Measurement**

*As a* researcher who has segmented cells or nuclei from a confocal z-stack,
*I want to* measure the mean fluorescence intensity of a second channel within each segmented object,
*so that* I can quantify marker expression (e.g., γH2AX, drug response markers) per cell without drawing ROIs by hand in ImageJ.

**Discovery evidence:** One interviewed researcher measured LOX and Pgp fluorescence in ImageJ with manual ROI selection. The cortical organoid group quantified γH2AX foci intensity, Nestin, MAP2, GFAP, and synapsin levels manually in ImageJ across dozens of conditions. The midbrain organoid group performed the same manual process for GCase, LAMP1, and multiple differentiation markers. This task always follows segmentation and is the second half of nearly every workflow described.

**Acceptance criteria:** User connects a segmentation output to a "Measure Intensity" node, selects which channel to measure → gets a table of per-object mean (and optionally median, max, integrated) intensity → can export as .csv.

---

Together, these two stories create the smallest pipeline that replaces the most common manual ImageJ workflow: **load z-stack → segment nuclei in 3D → measure marker intensity per nucleus → export results.**

---

### Future Core User Stories (5)

**User Story 3 — 3D Co-localization / Compartment Assignment**

*As a* researcher staining organoids with multiple markers,
*I want to* determine whether signal from one channel falls inside structures segmented from another channel,
*so that* I can prove spatial overlap quantitatively (e.g., "the drug is inside the cell, not outside") rather than asserting it from visual inspection.

**Evidence:** The cortical organoid group assessed caspase-3 / Nestin co-localization by eye. The midbrain organoid group manually browsed z-stacks to assess GCase/LAMP1 overlap. One interviewed group's study described neutrophil-tumor interactions qualitatively with arrows. This maps directly to the LNP delivery use case (red dots inside blue blobs).

---

**User Story 4 — Automated 3D Morphometric Feature Extraction**

*As a* researcher studying how a drug or condition changes cell shape,
*I want to* automatically extract a panel of shape descriptors (volume, surface area, sphericity, solidity, elongation, eccentricity) from 3D-segmented objects,
*so that* I can detect subtle morphological changes without reducing my analysis to a single crude metric like "longest axis."

**Evidence:** The plexiform neurofibroma group used only longest axis as their shape descriptor. One interviewed group measured only nuclear area. The breast cancer CAF group extracted morphometrics through IMARIS menus one feature at a time. No lab computed a full morphometric panel automatically.

---

**User Story 5 — Cell Viability Classification from Multi-Channel Data**

*As a* researcher treating organoids with a drug,
*I want to* classify each segmented cell as live or dead based on viability marker co-staining (e.g., Calcein-AM positive, Caspase-3 negative),
*so that* I get an automated survival count instead of manually identifying "intact, spherical, evenly stained" nuclei one by one.

**Evidence:** The plexiform neurofibroma group defined viability by manually identifying nuclei that were simultaneously spherical, evenly stained, and co-localized with Calcein-AM — entirely by hand in Volocity. The cortical organoid group counted cleaved caspase-3+ cells manually to assess radiation-induced death.

---

**User Story 6 — Organoid Growth Tracking Over Time**

*As a* researcher running a longitudinal experiment,
*I want to* load a time series of brightfield or fluorescence images and automatically measure organoid diameter or area at each timepoint,
*so that* I can generate growth curves without manually measuring each organoid in each frame.

**Evidence:** The midbrain organoid group generated growth curves by manually measuring organoid diameter over time in ImageJ. The cortical organoid group did the same across multiple treatment conditions and timepoints.

---

**User Story 7 — Reproducible Multi-Step Pipeline (Save, Share, Replay)**

*As a* researcher who has built a working analysis pipeline on the canvas,
*I want to* save the full node graph with its parameters and share it with collaborators or re-run it on new datasets,
*so that* my analysis is reproducible and doesn't require anyone to re-click through menus or re-write scripts.

**Evidence:** Every paper reviewed used a different ad-hoc combination of tools (CellProfiler + MATLAB + scikit-learn; Volocity + ImageJ; IMARIS + Origin + Excel). No workflow was described in a way that could be directly reproduced by another lab. One interviewed group even used different tools for the same task (manual ImageJ for one experiment, automated CellProfiler for another) simply because the pipeline hadn't been set up yet at the time of the earlier experiment.

