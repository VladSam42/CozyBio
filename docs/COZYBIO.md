# CozyBio — Architecture & Product Decisions

## What CozyBio Is

CozyBio is a free, open-source, browser-based visual analysis platform for wet-lab biologists. It replaces legacy tools like ImageJ, IMARIS, and Volocity with a modern, AI-assisted interface that requires no coding. The early focus is 3D imaging workflows for cutting-edge cancer therapy research: patient-derived tumor organoids, CAR-T organoid co-cultures, tumor spheroid immune co-cultures, tumor immune microenvironment, and lipid nanoparticle intracellular delivery.

---

## Discovery Findings (What We Know From Users)

### Users

- Target users are wet-lab biologists, not programmers. One researcher did not know what "image segmentation" means. The closest tool most use is R; some peers use Python for omics.
- Every lab surveyed uses ImageJ for at least part of their workflow. Manual nuclear segmentation, fluorescence measurement, cell counting, organoid sizing, and western blot densitometry are all done by hand.
- Even well-resourced labs (MIT collaborators, dedicated imaging cores) manually trace nuclei in ImageJ in 2026.

### Pain Points

1. **Manual labor is the #1 problem.** Nobody asked for more complex pipelines. They said "I hate counting by hand."
2. **3D data is acquired but analyzed in 2D.** Labs acquire full confocal z-stacks but collapse to a single plane because 3D segmentation is too hard to run and validate.
3. **Expensive proprietary tools fill the 3D gap poorly.** IMARIS and Volocity cost $10K+, are click-heavy, not scriptable, and not reproducible.
4. **Workflows are fragmented.** A typical pipeline touches 3–6 disconnected tools (CellProfiler → MATLAB → scikit-learn; Volocity → ImageJ; IMARIS → Origin → Excel) with manual data export/import at each handoff.
5. **CellProfiler configurations are hostile.** Its module parameter panels are developer-facing forms with 15+ options. Even labs that own CellProfiler delay adoption because setup is too costly.
6. **Qualitative analysis substitutes for quantitative.** When tools aren't available, researchers describe co-localization "by eye" or with arrows in figures.
7. **Morphometric analysis is underused.** Labs measure crude descriptors (longest axis, area) when richer metrics exist, because extraction is too labor-intensive.

### Validated Use Cases (From Paper Reviews & Researcher Interviews)

- 3D nuclear segmentation and counting in dense organoid structures
- Per-object fluorescence intensity measurement across channels
- 3D co-localization / compartment assignment (e.g., "is marker A inside structure B?")
- Automated morphometric feature extraction (volume, sphericity, solidity, elongation)
- Cell viability classification from multi-channel staining
- Organoid growth tracking over time from brightfield/fluorescence time series

---

## UX Model

### Core Interaction Model

The internal engine is a **full node-based graph** — this is the most customizable and extensible representation, and it's what the agent operates on. But the default user-facing experience hides this complexity. Users interact with their data visually through an explorer, converse with an agent via chat, and see their workflow as a linear step list. The node graph is always available as an advanced view for power users or for debugging.

The agent creates, configures, and connects nodes by managing a **folder of files** in the project directory. Each node is a file. The agent reads project state, writes or modifies node files, and the runner executes the graph. When needed, the agent can also write entirely **custom node definitions** (Python scripts that implement a new operation not yet in the built-in library). This maps to how coding agents already work — managing files in a project directory.

Configuration happens through conversation, not parameter panels. The user says "segment the nuclei." The agent creates the appropriate nodes (e.g., a LoadVolume node wired to a CellposeSegment3D node), sets parameters based on image metadata, and runs the graph. The user says "it's merging the touching ones" and the agent adjusts node parameters and reruns. The user never sees a 15-parameter form.

### Four Main Views

1. **Explorer View** — The primary view. The user's data is always front and center. After each step, the user can inspect results: rotate the 3D volume, toggle segmentation overlays, click individual cells to see measurements. The specific explorer adapts to the stage of analysis (volume viewer, table viewer, chart viewer, etc.).

