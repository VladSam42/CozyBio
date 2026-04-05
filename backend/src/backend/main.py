from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from backend import deps

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Restore active refine sessions from disk so cache headers work after restart
    from backend import storage, refine
    for project in storage.list_projects():
        try:
            root = storage.project_root(project["id"])
            refine.register_active_sessions(root, project["id"])
        except Exception:
            logger.debug("Failed to restore refine sessions for %s", project["id"], exc_info=True)
    if refine.active_sessions:
        logger.info("Restored %d active refine session(s)", len(refine.active_sessions))
    yield
from backend.routers.projects import router as projects_router
from backend.routers.pool import router as pool_router
from backend.routers.nodes import router as nodes_router
from backend.routers.workflows import router as workflows_router
from backend.routers.data import router as data_router
from backend.routers.measurements import router as measurements_router
from backend.routers.refine import router as refine_router

app = FastAPI(title="CozyBio", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(projects_router)
app.include_router(pool_router)
app.include_router(nodes_router)
app.include_router(workflows_router)
app.include_router(data_router)
app.include_router(measurements_router)
app.include_router(refine_router)


@app.get("/api/health")
async def health():
    return {"status": "ok"}


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    await ws.accept()
    deps.ws_clients.add(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        deps.ws_clients.discard(ws)
