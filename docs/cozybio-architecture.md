# CozyBio — Architecture

## Constraints & Assumptions

- **Single-user, single-machine.** No authentication, no concurrent users, no conflict resolution. The app runs as localhost on the user's workstation.
- **Python version.** Pinned by the installer (one before latest LTS). Cellpose, zarr-python, and FastAPI must all be compatible.
- **Target machine profile.** Lab workstation with 16–64 GB RAM, possibly a discrete NVIDIA GPU (but not guaranteed). Mac users may have Apple Silicon with Metal but no CUDA.
- **GPU is recommended, not required.** CPU fallback always works, with clear warnings about expected runtimes.

---

## System Layers

```
┌─────────────────────────────────────────────────────┐
│  Layer 1: Frontend (React + Neuroglancer)            │
│  - 4 views: Explorer, Node Graph, Chat, Project     │
│  - Neuroglancer for 3D rendering (behind abstract.) │
│  - Fetches OME-Zarr chunks from backend via HTTP    │
├─────────────────────────────────────────────────────┤
│  Layer 2: Node Graph Engine                         │
│  - Full DAG of processing nodes                     │
│  - Each node instance = a JSON file in the project  │
│  - Built-in node definitions + custom definitions   │
│  - Graph topology derived from node input references │
├─────────────────────────────────────────────────────┤
│  Layer 3: Agent (deepagents / LangGraph)             │
│  - Builds and configures workflows only             │
│  - Domain tools: create/edit/delete nodes           │
│  - Can write custom node definitions (Python)       │
│  - Multi-provider via LangChain (Claude, GPT, etc.) │
│  - Context management, checkpointing, HITL          │
├─────────────────────────────────────────────────────┤
│  Layer 4: Runner (Python)                           │
│  - Resolves and executes the node graph             │
│  - Runs segmentation, measurement, etc.             │
│  - Writes outputs as Zarr + CSV                     │
│  - Notifies frontend directly via WebSocket         │
├─────────────────────────────────────────────────────┤
│  Layer 5: Storage Layer                             │
│  - Path resolution (logical → absolute)             │
│  - Zarr chunk URL generation for frontend           │
│  - Atomic writes                                    │
│  - MVP: local filesystem. Future: S3, browser.      │
└─────────────────────────────────────────────────────┘
```

---

## Project Format

### App Data Folder

`~/.cozybio/`, shared across all projects:

```
~/.cozybio/
  config.yaml               # App settings, LLM provider + API keys, preferences
  custom_nodes/              # User-created or community-shared node definitions
    my_custom_threshold.py
    advanced_tracking.py
  models/                    # Downloaded ML model weights (auto-downloaded on first use)
    cellpose/
      cyto3.pth
    stardist/
      3d_default.h5
```

### Project Folder

One per experiment. The agent operates on this folder the same way a coding agent operates on a repository — reading, creating, and modifying individual files:

```
my-experiment/
  cozybio.json               # Project metadata (name, created, format_version)
  data/
    stack.tif                # Raw input data
  nodes/
    load_volume.json         # Node instance with inline input connections
    segment_nuclei.json      # Node instance with inline input connections
    measure_intensity.json   # Node instance with inline input connections
  outputs/
    segment_nuclei/
      labels.zarr/           # Chunked, multi-resolution segmentation mask
    measure_intensity/
      measurements.csv
  .history/                  # Per-action snapshots for undo (bounded)
  status.json                # Per-node execution state, cache signatures
```

No separate graph file. The graph topology is derived by reading all node files in `nodes/` and following their input references. This eliminates the split-brain consistency problem between a graph file and individual node files.

### Node Instance Format

Each node instance is a JSON file in the project's `nodes/` directory. Connections are declared inline in `inputs` — a literal value is a raw value, a connection is a reference to another node's output:

```json
{
  "id": "segment_nuclei",
  "type": "CellposeSegment3D",
  "params": {
    "model": "cyto3",
    "diameter": 30,
    "flow_threshold": 0.4
  },
  "inputs": {
    "volume": { "node": "load_volume", "output": "volume" }
  }
}
```

