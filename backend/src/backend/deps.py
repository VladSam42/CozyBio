from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import WebSocket


def get_registry() -> Any:
    """Lazy import to avoid circular imports with the top-level nodes package."""
    import sys
    repo_root = Path(__file__).resolve().parents[3]
    if str(repo_root) not in sys.path:
        sys.path.insert(0, str(repo_root))
    from nodes import registry
    return registry


ws_clients: set[WebSocket] = set()


async def broadcast(event: dict) -> None:
    dead: list[WebSocket] = []
    for ws in ws_clients:
        try:
            await ws.send_json(event)
        except Exception:
            dead.append(ws)
    for ws in dead:
        ws_clients.discard(ws)
