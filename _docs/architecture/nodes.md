# Node Architecture

## Definitions vs Instances

A **node definition** is a Python class that implements an operation. It declares its interface (inputs, outputs, parameters) and contains the execution logic. Definitions are reusable templates — they ship with CozyBio, can be shared as community packages, or written by the agent.

A **node instance** is a JSON file in a project's `nodes/` directory. It references a definition by type name, provides concrete parameter values, and declares input connections to other nodes. Instances are project-specific configuration — no code, just data.

| | Definition | Instance |
|---|---|---|
| **What** | Python class with interface + logic | JSON file with config + connections |
| **Where** | `nodes/` (built-in), `~/.cozybio/custom_nodes/` (shared) | `my-experiment/nodes/load_raw.json` |
| **Who creates** | Developer or community | User (via canvas), agent (via `create_node`), or import |
| **Contains** | Code: the operation | Data: parameter values + wiring |
| **Shared how** | Copy the package folder | Comes with the project folder |

---

## Definition Locations (Three Tiers)

```
CozyBio/                              # Repo root
  nodes/                              # Tier 1: Built-in definitions
    __init__.py                       # NODE_CLASS_MAPPINGS for all built-in
    loaders/
      __init__.py
      load_image.py
    processing/                       # Future: segmentation, filtering, etc.
      __init__.py
    measurement/                      # Future: intensity, morphometrics, etc.
      __init__.py

~/.cozybio/                           # App-level (shared across projects)
  custom_nodes/                       # Tier 2: User/community definitions
    my_custom_threshold/
      __init__.py                     # Must export NODE_CLASS_MAPPINGS

my-experiment/                        # Project folder
  nodes/                              # Tier 3: Node instances (JSON)
    load_raw.json
    segment_nuclei.json
```

**Tier 1 — Built-in.** Ship with CozyBio. Organized by category subdirectories. All registered via the top-level `nodes/__init__.py`.

**Tier 2 — Custom/community.** Dropped into `~/.cozybio/custom_nodes/`. Each subfolder is a Python package exporting `NODE_CLASS_MAPPINGS`. Follows the ComfyUI custom node convention — copy the folder, restart, done.

**Tier 3 — Instances.** Per-project JSON files. Not code. Created by the user on the canvas or by the agent via tools.

---

## Node Base Class

All node definitions must subclass `CozyNode`. This enforces the interface contract, enables runtime validation, and provides hooks for lifecycle events.

```python
from abc import ABC, abstractmethod
from typing import Any, ClassVar

class CozyNode(ABC):
    """Base class for all CozyBio node definitions."""

    INPUT_TYPES: ClassVar[dict[str, dict[str, tuple]]]
    RETURN_TYPES: ClassVar[tuple[str, ...]]
    FUNCTION: ClassVar[str]
    CATEGORY: ClassVar[str]

    # Optional class attributes with defaults
    RESOURCES: ClassVar[dict[str, int]] = {}
    MODELS: ClassVar[dict[str, dict[str, str]]] = {}
    EXPORTS: ClassVar[dict[str, dict[str, str]]] = {}
    DESCRIPTION: ClassVar[str] = ""
    OUTPUT_NODE: ClassVar[bool] = False
    DEFAULT_VIEW: ClassVar[dict[str, Any]]  # Optional — viewer layer template

    @classmethod
    def cache_extra(cls, *, project_root: Path, **params) -> str | None:
        """Return extra data to incorporate into the cache key.

        Override in subclasses to fingerprint external data (e.g. source files).
        Changes here invalidate the cache even if params are identical.
        """
        return None

    @classmethod
    def get_schema(cls) -> dict[str, Any]:
        """Return a JSON-serializable schema for this node type."""
        schema = {
            "type": cls.__name__,
            "category": cls.CATEGORY,
            "description": cls.DESCRIPTION,
            "inputs": cls.INPUT_TYPES,
            "outputs": list(cls.RETURN_TYPES),
            "function": cls.FUNCTION,
            "resources": cls.RESOURCES,
        }
        if hasattr(cls, "DEFAULT_VIEW"):
            schema["default_view"] = cls.DEFAULT_VIEW
        return schema
```

`DEFAULT_VIEW` is optional. When present, it declares how the explorer should display this node's output using graph-relative references (e.g. `"input.volume"`, `"output.0"`). The frontend resolves these at runtime into concrete multi-layer ViewSpecs. Nodes without `DEFAULT_VIEW` fall back to single-layer image display.