2. **Node Graph View** — The full directed acyclic graph of processing nodes. This is where the real pipeline lives. By default, users don't need this — the agent builds and manages the graph. But advanced users can open this view to inspect, manually edit, or extend the pipeline. Every action in the chat or step list is reflected here.

3. **Chat Interface** — The agentic interface. The user describes what they want in natural language, the agent builds or modifies the node graph, runs it, and presents results. Also used for iterative refinement ("the segmentation is too aggressive," "measure a different channel").

4. **Project Explorer** — A file browser / project management panel. Shows the project folder structure (data, nodes, outputs), lists available projects, and allows importing new data files. Also provides access to the app-level custom node library and model files.

---

## User Stories

### V1 (MVP)

**User Story 1 — 3D Nuclear Segmentation & Counting**

*As a* wet-lab biologist working with 3D tumor organoids,
*I want to* load a confocal z-stack and automatically segment and count individual nuclei in the full 3D volume,
*so that* I don't have to manually trace nuclei one-by-one in ImageJ or collapse my data to a single 2D plane.

Acceptance criteria: User loads a .tif/.czi z-stack → tells the agent to segment nuclei → sees per-object labels overlaid in the 3D explorer → gets a total count → can export count and label mask.

**User Story 2 — Per-Object Fluorescence Intensity Measurement**

*As a* researcher who has segmented cells or nuclei,
*I want to* measure the mean fluorescence intensity of a second channel within each segmented object,
*so that* I can quantify marker expression per cell without drawing ROIs by hand.

Acceptance criteria: User tells the agent to measure intensity in a selected channel → gets a table of per-object mean/median/max/integrated intensity → can export as .csv.

Together these two stories form the minimum pipeline: **load z-stack → segment nuclei in 3D → measure marker intensity per nucleus → export results.**

### Future Core Stories

3. **3D Co-localization / Compartment Assignment** — Determine whether signal from channel A falls inside structures segmented from channel B. Output quantitative overlap metrics (Pearson's, Mander's).
4. **Automated 3D Morphometric Feature Extraction** — Extract volume, surface area, sphericity, solidity, elongation, eccentricity from segmented objects automatically.
5. **Cell Viability Classification** — Classify each segmented cell as live/dead based on viability marker co-staining (Calcein-AM, Caspase-3, Ki67).
6. **Organoid Growth Tracking** — Load a time series, automatically measure organoid diameter/area at each timepoint, generate growth curves.
7. **Reproducible Pipeline Save/Share/Replay** — Save the full pipeline (the project folder) and re-run on new datasets or share with collaborators.

---

## Architecture

### Delivery

The MVP ships as an **installer script** (.bat for Windows, .sh for macOS/Linux), following the model proven by ComfyUI and Automatic1111. On first run, the script downloads miniconda into the app folder, creates an isolated Python environment, installs all dependencies, starts the FastAPI server, and opens the user's default browser to localhost. First launch takes ~5–10 minutes; subsequent launches take seconds. No system-wide installation, no Docker, no admin privileges required.

This approach has near-zero packaging overhead, letting development effort focus entirely on the product. The architecture is structured so that wrapping in Tauri or Electron later for a polished desktop app requires zero product code changes.

### System Layers

```
┌─────────────────────────────────────────────────────┐
│  Layer 1: Frontend (React + Custom WebGPU Renderer) │
│  - 4 views: Explorer, Node Graph, Chat, Project     │
│  - Custom volume renderer (WebGPU)                  │
│  - Fetches Zarr chunks from backend for rendering   │
│  - MVVM pattern (see Frontend Architecture)         │
├─────────────────────────────────────────────────────┤
│  Layer 2: Node Graph Engine                         │
│  - Full DAG of processing nodes                     │
│  - Each node = a file in the project folder         │
│  - Built-in nodes + user custom nodes               │
│  - Graph state is the source of truth               │
├─────────────────────────────────────────────────────┤
│  Layer 3: Agent                                     │
│  - Translates user intent → node creation/wiring    │
│  - Reads project state, creates/modifies node files │
│  - Can write custom node definitions (Python)       │
│  - Multi-provider: Claude, OpenAI, Gemini, local    │
│  - All providers behind an abstract LLM interface   │
├─────────────────────────────────────────────────────┤
│  Layer 4: Runner (Python)                           │
│  - Resolves and executes the node graph             │
│  - Runs segmentation, measurement, etc.             │
│  - Writes outputs as Zarr + CSV                     │
│  - Notifies frontend via WebSocket                  │
├─────────────────────────────────────────────────────┤
│  Layer 5: Storage Backend (abstracted)              │
│  - Interface for read/write/list/watch operations   │
│  - Local filesystem implementation (MVP)            │
│  - S3/cloud implementation (future)                 │
│  - Browser-local implementation (future)            │
└─────────────────────────────────────────────────────┘
```

