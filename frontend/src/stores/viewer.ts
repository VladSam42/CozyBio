import { create } from "zustand"
import type { PanelId, VolumeMode } from "@/lib/viewer"
import { dtypeRange } from "@/lib/dtype"

export interface ViewSpec {
  layers: Array<{
    name: string
    url: string
    type: "image" | "labels"
  }>
  meta?: {
    axes: string[]
    shape: number[]
    dtype: string
    pixel_sizes: number[]
    numLabels?: number
  }
}

interface ViewerState {
  viewSpec: ViewSpec | null
  loading: boolean
  error: string | null

  activePanels: Set<PanelId>
  contrastMin: number
  contrastMax: number
  opacity: number
  volumeMode: VolumeMode
  labelsVolumeVisible: boolean
  labelOpacity: number
  position: Record<string, number>
  playing: boolean
  selectedSegmentId: number | null

  setViewSpec: (spec: ViewSpec | null) => void
  swapViewSpec: (spec: ViewSpec) => void
  selectSegment: (id: number | null) => void
  setContrast: (min: number, max: number) => void
  setOpacity: (opacity: number) => void
  setLabelOpacity: (opacity: number) => void
  togglePanel: (panel: PanelId) => void
  setActivePanels: (panels: Set<PanelId>) => void
  setPosition: (pos: Record<string, number>) => void
  setDimensionPosition: (dim: string, value: number) => void
  togglePlayback: () => void
  setVolumeMode: (mode: VolumeMode) => void
  setLabelsVolumeVisible: (visible: boolean) => void
  reset: () => void
}

// ---------------------------------------------------------------------------
// Persist viewer layout preferences to localStorage
// ---------------------------------------------------------------------------

const PREFS_KEY = "cozy:viewer-prefs"

interface ViewerPrefs {
  activePanels: PanelId[]
  volumeMode: VolumeMode
  labelsVolumeVisible: boolean
  labelOpacity: number
}

function loadPrefs(): Partial<ViewerPrefs> {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function savePrefs(s: ViewerState) {
  try {
    const p: ViewerPrefs = {
      activePanels: [...s.activePanels],
      volumeMode: s.volumeMode,
      labelsVolumeVisible: s.labelsVolumeVisible,
      labelOpacity: s.labelOpacity,
    }
    localStorage.setItem(PREFS_KEY, JSON.stringify(p))
  } catch { /* localStorage may be unavailable */ }
}

const prefs = loadPrefs()

export const useViewerStore = create<ViewerState>((set, get) => ({
  viewSpec: null,
  loading: false,
  error: null,

  activePanels: new Set<PanelId>(prefs.activePanels ?? ["xy", "3d"]),
  contrastMin: 0,
  contrastMax: 255,
  opacity: 1,
  volumeMode: prefs.volumeMode ?? "max",
  labelsVolumeVisible: prefs.labelsVolumeVisible ?? true,
  labelOpacity: prefs.labelOpacity ?? 0.25,
  position: {},
  playing: false,
  selectedSegmentId: null,

  selectSegment: (id) => set({ selectedSegmentId: id }),

  setViewSpec(spec) {
    if (!spec) {
      set({ viewSpec: null, error: null, position: {}, playing: false, selectedSegmentId: null })
      return
    }
    const hasZ = spec.meta?.axes.includes("z") ?? false
    const [cMin, cMax] = spec.meta ? dtypeRange(spec.meta.dtype) : [0, 255]
    const zPanels: PanelId[] = ["xz", "yz", "3d"]
    const kept = [...get().activePanels].filter(
      (p) => hasZ || !zPanels.includes(p),
    )
    set({
      viewSpec: spec,
      error: null,
      activePanels: new Set<PanelId>(kept.length ? kept : ["xy"]),
      contrastMin: cMin,
      contrastMax: cMax,
      opacity: 1,
      position: {},
      playing: false,
    })
  },

  swapViewSpec(spec) {
    set({ viewSpec: spec, error: null })
  },

  setContrast: (min, max) => set({ contrastMin: min, contrastMax: max }),
  setOpacity: (opacity) => set({ opacity }),
  setLabelOpacity: (opacity) => set({ labelOpacity: opacity }),

  togglePanel(panel) {
    const current = get().activePanels
    const next = new Set(current)
    if (next.has(panel)) {
      if (next.size <= 1) return
      next.delete(panel)
    } else {
      next.add(panel)
    }
    set({ activePanels: next })
  },

  setActivePanels: (panels) => set({ activePanels: new Set(panels) }),
  setPosition: (pos) => set({ position: pos }),
  setDimensionPosition: (dim, value) =>
    set((s) => ({ position: { ...s.position, [dim]: value } })),
  togglePlayback: () => set((s) => ({ playing: !s.playing })),
  setVolumeMode: (mode) => set({ volumeMode: mode }),
  setLabelsVolumeVisible: (visible) => set({ labelsVolumeVisible: visible }),

  reset: () =>
    set({
      viewSpec: null,
      error: null,
      position: {},
      playing: false,
      selectedSegmentId: null,
    }),
}))

// Auto-save preferences when relevant fields change
useViewerStore.subscribe((state, prev) => {
  if (
    state.activePanels !== prev.activePanels ||
    state.volumeMode !== prev.volumeMode ||
    state.labelsVolumeVisible !== prev.labelsVolumeVisible ||
    state.labelOpacity !== prev.labelOpacity
  ) {
    savePrefs(state)
  }
})
