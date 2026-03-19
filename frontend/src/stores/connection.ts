import { create } from "zustand"

interface ConnectionState {
  httpOk: boolean
  wsOk: boolean
  setHttpOk: (v: boolean) => void
  setWsOk: (v: boolean) => void
}

export const useConnectionStore = create<ConnectionState>((set) => ({
  httpOk: false,
  wsOk: false,
  setHttpOk: (v) => set({ httpOk: v }),
  setWsOk: (v) => set({ wsOk: v }),
}))
