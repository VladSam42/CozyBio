---
name: neuroglancer-integration
description: Guide for embedding neuroglancer (v2.41) as a 3D/4D volume viewer inside CozyBio's React+Vite frontend. Use when working with the Explorer View, neuroglancer viewer setup, OME-Zarr data serving, Vite configuration for neuroglancer, debugging rendering issues (white screen, NaN field of view, WebGL context loss), 4D display dimension handling, volume rendering, or programmatic viewer control. Covers the full data pipeline from OME-Zarr metadata through chunk serving to WebGL rendering.
---

# Neuroglancer Integration in CozyBio

## Package & Imports

Neuroglancer v2.41.2. Installed package has only a `lib/` directory (no `src/`). Full source at `/Users/vlad/Projects/CozyBio/neuroglancer/src/`.

```typescript
import "neuroglancer"  // side-effect: registers datasources
import { makeMinimalViewer } from "neuroglancer/unstable/ui/minimal_viewer.js"
import { setDefaultInputEventBindings } from "neuroglancer/unstable/ui/default_input_event_bindings.js"
```

## Vite Configuration (Required)

All four settings are mandatory. See [references/vite-config.md](references/vite-config.md) for rationale.

```typescript
{
  resolve: { conditions: ["neuroglancer/datasource:none_by_default", "neuroglancer/datasource/zarr:enabled"] },
  worker: { format: "es" },
  optimizeDeps: {
    entries: ["index.html", "node_modules/neuroglancer/lib/main.bundle.js",
      "node_modules/neuroglancer/lib/async_computation.bundle.js",
      "node_modules/neuroglancer/lib/chunk_worker.bundle.js"],
    exclude: ["neuroglancer"],
  },
  build: { target: "es2022", chunkSizeWarningLimit: 2 * 1024 * 1024 },
}
```

## Creating a Viewer

### DOM Container

`DisplayContext` sets `container.style.position = "relative"` on the target, overriding any existing position. Always use a **nested wrapper** — outer div has explicit sizing, inner div is passed to neuroglancer:

```tsx
const ngContainer = document.createElement("div")
ngContainer.style.width = "100%"
ngContainer.style.height = "100%"
outerRef.current.appendChild(ngContainer)
const viewer = makeMinimalViewer({ target: ngContainer, showTopBar: false, /* ... */ })
```

### Hiding Native UI

`makeMinimalViewer` accepts many `show*: false` options but does NOT hide per-panel layout controls or the display dimensions widget. Add CSS:

```css
.neuroglancer-data-panel-layout-controls,
.neuroglancer-display-dimensions-widget {
  display: none !important;
}
```

Also disable unwanted keybindings after creation:
```typescript
viewer.inputEventBindings.global.delete("keyn")  // new layer dialog
viewer.inputEventBindings.global.delete("keyh")   // help dialog
```

## Viewer State & restoreState

```typescript
viewer.state.restoreState({
  layers: [{ type: "image", source: "zarr2://http://localhost:5173/api/zarr/proj/node/data.zarr",
    name: "volume", volumeRendering: "max" }],
  layout: "xy-3d",
})
```

- Source prefix must be `zarr2://` for Zarr v2
- `restoreState` is destructive — replaces entire state, cancels in-flight chunk fetches
- `viewer.state.toJSON()` serializes current state

### Layout Strings

Only pass **string** layout values to `viewer.layout.restoreState()`. Custom object layouts (`{type:"row", children:[...]}`) cause async errors in NG's debounced `updateLayout()`.

| Layout | Panels |
|--------|--------|
| `"xy"`, `"xz"`, `"yz"`, `"3d"` | Single panel |
| `"xy-3d"`, `"xz-3d"`, `"yz-3d"` | Two panels (slice + perspective) |
| `"4panel"` | XY + XZ + YZ + 3D |

For unsupported panel combinations, fall back to `"4panel"`.

### Volume Rendering Modes

Set via `volumeRendering` in layer state or programmatically:

```typescript
// In restoreState:  volumeRendering: "max"  // "off" | "on" | "max" | "min"
// Programmatic:     layer.volumeRenderingMode.value = 2  // 0=off, 1=on, 2=max, 3=min
```

MIP (`"max"`) is the most useful for microscopy — shows maximum intensity projection.

## 4D Data: Display Dimensions

**Critical for >3D data.** NG defaults `displayDimensions` to the first 3 axes. For `[t,z,y,x]` data, this gives `[t,z,y]` — time is treated as a spatial axis.

### The Timing Problem

`displayDimensions.restoreState(["z","y","x"])` only works when `coordinateSpace` is populated (from the data source). If called before, the names don't match empty space, `displayRank` stays 0, and the request is **silently discarded**.

