# CozyBio — Architecture

## Constraints & Assumptions

- **Single-user, single-machine.** No auth, no concurrent users. Runs as localhost.
- **Python version.** Pinned by installer. Cellpose, zarr-python, FastAPI must be compatible.
- **Target machine.** Lab workstation, 16–64 GB RAM, possibly discrete NVIDIA GPU. Mac users may have Apple Silicon (Metal, no CUDA).
- **GPU recommended, not required.** CPU fallback works, with runtime warnings.

---

## System Layers

```
┌──────────────────────────────────────────────────┐
│  Layer 1: Frontend (React + Neuroglancer)         │
│  - 5 panels: Tree, Samples, Viewer, Graph, Config │
│  - Neuroglancer 3D rendering (behind abstraction) │
│  - Fetches OME-Zarr chunks from backend via HTTP  │
├──────────────────────────────────────────────────┤
│  Layer 2: Workflow Engine                         │
│  - Workflows = recipe (node graph) + work items   │
│  - Per-item execution with caching + overrides    │
│  - Graph topology from node input references      │
├──────────────────────────────────────────────────┤
│  Layer 3: Agent (planned — not yet built)         │
│  - deepagents / LangGraph                         │
│  - Builds workflows via chat                      │
│  - Domain tools: create/edit/delete nodes         │
├──────────────────────────────────────────────────┤
│  Layer 4: Runner (Python)                         │
│  - Per-item workflow execution                    │
│  - Segmentation, measurement, etc.               │
│  - Writes outputs as Zarr + CSV                   │
│  - WebSocket progress events                      │
├──────────────────────────────────────────────────┤
│  Layer 5: Storage Layer                           │
│  - Path resolution (logical → absolute)           │
│  - Project registry + pool management             │
│  - Zarr chunk URL generation for frontend         │
│  - MVP: local filesystem                          │
└──────────────────────────────────────────────────┘
```

---

## Project Format

### App Data Folder

`~/.cozybio/`, shared across projects:

```
~/.cozybio/
  config.yaml               # App settings, LLM provider + API keys
  projects.json              # Registry: project IDs → absolute paths
  custom_nodes/              # User-created node definitions (future)
  models/                    # ML model weights (auto-downloaded on first use)
    cellpose/
      cyto3.pth
```

### Project Folder

One per experiment:

```
my-experiment/
  cozybio.json               # Metadata (name, created, format_version)
  pool/                      # Imported samples (OME-Zarr, converted at import)
    _folders.json             # Virtual folder structure + sample assignments
    my-sample/
      data.zarr/              # Chunked, multi-resolution
      meta.json               # Axes, shape, dtype, pixel_sizes, channel_names
      thumb.png               # MIP thumbnail (256px)
  workflows/
    my-workflow/
      graph/                  # Node recipe (one JSON per node)
        load-data.json
        segment-nuclei.json
        measure-intensity.json
      items/                  # Per-work-item execution state
        sample-001/
          status.json          # Per-node: status, cache_key, output_meta, error
          overrides.json       # Per-parameter overrides (optional)
  outputs/                   # Node execution outputs
    my-workflow/
      sample-001/
        segment-nuclei/
          data.zarr/
          thumb.png
        measure-intensity/
          measurements.csv
```

**Pool vs data/.** Files convert to OME-Zarr at import time, not at node execution. Pool always has consistent format, thumbnails, and instant viewer preview.

**No separate graph file.** Topology derived by reading node files in `graph/` and following input references. Eliminates split-brain between a graph file and node files.

**Status per item, not per project.** Each work item's `status.json` tracks per-node execution status, cache keys, and output metadata. Node recipe files in `graph/` stay clean.

### Node Instance Format (Recipe)

```json
{
  "id": "segment-nuclei",
  "type": "Segment3D",
  "name": "Segment nuclei",
  "position": { "x": 300, "y": 100 },
  "params": {
    "model": "cyto3",
    "diameter": 30,
    "flow_threshold": 0.4
  },
  "inputs": {
    "volume": { "node": "load-data", "output": "volume" }
  }
}
```

- `name` — optional user-facing label (null = display type only)
- `position` — canvas coordinates, persisted on drag
- `inputs` — inline connections following ComfyUI's proven pattern, adapted for multi-file layout

JSON chosen over YAML: no implicit type coercion (Norway problem), LLMs generate JSON reliably, zero edge cases in `json.loads`/`json.dumps`. App config (`~/.cozybio/config.yaml`) stays YAML since it's user-edited.

