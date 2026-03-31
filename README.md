# CozyBio

AI-assisted 3D bioimage analysis platform. Replaces ImageJ/IMARIS with a modern browser-based interface -- no coding required.

**Why CozyBio?** Every bioimage lab we surveyed manually traces nuclei, counts cells by hand, and collapses 3D data to 2D because existing tools can't handle volumetric analysis without expensive software or custom code. CozyBio gives wet-lab biologists a free, AI-assisted pipeline: load a confocal z-stack, segment in 3D, measure per-object, review and correct in an interactive viewer, export results. No coding, no IMARIS license.

> **Status:** Early development (v0.3). Core pipeline works: load data, 3D segmentation (Cellpose), morphometric measurement, OME-Zarr visualization. See [CHANGELOG.md](CHANGELOG.md).

## Prerequisites

- **Python 3.12+** and [uv](https://docs.astral.sh/uv/getting-started/installation/)
- **Node.js 22+** and [pnpm](https://pnpm.io/installation)

## Quick Start

```bash
make setup   # Install all dependencies
make dev     # Start backend (:8000) + frontend (:5173)
```

Open **http://localhost:5173**. Test dataset: [Fluo-N3DH-CE on Zenodo](https://zenodo.org/records/11636385).

## Development

```bash
make dev        # Run both servers concurrently
make test       # Backend tests (pytest)
make lint       # Lint backend (ruff) + frontend (eslint)
make typecheck  # Type-check frontend (tsc)
make format     # Auto-format backend (ruff)
make check      # lint + typecheck + test (run before PRs)
```

## Project Structure

```
backend/    FastAPI + Python (uv) — REST API, pipeline runner, OME-Zarr serving
frontend/   React + TypeScript (Vite + pnpm) — browser UI with neuroglancer 3D viewer
nodes/      Processing node definitions (Python) — segmentation, measurement, loaders
docs/       Architecture, PRD, feature history, feedback
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, guidelines, and how to add nodes. By submitting a PR, you agree to the [CLA](CLA.md).

## License

[PolyForm Noncommercial 1.0.0](LICENSE) -- free to use, modify, and share for noncommercial purposes. For commercial licensing, contact nicelir1996@gmail.com.
