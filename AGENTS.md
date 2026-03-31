# CozyBio

AI-assisted 3D bioimage analysis platform. Browser-based, replaces ImageJ/IMARIS for wet-lab biologists. No coding required.

## Monorepo Layout

| Directory | Stack | Purpose |
|-----------|-------|---------|
| `frontend/` | React 19 + TypeScript + Vite + Zustand + shadcn/ui + Tailwind | Browser UI with neuroglancer 3D viewer |
| `backend/` | FastAPI + Python 3.12+ + uv | REST API + WebSocket + pipeline runner |
| `nodes/` | Python | Processing node definitions (subclass `CozyNode` from `nodes/base.py`) |
| `docs/` | Markdown | Architecture, PRD, feedback, feature history |

## Architecture Constraints

- Single-user, single-machine localhost app. No auth, no concurrent users.
- Node-graph engine: each processing step is a node instance (JSON) referencing a node definition (Python class).
- 3D rendering via embedded neuroglancer. All volume data served as OME-Zarr chunks over HTTP.
- Agent layer (future): builds workflows via chat. Does NOT execute pipelines — user triggers execution.
- Deep docs: `docs/architecture.md`, `docs/architecture/nodes.md`.

## Commands

```bash
make setup      # Install all deps (uv sync + pnpm install)
make dev        # Start backend (8000) + frontend (5173) concurrently
make test       # pytest (backend)
make lint       # ruff check (backend) + eslint (frontend)
make typecheck  # tsc --noEmit (frontend)
make format     # ruff format (backend)
make check      # lint + typecheck + test
```

## Code Conventions

### All code
- Prefer economic code. No unnecessary abstractions, boilerplate, or over-engineering.
- Type hints (Python) and TypeScript types everywhere. No `any` unless unavoidable.

### Backend (`backend/`)
- `async def` for endpoints and I/O. Sync for pure computation.
- Pydantic models for request/response bodies. All routes prefixed `/api/`. WebSocket at `/ws`.
- `snake_case` everywhere. `PascalCase` for classes/models. No star imports.
- Deps via `pyproject.toml` + `uv`. Use `>=` lower bounds, `uv.lock` pins exact versions.
- See `backend/AGENTS.md` for module structure and patterns.

### Frontend (`frontend/`)
- Zustand stores for state + backend communication. Components are pure renders — no fetch, no business logic.
- `src/components/ui/` is shadcn — never edit manually. Add via `pnpm dlx shadcn@latest add <component>`.
- Tailwind utility classes only. No CSS modules, no inline styles. Icons: `lucide-react`.
- `kebab-case` files. `PascalCase` named exports for components (no default exports). `App.tsx` is the exception.
- See `frontend/AGENTS.md` for directory structure and patterns.

### Nodes (`nodes/`)
- Every node definition subclasses `CozyNode` from `nodes/base.py`.
- Must declare `INPUT_TYPES`, `RETURN_TYPES`, `FUNCTION`, `CATEGORY`.
- Full spec: `docs/architecture/nodes.md`.
