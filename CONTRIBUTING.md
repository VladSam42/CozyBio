# Contributing to CozyBio

## Prerequisites

- Python 3.12+ and [uv](https://docs.astral.sh/uv/getting-started/installation/)
- Node.js 22+ and [pnpm](https://pnpm.io/installation)

## Setup

```bash
git clone https://github.com/niceli/CozyBio.git
cd CozyBio
make setup   # installs backend (uv) + frontend (pnpm) deps
make dev     # starts backend on :8000 and frontend on :5173
```

Open http://localhost:5173.

## Before Submitting

Run the full check suite:

```bash
make check   # lint + typecheck + test
```

You can also run individual checks:

```bash
make test       # backend pytest
make lint       # ruff (backend) + eslint (frontend)
make typecheck  # tsc --noEmit (frontend)
make format     # auto-format backend with ruff
```

## Pull Requests

1. Branch from `master`. Use descriptive branch names (`fix-zarr-chunking`, `add-measure-node`).
2. Keep PRs focused — one feature or fix per PR.
3. Link the related issue if one exists.
4. Run `make check` before pushing.
5. Write a clear title and description: what changed, why, how to test.

## Adding a Node Definition

Node definitions are Python classes in `nodes/`. Each subclasses `CozyNode` and declares its interface. See [docs/architecture/nodes.md](docs/architecture/nodes.md) for the full spec, base class, and examples.

Quick checklist:
1. Create `nodes/<category>/<node_name>.py`
2. Subclass `CozyNode`, declare `INPUT_TYPES`, `RETURN_TYPES`, `FUNCTION`, `CATEGORY`
3. Register in `nodes/<category>/__init__.py`
4. Add tests in `backend/tests/`

## Contributor License Agreement

By submitting a pull request, you agree to the [CLA](CLA.md). This grants the maintainer the right to relicense contributions.

