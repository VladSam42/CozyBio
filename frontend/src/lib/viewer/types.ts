export interface ViewerLayout {
  id: string
  label: string
}

export interface RenderingParams {
  contrastMin: number
  contrastMax: number
  opacity: number
}

export interface ViewerHandle {
  setSource(zarrUrl: string): void
  setRenderingParams(params: RenderingParams): void
  setLayout(layoutId: string): void
  getAvailableLayouts(): ViewerLayout[]
  getLayout(): string
  dispose(): void
}
