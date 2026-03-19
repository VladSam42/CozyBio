import "neuroglancer"
import { setDefaultInputEventBindings } from "neuroglancer/unstable/ui/default_input_event_bindings.js"
import { makeMinimalViewer } from "neuroglancer/unstable/ui/minimal_viewer.js"
import type { ViewerHandle, ViewerLayout, RenderingParams } from "./types"

export function initViewer(target: HTMLElement) {
  const viewer = makeMinimalViewer({
    target,
    showTopBar: false,
    showUIControls: false,
    showPanelBorders: false,
    showLayerPanel: false,
    showLayerHoverValues: false,
  })
  setDefaultInputEventBindings(viewer.inputEventBindings)
  viewer.inputEventBindings.global.delete("keyn")
  viewer.inputEventBindings.global.delete("keyh")
  return viewer
}

const LAYOUTS: ViewerLayout[] = [
  { id: "4panel", label: "4-panel" },
  { id: "xy", label: "XY" },
  { id: "3d", label: "3D" },
]

export function createNeuroglancerViewer(target: HTMLElement): ViewerHandle {
  const viewer = initViewer(target)

  let currentLayout = "4panel"
  let currentSource = ""
  let currentParams: RenderingParams = { contrastMin: 0, contrastMax: 1, opacity: 1 }
  let debounceTimer: ReturnType<typeof setTimeout> | null = null

  function buildState() {
    if (!currentSource) return null
    return {
      layers: [
        {
          type: "image" as const,
          source: currentSource,
          name: "volume",
          opacity: currentParams.opacity,
        },
      ],
      layout: currentLayout,
    }
  }

  function applyImmediate() {
    const state = buildState()
    if (state) viewer.state.restoreState(state)
  }

  function applyDebounced() {
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(applyImmediate, 50)
  }

  return {
    setSource(zarrUrl: string) {
      const source = `zarr2://${zarrUrl}`
      if (source === currentSource) return
      currentSource = source
      applyImmediate()
    },

    setRenderingParams(params: RenderingParams) {
      currentParams = params
      applyDebounced()
    },

    setLayout(layoutId: string) {
      if (layoutId === currentLayout) return
      currentLayout = layoutId
      applyImmediate()
    },

    getAvailableLayouts() {
      return LAYOUTS
    },

    getLayout() {
      return currentLayout
    },

    dispose() {
      if (debounceTimer) clearTimeout(debounceTimer)
      viewer.dispose()
    },
  }
}