### Per-Item Execution State

Stored in `items/{item_id}/status.json`:

```json
{
  "segment-nuclei": {
    "status": "complete",
    "cache_key": "abc123...",
    "output_meta": {
      "zarr_path": "outputs/.../data.zarr",
      "num_labels": 247,
      "shape": [35, 512, 708],
      "axes": "zyx",
      "dtype": "int32"
    },
    "error": null
  }
}
```

### Per-Item Overrides

Three-level parameter merge: **node defaults < recipe params < per-item overrides**.

```json
{
  "segment-nuclei": {
    "diameter": 25
  }
}
```

### Schema Versioning

`cozybio.json` includes an integer `format_version` (starting at `1`). On open, the app runs migration functions sequentially and backs up original files before migration.

### Model Lifecycle

Models download on first use, not bundled. Node definitions declare required models with URLs and checksums. Stored in `~/.cozybio/models/`, pinned to CozyBio version.

---

## Node System

Full node spec: `docs/architecture/nodes.md`.

### Node Definitions vs Instances

A **node definition** is the Python class implementing an operation (in `nodes/`). Declares inputs, outputs, parameters, models.

A **node instance** is a JSON config in a workflow's `graph/` directory — references a definition by type and provides parameter values and input connections.

### Node Definition API

Subclass `CozyNode` from `nodes/base.py`:

```python
class Segment3D(CozyNode):
    INPUT_TYPES = {
        "required": {
            "volume": ("IMAGE",),
        },
        "optional": {
            "model": ("ENUM", {"default": "cyto3", "options": ["cyto3", "cyto2", "nuclei"]}),
            "diameter": ("FLOAT", {"default": 30.0}),
            "flow_threshold": ("FLOAT", {"default": 0.4, "min": 0.0, "max": 1.0}),
        }
    }
    RETURN_TYPES = ("LABELS",)
    FUNCTION = "segment"
    CATEGORY = "segmentation"

    @classmethod
    def cache_extra(cls, *, project_root, **params) -> str | None:
        """External data fingerprint for cache invalidation.
        DataLoader overrides this to fingerprint source files (mtime + size)."""
        return None

    def segment(self, volume, model="cyto3", diameter=30.0, flow_threshold=0.4, progress=None):
        # progress(current, total) for real-time WebSocket updates
        ...
        return (labels,)
```

Schema metadata on INPUT_TYPES: `label`, `description`, `placeholder`, `option_labels`, `visible_when` (conditional visibility), `advanced` (collapsed in UI), `widget` (custom UI hint, e.g. `"pool_sample"`).

Node definitions registered via `NODE_CLASS_MAPPINGS` dict. Custom nodes loaded via `importlib` from `~/.cozybio/custom_nodes/` (future).

### Built-in Nodes

| Node | Category | Input → Output | Key behavior |
|------|----------|----------------|--------------|
| `DataLoader` | loaders | pool sample → IMAGE | Zero-copy: returns `output_meta` referencing pool Zarr. Modes: auto, single, time_series, batch |
| `SliceVolume` | processing | IMAGE → IMAGE | Extracts 2D plane from 3D along chosen axis. Channel-aware, batch-aware |
| `Segment3D` | segmentation | IMAGE → LABELS | Cellpose v3 3D segmentation. Model selection, downscale factor, GPU auto-detect. Heartbeat progress |
| `MeasureObjects3D` | measurement | LABELS (+IMAGE) → TABLE | Per-object 3D metrics: morphometrics + optional intensity stats. Writes CSV |

### Export

Node-level capability. `MeasureObjects3D` exports per-item CSV and merged workflow CSV via measurement API endpoints. Export is a user action, not agent-driven.

---

## Workflow System

A **workflow** binds a node graph (recipe) to a set of work items (pool samples). The same recipe runs independently per item.

**Creation:** Auto-creates a DataLoader node. Users drag samples from the project tree into the workflow table.

**Execution scope:** Run with optional scope filter:
- `all` — every item × every node
- `column` — all items for one node
- `row` — all nodes for one item
- `cell` — one node × one item

**Caching:** Cache key = hash(node_type + params + upstream_cache_keys + cache_extra). Unchanged nodes skip execution. Changed params invalidate downstream.

**Expansion:** Nodes returning `expand` metadata create new work items (e.g., batch DataLoader expands globs into per-file items). `_parent_item_id` resolves lineage for upstream lookups.

