export type PanelId = "xy" | "xz" | "yz" | "3d";

export type VolumeMode = "off" | "max" | "min" | "on";

export interface LayerSpec {
  name: string;
  url: string;
  type: "image" | "labels";
}

export type SegmentClickCallback = (
  segmentId: number,
  screenX: number,
  screenY: number,
) => void;

export type EmptyClickCallback = (
  screenX: number,
  screenY: number,
) => void;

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

  /** Force NG to re-fetch visible label layer chunks (after in-place data.zarr edit). */
  refreshLabelLayers(): void;

  /** Inject a high-priority click handler on slice views that reads the segment under cursor. */
  enableEditMode(
    onSegmentClick: SegmentClickCallback,
    onSegmentSelect?: (segmentId: number) => void,
    onEmptyClick?: EmptyClickCallback,
  ): void;

  /** Remove the edit-mode click handler. */
  disableEditMode(): void;

  /** Flash a segment with a temporary color (e.g. red on remove). Restores after `ms`. */
  flashSegment(segmentId: number, r: number, g: number, b: number, ms?: number): void;

  /** Read the current NG mouse voxel position in coordinate-space order. */
  getMouseVoxelPosition(): number[] | null;

  /** Access the DOM element passed to Neuroglancer as the target container. */
  getNgContainer(): HTMLElement | null;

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
