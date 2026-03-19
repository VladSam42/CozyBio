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

    @classmethod
    def get_schema(cls) -> dict[str, Any]:
        """Return a JSON-serializable schema for this node type.

        Used by the registry to serve node type info to the frontend
        and agent. Not overridden by subclasses.
        """
        schema = {
            "type": cls.__name__,
            "category": cls.CATEGORY,
            "description": cls.DESCRIPTION,
            "inputs": cls.INPUT_TYPES,
            "outputs": list(cls.RETURN_TYPES),
            "function": cls.FUNCTION,
            "resources": cls.RESOURCES,
            "models": cls.MODELS,
            "exports": cls.EXPORTS,
        }
        return schema
```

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

    def load(self, source, *, project_root, node_id, data_handling="reference",
             mode="auto", channel=None, limit_range=False,
             range_start=None, range_end=None):
        # ... implementation ...
        return (image_data,)
```

**Special kwargs** injected by the runner (not declared in `INPUT_TYPES`):
- `project_root: Path` — absolute path to the project directory
- `node_id: str` — the instance ID (for writing outputs to `outputs/{node_id}/`)

---

## Node Instance Format

Each instance is a JSON file in `{project}/nodes/{node_id}.json`:

```json
{
  "id": "load_raw",
  "type": "DataLoader",
  "params": {
    "source": "/data/Fluo-N3DH-CE/01/",
    "mode": "time_series"
  },
  "inputs": {}
}
```

For nodes with upstream connections:

```json
{
  "id": "segment_nuclei",
  "type": "CellposeSegment3D",
  "params": {
    "model": "cyto3",
    "diameter": 30
  },
  "inputs": {
    "volume": { "node": "load_raw", "output": "volume" }
  }
}
```

**`type`** is a string key into the node registry. **`params`** are concrete values for the definition's `INPUT_TYPES.optional` fields. **`inputs`** are connections to upstream node outputs (for `INPUT_TYPES.required` fields that accept data from other nodes). Literal values in `inputs` are also allowed for required fields that take a direct value rather than a connection.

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
                "label": "Data Handling",
                "description": "Reference keeps data in place. Copy duplicates files into the project folder.",
                "options": ["reference", "copy"],
                "option_labels": {
                    "reference": "Reference in place (recommended)",
                    "copy": "Copy into project folder",
                },
                "default": "reference",
            }),
            "mode": ("ENUM", {
                "label": "Loading Mode",
                "description": "How to interpret the files found at the source.",
                "options": ["auto", "single", "time_series", "batch"],
                "option_labels": {
                    "auto": "Auto-detect (recommended)",
                    "single": "Single volume — load first file only",
                    "time_series": "Time series — stack all files as timepoints (3D+T)",
                    "batch": "Batch — load each file as a separate volume",
                },
                "default": "auto",
            }),
            "channel": ("INT", {
                "label": "Channel",
                "description": "Select a specific channel (0-indexed). Leave empty for all.",
                "placeholder": "All channels",
            }),
            "limit_range": ("BOOL", {
                "label": "Limit file range",
                "description": "Only load a subset of files.",
                "default": False,
                "visible_when": {"mode": ["time_series", "batch"]},
            }),
            "range_start": ("INT", {"label": "Start index", "default": 0, "visible_when": {"limit_range": True}}),
            "range_end": ("INT", {"label": "End index", "placeholder": "Last", "visible_when": {"limit_range": True}}),
        },
    }
    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "load"
    CATEGORY = "loaders"
    DESCRIPTION = "Load microscopy images from files, directories, or glob patterns."
```

Schema metadata keys (`label`, `description`, `placeholder`, `option_labels`, `visible_when`) are optional hints consumed by the frontend config panel. They do not affect execution.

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

The runner reads all node instances from a project, resolves the graph by following `inputs` references, topologically sorts, and executes sequentially (parallel execution is future work).

For each node:
1. Look up the definition class via `registry.get(instance["type"])`
2. Resolve inputs — fetch upstream outputs from cache or re-execute
3. Call `getattr(definition_instance, definition.FUNCTION)(**resolved_inputs, **params)`
4. Store output, update `status.json`, send WebSocket event

Cache signatures follow the architecture doc: hash of (type + params + recursive ancestor signatures). Unchanged nodes are skipped on re-run.
