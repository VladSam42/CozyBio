import { create } from "zustand"

export interface Diagnostic {
  id: string
  nodeId: string
  severity: "error" | "warning" | "info"
  code: string
  message: string
}

interface DiagnosticsState {
  items: Diagnostic[]
  setItems: (items: Diagnostic[]) => void
  clear: () => void
}

export const useDiagnosticsStore = create<DiagnosticsState>((set) => ({
  items: [],
  setItems: (items) => set({ items }),
  clear: () => set({ items: [] }),
}))