This follows ComfyUI's proven pattern of inline connections (where `"clip": ["4", 1]` means "output slot 1 of node 4"), adapted for a multi-file layout optimized for agent reliability. The agent creates one file per node. Wiring a connection means editing one file (the downstream node's `inputs`). Changing parameters means editing one file (`params`). The agent never needs to atomically update multiple files for a single operation.

JSON is chosen over YAML because: it has no implicit type coercion footguns (the Norway problem), LLMs generate JSON natively and reliably, and `json.loads`/`json.dumps` have zero edge cases. The app config (`~/.cozybio/config.yaml`) stays YAML since that is user-edited.

### Schema Versioning

`cozybio.json` includes an integer `format_version` field (starting at `1`). When the app opens a project with `format_version` below current, it runs migration functions in sequence (`migrate_v1_to_v2()`, etc.) and updates the version. The original project files are backed up before migration. This avoids the pain ComfyUI has from lacking a migration story — community workflows frequently break between versions.

### Model Lifecycle

Models are downloaded on first use, not bundled with the installer. When a node requires a model (e.g., `CellposeSegment3D` needs `cyto3`), the runner checks `~/.cozybio/models/` and downloads if missing, with progress reported via WebSocket (same mechanism as execution progress). Each built-in node definition declares its required models with download URLs and expected checksums. Models are not auto-updated — they are pinned to the CozyBio version. Updates happen when the user updates CozyBio.

---

## Node System

### Node Definitions vs Node Instances

A **node definition** is the Python code that implements an operation. It lives in the built-in library or in `~/.cozybio/custom_nodes/`. It declares its interface: what inputs it accepts, what outputs it produces, what parameters it exposes, and what models it requires.

A **node instance** is a JSON config file for a specific use of that definition in a pipeline. It lives in the project's `nodes/` folder, referencing a node definition by type name and providing specific parameter values and input connections.

The agent distinguishes:
- **Configure an existing node type** → create or modify a node instance JSON (set parameters, wire inputs)
- **Write a new node type** → create a new Python node definition (implement an operation not in the built-in library)

### Node Definition API

Following ComfyUI's proven pattern, node definitions are Python classes with a declarative interface:

```python
class CellposeSegment3D:
    INPUT_TYPES = {
        "required": {
            "volume": ("VOLUME",),
        },
        "optional": {
            "model": ("STRING", {"default": "cyto3"}),
            "diameter": ("FLOAT", {"default": 30.0}),
            "flow_threshold": ("FLOAT", {"default": 0.4, "min": 0.0, "max": 1.0}),
        }
    }
    RETURN_TYPES = ("LABELS",)
    FUNCTION = "segment"
    CATEGORY = "segmentation"
    RESOURCES = {"gpu": 1}
    MODELS = {
        "cyto3": {"url": "https://...", "checksum": "abc123"}
    }
    EXPORTS = {
        "labels": {"format": "zarr", "description": "Segmentation label mask"},
    }

    def segment(self, volume, model="cyto3", diameter=30.0, flow_threshold=0.4):
        # ... run cellpose, return labels ...
        return (labels,)
```

Node definitions are registered via `NODE_CLASS_MAPPINGS` dict (same as ComfyUI). Custom nodes are loaded via `importlib` from `~/.cozybio/custom_nodes/` and project-local custom nodes.

### Export

Export is a node-level capability, not a separate system. Node definitions declare `EXPORTS` — a dict of outputs that can be exported by the user. If a node exposes exports, the frontend shows export controls in the node's mini view (step explorer) and the Explorer View. Clicking export downloads or saves the relevant output file (Zarr label mask, CSV measurement table, etc.). The agent does not handle export — it is a direct user action in the UI.

---

## Storage Layer

### MVP: Thin Path Resolution

For MVP, the storage layer is a thin path-resolution wrapper over the local filesystem — not a full storage abstraction. Compute libraries (Cellpose, scikit-image) work with filesystem paths and numpy arrays directly. The wrapper handles three things that raw filesystem access doesn't:

1. **Path resolution** — maps logical project paths (e.g., `outputs/segment_nuclei/labels.zarr`) to absolute filesystem paths. All application code uses logical paths; the wrapper resolves them.
2. **Zarr chunk URL generation** — returns localhost URLs for Zarr chunks so the frontend can fetch them via HTTP. This is the one piece that genuinely differs per backend (localhost URL vs presigned S3 URL vs blob URL).
3. **Atomic writes** — write to temp file, then rename to final path. Prevents corrupt state on crash.