Key NG internals (`neuroglancer/src/navigation_state.ts`):
- `TrackableDisplayDimensions.restoreState()` — looks up names in current `coordinateSpace.names`. If not found, calls `reset()` which sets `default_ = true`.
- `update()` — when coordinate space changes, if `default_ === true`, calls `setToDefault()` which picks first 3 dims.
- `setToDefault()` — `displayDimensionIndices = [0, 1, 2]` → [t,z,y] for TZYX data.

### Solution: Deferred Application

```typescript
let pendingSpatialAxes: string[] | null = null

function applyPendingSpatialAxes() {
  if (!pendingSpatialAxes) return
  const cs = viewer.coordinateSpace?.value
  if (!cs || cs.rank === 0) return
  const axes = pendingSpatialAxes
  if (!axes.every(a => cs.names.includes(a))) return
  pendingSpatialAxes = null

  viewer.displayDimensions.restoreState(axes)

  if (cs.rank > 3) {
    viewer.projectionScale.reset()  // MUST reset — see below
    // Toggle volume rendering to force source recomputation
    const layer = viewer.layerManager.managedLayers[0]?.layer
    if (layer?.volumeRenderingMode && volumeMode !== "off") {
      layer.volumeRenderingMode.value = 0  // OFF
      layer.volumeRenderingMode.value = 2  // MAX — forces re-attach
    }
  }
}
viewer.coordinateSpace.changed.add(applyPendingSpatialAxes)
```

### Why projectionScale.reset() Is Required

`TrackableProjectionZoom` (`neuroglancer/src/navigation_state.ts:2176`) auto-calculates zoom from data bounds × display dimensions:
```
value = 2^ceil(log2(max(extent_per_display_dim * canonicalVoxelFactor)))
```

When display dims are [t,z,y] with time scale >> spatial scale, the auto-zoom can be ~2^32 (vs ~1024 for spatial-only). After correcting to [z,y,x], the stale zoom makes the volume invisible. `reset()` sets `value_ = NaN`, forcing `getDefaultValue()` to recompute from corrected display dimensions.

### Why Volume Rendering Toggle Is Required

The `VolumeRenderingRenderLayer` computes its chunk sources from `displayDimensionRenderInfo` at attach time. If it attached with wrong display dims [t,z,y], correcting dims to [z,y,x] does NOT trigger source recomputation. Toggling the mode OFF→MAX forces `registerNested` to dispose and re-add the render layer, triggering a fresh `attach()` with correct dims.

## Programmatic Viewer Control

### Position

```typescript
// Read: viewer.coordinateSpace.value.names → ["t","z","y","x"]
//        viewer.position.value → Float32Array [t, z, y, x]
// Write:
const pos = new Float32Array(viewer.position.value)
pos[idx] = newValue
viewer.position.value = pos
```

**Debounce slider-driven updates** (~120ms). Each position change triggers chunk fetches for visible data. With volume rendering, one time-step change loads ALL spatial chunks (~20 requests).

### Contrast (Shader Controls)

```typescript
const ctrl = layer.shaderControlState.state.get("normalized")
ctrl.trackable.value = { ...ctrl.trackable.value, window: [min, max] }
```

### Time Playback

```typescript
viewer.velocity.togglePlayback(cs.ids[tIdx], playing)  // true = play, false = pause
const vel = viewer.velocity.get(cs.ids[tIdx])
const isPlaying = vel ? !vel.paused : false
```

## OME-Zarr Metadata

See [references/ome-zarr-metadata.md](references/ome-zarr-metadata.md).

**Critical**: Every axis MUST have a `unit`. Missing units cause NaN field-of-view → white screen.

## Debugging

1. **White screen / NaN FOV** — Missing `unit` on an axis in `.zattrs`.
2. **No chunk requests** — Viewer recreated before chunks load (React effect re-fire).
3. **Container zero size** — `position: relative` override collapsed the layout. Use nested wrapper.
4. **WebGL context lost** — `viewer.dispose()` called, then new viewer on same canvas.
5. **4D: time as spatial axis** — Display dimensions defaulted to [t,z,y]. Apply deferred fix above.
6. **4D: blank 3D panel** — Display dims corrected but zoom not reset. Call `viewer.projectionScale.reset()`.
7. **4D: volume rendering shows nothing** — Render layer sources stale. Toggle volumeRenderingMode OFF→ON.
8. **Panels disappear on toggle** — Custom object layout passed to `layout.restoreState()`. Only use string layouts.
9. **Slider lag (4D)** — Each time position change loads all spatial chunks for volume rendering. Debounce NG position updates; update UI state immediately.
