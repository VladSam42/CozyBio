import { create } from "zustand"
import {
  startRefine,
  doneRefine,
  correctRefine,
  getRefineState,
} from "@/lib/api"

export interface PopoverTarget {
  segmentId: number
  x: number
  y: number
}

interface RefineState {
  active: boolean
  nodeId: string | null
  currentItemId: string | null
  selectedSegmentId: number | null
  round: number
  threshold: number
  minImages: number
  trainableCount: number
  correctedItems: Record<string, { total: number; trainable: number }>
  popoverTarget: PopoverTarget | null
  /** Incremented on each correction — ExplorerView watches this to trigger refreshLabelLayers */
  lastCorrectionSeq: number

  start: (projectId: string, wfId: string, nodeId: string) => Promise<void>
  done: (projectId: string, wfId: string) => Promise<void>
  removeSegment: (
    projectId: string,
    wfId: string,
    itemId: string,
    objectId: number,
  ) => Promise<void>
  addSegment: (
    projectId: string,
    wfId: string,
    itemId: string,
    sliceIndex: number,
    polygonVertices: number[][],
  ) => Promise<void>
  setPopoverTarget: (target: PopoverTarget | null) => void
  setSelectedSegmentId: (segmentId: number | null) => void
  clearPopover: () => void
  setCurrentItemId: (itemId: string | null) => void
  handleWsEvent: (event: Record<string, unknown>) => void
  recover: (projectId: string, wfId: string, nodeId: string) => Promise<void>
  reset: () => void
}

const INITIAL: Pick<
  RefineState,
  | "active"
  | "nodeId"
  | "currentItemId"
  | "selectedSegmentId"
  | "round"
  | "threshold"
  | "minImages"
  | "trainableCount"
  | "correctedItems"
  | "popoverTarget"
  | "lastCorrectionSeq"
> = {
  active: false,
  nodeId: null,
  currentItemId: null,
  selectedSegmentId: null,
  round: 0,
  threshold: 10,
  minImages: 2,
  trainableCount: 0,
  correctedItems: {},
  popoverTarget: null,
  lastCorrectionSeq: 0,
}

function applyState(
  raw: Record<string, unknown>,
  nodeId: string,
): Partial<RefineState> {
  return {
    active: raw.active as boolean,
    nodeId,
    round: (raw.round as number) ?? 0,
    threshold: (raw.threshold as number) ?? 10,
    minImages: (raw.min_images as number) ?? 2,
    trainableCount: (raw.trainable_count as number) ?? 0,
    correctedItems:
      (raw.corrected_items as Record<string, { total: number; trainable: number }>) ?? {},
  }
}

export const useRefineStore = create<RefineState>((set, get) => ({
  ...INITIAL,

  async start(projectId, wfId, nodeId) {
    const data = await startRefine(projectId, wfId, nodeId)
    set({ ...applyState(data, nodeId), popoverTarget: null, selectedSegmentId: null })
  },

  async done(projectId, wfId) {
    const { nodeId } = get()
    if (!nodeId) return
    await doneRefine(projectId, wfId, nodeId)
    set({ ...INITIAL })
  },

  async removeSegment(projectId, wfId, itemId, objectId) {
    const { nodeId } = get()
    if (!nodeId) return
    const result = await correctRefine(projectId, wfId, nodeId, itemId, {
      type: "remove",
      object_id: objectId,
    })

    const backendItems = result.corrected_items as Record<string, { total: number; trainable: number }> | undefined
    set((s) => ({
      trainableCount: (result.trainable_count as number) ?? s.trainableCount,
      correctedItems: backendItems
        ? { ...s.correctedItems, ...backendItems }
        : {
            ...s.correctedItems,
            [itemId]: {
              total: (s.correctedItems[itemId]?.total ?? 0) + 1,
              trainable: s.correctedItems[itemId]?.trainable ?? 0,
            },
          },
      popoverTarget: null,
      selectedSegmentId:
        s.selectedSegmentId === objectId ? null : s.selectedSegmentId,
      lastCorrectionSeq: s.lastCorrectionSeq + 1,
    }))
  },

  async addSegment(projectId, wfId, itemId, sliceIndex, polygonVertices) {
    const { nodeId } = get()
    if (!nodeId) return
    const result = await correctRefine(projectId, wfId, nodeId, itemId, {
      type: "add",
      slice_index: sliceIndex,
      polygon_vertices: polygonVertices,
    })
    set((s) => ({
      trainableCount: (result.trainable_count as number) ?? s.trainableCount,
      correctedItems: {
        ...s.correctedItems,
        [itemId]: {
          total: (s.correctedItems[itemId]?.total ?? 0) + 1,
          trainable: (s.correctedItems[itemId]?.trainable ?? 0) + 1,
        },
      },
      popoverTarget: null,
      lastCorrectionSeq: s.lastCorrectionSeq + 1,
    }))
  },

  setPopoverTarget: (target) => set({ popoverTarget: target }),
  setSelectedSegmentId: (segmentId) => set({ selectedSegmentId: segmentId }),
  clearPopover: () => set({ popoverTarget: null }),
  setCurrentItemId: (itemId) =>
    set({ currentItemId: itemId, popoverTarget: null, selectedSegmentId: null }),

  handleWsEvent(event) {
    if (event.type !== "refine_correction_applied") return
    const nodeId = get().nodeId
    if (event.node_id !== nodeId) return
    set({
      trainableCount: (event.trainable_count as number) ?? get().trainableCount,
    })
  },

  async recover(projectId, wfId, nodeId) {
    const data = await getRefineState(projectId, wfId, nodeId)
    if (!(data.active as boolean)) return
    set({ ...applyState(data, nodeId), popoverTarget: null, selectedSegmentId: null })
  },

  reset: () => set({ ...INITIAL }),
}))
