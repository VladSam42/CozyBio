from __future__ import annotations

import logging
import threading
import time
from pathlib import Path
from typing import Any

import numpy as np

from nodes.base import CozyNode

logger = logging.getLogger(__name__)

CELLPOSE_MODELS = ["cyto3", "cyto2", "cyto", "nuclei"]


def _gpu_available() -> bool:
    try:
        import torch
        if torch.cuda.is_available():
            return True
        if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            return True
    except ImportError:
        pass
    return False


class Segment3D(CozyNode):
    """Model-agnostic 3D instance segmentation. Cellpose for V1."""

    INPUT_TYPES = {
        "required": {
            "volume": ("IMAGE", {
                "label": "Volume",
                "description": "Input volume to segment.",
            }),
        },
        "optional": {
            "model": ("ENUM", {
                "label": "Model",
                "options": ["cellpose"],
                "default": "cellpose",
            }),
            "cellpose_model": ("ENUM", {
                "label": "Cellpose Model",
                "description": "cyto3 is the latest and recommended for most cells. Use 'nuclei' for nuclear-only staining. cyto2/cyto are legacy.",
                "options": CELLPOSE_MODELS,
                "default": "cyto3",
                "visible_when": {"model": "cellpose"},
            }),
            "diameter": ("FLOAT", {
                "label": "Diameter",
                "description": "Expected object diameter in pixels. Measure a typical object in the viewer to estimate. Set to 0 for auto-estimation (slower). Spheroids: 30-60, nuclei: 10-20.",
                "default": 30.0,
                "min": 0.0,
                "visible_when": {"model": "cellpose"},
            }),
            "flow_threshold": ("FLOAT", {
                "label": "Flow Threshold",
                "description": "Controls how consistent predicted gradient flows must be. Lower values are stricter. Default 0.4. Raise to 0.5 to get smoother, more complete masks, especially for dimmer nuclei where gradients are noisier. Lower the value if cells are not fully segmented.",
                "default": 0.4,
                "min": 0.0,
                "max": 1.0,
                "visible_when": {"model": "cellpose"},
            }),
            "cellprob_threshold": ("FLOAT", {
                "label": "Cell Probability Threshold",
                "description": "Threshold on Cellpose's predicted cell-probability map. At default 0.0 most pixels are kept. Raise toward 1.0-2.0 if you see false positives in the background. Lower toward -2.0 to recover dim nuclei deep in spheroids that get partially dropped at higher thresholds.",
                "default": 0.0,
                "min": -6.0,
                "max": 6.0,
                "visible_when": {"model": "cellpose"},
            }),
            "do_3D": ("BOOL", {
                "label": "3D Segmentation",
                "description": "Run full 3D segmentation. When off, each Z-slice is segmented independently — faster but no cross-slice consistency.",
                "default": True,
                "advanced": True,
                "visible_when": {"model": "cellpose"},
            }),
            "downscale": ("INT", {
                "label": "Downscale Factor",
                "description": "Shrink volume before inference; masks are upscaled back. Use 2-4 for faster iteration on large volumes. Scale diameter proportionally (e.g. diameter 30 at 2x downscale acts like 60 at full res).",
                "default": 1,
                "min": 1,
                "max": 8,
                "advanced": True,
            }),
            "use_gpu": ("BOOL", {
                "label": "Use GPU",
                "description": "Use GPU acceleration if available (CUDA or Apple Silicon). Disable to force CPU inference.",
                "default": True,
                "advanced": True,
                "visible_when": {"model": "cellpose"},
            }),
        },
    }
    RETURN_TYPES = ("LABELS",)
    FUNCTION = "segment"
    CATEGORY = "segmentation"
    RESOURCES = {"gpu": 1}
    DESCRIPTION = "3D instance segmentation. Cellpose for V1; model-agnostic design."
    DEFAULT_VIEW = {
        "layers": [
            {"name": "Volume", "type": "image", "ref": "input.volume"},
            {"name": "Labels", "type": "labels", "ref": "output.0"},
        ]
    }

    def segment(
        self,
        volume: dict[str, Any],
        *,
        project_root: Path,
        node_id: str,
        output_dir: Path | None = None,
        progress: Any = None,
        model: str = "cellpose",
        cellpose_model: str = "cyto3",
        diameter: float = 30.0,
        flow_threshold: float = 0.4,
        cellprob_threshold: float = 0.0,
        do_3D: bool = True,
        downscale: int = 1,
        use_gpu: bool = True,
        **_: Any,
    ) -> tuple[dict[str, Any]]:
        from backend.volume import load_zarr_array, write_ome_zarr

        out_dir = Path(output_dir) if output_dir else (project_root / "outputs" / node_id)
        out_dir.mkdir(parents=True, exist_ok=True)

        zarr_path = Path(volume["zarr_path"])
        axes = list(volume["axes"])
        scales = list(volume.get("scales", [1.0] * len(axes)))
        channel: int | None = volume.get("channel")

        data, eff_axes, eff_scales = load_zarr_array(zarr_path, axes, scales, channel)
        original_shape = data.shape

        if "t" in eff_axes:
            raise ValueError(
                "Segment3D does not support time-series data (T axis found). "
                "Use SliceVolume to extract a single timepoint first."
            )

        if downscale > 1:
            from scipy.ndimage import zoom
            factor = 1.0 / downscale
            data = zoom(data, factor, order=1).astype(data.dtype)
            logger.info("Downscaled %s → %s (factor=%d)", original_shape, data.shape, downscale)

        gpu = use_gpu and _gpu_available()
        if use_gpu and not gpu and progress:
            progress(step=0, total=3, message="No GPU detected — falling back to CPU (this will be slow)")

        model_name = cellpose_model if cellpose_model in CELLPOSE_MODELS else "cyto3"
        total_steps = 3

        if progress:
            progress(step=0, total=total_steps, message=f"Loading model '{model_name}'...")

        seg_msg = f"Running segmentation ({model_name})..."
        if downscale > 1:
            seg_msg = f"Running segmentation ({model_name}, {downscale}× downscaled: {list(data.shape)})..."

        if model == "cellpose":
            masks = self._run_cellpose(
                data,
                model_name=model_name,
                diameter=diameter,
                flow_threshold=flow_threshold,
                cellprob_threshold=cellprob_threshold,
                do_3D=do_3D,
                gpu=gpu,
                progress=progress,
                total_steps=total_steps,
                seg_msg=seg_msg,
            )
        else:
            raise ValueError(f"Unknown segmentation model: {model}")

        if downscale > 1:
            from scipy.ndimage import zoom
            zoom_factors = [o / m for o, m in zip(original_shape, masks.shape)]
            masks = zoom(masks, zoom_factors, order=0).astype(masks.dtype)

        if progress:
            progress(step=total_steps - 1, total=total_steps, message="Writing output...")

        labels_path = out_dir / "data.zarr"
        handle = write_ome_zarr(labels_path, masks.shape, eff_axes, eff_scales, np.int32)
        handle.array[:] = masks.astype(np.int32)

        num_labels = int(masks.max())
        return ({
            "zarr_path": str(labels_path),
            "shape": list(masks.shape),
            "axes": eff_axes,
            "scales": eff_scales,
            "dtype": "int32",
            "num_labels": num_labels,
        },)

    @staticmethod
    def _run_cellpose(
        data: np.ndarray,
        *,
        model_name: str,
        diameter: float,
        flow_threshold: float,
        cellprob_threshold: float,
        do_3D: bool,
        gpu: bool,
        progress: Any = None,
        total_steps: int = 3,
        seg_msg: str = "Running segmentation...",
    ) -> np.ndarray:
        from cellpose import models

        cp_model = models.CellposeModel(model_type=model_name, gpu=gpu)

        if progress:
            progress(step=total_steps - 2, total=total_steps, message=seg_msg)

        stop_heartbeat = threading.Event()

        def _heartbeat() -> None:
            t0 = time.monotonic()
            while not stop_heartbeat.wait(5.0):
                elapsed = int(time.monotonic() - t0)
                m, s = divmod(elapsed, 60)
                progress(step=total_steps - 2, total=total_steps,
                         message=f"{seg_msg} ({m}m {s:02d}s)")

        if progress:
            threading.Thread(target=_heartbeat, daemon=True).start()

        z_ax = 0 if do_3D and data.ndim >= 3 else None
        try:
            masks, _flows, _styles = cp_model.eval(
                data,
                diameter=diameter if diameter > 0 else None,
                flow_threshold=flow_threshold,
                cellprob_threshold=cellprob_threshold,
                do_3D=do_3D,
                z_axis=z_ax,
            )
        except (RuntimeError, ValueError) as exc:
            msg = str(exc).lower()
            if "out of memory" in msg or "cuda" in msg or "mps" in msg:
                raise RuntimeError(
                    "GPU ran out of memory during segmentation. "
                    "Try reducing volume size or disable GPU in the node's advanced settings."
                ) from exc
            raise
        finally:
            stop_heartbeat.set()

        return np.asarray(masks)
