# CozyBio v0.4 — Agentic Interface

## What This Feature Is

An AI assistant in the Chat tab that lets biologists build, configure, and extend analysis workflows through conversation. The researcher describes what they need; the assistant manipulates the node graph, tunes parameters, and writes custom nodes when no built-in node exists. The researcher never writes code.

---

## Discovery

Evidence restated from main PRD. New signals:

**[Researcher 1]** "We had quite some time sunk in segmentation — annotation, parameter tuning, and adjusting the data that had different confocal parameters to tune them for an optimized pipeline."

**[Researcher 2]:** Needs to "precisely measure number of interactions, duration, frequency and sequence of the interactions" between neutrophils and cancer cells. No off-the-shelf tool supports this — she needs custom measurement logic.

**Leica Analytica team:** "Biologists have wildly different needs. The Aivia sofware grows a lot and has a lot of custom tools and workflows and they are still getting a lot of requests from researchers and have to keep expanding it. The UI becomes very cumbersome."

**Core insight.** Building a node graph requires knowing what nodes exist, how they connect, and what parameters mean. For a non-coding biologist, this is a learning curve on top of the science. The assistant eliminates it: describe the science, get a working pipeline. For niche analyses, the assistant writes the node itself — the researcher validates through results, not code review.

---

## Scope

**In scope:** Conversational graph construction. Parameter tuning. Custom node creation. Diagnostic explanation and fix. Context persistence across sessions.

**Out of scope:** Execution control (Run/Stop/Export stay user-driven). Data exploration and viewer navigation by the agent. No local LLMs are supported for now, only cloud providers.

---

## UX Design

### Where the Chat Lives

The Chat tab in the Config panel (rightmost panel). Sits alongside Config (node params) and Info (measurements). The user toggles to it like any other tab.

Not a modal, overlay, or floating window. The assistant is part of the workspace.

### Interaction Model

No explicit modes or autonomy settings. The assistant calibrates to the task:

| User says | What happens |
|-----------|-------------|
| "What does flow_threshold do?" | Explains. No graph changes. |
| "Segment the nuclei in channel 1" | Proposes a plan → user approves → creates and wires nodes. |
| "The cells are too merged, try smaller diameter" | Edits the parameter directly. |
| "I need to measure distance from each nucleus to the nearest vessel" | Proposes a custom node spec → user approves via button → writes and registers the node. |
| "What's wrong with my graph?" | Reads diagnostics, explains in plain language, offers to fix. |

### Plan → Approve → Apply

For actions that modify the project, the assistant follows this cycle (similar to Plan->Build in Cursor):

**Plan.** Describes what it will do in natural language: which nodes to create/edit/delete, what connections and parameters, and why.

**Approve.** The user says "go ahead," refines ("change the diameter to 25 instead"), or rejects. For custom node creation, explicit approve/reject buttons appear — typing "yes" is not enough.

**Apply.** The assistant writes the files. The graph canvas updates through the same mechanism as manual edits.

**Threshold.** Low-risk single-parameter edits (e.g. "try diameter 25") skip the plan step — the assistant applies and confirms: "Done — set diameter to 25 on segment-nuclei." The user can say "undo that" to revert. Multi-node changes and custom node creation always show a plan first.

### Empty State and Onboarding

When the user opens the Chat tab for the first time:

- If no API key is configured: a setup prompt with a link to `~/.cozybio/config.yaml` and a brief explanation of provider options (cloud providers need an API key). Only support cloud providers for now, no local LLMs.
- Will also require an app settings page to edit the API keys and providers.
- If API key is set but the workflow is empty: three starter prompt chips below the input: `"Segment the nuclei"` · `"What nodes are available?"` · `"Help me build a pipeline"`.
- If the workflow already has nodes: a one-line context summary above the input: "Working on *my-workflow* — 3 nodes, 12 samples."

### Chat UI Elements

Standard message thread (user right, assistant left), plus:
- **Tool-call cards.** When the assistant creates/edits/deletes a node, a collapsed card appears inline: "Created Segment3D → segment-nuclei." Expandable to show details.
- **Node chips.** Node names mentioned in assistant messages render as clickable chips → selects the node on canvas and shows its params in Config tab.
- **Approval buttons.** For HITL-gated actions (custom nodes), approve/reject buttons render inline at the end of the assistant's message.
- **Error cards.** Diagnostic messages embed in chat with a "Show full error" toggle.
- **Progress indicator.** While the assistant is working (especially custom node generation), a streaming text cursor and a subtle "thinking" indicator appear. Tool calls show as they happen.
- **Todo list.** For multi-step plans, a progress checklist appears in chat showing steps completed/remaining.

### Graph Canvas Behavior

Agent changes appear on the Graph panel the same way manual changes do:
- New nodes appear with a brief fade-in animation at auto-layouted positions (left-to-right topological order). The user can drag to reposition.
- Modified nodes briefly flash their border (info-blue) to draw attention.
- No ghost nodes, diff overlays, or agent-specific visual language. The graph is the graph, regardless of who edited it.

### Undo

Similar to the current mechanism in Cursor:
- editing the previous message => prompt to revert to the previous files state, removes the latest agent response
- small button at the corner othe message to revert to the previous files state, removes the latest agent response
- explicit "Reject" button to reject the cahnges made in the latest agent work, without removing the latest agent response

### What the Assistant Knows

The assistant has access to: project metadata, pool sample metadata (shape, axes, channels, pixel sizes), the current workflow graph, all registered node type schemas, per-item execution status, and current diagnostics, as well as agentic (hidden) context and scratchpad data.

