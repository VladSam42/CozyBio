---
name: neuroglancer-integration
description: Guide for embedding neuroglancer (v2.41) as a 3D/4D volume viewer inside CozyBio's React+Vite frontend. Use when working with the Explorer View, neuroglancer viewer setup, OME-Zarr data serving, Vite configuration for neuroglancer, or debugging rendering issues (white screen, NaN field of view, WebGL context loss). Covers the full data pipeline from OME-Zarr metadata through chunk serving to WebGL rendering.
---

# Neuroglancer Integration in CozyBio

## Package & Imports

Neuroglancer v2.41.2. Installed package has only a `lib/` directory (no `src/`).

```
neuroglancer/
├── lib/
│   ├── main.bundle.js
│   ├── async_computation.bundle.js
│   ├── chunk_worker.bundle.js
│   ├── ui/minimal_viewer.{js,d.ts}
│   ├── ui/default_input_event_bindings.{js,d.ts}
│   ├── ui/default_viewer_setup.{js,d.ts}
│   ├── display_context.js
│   ├── datasource/zarr/
│   └── ...
```

Import paths use `neuroglancer/unstable/` prefix which maps to `lib/` via package.json exports:

```typescript
import "neuroglancer"  // side-effect: registers datasources
import { makeMinimalViewer } from "neuroglancer/unstable/ui/minimal_viewer.js"
import { setDefaultInputEventBindings } from "neuroglancer/unstable/ui/default_input_event_bindings.js"
```

## Vite Configuration (Required)

All four settings are mandatory. See [references/vite-config.md](references/vite-config.md) for rationale.

```typescript
// vite.config.ts
{
  resolve: {
    conditions: [
      "neuroglancer/datasource:none_by_default",
      "neuroglancer/datasource/zarr:enabled",
    ],
  },
  worker: { format: "es" },
  optimizeDeps: {
    entries: [
      "index.html",
      "node_modules/neuroglancer/lib/main.bundle.js",
      "node_modules/neuroglancer/lib/async_computation.bundle.js",
      "node_modules/neuroglancer/lib/chunk_worker.bundle.js",
    ],
    exclude: ["neuroglancer"],
  },
  build: { target: "es2022", chunkSizeWarningLimit: 2 * 1024 * 1024 },
}
```

## Creating a Viewer in React

### DOM Container Requirements

`DisplayContext` (internal to `makeMinimalViewer`) does three things to the target element:
1. Sets `container.style.position = "relative"` (overrides any existing position)
2. Creates a `<canvas>` child with `width: 100%; height: 100%`
3. Attaches a `ResizeObserver` to the canvas

**Critical constraint**: The container must have non-zero dimensions BEFORE `makeMinimalViewer` is called. The canvas inherits 100% of the container's size.

**Pitfall**: If you pass a div with `position: absolute` as the target, neuroglancer overrides it to `relative`, collapsing the layout. Always use a **nested wrapper pattern**:

```tsx
// Outer div has explicit sizing (absolute inset-0)
// Inner div is created for neuroglancer (it will become position:relative)
const outer = useRef<HTMLDivElement>(null)

// In effect:
const ngContainer = document.createElement("div")
ngContainer.style.width = "100%"
ngContainer.style.height = "100%"
outer.current.appendChild(ngContainer)
const viewer = makeMinimalViewer({ target: ngContainer })
```

### React Strict Mode

React 19 `StrictMode` double-fires effects in development. `viewer.dispose()` destroys the WebGL context permanently. If the effect re-runs, the second viewer gets a dead canvas.

**Solution**: Do NOT return a cleanup function from the viewer creation effect. Instead, use a `ref` guard:

```tsx
const initialized = useRef(false)

useEffect(() => {
  if (initialized.current) return
  initialized.current = true
  // create viewer...
}, [dep])

// Reset on dependency change:
useEffect(() => { initialized.current = false }, [dep])
```

### Lazy Imports

Import neuroglancer lazily inside the effect to avoid side-effect initialization issues:

```tsx
useEffect(() => {
  import("neuroglancer/unstable/ui/minimal_viewer.js").then(({ makeMinimalViewer }) => {
    import("neuroglancer/unstable/ui/default_input_event_bindings.js").then(({ setDefaultInputEventBindings }) => {
      import("neuroglancer").then(() => {
        const viewer = makeMinimalViewer({ target: container })
        setDefaultInputEventBindings(viewer.inputEventBindings)
        viewer.state.restoreState({ /* ... */ })
      })
    })
  })
}, [])
```