### Folder Structure

**App Data Folder** (`~/.cozybio/`, shared across all projects):
```
~/.cozybio/
  config.yaml               # App settings, LLM provider + API keys, preferences
  custom_nodes/              # User-created or community-shared node definitions
    my_custom_threshold.py
    advanced_tracking.py
  models/                    # Downloaded ML model weights
    cellpose/
      cyto3.pth
    stardist/
      3d_default.h5
```

**Project Folder** (one per experiment):
```
my-experiment/
  cozybio.json               # Project metadata (name, created, format version)
  data/
    stack.tif                # Raw input data
  nodes/
    load_volume.yaml         # Node config: type, params, input/output ports
    segment_nuclei.yaml      # Node config: model, params, connections
    measure_intensity.yaml   # Node config: channel, metrics, connections
  graph.yaml                 # DAG adjacency (which node outputs connect to which inputs)
  outputs/
    segment_nuclei/
      labels.zarr/           # Chunked, multi-resolution segmentation mask
    measure_intensity/
      measurements.csv
  status.json                # Per-node execution state, timestamps, checksums
```

Each node file is a self-contained YAML describing: the node type (referencing a built-in or custom node definition), its parameters, and its declared input/output ports. `graph.yaml` defines the wiring between ports. The agent manages both.

### Storage Abstraction Layer

All read/write operations go through an abstract interface so the storage backend is swappable. The MVP uses the local filesystem, but the same app must later work with S3, GCS, or browser-local storage (IndexedDB/OPFS) without changing any product code.

```
StorageBackend (Interface)
├── read_bytes(path) → bytes
├── write_bytes(path, data)
├── read_json(path) → dict
├── write_json(path, data)
├── read_yaml(path) → dict
├── write_yaml(path, data)
├── list_dir(path) → list[str]
├── exists(path) → bool
├── delete(path)
├── move(src, dst)               # Atomic rename for safe writes
├── watch(path, callback)        # File change notifications
├── get_chunk_url(zarr_path, chunk_key) → str  # For frontend chunk fetching
│
├── LocalFilesystemBackend       # MVP implementation
├── S3Backend                    # Future cloud implementation
└── BrowserStorageBackend        # Future browser-only implementation
```

**Design rules for storage abstraction:**

- No code outside the storage layer touches `os.path`, `pathlib`, `open()`, or any filesystem primitive directly.
- All paths within the application are logical paths relative to the project root (e.g., `outputs/segment_nuclei/labels.zarr`), never absolute filesystem paths. The backend resolves them.
- Zarr chunk serving uses `get_chunk_url()` which returns a localhost URL for local backend, a presigned S3 URL for cloud backend, or a blob URL for browser backend. The frontend doesn't know or care which.
- Write operations use atomic write semantics (write to temp, then move) regardless of backend. `move()` must be atomic or as close to atomic as the backend allows.
- `watch()` enables the runner → frontend notification flow. On local filesystem this uses OS file watching (watchdog). On S3 this could be event notifications. The interface is the same.

### Agent Abstraction Layer

The agent is the bridge between user intent and the node graph. It reads project state (node files, graph.yaml, status.json, output metadata), decides what to do, and writes/modifies files. The LLM provider is abstracted behind an interface so users can choose their provider and supply their own API key.

```
LLMProvider (Interface)
├── chat(messages, tools) → response
├── stream(messages, tools) → async iterator
│
├── ClaudeProvider              # Anthropic API
├── OpenAIProvider              # OpenAI API
├── GeminiProvider              # Google Gemini API
└── LocalProvider               # Local LLM (future — e.g., Ollama)
```