Why a base class instead of bare duck-typing (ComfyUI's approach):
- **Validation at registration** — the registry can verify required attributes exist before the node is ever used, catching errors at startup rather than mid-execution.
- **IDE support** — type checkers and autocomplete work. Community authors get immediate feedback on missing fields.
- **Lifecycle hooks** — future hooks (e.g. `on_before_execute`, `on_cache_hit`, `validate_params`) have a place to live without breaking existing nodes.
- **Schema generation** — `get_schema()` is defined once, not reimplemented per-node or inferred by the registry.

ComfyUI's V3 API (`io.ComfyNode`) moved in exactly this direction after years of duck-typing pain. We start there.

### Convention: The execute method

The `FUNCTION` attribute names the method to call. The method receives resolved inputs (values or outputs from upstream nodes) and `params` as keyword arguments. It returns a tuple matching `RETURN_TYPES`.

```python
class DataLoader(CozyNode):
    FUNCTION = "load"

    def load(self, source, *, project_root, node_id, progress=None,
             data_handling="reference", mode="auto", channel=None,
             limit_range=False, range_start=None, range_end=None):
        # ... implementation ...
        return (image_data,)
```

**Special kwargs** injected by the runner (not declared in `INPUT_TYPES`):
- `project_root: Path` — absolute path to the project directory
- `node_id: str` — the instance ID (for writing outputs to `outputs/{node_id}/`)
- `progress: Callable` — callback for within-node progress reporting. Call as `progress(step=i, total=n, message="Loading file.tif")`. Sends `node_progress` WebSocket events. Can be `None` if no event dispatch is configured.

---

## Node Instance Format

Each instance is a JSON file in `{project}/nodes/{node_id}.json`:

```json
{
  "id": "load_raw",
  "type": "DataLoader",
  "name": null,
  "params": {
    "source": "/data/Fluo-N3DH-CE/01/",
    "mode": "time_series"
  },
  "inputs": {},
  "position": { "x": 80, "y": 80 },
  "status": "complete",
  "cache_key": "a1b2c3d4e5f6g7h8",
  "output_meta": { "zarr_path": "outputs/load_raw/data.zarr", "shape": [250, 35, 512, 708], "axes": ["t", "z", "y", "x"] },
  "error": null
}
```

For nodes with upstream connections:

```json
{
  "id": "segment_nuclei",
  "type": "CellposeSegment3D",
  "name": "Nuclei segmentation",
  "params": {
    "model": "cyto3",
    "diameter": 30
  },
  "inputs": {
    "volume": { "node": "load_raw", "output": 0 }
  },
  "position": { "x": 360, "y": 80 },
  "status": "idle",
  "cache_key": null,
  "output_meta": null,
  "error": null
}
```

**Core fields:** `type` is a string key into the node registry. `params` are concrete values for the definition's `INPUT_TYPES.optional` fields. `inputs` are connections to upstream node outputs (for `INPUT_TYPES.required` fields that accept data from other nodes). Literal values in `inputs` are also allowed for required fields that take a direct value rather than a connection.

**Execution metadata:** `status` tracks execution state (`"idle"`, `"complete"`, `"error"`). `cache_key` is a hash of `(type, params, upstream_cache_keys, cache_extra)` used for cache invalidation. `output_meta` stores the serializable return value so cached nodes can provide outputs to downstream nodes without re-executing. `error` stores a user-facing error message when `status === "error"`.

**UX metadata:** `name` is an optional user-defined label (null = display type only). `position` stores canvas coordinates, persisted on drag-end.

**Backward compatibility:** Old node JSONs lacking the new fields are normalized on read via `_normalize_node()` in `storage.py`, which applies defaults lazily. They get persisted on next write.

The graph is derived by reading all node files and following `inputs` references. No separate graph file.

---

## Node Registry

The registry collects all available definitions (built-in + custom) at startup and serves them to the frontend and agent.

```python
class NodeRegistry:
    def __init__(self):
        self._nodes: dict[str, type[CozyNode]] = {}

    def register(self, cls: type[CozyNode]) -> None:
        """Register a node definition. Validates required attributes."""
        # ... validate cls has INPUT_TYPES, RETURN_TYPES, FUNCTION, CATEGORY ...
        self._nodes[cls.__name__] = cls

    def get(self, type_name: str) -> type[CozyNode]:
        """Look up a definition by type name. Raises KeyError if not found."""
        return self._nodes[type_name]

    def list_schemas(self) -> dict[str, dict]:
        """Return all registered node schemas (for /api/node-types)."""
        return {name: cls.get_schema() for name, cls in self._nodes.items()}
```

**Startup loading:**
1. Import `nodes/` package → registers all built-in definitions
2. Scan `~/.cozybio/custom_nodes/` → `importlib` each package, merge `NODE_CLASS_MAPPINGS`
3. Registry is immutable after startup (no hot-reload for now)

**API endpoint:** `GET /api/node-types` returns the output of `registry.list_schemas()`. The frontend uses this to populate the add-node menu and generate config forms.

---

## Data Types

Node inputs and outputs are typed. The type system controls which outputs can connect to which inputs on the canvas.

### Core types (MVP)

| Type | Python representation | Description |
|---|---|---|
| `IMAGE` | OME-Zarr path (string) | Any spatial data: 2D, 3D, 2D+T, 3D+T. The Zarr metadata carries axis info. |
| `LABELS` | OME-Zarr path (string) | Integer label mask, same spatial dims as source image |
| `TABLE` | CSV path (string) | Tabular measurements |
| `PATH` | `str` | Filesystem path (file, directory, or glob) |
| `STRING` | `str` | Free text |
| `INT` | `int` | Integer parameter |
| `FLOAT` | `float` | Float parameter |
| `BOOL` | `bool` | Boolean parameter |
| `ENUM` | `str` | One of a fixed set of options |

`IMAGE` is intentionally broad — it covers all spatial dimensionalities. The OME-Zarr metadata (axes, shape) tells downstream nodes and the viewer what they're dealing with. This avoids a combinatorial explosion of `IMAGE_2D`, `VOLUME_3D`, `TIMESERIES_3DT`, etc.

---

## DataLoader Definition (MVP)

The first built-in node. Handles all the data loading cases for the Fluo-N3DH-CE test dataset and is extensible to future formats.

```python
class DataLoader(CozyNode):
    @classmethod
    def cache_extra(cls, *, project_root, source="", **_):
        # Fingerprints source files via stat (mtime + size).
        # If files change on disk, cache key changes → node re-executes.
        ...

    INPUT_TYPES = {
        "required": {
            "source": ("PATH", {
                "label": "Data Source",
                "description": "Select a folder or file containing your microscopy images.",
                "placeholder": "Browse or type a path...",
            }),
        },
        "optional": {
            "data_handling": ("ENUM", {
                ...,
                "default": "reference",
                "advanced": True,
            }),
            "mode": ("ENUM", {
                ...,
                "default": "auto",
            }),
            "channel": ("INT", {
                ...,
                "advanced": True,
            }),
            "limit_range": ("BOOL", {
                ...,
                "default": False,
                "visible_when": {"mode": ["time_series", "batch"]},
                "advanced": True,
            }),
            "range_start": ("INT", {"label": "Start index", "default": 0, "visible_when": {"limit_range": True}, "advanced": True}),
            "range_end": ("INT", {"label": "End index", "placeholder": "Last", "visible_when": {"limit_range": True}, "advanced": True}),
        },
    }
    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "load"
    CATEGORY = "loaders"
    DESCRIPTION = "Load microscopy images from files, directories, or glob patterns."
```

Schema metadata keys consumed by the frontend config panel:
- `label`, `description`, `placeholder`, `option_labels` — display hints
- `visible_when` — conditional visibility based on other field values
- `advanced` — field grouped under a collapsed "Advanced" section (default: Basic)

None of these affect execution.

### Mode behavior

| Mode | Source | Behavior | Output |
|---|---|---|---|
| `auto` | single file | Read as-is via BioIO | One IMAGE (2D, 3D, or higher depending on file) |
| `auto` | directory of sequential files | Detect naming pattern → time series | One IMAGE (2D+T or 3D+T) |
| `single` | single file | Read as-is | One IMAGE |
| `time_series` | directory or glob | Stack matched files along T axis, sorted naturally | One IMAGE with T dimension |
| `batch` | directory or glob | Each file is independent | Multiple outputs (one IMAGE per file) |

### Test scenarios with Fluo-N3DH-CE

**As 3D+T (one time series):**
```json
{
  "id": "load_embryo_ts",
  "type": "DataLoader",
  "params": { "source": "/tmp/Fluo-N3DH-CE/01/", "mode": "time_series" },
  "inputs": {}
}
```
→ OME-Zarr with axes `[t, z, y, x]`, shape `(250, 35, 512, 708)`

**As N × 3D (batch of volumes):**
```json
{
  "id": "load_embryo_batch",
  "type": "DataLoader",
  "params": { "source": "/tmp/Fluo-N3DH-CE/01/", "mode": "batch" },
  "inputs": {}
}
```
→ 250 separate OME-Zarr files, each with axes `[z, y, x]`, shape `(35, 512, 708)`

**N × 4D (multiple time series):** Two DataLoader nodes, each pointed at a different subdirectory:
```json
{"id": "load_seq1", "type": "DataLoader", "params": {"source": "/tmp/Fluo-N3DH-CE/01/", "mode": "time_series"}, "inputs": {}}
{"id": "load_seq2", "type": "DataLoader", "params": {"source": "/tmp/Fluo-N3DH-CE/02/", "mode": "time_series"}, "inputs": {}}
```

---

## Visualization

Visualization is **not a node**. It is an explorer-level concern.

Any node whose output is a displayable type (`IMAGE`, `LABELS`) can be viewed in the explorer. The user selects a node on the canvas → the explorer shows that node's output. Multiple node outputs can be composited as layers (e.g., raw volume + segmentation overlay).

View state (camera, contrast, channel colors, layer visibility) is managed by the frontend's explorer store, not by the node graph. This keeps the graph purely about data processing.

The explorer reacts to execution events: when a node completes (`node_executed` WebSocket event) and that node is selected, the explorer auto-loads the new output.

---

## Agent Interaction

The agent operates on node instances, not definitions. Its tools:

| Tool | What it does |
|---|---|
| `create_node` | Pick a type from the registry, write a `nodes/{id}.json` with params and connections |
| `edit_node` | Modify params or rewire inputs in an existing instance JSON |
| `delete_node` | Remove a node instance file |
| `list_nodes` | Read all instance JSONs, return summary |

The agent receives the registry schemas in its system prompt (injected by CozyBioMiddleware), so it knows what node types are available and what parameters they accept.

Writing new node definitions (Tier 1/2) is a separate, gated action (`write_custom_node`) that requires human approval. This is distinct from creating instances.

---

## Execution

The runner (`backend/src/backend/runner.py`) reads all node instances from a project, resolves the graph by following `inputs` references, topologically sorts, and executes sequentially (parallel execution is future work).

For each node in topological order:
1. Look up the definition class via `registry.get(instance["type"])`
2. Call `cls.cache_extra(project_root=..., **params)` for external data fingerprinting
3. Compute `new_key = _cache_key(inst, upstream_keys, extra)` — hash of type + params + upstream cache keys + cache_extra
4. **Cache hit:** if `cache_key` matches, `output_meta` exists, and output directory exists on disk → skip execution, reload `output_meta` into `outputs` dict, emit `node_cached` event
5. **Cache miss:** resolve inputs from upstream `outputs`, call `getattr(node_obj, FUNCTION)(**inputs, **params, project_root=..., node_id=..., progress=...)`. On success, write `status="complete"`, `cache_key`, `output_meta`, `error=None` to node JSON. On failure, write `status="error"`, `error=str(e)`.

Each node JSON is the single source of truth for its execution state. No separate `status.json`.

### Execution streaming

Execution runs in a thread pool executor (`asyncio.run_in_executor`). Events are passed from the worker thread to the async event loop via a thread-safe `stdlib queue.Queue`, then broadcast to all WebSocket clients.

Event types (all include `project_id`):
- `node_executing` — node about to run (index/total for overall progress)
- `node_progress` — within-node progress (step/total/message), injected via `progress` callback
- `node_cached` — skipped, output already valid
- `node_executed` — completed successfully
- `execution_error` — node failed
- `execution_complete` — run finished (always sent via `finally` block, even on crash)

A concurrent run guard (`_running_projects` set, HTTP 409) prevents multiple simultaneous executions of the same project. Pre-execution validation (`_validate_graph`) checks for blocking errors (unknown types, missing upstreams) and returns them via HTTP before starting the background task.

### Diagnostics

`_diagnose_nodes()` is a pure function that generates structured diagnostics from node instances and the registry. Called by `GET /nodes` (returns alongside node data) and by `_validate_graph` (gates execution).

Diagnostic codes:
- `unknown_node_type` — type string not in registry (error, blocks execution)
- `missing_required_param` — required input not configured (warning)
- `missing_upstream` — input references a node that doesn't exist (error, blocks execution)
- `execution_error` — persisted from last failed run (error, does not block re-run)

Messages use plain language for non-technical users. The `code` field is for programmatic handling only.
