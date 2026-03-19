import { create } from "zustand"

export interface Project {
  id: string
  name: string
  format_version: number
  created: string
  data_files: string[]
  outputs: string[]
}

interface ProjectState {
  currentProject: Project | null
  setCurrentProject: (project: Project | null) => void
}

export const useProjectStore = create<ProjectState>((set) => ({
  currentProject: null,
  setCurrentProject: (project) => set({ currentProject: project }),
}))
