import { create } from "zustand"
import { fetchNodeOutput, type NodeOutputInfo } from "@/lib/api"

export type WorkspaceTab = "canvas" | "explorer"

interface ExplorerState {
  activeTab: WorkspaceTab
  viewingNodeId: string | null
  outputInfo: NodeOutputInfo | null
  contrastMin: number
  contrastMax: number
  opacity: number
  activeLayoutId: string
  loading: boolean
  error: string | null

  setActiveTab: (tab: WorkspaceTab) => void
  loadNodeOutput: (projectId: string, nodeId: string) => Promise<void>
  setContrast: (min: number, max: number) => void
  setOpacity: (opacity: number) => void
  setLayout: (layoutId: string) => void
  clear: () => void
}

export const useExplorerStore = create<ExplorerState>((set) => ({
  activeTab: "canvas",
  viewingNodeId: null,
  outputInfo: null,
  contrastMin: 0,
  contrastMax: 1,
  opacity: 1,
  activeLayoutId: "4panel",
  loading: false,
  error: null,

  setActiveTab: (tab) => set({ activeTab: tab }),

  async loadNodeOutput(projectId, nodeId) {
    if (useExplorerStore.getState().loading) return
    set({ loading: true, error: null })
    try {
      const info = await fetchNodeOutput(projectId, nodeId)
      const defaultLayout = info.axes.includes("z") ? "4panel" : "xy"
      set({
        viewingNodeId: nodeId,
        outputInfo: info,
        contrastMin: 0,
        contrastMax: 1,
        opacity: 1,
        activeLayoutId: defaultLayout,
        loading: false,
      })
    } catch (e) {
      set({ loading: false, error: e instanceof Error ? e.message : "Unknown error" })
    }
  },

  setContrast: (min, max) => set({ contrastMin: min, contrastMax: max }),
  setOpacity: (opacity) => set({ opacity }),
  setLayout: (layoutId) => set({ activeLayoutId: layoutId }),
  clear: () => set({ viewingNodeId: null, outputInfo: null, error: null }),
}))
