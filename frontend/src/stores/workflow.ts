import { create } from "zustand"
import {
  createWorkflow as apiCreateWorkflow,
  fetchWorkflows,
  fetchWorkflowState,
  addWorkflowSamples,
  removeWorkflowSample,
  type WorkflowSummary,
  type WorkflowState,
  type CellState,
} from "@/lib/api"
import { useViewerStore } from "@/stores/viewer"
import { useProjectStore } from "@/stores/project"
import { useGraphStore } from "@/stores/graph"
import { resolveViewSpec, canSwapSpec } from "@/lib/view-spec"
import { toast } from "sonner"

function _storageKey(projectId: string) {
  return `cozybio:active-workflow:${projectId}`
}

interface WorkflowStoreState {
  activeWorkflowId: string | null
  workflowList: WorkflowSummary[]
  state: WorkflowState | null
  selectedCell: { itemId: string; nodeId: string } | null
  loading: boolean

  fetchWorkflowList: (projectId: string) => Promise<void>
  createWorkflow: (projectId: string, sampleIds: string[], name?: string) => Promise<string | null>
  setActiveWorkflow: (projectId: string, workflowId: string) => Promise<void>
  deactivateWorkflow: () => void
  refreshState: (projectId: string) => Promise<void>
  addSamples: (projectId: string, sampleIds: string[]) => Promise<void>
  removeSample: (projectId: string, sampleId: string) => Promise<void>
  selectCell: (itemId: string, nodeId: string) => void
  clearSelection: () => void
  handleWsEvent: (event: Record<string, unknown>) => void

  getNodeAggregateStatus: (nodeId: string) => "idle" | "running" | "partial" | "complete" | "error"
}

export const useWorkflowStore = create<WorkflowStoreState>((set, get) => ({
  activeWorkflowId: null,
  workflowList: [],
  state: null,
  selectedCell: null,
  loading: false,

  async fetchWorkflowList(projectId) {
    try {
      const list = await fetchWorkflows(projectId)
      set({ workflowList: list })
      if (!get().activeWorkflowId) {
        try {
          const stored = localStorage.getItem(_storageKey(projectId))
          if (stored && list.some((w) => w.id === stored)) {
            get().setActiveWorkflow(projectId, stored)
          }
        } catch { /* localStorage unavailable */ }
      }
    } catch { /* ignore */ }
  },

  async createWorkflow(projectId, sampleIds, name) {
    try {
      const wfState = await apiCreateWorkflow(projectId, sampleIds, name)
      set((s) => ({
        workflowList: [...s.workflowList, { id: wfState.id, name: wfState.name, created: wfState.created }],
        activeWorkflowId: wfState.id,
        state: wfState,
        selectedCell: null,
      }))
      try { localStorage.setItem(_storageKey(projectId), wfState.id) } catch { /* ignore */ }
      useGraphStore.getState().fetchNodes(projectId, wfState.id)
      return wfState.id
    } catch {
      return null
    }
  },

  async setActiveWorkflow(projectId, workflowId) {
    set({ activeWorkflowId: workflowId, loading: true, selectedCell: null })
    try { localStorage.setItem(_storageKey(projectId), workflowId) } catch { /* ignore */ }
    try {
      const wfState = await fetchWorkflowState(projectId, workflowId)
      set({ state: wfState, loading: false })
    } catch {
      set({ loading: false })
    }
    useGraphStore.getState().fetchNodes(projectId, workflowId)
  },

  deactivateWorkflow() {
    set({ activeWorkflowId: null, state: null, selectedCell: null })
  },

  async refreshState(projectId) {
    const wfId = get().activeWorkflowId
    if (!wfId) return
    try {
      const wfState = await fetchWorkflowState(projectId, wfId)
      set({ state: wfState })
    } catch { /* ignore */ }
  },

  async addSamples(projectId, sampleIds) {
    const wfId = get().activeWorkflowId
    if (!wfId) return
    await addWorkflowSamples(projectId, wfId, sampleIds)
    await get().refreshState(projectId)
  },

  async removeSample(projectId, sampleId) {
    const wfId = get().activeWorkflowId
    if (!wfId) return
    await removeWorkflowSample(projectId, wfId, sampleId)
    await get().refreshState(projectId)
  },

  selectCell(itemId, nodeId) {
    set({ selectedCell: { itemId, nodeId } })

    const { state } = get()
    const projectId = useProjectStore.getState().currentProject?.id
    if (!state || !projectId) return

    const { nodeSchemas, nodeInstances } = useGraphStore.getState()
    const spec = resolveViewSpec(nodeId, itemId, state, nodeSchemas, nodeInstances, projectId)
    if (!spec) return

    const viewer = useViewerStore.getState()
    const prev = viewer.viewSpec
    if (prev && canSwapSpec(prev, spec)) {
      viewer.swapViewSpec(spec)
    } else {
      viewer.setViewSpec(spec)
    }
  },

  clearSelection() {
    set({ selectedCell: null })
  },

  handleWsEvent(event) {
    const { state } = get()
    if (!state) return
    const wf = event.workflow as string | undefined
    if (wf !== get().activeWorkflowId) return

    const itemId = event.item_id as string | undefined
    const nodeId = event.node_id as string | undefined
    const type = event.type as string

    if (!itemId || !nodeId) {
      if (type === "execution_complete" || type === "workflow_cancelled") {
        useGraphStore.setState({ running: false, nodeProgress: {} })
        if (type === "execution_complete") toast.success("Workflow execution complete")
        else toast("Execution cancelled")
        const projectId = useProjectStore.getState().currentProject?.id
        if (projectId) get().refreshState(projectId)
      }
      return
    }

    set((s) => {
      if (!s.state) return s
      const items = s.state.items.map((item) => {
        if (item.id !== itemId) return item
        const prevCell = item.cells[nodeId] ?? { status: "idle", has_thumb: false, has_overrides: false, output_meta: null }
        let updated: CellState

        switch (type) {
          case "node_queued":
            updated = { ...prevCell, status: "queued" }
            break
          case "node_executing":
            updated = { ...prevCell, status: "running" }
            break
          case "node_executed":
            updated = {
              ...prevCell,
              status: "complete",
              output_meta: (event.output_meta as Record<string, unknown> | null) ?? prevCell.output_meta,
              error: null,
            }
            break
          case "node_cached":
            updated = { ...prevCell, status: "cached" }
            break
          case "execution_error":
            updated = { ...prevCell, status: "error", error: (event.error as string) ?? null }
            break
          default:
            return item
        }

        return { ...item, cells: { ...item.cells, [nodeId]: updated } }
      })
      return { state: { ...s.state, items } }
    })
  },

  getNodeAggregateStatus(nodeId) {
    const { state } = get()
    if (!state || state.items.length === 0) return "idle"

    let complete = 0
    let hasError = false
    let hasRunning = false
    for (const item of state.items) {
      const cell = item.cells[nodeId]
      if (!cell || cell.status === "idle") continue
      if (cell.status === "running" || cell.status === "queued") hasRunning = true
      if (cell.status === "error") hasError = true
      if (cell.status === "complete" || cell.status === "cached") complete++
    }

    if (hasError) return "error"
    if (hasRunning) return "running"
    if (complete === state.items.length) return "complete"
    if (complete > 0) return "partial"
    return "idle"
  },
}))