Users select their provider and enter their API key in app settings (`~/.cozybio/config.yaml`). The agent layer itself is provider-agnostic — it constructs tool-use prompts and parses structured responses through the interface.

**Agent architecture reference:** LangChain recently open-sourced a codex-style architecture based on the Claude Code agent loop pattern. We should examine this as a starting point for the agent's tool-use loop, project-state reading, and file-management patterns before building our own.

**What the agent can do:**

- Create new nodes (write a YAML node file + update graph.yaml connections)
- Modify node parameters (edit an existing YAML node file)
- Delete or rewire nodes (edit graph.yaml)
- Write custom node definitions (write a Python file to `~/.cozybio/custom_nodes/` or to the project folder) when no built-in node covers the user's request
- Read outputs and status to inform its next suggestion
- Suggest next steps based on the current pipeline state

### Frontend Architecture (MVVM)

The frontend uses the **Model-View-ViewModel (MVVM)** pattern, chosen because it cleanly separates concerns for a data-heavy, multi-view application:

- **Model** — The data and business logic layer. Communicates with the backend via REST API and WebSocket. Manages project state (node graph, execution status, available data), Zarr chunk fetching, and LLM chat session state. All backend communication is isolated here.

- **ViewModel** — The presentation logic layer. Transforms raw model data into view-ready state. Each of the four views (Explorer, Node Graph, Chat, Project Explorer) has its own ViewModel. For example, the Explorer ViewModel takes raw Zarr chunks + segmentation metadata from the Model and produces camera state, visible layers, overlay configuration, and selected-object details. The Node Graph ViewModel transforms graph.yaml + node statuses into positioned nodes with connection lines and execution state indicators.

- **View** — Pure React components. Render what the ViewModel provides. Emit user actions (mouse events, chat messages, node drags) back to the ViewModel. No business logic, no direct API calls, no data transformation. The Explorer View is the custom WebGPU renderer. The Node Graph View is a canvas-based graph editor. The Chat View is a message list + input. The Project Explorer View is a file tree.

**Why MVVM:** The four views often need the same underlying data presented differently (e.g., the Explorer and Node Graph both reflect the same pipeline state but render it completely differently). MVVM's ViewModel layer handles this naturally — each view gets its own ViewModel that transforms shared Model data into view-specific state.

**State management:** Use Zustand (lightweight, minimal boilerplate) for reactive state within the Model and ViewModel layers.

### Tech Stack

**Backend (Python):**
- FastAPI — HTTP API + serves React build as static files
- WebSocket (via FastAPI) — real-time progress/completion notifications
- zarr-python / ome-zarr — chunked multi-resolution volume I/O
- Cellpose — 3D cell segmentation (primary model for MVP)
- scikit-image — morphometrics, measurements, image utilities
- PyYAML — node config read/write
- watchdog — filesystem change monitoring (for local backend)
- Node graph engine — resolves DAG execution order, manages node registry (built-in + custom)

**Frontend (React + TypeScript):**
- Vite — build tooling
- Zustand — state management (Model + ViewModel layers)
- Custom WebGPU volume renderer — purpose-built for CozyBio's 3D viewing needs. We invest in a custom renderer because 3D exploration is the core of the product and we need full control over chunk streaming, multi-layer compositing (raw volume + segmentation overlay + measurement highlights), object picking (click a cell → get its ID and measurements), and performance tuning for 16-bit multi-channel confocal stacks with label masks.
- Zarr.js or custom fetch — chunked volume loading from backend
- WebSocket client — receives execution completion events
- Canvas-based node graph editor (for the Node Graph View)
- Chat UI component — agentic interface

**Agent:**
- Multi-provider: Claude (Anthropic), OpenAI (OpenAI), Gemini (Google), local LLM (future via Ollama or similar)
- All providers behind the abstract LLMProvider interface — user selects provider and supplies API key
- Agent loop architecture: examine LangChain's open-sourced codex/Claude Code agent pattern as a starting point
- Operates exclusively through the storage abstraction: reads project state, writes/modifies node and graph files