### Target Abstraction (Future)

The full storage abstraction interface is the target for when a second backend (S3, browser) is needed:

```
StorageBackend (Interface)
├── read_bytes(path) → bytes
├── write_bytes(path, data)
├── read_json(path) → dict
├── write_json(path, data)
├── list_dir(path) → list[str]
├── exists(path) → bool
├── delete(path)
├── move(src, dst)
├── get_chunk_url(zarr_path, chunk_key) → str
│
├── LocalFilesystemBackend       # MVP implementation
├── S3Backend                    # Future
└── BrowserStorageBackend        # Future
```

All paths within the application are logical paths relative to the project root, never absolute filesystem paths. The backend resolves them. This rule holds even in the thin MVP wrapper, so that upgrading to the full abstraction later requires no product code changes.

---

## Agent Layer

### Framework: deepagents (LangChain/LangGraph)

The agent is built on **deepagents**, an open-source agent framework built on LangChain/LangGraph. It provides the agent loop, tool system, multi-provider LLM support, context management, and human-in-the-loop — replacing what would otherwise be custom infrastructure.

deepagents was chosen because:
- It implements the Claude Code-style agent loop pattern (the same pattern referenced in the original architecture)
- Multi-provider LLM support is built in via LangChain's `init_chat_model()` — supports `"anthropic:claude-sonnet-4-6"`, `"openai:gpt-4o"`, `"google_genai:gemini-2.5-flash"`, `"ollama:llama3"` out of the box
- The middleware pattern lets us add domain-specific tools and system prompt context cleanly
- Context management (summarization, large result eviction) and checkpointing are already solved
- Human-in-the-loop gating is built in for dangerous tool calls

This replaces the need for a custom `LLMProvider` interface. Users configure their provider and API key in `~/.cozybio/config.yaml`; we pass the model string to `create_deep_agent(model=...)`.

### Agent Scope

The agent is strictly for **building and configuring workflows**. It does not execute pipelines, export results, or perform data exploration. Execution, exploration, and export are user-driven actions in the frontend. The agent builds the graph; the user runs it, inspects results, and corrects labels.

Future extensions may add agent tools for exploration and analysis assistance (e.g., helping interpret measurement tables or suggesting parameter adjustments based on results), but these are exposed as additional tools, not core agent responsibilities.

### Agent Tools

The agent operates on the project folder through structured tools. The LLM decides which tool to call via function calling — no custom routing logic.

**Domain tools** (CozyBio-specific, implemented as a middleware):

| Tool | Description |
|------|-------------|
| `create_node` | Write a node instance JSON to `nodes/` with type, params, and input connections |
| `edit_node` | Modify an existing node's parameters or rewire its connections |
| `delete_node` | Remove a node file |
| `list_nodes` | List current pipeline nodes with their types and execution status |
| `read_status` | Read per-node execution state — lets the agent understand what has been run |
| `write_custom_node` | Create a custom node definition (gated by human-in-the-loop approval) |