## Viewer State (restoreState)

Load data by calling `viewer.state.restoreState(stateJSON)`:

```typescript
viewer.state.restoreState({
  layers: [{
    type: "image",
    source: "zarr2://http://localhost:5173/api/zarr/project-id/node-id/data.zarr",
    name: "volume",
  }],
  layout: "4panel",  // or "xy", "3d", "yz", "xz"
})
```

**Key rules:**
- Source prefix must be `zarr2://` for Zarr v2 stores
- `restoreState` is destructive — it replaces the entire state. Calling it again cancels in-flight chunk fetches. Debounce if called from sliders.
- `viewer.state.toJSON()` serializes the current state (camera position, layers, layout)

### Layout Options

| Layout | Description |
|--------|-------------|
| `"4panel"` | XY, XZ, YZ cross-sections + 3D perspective |
| `"xy"` | Single XY cross-section |
| `"xz"` | Single XZ cross-section |
| `"yz"` | Single YZ cross-section |
| `"3d"` | 3D volume rendering only |

### Layer Properties

```typescript
{
  type: "image",
  source: "zarr2://...",
  name: "volume",
  opacity: 1,                     // 0..1
  volumeRendering: "on",          // enable 3D volume rendering
  volumeRenderingDepthSamples: 128,
}
```

## OME-Zarr Metadata Requirements

Neuroglancer reads OME-NGFF 0.4 metadata from `.zattrs`. See [references/ome-zarr-metadata.md](references/ome-zarr-metadata.md) for details.

**Critical**: Every axis MUST have a `unit` from the OME units table. Missing units cause NaN in field-of-view calculations, resulting in a white screen with no rendering.

```json
{
  "multiscales": [{
    "version": "0.4",
    "axes": [
      {"name": "t", "type": "time", "unit": "second"},
      {"name": "z", "type": "space", "unit": "micrometer"},
      {"name": "y", "type": "space", "unit": "micrometer"},
      {"name": "x", "type": "space", "unit": "micrometer"}
    ],
    "datasets": [{
      "path": "0",
      "coordinateTransformations": [{"type": "scale", "scale": [1.0, 1.0, 0.09, 0.09]}]
    }]
  }]
}
```

## Zarr Chunk Serving

Backend serves chunks at `GET /api/zarr/{project_id}/{path:path}`. Neuroglancer probe sequence:
1. `data.zarr/.zarray` → 404 (expected, it's a group)
2. `data.zarr/.zattrs` → 200 (OME metadata)
3. `data.zarr/0/.zarray` → 200 (array metadata)
4. `data.zarr/0/.zattrs` → 200
5. `data.zarr/0/{t}.{z}.{y}.{x}` → 200 (actual chunks)

The `.zarray` 404 at the root is normal — neuroglancer checks if the path is an array first, then falls back to group.

Serve `.zgroup`/`.zattrs`/`.zarray` as `application/json`, chunks as `application/octet-stream`.

## Debugging White Screen

If neuroglancer renders but shows no data (white panels), check in this order:

1. **Axis units missing** — Open browser DevTools, check neuroglancer's "Field of view" display. If it shows `NaN`, the `.zattrs` has an axis without a `unit`. Fix by adding `"unit": "second"` for time axes, `"unit": "micrometer"` for space axes.

2. **No chunk requests in backend logs** — If only metadata is fetched (`.zattrs`, `.zarray`) but no chunk files, the viewer is being recreated before chunks load. Check for React effects that re-fire.

3. **Container has zero dimensions** — Neuroglancer's canvas has `width: 100%; height: 100%` of the container. If the container collapses (due to `position: relative` override), the WebGL viewport is 0x0.

4. **WebGL context lost** — Check console for "Lost WebGL context". Happens when `viewer.dispose()` is called and a new viewer reuses the same canvas. Use the nested wrapper pattern.

5. **shaderControls with wrong range** — Setting `shaderControls.normalized.range` to `[0, 1]` on uint8 data clips everything to white. Either omit `shaderControls` (let neuroglancer auto-detect) or use data-range values `[0, 255]`.