---

## Storage Layer

### MVP: Thin Path Resolution

A thin wrapper over the local filesystem:

1. **Path resolution** — logical project paths → absolute filesystem paths. Traversal guards.
2. **Project registry** — `~/.cozybio/projects.json` maps IDs to absolute paths, enabling custom project locations.
3. **Pool management** — import-time Zarr conversion, MIP thumbnails, virtual folders via `_folders.json`.
4. **Zarr chunk URL generation** — localhost URLs for neuroglancer chunk fetching.
5. **Atomic writes** — write to temp, rename to final path.

### Target Abstraction (Future)

```
StorageBackend (Interface)
├── read_bytes / write_bytes / read_json / write_json
├── list_dir / exists / delete / move
├── get_chunk_url(zarr_path, chunk_key) → str
│
├── LocalFilesystemBackend       # Current
├── S3Backend                    # Future
└── BrowserStorageBackend        # Future
```

All paths in application code are logical (relative to project root). The backend resolves them.

---

## Agent Layer (Planned — Not Yet Built)

### Framework: deepagents (LangChain/LangGraph)

Multi-provider LLM support via `init_chat_model()`: Claude, OpenAI, Gemini, Ollama. Users configure provider/key in `~/.cozybio/config.yaml`.

### Scope

Strictly for **building and configuring workflows**. Does not execute pipelines, export, or explore data. Execution, exploration, correction, and export are user-driven.

### Tools

**Domain tools** (CozyBio middleware): `create_node`, `edit_node`, `delete_node`, `list_nodes`, `read_status`, `write_custom_node` (HITL-gated).

**Filesystem tools** from deepagents: `read_file`, `write_file`, `edit_file`, `ls`, `glob`, `grep` on the project folder.

### Security

No sandboxing for MVP. `write_custom_node` gated via HITL. Timeout + resource limits for custom nodes. `--disable-custom-nodes` CLI flag.

### Chat & Context Persistence

Per-project via LangGraph checkpointing. Auto-summarization for context window management. Large result eviction to files.

---

## Runner

### Execution Model

Per-item workflow execution: for each node in topological order, for each work item, resolve params → check cache → execute if needed.

`_run_item` is a module-level function with explicit arguments (no closures). Schema-based injection: params with `widget: "pool_sample"` are resolved from the work item's sample.

### Progress & Cancellation

WebSocket events from the executor:

| Event | When |
|-------|------|
| `node_executing` | Before each node×item task |
| `node_progress` | Within-node progress (value/max) |
| `node_cached` | Node skipped (cache hit) |
| `node_executed` | Node×item complete |
| `execution_error` | Node×item failed |
| `execution_complete` | All tasks finished |
| `workflow_cancelled` | User cancelled |

Cancellation via `POST /api/cancel`. Cooperative `threading.Event` checked between items. Segment3D emits heartbeat progress every 5s during inference.

### Incremental Re-execution

Cache key = hash(node_type + params + upstream_cache_keys + cache_extra). Changed params on node N invalidate N + all downstream. DataLoader fingerprints source files (mtime + size) via `cache_extra`.

### GPU / Compute

**Installer:** Detects GPU, installs appropriate PyTorch variant (CUDA/ROCm/MPS/CPU).

**Runtime:** Auto-detection via `torch.cuda.is_available()` / `torch.backends.mps.is_available()`, with `--cpu` override. Cellpose v3 chosen over v4 — v4's SAM model has fixed internal resolution making downscaling ineffective; v3's UNet models are smaller and proportionally faster with downscaled input.

**OOM handling:** Detect CUDA/MPS OOM, surface human-readable guidance via diagnostics.

### Task-Based Parallel Execution (Future)

Current runner is sequential per-item. The target is a task-based parallel executor: each node execution is a task with declared dependencies, submitted to a thread pool. GPU-bound nodes serialized via semaphore, CPU-bound nodes overlap. Threads (not processes) because Cellpose, numpy, PyTorch release the GIL.

---

## Frontend Architecture

### Layout

DaVinci Resolve-inspired toggle bar in the header. Five collapsible panels:

```
Header: [Dna] CozyBio  [Tree] [Samples]  ···  [Viewer] [Graph] [Config]

┌──────┬──────────────┬──────────────────┬──────────┬───────────┐
│ Tree │   Samples    │     Viewer       │  Graph   │  Config   │
│      │  (workflow   │  (neuroglancer)  │ (canvas) │ (Config / │
│(file │   table)     │                  │          │ Info/Chat)│
│ exp.)│              │                  │          │           │
└──────┴──────────────┴──────────────────┴──────────┴───────────┘
```

