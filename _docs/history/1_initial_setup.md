# 1. Initial Setup — App Shell Skeleton

## What was done

Created the first runnable app shell — no functionality, just piping, skeleton, and placeholders proving frontend and backend are wired together.

### Backend

- **`backend/src/backend/main.py`** — FastAPI app with CORS (localhost:5173), `GET /api/health`, `WebSocket /ws` (echo). Entry point: `uvicorn backend.main:app`.
- Dependencies were already declared in `pyproject.toml` (fastapi, uvicorn, cellpose, bioio, deepagents, zarr, etc.) — none are used yet beyond FastAPI/uvicorn.

### Frontend

- **`vite.config.ts`** — Added dev proxy (`/api` + `/ws` → localhost:8000), neuroglancer Vite config (`worker.format: "es"`, `optimizeDeps.exclude`, `build.target: "es2022"`).
- **`src/App.tsx`** — 3-column layout: project sidebar (224px) | tabbed center (Explorer/Graph) | chat panel (320px). Top bar with logo + connection indicator.
- **`src/stores/connection.ts`** — Zustand store tracking `httpOk` and `wsOk`.
- **`src/lib/api.ts`** — `fetchHealth()` helper.
- **`src/hooks/use-backend.ts`** — Polls health every 5s, maintains WebSocket with exponential backoff reconnect, writes to connection store.
- **4 placeholder views** in `src/components/`: `explorer-view.tsx`, `graph-view.tsx`, `chat-panel.tsx` (with disabled input box), `project-panel.tsx`. Each shows an icon + description of what will live there.
- **`src/index.css`** — Cleaned to shadcn tokens + Tailwind imports only (removed Vite demo styles).
- **Deleted**: `App.css`, `assets/hero.png`, `assets/react.svg`, `assets/vite.svg`, `public/icons.svg`.

### Root

- **`Makefile`** — `setup`, `dev` (runs both concurrently), `backend`, `frontend`, `lint`, `clean`.
- **`README.md`** — Prerequisites, setup, dev workflow, project structure.

## Current state

- `make dev` starts both servers. Browser at localhost:5173 shows the 4-panel layout with a live green/red connection dot.
- All 4 views are empty placeholders. No business logic anywhere.
- shadcn/ui is configured (Tailwind v4, radix-nova style, neutral palette). Only `Button` component installed so far.
- Backend is a single `main.py`. No routers, no project/node/agent/runner code.