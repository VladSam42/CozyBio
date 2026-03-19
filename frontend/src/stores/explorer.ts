import { create } from "zustand"
import { fetchNodeOutput, type NodeOutputInfo } from "@/lib/api"
import type { PanelId, VolumeMode } from "@/lib/viewer"
import { dtypeRange } from "@/lib/dtype"

export type WorkspaceTab = "canvas" | "explorer"

interface ExplorerState {
  activeTab: WorkspaceTab
  viewingNodeId: string | null
  outputInfo: NodeOutputInfo | null
  loading: boolean
  error: string | null

  activePanels: Set<PanelId>
  contrastMin: number
  contrastMax: number
  opacity: number

  position: Record<string, number>
  playing: boolean
  volumeMode: VolumeMode

  setActiveTab: (tab: WorkspaceTab) => void
  loadNodeOutput: (projectId: string, nodeId: string) => Promise<void>
  setContrast: (min: number, max: number) => void
  setOpacity: (opacity: number) => void
  togglePanel: (panel: PanelId) => void
  setActivePanels: (panels: Set<PanelId>) => void
  setPosition: (pos: Record<string, number>) => void
  setDimensionPosition: (dim: string, value: number) => void
  togglePlayback: () => void
  setVolumeMode: (mode: VolumeMode) => void
  clear: () => void
}

export const useExplorerStore = create<ExplorerState>((set, get) => ({
  activeTab: "canvas",
  viewingNodeId: null,
  outputInfo: null,
  loading: false,
  error: null,

  activePanels: new Set<PanelId>(["xy", "3d"]),
  contrastMin: 0,
  contrastMax: 255,
  opacity: 1,

  position: {},
  playing: false,
  volumeMode: "max",

  setActiveTab: (tab) => set({ activeTab: tab }),

  async loadNodeOutput(projectId, nodeId) {
    if (get().loading) return
    set({ loading: true, error: null })
    try {
      const info = await fetchNodeOutput(projectId, nodeId)
      const hasZ = info.axes.includes("z")
      const [cMin, cMax] = dtypeRange(info.dtype)
      set({
        viewingNodeId: nodeId,
        outputInfo: info,
        activePanels: new Set<PanelId>(hasZ ? ["xy", "3d"] : ["xy"]),
        contrastMin: cMin,
        contrastMax: cMax,
        opacity: 1,
        position: {},
        playing: false,
        volumeMode: "max",
        loading: false,
      })
    } catch (e) {
      set({ loading: false, error: e instanceof Error ? e.message : "Unknown error" })
    }
  },

  setContrast: (min, max) => set({ contrastMin: min, contrastMax: max }),
  setOpacity: (opacity) => set({ opacity }),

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

  setDimensionPosition(dim, value) {
    set((s) => ({ position: { ...s.position, [dim]: value } }))
  },

  togglePlayback: () => set((s) => ({ playing: !s.playing })),

  setVolumeMode: (mode) => set({ volumeMode: mode }),

  clear: () =>
    set({
      viewingNodeId: null,
      outputInfo: null,
      error: null,
      position: {},
      playing: false,
    }),
}))
