import { create } from "zustand"
import {
  fetchPool,
  createPoolFolder,
  renamePoolFolder,
  deletePoolFolder,
  moveSampleToFolder,
  type PoolFolder,
} from "@/lib/api"

export interface Project {
  id: string
  name: string
  format_version: number
  created: string
  pool_samples?: PoolSample[]
  outputs: string[]
}

export interface PoolSample {
  sample_id: string
  original_filename: string
  axes: string[]
  shape: number[]
  dtype: string
  channels: string[]
  pixel_sizes: number[]
  thumb_url: string
}

export type ImportStatus = "uploading" | "converting" | "ready" | "error"

interface ProjectState {
  currentProject: Project | null
  poolSamples: PoolSample[]
  poolFolders: PoolFolder[]
  poolAssignments: Record<string, string>
  importProgress: Map<string, ImportStatus>
  selectedPoolSamples: Set<string>
  lastSelectedSampleId: string | null

  setCurrentProject: (project: Project | null) => void
  setPoolSamples: (samples: PoolSample[]) => void
  fetchPool: (projectId: string) => Promise<void>
  setImportStatus: (key: string, status: ImportStatus) => void
  clearImportProgress: () => void
  selectPoolSample: (id: string, mode: "single" | "toggle" | "range", orderedIds: string[]) => void
  clearPoolSelection: () => void

  createFolder: (projectId: string, name: string) => Promise<PoolFolder | null>
  renameFolder: (projectId: string, folderId: string, name: string) => Promise<void>
  deleteFolder: (projectId: string, folderId: string) => Promise<void>
  moveSample: (projectId: string, sampleId: string, folderId: string | null) => Promise<void>
}

export const useProjectStore = create<ProjectState>((set, get) => ({
  currentProject: null,
  poolSamples: [],
  poolFolders: [],
  poolAssignments: {},
  importProgress: new Map(),
  selectedPoolSamples: new Set(),
  lastSelectedSampleId: null,

  setCurrentProject: (project) => {
    set({
      currentProject: project,
      poolSamples: project?.pool_samples ?? [],
      poolFolders: [],
      poolAssignments: {},
    })
    if (project?.id) get().fetchPool(project.id)
  },

  setPoolSamples: (samples) => set({ poolSamples: samples }),

  async fetchPool(projectId) {
    try {
      const data = await fetchPool(projectId)
      set({
        poolSamples: data.samples,
        poolFolders: data.folders ?? [],
        poolAssignments: data.assignments ?? {},
      })
    } catch { /* ignore */ }
  },

  setImportStatus(key, status) {
    set((s) => {
      const next = new Map(s.importProgress)
      next.set(key, status)
      return { importProgress: next }
    })
  },

  clearImportProgress: () => set({ importProgress: new Map() }),

  selectPoolSample(id, mode, orderedIds) {
    set((s) => {
      if (mode === "single") {
        return { selectedPoolSamples: new Set([id]), lastSelectedSampleId: id }
      }
      if (mode === "toggle") {
        const next = new Set(s.selectedPoolSamples)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return { selectedPoolSamples: next, lastSelectedSampleId: id }
      }
      // range
      const anchor = s.lastSelectedSampleId
      if (!anchor) return { selectedPoolSamples: new Set([id]), lastSelectedSampleId: id }
      const a = orderedIds.indexOf(anchor)
      const b = orderedIds.indexOf(id)
      if (a < 0 || b < 0) return { selectedPoolSamples: new Set([id]), lastSelectedSampleId: id }
      const lo = Math.min(a, b)
      const hi = Math.max(a, b)
      const next = new Set(s.selectedPoolSamples)
      for (let i = lo; i <= hi; i++) next.add(orderedIds[i])
      return { selectedPoolSamples: next, lastSelectedSampleId: id }
    })
  },

  clearPoolSelection: () => set({ selectedPoolSamples: new Set(), lastSelectedSampleId: null }),

  async createFolder(projectId, name) {
    try {
      const folder = await createPoolFolder(projectId, name)
      set((s) => ({ poolFolders: [...s.poolFolders, folder] }))
      return folder
    } catch {
      return null
    }
  },

  async renameFolder(projectId, folderId, name) {
    await renamePoolFolder(projectId, folderId, name)
    set((s) => ({
      poolFolders: s.poolFolders.map((f) =>
        f.id === folderId ? { ...f, name } : f,
      ),
    }))
  },

  async deleteFolder(projectId, folderId) {
    await deletePoolFolder(projectId, folderId)
    set((s) => ({
      poolFolders: s.poolFolders.filter((f) => f.id !== folderId),
      poolAssignments: Object.fromEntries(
        Object.entries(s.poolAssignments).filter(([, fid]) => fid !== folderId),
      ),
    }))
  },

  async moveSample(projectId, sampleId, folderId) {
    await moveSampleToFolder(projectId, sampleId, folderId)
    set((s) => {
      const next = { ...s.poolAssignments }
      if (folderId === null) delete next[sampleId]
      else next[sampleId] = folderId
      return { poolAssignments: next }
    })
  },
}))