### Data Flow for a Single Interaction

```
1.  User says "segment the nuclei"
2.  Frontend (Chat ViewModel) sends message to backend /api/agent/chat
3.  Agent reads project state via StorageBackend (list nodes, read graph.yaml, check status.json)
4.  Agent decides to create two nodes: LoadVolume + CellposeSegment3D
5.  Agent writes nodes/load_volume.yaml and nodes/segment_nuclei.yaml via StorageBackend
6.  Agent updates graph.yaml to wire LoadVolume.output → CellposeSegment3D.input
7.  Runner resolves the DAG, executes nodes in order
8.  Runner loads data/stack.tif, runs Cellpose 3D
9.  Runner writes outputs/segment_nuclei/labels.zarr (chunked, multi-res)
10. Runner updates status.json (segment_nuclei: complete, timestamp, checksum)
11. Backend sends WebSocket: { node: "segment_nuclei", status: "complete" }
12. Frontend Model receives event, notifies ViewModels
13. Explorer ViewModel requests Zarr chunks via StorageBackend.get_chunk_url()
14. Custom WebGPU renderer composites label overlay on raw volume at GPU speed
15. Node Graph ViewModel updates segment_nuclei node to show "complete" state
16. User rotates, zooms, clicks — all client-side, no round trips
```

### 3D Rendering Strategy

Raw volumes and segmentation masks are stored as **OME-Zarr** (chunked, compressed, multi-resolution). The frontend fetches only the chunks visible in the current viewport via HTTP. Rendering happens entirely client-side in **WebGPU** via a custom renderer purpose-built for CozyBio.

The custom renderer is justified because 3D exploration is the product's core interaction surface. We need full control over: chunk streaming and progressive loading, multi-layer compositing (raw volume + segmentation overlay + measurement highlights), picking (click on a cell in 3D → get its ID and measurements), and performance tuning for the specific data shapes we encounter (16-bit multi-channel confocal stacks with label masks).

Chunk size target: 128×128×32 voxels. At 16-bit, each chunk is ~1 MB uncompressed, ~200–500 KB with Blosc compression. A typical viewport requires 3–8 chunks, so each view update is a few MB transfer over localhost (effectively instant).

### Filesystem Safety Rules

- All writes use atomic semantics: write to temp file, then `StorageBackend.move()` to final path.
- `status.json` tracks per-node execution state with timestamps and output checksums. On crash recovery, any node without a "complete" status is re-runnable.
- All paths in code are logical (relative to project root or app data root). The storage backend resolves to actual filesystem paths, S3 keys, or browser storage keys.
- Use `pathlib.Path` internally in the local backend — never string concatenation for paths.

---

## Key Design Principles

1. **Node graph is the engine, not the interface.** The full DAG lives under the hood and powers everything. But the default user experience is explorer + chat + linear step list. The graph view is available, not mandatory.
2. **The agent builds the graph.** Users describe intent in natural language. The agent creates nodes, sets parameters, wires connections, and can even write custom node definitions when needed. Users never configure a 15-parameter form.
3. **Each node is a file.** The project folder is the pipeline. Human-readable, git-friendly, agent-friendly. The agent manages the project the same way a coding agent manages a code repository.
4. **Everything is abstracted for swapability.** Storage backend (local → S3 → browser), LLM provider (Claude → OpenAI → Gemini → local), node definitions (built-in → custom). No concrete implementation leaks into product code.
5. **Custom WebGPU renderer for 3D.** This is the core interaction surface. We own the rendering pipeline to ensure performance, progressive loading, and tight integration with segmentation overlays and picking.
6. **Zarr is the internal format.** Chunked, multi-resolution, cloud-native, community-standard. Enables performant 3D rendering and future cloud deployment with the same data.
7. **App data is separate from project data.** Custom nodes and model weights live in `~/.cozybio/` and are shared across projects. Project folders are self-contained experiment records.
8. **MVVM on the frontend.** Four views, shared Model, per-view ViewModels. Clean separation between data, presentation logic, and rendering.
