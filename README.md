# CozyBio

AI-assisted 3D bioimage analysis platform. Replaces ImageJ/IMARIS with a modern browser-based interface — no coding required.

## Prerequisites

- **Python 3.12+** and [uv](https://docs.astral.sh/uv/getting-started/installation/)
- **Node.js 22+** and [pnpm](https://pnpm.io/installation)

## Setup

```bash
make setup
```

This installs backend Python dependencies (via uv) and frontend Node dependencies (via pnpm).

## Development

Start both backend and frontend in one terminal:

```bash
make dev
```

Or run them separately in two terminals:

```bash
make backend   # FastAPI on http://127.0.0.1:8000
make frontend  # Vite on http://localhost:5173
```

Then open **http://localhost:5173**.

## Project structure

```
backend/    Python (FastAPI + uv) — API server, runner, agent
frontend/   React + TypeScript (Vite + pnpm) — browser UI
_docs/      Architecture and product docs
```
