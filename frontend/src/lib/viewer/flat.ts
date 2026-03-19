import { initViewer } from "./neuroglancer"
import type { ViewerHandle, ViewerLayout, RenderingParams } from "./types"

const LAYOUTS: ViewerLayout[] = [{ id: "xy", label: "Image" }]

export function createFlatViewer(target: HTMLElement): ViewerHandle {
  const viewer = initViewer(target)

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
          name: "image",
          opacity: currentParams.opacity,
        },
      ],
      layout: "xy",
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

    setLayout() {},

    getAvailableLayouts() {
      return LAYOUTS
    },

    getLayout() {
      return "xy"
    },

    dispose() {
      if (debounceTimer) clearTimeout(debounceTimer)
      viewer.dispose()
    },
  }
}