The assistant does **not** have access to raw image data. It reads metadata and execution summaries (e.g. "247 labels found, shape [35, 512, 708]"). This is enough to reason about pipeline structure and parameters.

Conversation persists per-project across sessions.

---

## Custom Node Creation

The highest-value, highest-risk capability. When no built-in node covers the researcher's need, the assistant writes one.

### Flow

**1. User describes the need.**

> "I need to measure the distance from each nucleus to the nearest CD31-positive structure. CD31 is in channel 3."

**2. Assistant proposes a spec (not code).** Plain language: what it takes as input, what it outputs, what parameters are adjustable.

> I'll create "DistanceToStructure" — takes your segmented nuclei (LABELS) and the raw volume (IMAGE), extracts channel 3, thresholds it, and for each nucleus computes distance to the nearest vessel voxel. Output: a table with label_id, centroid coordinates, and distance in µm. You'll be able to adjust the channel, threshold method, and distance metric. Create this node?

**3. User approves** via the "Create node" button.

**4. Assistant writes the node,** registers it, adds it to the graph, and wires it to upstream nodes. The new node appears on canvas and in the workflow table like any built-in node.

**5. User runs and inspects.** If results are wrong, the conversation continues: "The distances seem too large — are you using pixel units or physical units?" The assistant fixes the node and the user re-runs.

### Safety

- Custom node creation is the only HITL-gated action (explicit button approval).
- Custom nodes run within the standard runner: same timeouts, same OOM handling, same error reporting.
- Custom nodes use only the pre-installed scientific Python stack (numpy, scipy, scikit-image, pandas). If a requested analysis needs an unavailable library, the assistant says so.
- Institutional deployments can disable custom nodes entirely via `--disable-custom-nodes`.
- Custom node source files are readable Python in `~/.cozybio/custom_nodes/`. Power users can inspect and edit them.

---

## User Stories

### Story A — Pipeline Construction

*As a* biologist who has imported confocal z-stacks of tumor organoids,
*I want to* say "segment the nuclei and measure their volume and sphericity"
*so that* I get a working pipeline without learning what nodes exist or how to connect them.

**Acceptance criteria:**
1. User types request in Chat tab.
2. Assistant proposes: "I'll create DataLoader → Segment3D → MeasureObjects3D with cyto3 model and default params. Proceed?"
3. User approves. Nodes appear on canvas. Diagnostics clean.
4. User clicks Run. Results appear in Samples table and Viewer.

### Story B — Parameter Tuning

*As a* researcher who sees merged nuclei after segmentation,
*I want to* say "the nuclei are merging, could you please help to fix that"
*so that* the assistant adjusts parameters using my domain knowledge.

**Acceptance criteria:**
1. User describes the problem.
2. Assistant reads current params and pixel sizes, proposes concrete changes with reasoning: "Your diameter is 30 px (≈ 19.5 µm at 0.65 µm/px) — close. The merging is likely from flow_threshold being too permissive. I'll lower it from 0.4 to 0.2."
3. Applies the change (low-risk, no plan step). Confirms in chat.
4. User re-runs. Only the changed node and downstream re-execute (cache invalidation).

### Story C — Custom Node for Niche Analysis

*As a* researcher studying neutrophil-cancer interactions,
*I want to* say "count how many neutrophils are within 50 microns of each tumor cell"
*so that* I get a quantitative interaction metric without writing code.

**Acceptance criteria:**
1. User describes the analysis.
2. Assistant proposes spec: inputs (two LABELS masks), parameter (distance threshold in µm), output (TABLE with tumor_label_id, nearby_neutrophil_count, nearest_distance).
3. User clicks "Create node."
4. Node appears on canvas, wired to upstream segmentations.
5. User runs. Results in workflow table.
6. If wrong ("distances look off — anisotropic voxels?"), conversation continues, assistant fixes, user re-runs.

### Story D — Diagnostic Fix

*As a* researcher who sees a red border on a graph node,
*I want to* ask "what's wrong?"
*so that* I get a plain-language explanation and a one-click fix.

(bonus: i want to right click on the red-highlighted node and select "fix with agent" option)

**Acceptance criteria:**
1. Assistant explains: "Segment3D is missing its input — it needs a volume from DataLoader. Want me to connect it?"
2. User approves. Connection added. Diagnostic clears.

### Story E — Discovery

*As a* researcher with an existing segmentation workflow,
*I want to* ask "what else can I measure?"
*so that* I discover capabilities I didn't know existed.

**Acceptance criteria:**
1. Assistant lists compatible downstream nodes with plain-language descriptions.
2. User picks one. Assistant creates and connects it.


### Additional Stories (agentic UX)
- I want to open previous chat history.
- i want to reject the proposed changes made by an agent.
- i want to revert to the previous state before the last agent actions and try again.
- i want to see agent's context, tool use, edited elements, and reasoning steps during execution.
- i want to switch models/providers.
- i want to be able to add screenshots to the chat.

---

## Design Principles

1. **The agent builds, the user runs.** Execution, exploration, correction, and export stay user-driven.
2. **Files are the contract.** The assistant reads and writes the same project files the rest of the app uses. No shadow state.
3. **Plain language.** "Nuclei are merging" not "under-segmentation due to insufficient gradient flow."
4. **Approval before mutation.** Every change is explained first. HITL buttons for high-risk actions.
5. **Mutation history.** Every change is recorded and can be reverted.
6. **The graph is the product, not the chat.** Once built, the pipeline stands alone as a reproducible recipe. The chat is scaffolding.