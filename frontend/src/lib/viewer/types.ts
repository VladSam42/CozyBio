export type PanelId = "xy" | "xz" | "yz" | "3d"

export type VolumeMode = "off" | "max" | "min" | "on"

export interface ViewerHandle {
  setSource(zarrUrl: string, spatialAxes?: string[]): void

  setDimensionPosition(dim: string, value: number): void
  getPosition(): Record<string, number>

  setPlayback(playing: boolean): void
  isPlaying(): boolean

  setContrast(min: number, max: number): void
  getContrast(): { min: number; max: number } | null
  setOpacity(opacity: number): void

  setPanels(panels: Set<PanelId>): void
  setVolumeMode(mode: VolumeMode): void

  showScreenshotDialog(): void
  captureCanvas(): Promise<Blob | null>

  getState(): ViewerSnapshot

  onPositionChange(cb: (pos: Record<string, number>) => void): () => void

  dispose(): void
}

export interface ViewerSnapshot {
  position: Record<string, number>
  panels: PanelId[]
  contrast: { min: number; max: number } | null
  opacity: number
  volumeMode: VolumeMode
}
