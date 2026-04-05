export type PanelId = "xy" | "xz" | "yz" | "3d";

export type VolumeMode = "off" | "max" | "min" | "on";

export interface LayerSpec {
  name: string;
  url: string;
  type: "image" | "labels";
}

export interface ViewerHandle {
  setSource(zarrUrl: string, spatialAxes?: string[]): void;

  /** Set all layers at once (image + segmentation). Full rebuild. */
  setLayers(layers: LayerSpec[], spatialAxes?: string[], numLabels?: number): void;

  /** Swap layer source URLs without destroying camera state.
   *  Returns false if structure doesn't match (caller should fall back to setLayers). */
  swapLayerSources(layers: LayerSpec[], numLabels?: number): boolean;

  setDimensionPosition(dim: string, value: number): void;
  getPosition(): Record<string, number>;

  setPlayback(playing: boolean): void;
  isPlaying(): boolean;

  setContrast(min: number, max: number): void;
  getContrast(): { min: number; max: number } | null;
  setOpacity(opacity: number): void;

  setPanels(panels: Set<PanelId>): void;
  setVolumeMode(mode: VolumeMode): void;
  setLabelsVisible(visible: boolean): void;
  setLabelOpacity(opacity: number): void;
  setLabelColors(numLabels: number): void;
  selectSegment(segmentId: number | null): void;

  showScreenshotDialog(): void;
  captureCanvas(): Promise<Blob | null>;

  getState(): ViewerSnapshot;

  onPositionChange(cb: (pos: Record<string, number>) => void): () => void;

  dispose(): void;
}

export interface ViewerSnapshot {
  position: Record<string, number>;
  panels: PanelId[];
  contrast: { min: number; max: number } | null;
  opacity: number;
  volumeMode: VolumeMode;
}
