from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from nodes.base import CozyNode


class DataLoader(CozyNode):
    """Zero-copy read node. References pool Zarr directly — no output written."""

    INPUT_TYPES = {
        "required": {
            "sample_id": ("STRING", {
                "label": "Sample",
                "description": "Select a sample from the pool.",
                "widget": "pool_sample",
            }),
        },
        "optional": {
            "channel": ("INT", {
                "label": "Channel",
                "description": "Channel index (0-based). Leave empty for all channels.",
                "placeholder": "All channels",
            }),
        },
    }
    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "load"
    CATEGORY = "loaders"
    DESCRIPTION = "Load a sample from the pool. Zero-copy — references pool Zarr directly."
    DEFAULT_VIEW = {
        "layers": [
            {"name": "Volume", "type": "image", "ref": "output.0"},
        ]
    }

    @classmethod
    def cache_extra(cls, *, project_root: Path, sample_id: str = "", **_: Any) -> str:
        meta_path = project_root / "pool" / sample_id / "meta.json"
        if meta_path.exists():
            st = meta_path.stat()
            return f"{st.st_mtime_ns}:{st.st_size}"
        return ""

    def load(
        self,
        sample_id: str,
        *,
        project_root: Path,
        node_id: str,
        channel: int | None = None,
        **_: Any,
    ) -> tuple[dict[str, Any]]:
        meta_path = project_root / "pool" / sample_id / "meta.json"
        if not meta_path.exists():
            raise FileNotFoundError(f"Pool sample not found: {sample_id}")

        meta = json.loads(meta_path.read_text())
        zarr_path = str(project_root / "pool" / sample_id / "data.zarr")

        return ({
            "zarr_path": zarr_path,
            "shape": meta["shape"],
            "axes": meta["axes"],
            "scales": meta["pixel_sizes"],
            "dtype": meta["dtype"],
            "channel": channel,
        },)
