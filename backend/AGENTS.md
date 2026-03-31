# Backend — FastAPI + Python + uv

REST + WebSocket API server. In dev, frontend is a separate Vite server. In production, serves the built frontend as static files.

## Layout

```
src/backend/
├── main.py         # FastAPI app, CORS, lifespan
├── deps.py         # Shared dependencies (project root resolution)
├── runner.py       # Graph executor (topological sort, caching, progress events)
├── storage.py      # Path resolution, Zarr URL generation, atomic writes
├── pool.py         # Sample pool management
├── volume.py       # OME-Zarr writing + chunk serving
├── workflow.py     # Workflow/node graph operations
├── routers/        # APIRouter modules (data, nodes, pool, projects, workflows, measurements)
└── py.typed
```

## Patterns

- `async def` for endpoints and I/O. Sync helpers for pure computation.
- Pydantic models for request/response bodies. All HTTP routes prefixed `/api/`. WebSocket at `/ws`.
- Extract business logic out of endpoint functions into plain functions/classes.
- Type hints on all function signatures and return types.
- `snake_case` for modules, functions, variables. `PascalCase` for classes and Pydantic models.
- No star imports. Explicit imports only.
- Deps in `pyproject.toml` with `>=` lower bounds. `uv.lock` pins exact versions.

## Commands

```bash
uv run uvicorn backend.main:app --reload   # Run dev server
uv run pytest                               # Run tests
uv run ruff check .                         # Lint
uv run ruff format .                        # Format
```