- **Tree** — VS Code-style file explorer. Pool samples in virtual folders, workflows list. Drag samples to workflow. Context menus for CRUD.
- **Samples** — Workflow table. Sample rows × node columns. Thumbnails, status icons, override indicators, context menus for scoped re-runs. Export actions.
- **Viewer** — Neuroglancer 3D viewer with custom overlay controls: panel toggles (XY/XZ/YZ/3D), contrast, dimension sliders (Z, T with playback), volume rendering toggle.
- **Graph** — React Flow canvas. Schema-driven handles, diagnostic-driven borders, position persistence. Run/Stop button in toolbar.
- **Config** — Three tabs: Config (node params + per-item overrides), Info (cell metadata + measurement table), Chat (future agent).

All panels collapsible via `usePanelRef()` + imperative API. Visibility toggled from header icons.

### State Management

- **`useProjectStore`** — Project metadata, pool samples, folders, assignments.
- **`useWorkflowStore`** — Active workflow, work items, cell selection, status. Single canonical activation path (`setActiveWorkflow`). Auto-restore from localStorage.
- **`useGraphStore`** — React Flow nodes/edges, schemas, CRUD, WebSocket event handling. Workflow-aware.
- **`useViewerStore`** — Source-agnostic viewer state via `ViewSpec`. Layers, meta, contrast, panels, volume mode, playback.
- **`useDiagnosticsStore`** — Structured diagnostics array.

### ViewSpec System

`ViewSpec` is the contract between data providers and the viewer. Nodes, pool samples, and workflow cells all produce ViewSpecs.

`resolveViewSpec()` reads `DEFAULT_VIEW` from node schemas, resolves graph-relative references to Zarr URLs from workflow cell output_meta. Pure function, no store dependencies. No per-click backend call.

---

## 3D Rendering Strategy

Raw volumes and segmentation masks are OME-Zarr. Neuroglancer fetches visible chunks via HTTP. Rendering is client-side.

### V1: Neuroglancer (Embedded)

Behind a thin abstraction (`ViewerHandle` in `frontend/src/lib/viewer/`). Only file touching neuroglancer APIs.

**Data flow:** Backend serves OME-Zarr at `GET /api/zarr/{project}/...`. Neuroglancer handles chunk fetching, codec decoding, multi-resolution selection, viewport-based loading.

**4D display dimension fix:** For `[t,z,y,x]` data, neuroglancer defaults display dims to `[t,z,y]`. Fixed via `coordinateSpace.changed` listener → `displayDimensions` set to `["z","y","x"]` → projection scale reset → volume rendering toggle to recompute sources.

**Dual-layer trick for 3D labels:** Neuroglancer doesn't volume-render segmentation layers. Solution: segmentation layer (slice overlays + picking) + synthetic image layer with additive volume rendering and GLSL shader (discard label=0, render segments as semi-transparent blobs).

**UI:** `makeMinimalViewer` disables native chrome. Custom overlay controls replace it. CSS overrides hide remaining native UI elements.

### Renderer Abstraction

`ViewerHandle` interface: `setSource`, `setDimensionPosition`, `getPosition`, `setPlayback`, `setContrast`, `setOpacity`, `setPanels`, `setVolumeMode`, `showScreenshotDialog`, `captureCanvas`, `getState`, `onPositionChange`, `dispose`.

Factory `createViewer(target, axes)` selects NeuroglancerViewer (Z present) or FlatViewer (no Z).

### Browser Requirements

WebGL2 required (all modern browsers). Clear error message if unavailable.

---

## Data Import Pipeline

**BioIO** (successor to deprecated aicsimageio) for format support via plugins. Chosen over Bio-Formats (Java) to avoid JVM dependency (~200 MB, startup overhead).

### Import Flow

Files convert to OME-Zarr **at import time** into the pool — not at node execution:

1. User imports via project tree (drag-and-drop or file picker)
2. `pool.import_sample()`: BioIO read → squeeze singleton dims → `write_ome_zarr`
3. Streaming MIP thumbnail (slice-by-slice, 256px) → `thumb.png`
4. `meta.json` written (axes, shape, dtype, pixel_sizes, channel_names)
5. Original file not kept — Zarr is the canonical store

### Zero-Copy DataLoader

