# Changelog

## TODOs:
- model adaptation
- agentic interface

Bugs:
- stop execution button doesn't work
- rerun sample doesn't work

nice-to-haves:
- can we provide both cellpose v3 (cyto family of models) and cellpose v4 (only sam) ?

## v0.3 (in progress) — Model Adaptation

- Cellpose model selection and parameter tuning
- Custom model support

## v0.2 — UI Rebuild

- 3-column workspace layout (project tree | viewer + graph | node config)
- Start screen with project list and creation
- Neuroglancer embedded for 3D/4D volume rendering with OME-Zarr
- Node graph editor (xyflow) with auto-layout
- Node config panel with dynamic form generation
- Sample pool management with drag-and-drop import
- Pipeline execution with real-time WebSocket progress
- Incremental re-execution with input-signature caching

## v0.1 — Initial Setup

- FastAPI backend with REST + WebSocket
- Vite + React frontend with shadcn/ui
- DataLoader node (tif, directory, time-series, batch modes)
- Segment3D node (Cellpose integration)
- MeasureObjects node (morphometrics + intensity)
- OME-Zarr conversion and chunk serving
- Pipeline runner with topological sort and cache
- Makefile-based dev workflow