**Filesystem tools** (provided by deepagents' `FilesystemMiddleware`):

The agent also has access to general file operations (`read_file`, `write_file`, `edit_file`, `ls`, `glob`, `grep`) on the project folder via deepagents' backend abstraction. These are useful for inspecting project state or operations not covered by the domain tools.

**System prompt injection:** The `CozyBioMiddleware` uses deepagents' `wrap_model_call` to inject domain context into the system prompt: available node types with their `INPUT_TYPES` schemas, current project state summary, and the node instance JSON format.

### Agent Security

No sandboxing for MVP. Following ComfyUI's pragmatic approach, with deepagents' human-in-the-loop for LLM-authored code:

- **User confirmation for custom nodes.** `write_custom_node` is gated via deepagents' `HumanInTheLoopMiddleware` with `interrupt_on`. The chat shows the generated code and asks "Run this custom step?" before execution. All other tools (built-in node operations) run without confirmation.
- **Timeout and resource limits.** Custom node execution gets a configurable timeout. OOM is caught and recovered.
- **`--disable-custom-nodes` CLI flag** for environments that need it.

### Chat & Context Persistence

Handled by deepagents' built-in mechanisms:

- **Conversation state** is persisted per project via LangGraph's checkpointing with `thread_id` mapped to the project ID. Re-opening a project restores the full conversation history.
- **Context window management** via `SummarizationMiddleware` — when the conversation exceeds the context window, older messages are automatically compressed into summaries. The agent retains awareness of what was done without hitting token limits.
- **Large result eviction** — tool results exceeding a token threshold (e.g., a table of 10,000 cell measurements) are automatically written to a file in the project, and the agent receives a truncated preview with a path to the full result.

---

## Runner

### Execution Triggering

The user triggers execution from the frontend via `POST /api/run` (a "Run" button or equivalent). The agent does not trigger runs — it builds and configures the pipeline; the user decides when to execute. The server reads the current project state (all node files in `nodes/`), validates the graph, and submits it to the executor. This follows ComfyUI's `POST /prompt` → validation → queue pattern.

### Task-Based Parallel Execution

The runner uses a **task-based parallel executor**, not sequential single-threaded execution. This is the same execution model for single images and batch — single image is batch with N=1.

Each node execution is a task with declared dependencies (its input connections). Tasks are submitted to a thread pool. A task runs only when all its dependencies have completed. Resource constraints are enforced via semaphores — GPU-bound nodes declare their resource requirements, and the executor ensures only one GPU task runs at a time regardless of which batch item it belongs to. CPU-bound nodes from different batch items run concurrently.

This means:
- **Single image:** Independent DAG branches run in parallel (modest benefit for linear pipelines, meaningful when e.g. measuring two channels independently).
- **Batch:** N copies of the same graph run concurrently. GPU nodes are serialized (one Cellpose at a time), but CPU nodes overlap across batch items (measuring image 1 while segmenting image 2).

**Resource declarations on node definitions:**

```python
class CellposeSegment3D:
    RESOURCES = {"gpu": 1}   # Requires 1 GPU slot — serialized across all runs

class MeasureIntensity:
    RESOURCES = {}            # CPU only — runs concurrently with anything
```

**Why threads, not processes:** Cellpose, scikit-image, numpy, and PyTorch all release the GIL during computation. Threads give true parallelism for these libraries without the overhead of serializing data between processes.

### Progress & Cancellation

The FastAPI server stays fully responsive during execution — the user can inspect previous outputs, navigate, and read measurements. Progress is reported via WebSocket events directly from the executor:

| Event | When |
|-------|------|
| `execution_start` | Run begins (includes batch size if batch) |
| `node_executing` | Before each node task starts (includes input_id for batch) |
| `node_progress` | Within-node progress (value/max) for long operations like Cellpose |
| `node_executed` | Node task complete, outputs available |
| `execution_error` | Node task failed (with structured error details) |
| `execution_complete` | All tasks finished |

Cancellation via `POST /api/interrupt`. Sets a cooperative flag that long-running nodes check periodically. Follows ComfyUI's `InterruptProcessingException` pattern.

### Incremental Re-execution

Input-signature-based caching, following ComfyUI's `CacheKeySetInputSignature` pattern. Each node's cache key = hash of (node_type + params + recursive ancestor signatures). When the user changes a parameter on node N:

- Node N gets a new cache signature → its cached output is invalidated
- All downstream nodes get new signatures (because their ancestor changed) → also invalidated
- Upstream nodes with unchanged inputs keep their cached outputs and are skipped

This is automatic — no user confirmation needed. The runner checks each node against `status.json` before executing. Cached nodes are skipped and their outputs reused. For CozyBio, where re-running Cellpose takes minutes but re-running a measurement step takes seconds, this is essential UX.

### GPU / Compute

**Installer:** The install script detects the user's GPU and installs the appropriate PyTorch variant:
- NVIDIA → `torch` with CUDA (the CUDA runtime is bundled in PyTorch's CUDA builds)
- AMD → `torch` with ROCm
- Apple Silicon → stock `torch` (MPS support is built in)
- No GPU → CPU-only `torch`

**Runtime:** Auto-detection via `torch.cuda.is_available()`, `torch.backends.mps.is_available()`, with `--cpu` CLI override. Following ComfyUI's proven detection cascade.

**OOM handling:** Detect CUDA/MPS out-of-memory exceptions. Surface a human-readable message via the error handling system ("Your GPU ran out of memory. Try a smaller volume or switch to CPU mode."). Following ComfyUI's `is_oom()` + model unload pattern.

**Expected runtimes (for user-facing guidance):**
- GPU (NVIDIA): 1–5 min per 3D volume for Cellpose
- CPU: 10–30+ min per volume
- The UI shows expected runtime estimates based on volume size and detected hardware

### Memory & Large Data

OOM detection and recovery following ComfyUI's pattern. Before starting a run, the runner checks available memory against estimated requirements (based on volume dimensions and data type) and warns the user if the volume likely won't fit.
Out-of-core processing for volumes that exceed available RAM/VRAM is a future concern. Cellpose does not natively support out-of-core processing. For MVP, document practical dataset size limits and let the error handling system surface clear guidance when limits are hit. Tiled processing is a potential future solution.

---

## Frontend Architecture

The backend is a REST + WebSocket API server with no frontend knowledge. The frontend is a React + TypeScript app using Zustand for state management.

No prescribed architecture pattern (MVVM, MVC, etc.). Separation of concerns is enforced at the API boundary. Zustand stores + custom hooks naturally provide the "shared data, different views" property. The architecture specifies the layering intent, not the implementation pattern:

- **Stores** — Data and backend communication. Manages project state (node graph, execution status, available data), Zarr chunk fetching, and chat session state. All API/WebSocket communication is isolated here.
- **Hooks / Selectors** — Transform raw store data into view-ready state. Each view has its own derived state.
- **Components** — Pure React components. Render state, emit user actions. No business logic, no direct API calls.

---

## 3D Rendering Strategy

Raw volumes and segmentation masks are stored as **OME-Zarr** (chunked, compressed, multi-resolution). The frontend fetches only the chunks visible in the current viewport via HTTP. Rendering happens entirely client-side. This is where CozyBio fundamentally differs from ComfyUI — the data is heavy, GPU-accelerated rendering is needed, and Zarr chunk streaming is critical infrastructure.

**Requirements for the Explorer View** (regardless of renderer implementation):

- Chunk streaming and progressive loading from OME-Zarr
- Multi-layer compositing (raw volume + segmentation overlay + measurement highlights)
- Object picking (click on a cell in 3D → get its ID and measurements)
- **Manual annotation and label editing** — split merged segments, add missed objects, delete false positives, relabel. This is a first-class feature, not an afterthought. Automated pipelines are a support tool; the user is the final authority on the labels.
- Performance for 16-bit multi-channel confocal stacks with label masks
- Controllable via the frontend state layer (camera state, visible layers, etc.)

**Chunk sizing:** Target ~128×128×32 voxels. At 16-bit, ~1 MB uncompressed, ~200–500 KB with Blosc compression. A typical viewport needs 3–8 chunks, so each view update is a few MB over localhost. Exact dimensions should be empirically tuned.

### V1: Neuroglancer (Embedded)

V1 ships with **neuroglancer** embedded as the Explorer View's 3D renderer, behind a thin abstraction layer. This was chosen after evaluating neuroglancer, Mol*, and vtk-js against CozyBio's requirements:

| Requirement | Neuroglancer | Mol* | vtk-js |
|---|---|---|---|
| OME-Zarr chunk streaming | Native (v2, v3, OME 0.4–0.6) | No Zarr | No Zarr |
| Multi-channel compositing | Native | Separate volumes only | Native |
| Segmentation overlay | GPU hash tables, per-segment color | SegCIF format | Label map blend mode |
| Object picking → segment ID | Native (bigint segment ID) | Volume.Cell.Loci | Actor-level only |
| WebGPU path | No (WebGL2 only) | No | Experimental |

Neuroglancer is the only option that gives OME-Zarr chunk streaming, multi-channel compositing, segmentation overlays, and segment ID picking out of the box. Building these from scratch on vtk-js would take months for no better result. vtk-js's experimental WebGPU backend is the strongest reference for a future custom renderer, but it lacks the data loading infrastructure.

**Integration with Vite + React:** Neuroglancer provides official Vite examples. It embeds into a React component via `makeMinimalViewer({ target: domElement })`. The viewer state is fully JSON-serializable (`viewer.state.restoreState(obj)` / `viewer.state.toJSON()`), which maps directly to the Zustand store — the store holds viewer state as JSON and pushes updates to the neuroglancer instance.

**Data flow:** The FastAPI backend serves OME-Zarr data at `GET /api/zarr/{project}/...`. Neuroglancer's Zarr datasource fetches chunks from these URLs directly — it handles chunk fetching, codec decoding (blosc, zstd, gzip), multi-resolution level selection, and viewport-based loading natively.

**Vite config:** Neuroglancer requires `worker.format: "es"`, `optimizeDeps.exclude: ["neuroglancer"]`, and `esbuild.target: "es2022"`. Datasources are tree-shakeable via `resolve.conditions` — CozyBio includes only the Zarr datasource (`neuroglancer/datasource/zarr:enabled`), keeping the bundle lean.

**UI customization challenge:** Neuroglancer's rendering is excellent but its UI is dated and its controls are not intuitive for non-technical users. For V1, CozyBio wraps neuroglancer with a custom control layer on top: simplified toolbar for common operations (rotate, zoom, toggle overlays, channel visibility), with neuroglancer's native panels hidden via CSS / `viewer.uiConfiguration`. Over time, this control layer expands to fully replace neuroglancer's UI while keeping its rendering engine underneath.

**Manual annotation and editing:** Neuroglancer supports viewing and picking segments but has limited editing capabilities. CozyBio builds a label editing layer on top: the user selects a segment via neuroglancer's picking, and CozyBio's editing tools (split, merge, delete, paint, relabel) modify the underlying label Zarr via backend API calls. The modified chunks are re-served to neuroglancer, which re-renders the updated segmentation. This is the CVAT-style interaction: the automated pipeline pre-labels, the user reviews and corrects, and the corrected labels become the final output.

### Renderer Abstraction

The interface between CozyBio's frontend and the renderer is a thin abstraction so the underlying implementation (neuroglancer today, potentially custom WebGPU later) can be swapped without changing component or store code:

- Initialize viewer in a target DOM element
- Set/get camera state (position, orientation, zoom)
- Add/remove data layers (volume, segmentation) by Zarr URL
- Control layer visibility, opacity, channel colors, contrast ranges
- Receive picking events (click → segment ID)
- Label editing operations (split, merge, delete, paint) via backend API
- Serialize/restore full viewer state as JSON

The Zustand store manages this state. The abstraction layer is the only code that touches neuroglancer APIs directly.

### Browser Requirements

Neuroglancer uses WebGL2 (not WebGPU). WebGL2 is supported in all modern browsers (Chrome, Firefox, Edge, Safari 15+). If WebGL2 is unavailable, CozyBio shows a clear error message ("CozyBio requires a modern browser with WebGL2 support. Please update your browser or GPU drivers."). No fallback renderer for V1.

WebGPU becomes relevant only if/when a custom renderer replaces neuroglancer. The fallback strategy for that future renderer should be decided then — by that time WebGPU browser support will be broader.

---

## Data Import Pipeline

**BioIO** (successor to the deprecated aicsimageio) is the data import library. It is pure Python with a plugin architecture — format support is installed per-plugin, keeping the core lightweight.

**Why BioIO over Bio-Formats:** Bio-Formats (Java) supports 100+ formats but requires a JVM, adding ~200 MB to install size and significant startup overhead. BioIO covers the most common confocal formats (.tif, .czi, .nd2, .lif) with pure Python plugins — no JVM needed. For rare formats (.oib, .oir, .ims), Bio-Formats is available as a BioIO plugin (`bioio-bioformats`) that users can opt into.

**MVP format support** (installed by default):

| Format | Plugin | Dependency |
|---|---|---|
| .tif / .tiff / .ome.tiff | `bioio-tifffile`, `bioio-ome-tiff` | Pure Python |
| .czi (Zeiss) | `bioio-czi` | Pure Python |
| .nd2 (Nikon) | `bioio-nd2` | Pure Python |
| .lif (Leica) | `bioio-lif` | Pure Python |
| .zarr (OME-Zarr) | `bioio-ome-zarr` | Pure Python |

**Extended format support** (user-installable):

| Format | Plugin | Dependency |
|---|---|---|
| .oib/.oir (Olympus), .ims (IMARIS), 100+ others | `bioio-bioformats` | Requires Java + Maven |

**Metadata extraction:** BioIO exposes exactly what Cellpose needs as first-class properties: `img.physical_pixel_sizes` (Z/Y/X voxel spacing), `img.channel_names`, `img.dtype`. The LoadVolume node reads these and passes them downstream so segmentation models receive correct physical dimensions.

**Convert to OME-Zarr on import.** Raw data is converted to OME-Zarr when first loaded — a one-time cost that enables fast subsequent access (chunked, multi-resolution) and direct consumption by neuroglancer. The original file is preserved in `data/`. The import flow:

1. User adds a .czi file to the project
2. The `LoadVolume` node reads it via BioIO (lazy, via Dask — no full-volume memory load during import)
3. Writes OME-Zarr to `outputs/load_volume/volume.zarr` (chunked, multi-resolution, with metadata)
4. Downstream nodes and neuroglancer consume the Zarr
5. Subsequent pipeline runs skip the conversion (cache hit — the Zarr already exists with a valid cache signature)

---

## Error Handling

Three-phase approach, informed by ComfyUI's proven two-phase pattern (pre-execution validation + per-node runtime errors via WebSocket), with an agent interpretation layer on top for non-programmer users.

**Phase 1 — Validation before execution.** When `POST /api/run` is called, the server validates the entire graph before anything runs: checks that all node types exist in the registry, required inputs are provided, connections reference valid nodes, parameter values are within declared ranges. Returns structured errors with `node_id` and error `type`. Invalid graphs never reach the runner.

**Phase 2 — Per-node runtime errors.** Exceptions are caught per-node in the execution loop. The error payload includes `node_id`, `node_type`, `error_message`, `error_type`, and `current_inputs`. Sent via WebSocket as `execution_error`. Special handling for OOM (suggest downsampling or CPU mode) and interrupt (user cancellation).

**Phase 3 — Agent interpretation.** The agent reads structured error details and presents a human-readable explanation in chat. The user never sees a raw Python traceback. Example: Cellpose OOM → "Your GPU ran out of memory on the segmentation step. Your volume is 4 GB — try enabling CPU mode or reducing the volume size."

---

## Undo / Revert

Before each agent action, the affected files are snapshotted into a `.history/` directory within the project. The history is bounded (keep last N actions). The user says "undo that" in chat and the agent restores the previous snapshot. The user can then re-run the pipeline on the reverted graph.

Outputs are not snapshotted — they are regenerated by re-running the pipeline with restored parameters. This keeps history lightweight (small JSON files, not multi-GB Zarr volumes). The incremental re-execution cache means only the changed nodes actually re-run.

ComfyUI has no backend undo (it's purely a frontend concern there). CozyBio needs it because the agent modifies project files on behalf of the user, and iterative refinement is the core interaction loop.

---

## Batch Processing

Batch uses the same task-based executor as single-image processing — batch is just N=1 scaled up. The architecture is designed so that adding batch support doesn't require rethinking single-image execution.

**How it works:** The `LoadVolume` node's input path can be a single file or a glob pattern (e.g., `data/*.tif`). When the runner encounters a glob, it expands to N input files and creates N independent graph instances from the same node template. All N×M tasks (N inputs × M nodes) are submitted to the same thread pool executor. Dependencies are tracked per-instance, and resource semaphores (GPU) are shared across all instances.

**Project folder structure for batch:**

```
my-experiment/
  data/
    sample_001.tif
    sample_002.tif
    sample_003.tif
  nodes/
    load_volume.json            # params: { path: "data/*.tif" }
    segment_nuclei.json
    measure_intensity.json
  outputs/
    sample_001/
      load_volume/volume.zarr
      segment_nuclei/labels.zarr
      measure_intensity/measurements.csv
    sample_002/
      ...
    sample_003/
      ...
  status.json                   # Per-input, per-node execution state and cache signatures
```

`status.json` tracks execution state per input file and per node. Cache signatures work the same way — if the pipeline is re-run with unchanged parameters, only new or modified inputs trigger re-execution.

---

## Data Flow

```
 — Agent builds the pipeline —
1.  User says "segment the nuclei"
2.  Frontend sends message to backend POST /api/agent/chat
3.  Agent reads project state (lists nodes/, reads status.json)
4.  Agent decides to create two nodes: LoadVolume + CellposeSegment3D
5.  Agent writes nodes/load_volume.json and nodes/segment_nuclei.json
    (segment_nuclei.json has inputs: { volume: { node: "load_volume", output: "volume" } })
6.  Agent responds: "I've set up a pipeline to load your data and segment nuclei. Click Run when ready."

 — User executes —
7.  User clicks Run in the frontend
8.  Frontend calls POST /api/run
9.  Server reads all node files, derives graph by following input references, validates
10. Server queues the run; executor picks it up
11. Runner checks cache signatures — skips nodes with unchanged inputs
12. Runner loads data/stack.tif, runs Cellpose 3D (sends node_progress via WebSocket)
13. Runner writes outputs/segment_nuclei/labels.zarr (chunked, multi-res)
14. Runner updates status.json (segment_nuclei: complete, cache signature)
15. Backend sends WebSocket: node_executed { node: "segment_nuclei" }

 — User explores and corrects —
16. Frontend store receives event, triggers Zarr chunk fetching
17. Neuroglancer composites label overlay on raw volume
18. User rotates, zooms, clicks cells to inspect measurements
19. User corrects mislabeled segments (split, merge, delete) via editing tools
20. User exports results via export controls on the node's step view
```

---

## Filesystem Safety Rules

- All writes use atomic semantics: write to temp file, then rename to final path.
- `status.json` tracks per-node execution state with cache signatures. On crash recovery, any node without a "complete" status is re-runnable.
- All paths in code are logical (relative to project root or app data root). The storage layer resolves them.

---

## Tech Stack

**Backend (Python):**
- FastAPI — HTTP API + serves React build as static files
- WebSocket (via FastAPI) — real-time progress/completion notifications (direct from runner, no filesystem watching)
- zarr-python / ome-zarr — chunked multi-resolution volume I/O
- Cellpose — 3D cell segmentation (primary model for MVP)
- scikit-image — morphometrics, measurements, image utilities
- Node graph engine — derives DAG from node files, resolves execution order, manages node registry
- PyTorch — GPU compute (installer selects CUDA/ROCm/MPS/CPU variant)
- BioIO + format plugins — data import (see Data Import Pipeline)

**Frontend (React + TypeScript):**
- Vite — build tooling
- Zustand — state management
- Neuroglancer (embedded) — 3D volume rendering, OME-Zarr chunk streaming, segmentation overlays, segment picking (behind abstraction layer; see 3D Rendering Strategy)
- WebSocket client — receives execution events
- Canvas-based node graph editor (for the Node Graph View)
- Chat UI component — agentic interface

**Agent:**
- deepagents (LangChain/LangGraph) — agent loop, tool system, context management, human-in-the-loop
- Multi-provider via LangChain's `init_chat_model()`: Claude, OpenAI, Gemini, Ollama — user selects in config
- CozyBio middleware — domain tools (create_node, edit_node, etc.) + system prompt injection
- Operates on the project folder: reads node files and status, writes/modifies node JSON files

---

## Design Principles

1. **Manual labeling and editing is first-class.** Automated pipelines pre-label; the user reviews, corrects, and finalizes. The Explorer View is an annotation tool, not just a viewer. The user is the final authority on the data.
2. **The agent builds, the user runs.** The agent configures workflows via chat. Execution, exploration, correction, and export are user-driven actions in the frontend. These are separate concerns with a clear boundary.
3. **Node graph is the engine, not the interface.** The full DAG lives under the hood. The default user experience is explorer + chat + linear step list. The graph view is available, not mandatory.
4. **Each node instance is a file.** The project folder is the pipeline. The agent operates on a folder of JSON files — the same paradigm that makes coding agents reliable. One file per node, connections inline, graph derived by following references.
5. **Everything is abstracted for swapability.** Storage backend (local → S3 → browser), LLM provider (via LangChain — Claude, OpenAI, Gemini, local), rendering engine, node definitions (built-in → custom). No concrete implementation leaks into product code.
6. **Zarr is the internal format.** Chunked, multi-resolution, cloud-native, community-standard. Enables performant 3D rendering of heavy bio-imaging data and future cloud deployment.
7. **App data is separate from project data.** Custom nodes and model weights live in `~/.cozybio/` and are shared across projects. Project folders are self-contained experiment records.