DataLoader references pool samples by ID. Returns `output_meta` pointing to pool Zarr — no data copied. Downstream nodes read from pool Zarr directly.

### Format Support

**Installed by default:** .tif/.tiff/.ome.tiff (`bioio-tifffile`), .czi (`bioio-czi`), .nd2 (`bioio-nd2`), .lif (`bioio-lif`), .zarr (`bioio-ome-zarr`). All pure Python.

**User-installable:** .oib/.oir/.ims and 100+ others via `bioio-bioformats` (requires Java).

---

## Error Handling

### Diagnostics System

On every graph fetch, the backend generates structured diagnostics: `unknown_node_type`, `missing_required_param`, `missing_upstream`, `execution_error`. Messages use plain language for biologists.

Frontend: `DiagnosticsBadge` in header with popover listing issues. Clickable items select the problematic node. Run button gated by blocking errors.

### Validation Before Execution

Graph validated before starting: types exist, required inputs provided, connections valid, params in range. Returns `{started: false, errors: [...]}` on failure. Concurrent run guard (HTTP 409).

### Runtime Errors

Exceptions caught per-node×item. Error payload: node_id, error_message, error_type. Sent via WebSocket as `execution_error`. OOM: detect CUDA/MPS OOM, surface guidance.

---

## Undo / Revert (Future)

Before each agent action, affected files are snapshotted into `.history/` (bounded). User says "undo that" in chat, agent restores snapshot. Outputs regenerated by re-running (not snapshotted). Incremental re-execution cache means only changed nodes re-run.

---

## Data Flow

```
 — User imports data —
1.  Import confocal z-stacks into pool (auto-converted to OME-Zarr)
2.  Create workflow, drag samples from pool into workflow table

 — User builds the pipeline —
3.  Add nodes on canvas: DataLoader → Segment3D → MeasureObjects3D
4.  Configure parameters in Config panel
5.  Diagnostics validate the graph in real time

 — User executes —
6.  Click Run
7.  Backend validates graph, starts per-item execution
8.  For each item × node: resolve params, check cache, execute if needed
9.  DataLoader reads pool Zarr reference (zero-copy)
10. Segment3D runs Cellpose (heartbeat progress via WebSocket)
11. MeasureObjects3D computes per-object metrics, writes CSV
12. WebSocket events update workflow table cells in real time

 — User explores results —
13. Click a cell in workflow table → viewer shows that item's output
14. Neuroglancer composites label overlay on volume (dual-layer trick)
15. Inspect per-object measurements in Info tab
16. Export per-item or workflow-level CSV
```

---

## Tech Stack

**Backend (Python):**
- FastAPI — HTTP API + WebSocket progress
- zarr-python — chunked multi-resolution volume I/O, OME-NGFF 0.4 metadata
- Cellpose v3 — 3D cell segmentation (cyto3, cyto2, nuclei)
- scikit-image — morphometrics, measurements
- BioIO + format plugins — data import
- Pillow — MIP thumbnail generation
- PyTorch — GPU compute (CUDA/ROCm/MPS/CPU)

**Frontend (React + TypeScript):**
- Vite, Zustand, React Flow (`@xyflow/react`)
- Neuroglancer (embedded) — 3D volume rendering, chunk streaming, segment picking
- react-resizable-panels — DaVinci-style collapsible layout
- react-router v7 — start screen + workspace routing
- shadcn/ui + Tailwind — components + styling
- sonner — toast notifications

**Agent (planned):**
- deepagents (LangChain/LangGraph)
- Multi-provider LLM support
- CozyBio middleware for domain tools

---

## Design Principles

1. **Manual labeling and editing is first-class.** Automated pipelines pre-label; the user reviews, corrects, finalizes. The user is the final authority.
2. **The agent builds, the user runs.** Agent configures workflows via chat. Execution, exploration, correction, export are user-driven.
3. **Node graph is the engine, not the interface.** The DAG lives under the hood. Default UX is viewer + workflow table. Graph view available, not mandatory.
4. **Each node instance is a file.** One file per node, connections inline, graph derived by following references.
5. **Zero-copy where possible.** Pool holds canonical data. DataLoader returns metadata pointing to pool Zarr.
6. **Zarr is the internal format.** Chunked, multi-resolution, community-standard. Enables performant 3D rendering and future cloud deployment.
7. **App data is separate from project data.** Custom nodes and model weights in `~/.cozybio/`. Projects are self-contained.
