import "neuroglancer";
import {
  setDefaultInputEventBindings,
  getDefaultGlobalBindings,
} from "neuroglancer/unstable/ui/default_input_event_bindings.js";
import { makeMinimalViewer } from "neuroglancer/unstable/ui/minimal_viewer.js";
import {
  LAYOUTS,
  makeNamedSliceView,
  makeOrthogonalSliceViews,
  getCommonViewerState,
} from "neuroglancer/unstable/data_panel_layout.js";
import { box, withFlex } from "neuroglancer/unstable/layout.js";
import { SliceViewPanel } from "neuroglancer/unstable/sliceview/panel.js";
import { PerspectivePanel } from "neuroglancer/unstable/perspective_view/panel.js";
import { RefCounted } from "neuroglancer/unstable/util/disposable.js";
import { removeChildren } from "neuroglancer/unstable/util/dom.js";
import { TrackableBoolean } from "neuroglancer/unstable/trackable_boolean.js";
import { EventActionMap } from "neuroglancer/unstable/util/event_action_map.js";
import type {
  ViewerHandle,
  ViewerSnapshot,
  PanelId,
  VolumeMode,
  LayerSpec,
  SegmentClickCallback,
  EmptyClickCallback,
} from "./types";
import { LABEL_PALETTE, PALETTE_GLSL, packRgba } from "./palette";

/* eslint-disable @typescript-eslint/no-explicit-any */

// ---------------------------------------------------------------------------
// Custom layout registration (extends NG's built-in 9 layouts)
// ---------------------------------------------------------------------------

type NamedAxes = "xy" | "xz" | "yz";

function makeLayout(container: any, element: any) {
  const layout = new RefCounted() as any;
  layout.container = container;
  layout.rootElement = element;
  const origDisposed = layout.disposed;
  layout.disposed = function () {
    removeChildren(element);
    origDisposed.call(this);
  };
  return layout;
}

function svState(viewer: any, scaleBar: boolean) {
  return {
    ...getCommonViewerState(viewer),
    navigationState: viewer.navigationState,
    inputEventMap: viewer.inputEventBindings.sliceView,
    showScaleBar: scaleBar ? viewer.showScaleBar : new TrackableBoolean(false, false),
  };
}

function pState(container: any) {
  const v = container.viewer;
  return {
    ...getCommonViewerState(v),
    navigationState: v.perspectiveNavigationState,
    inputEventMap: v.inputEventBindings.perspectiveView,
    orthographicProjection: container.specification.orthographicProjection,
    showScaleBar: v.showScaleBar,
    rpc: v.chunkManager.rpc,
    showSliceViews: v.showPerspectiveSliceViews,
    showSliceViewsCheckbox: true,
  };
}

function sp(layout: any, viewer: any, sv: any, bar: boolean) {
  return (el: any) => layout.registerDisposer(new SliceViewPanel(viewer.display, el, sv, svState(viewer, bar)));
}

for (const [a1, a2] of [
  ["xy", "xz"],
  ["xy", "yz"],
  ["xz", "yz"],
] as [NamedAxes, NamedAxes][]) {
  LAYOUTS.set(`${a1}-${a2}`, {
    factory: (container: any, element: any, viewer: any) => {
      const l = makeLayout(container, element);
      const s1 = makeNamedSliceView(viewer, a1),
        s2 = makeNamedSliceView(viewer, a2);
      box("row", [withFlex(1, sp(l, viewer, s1, true)), withFlex(1, sp(l, viewer, s2, false))])(element);
      return l;
    },
  });
  LAYOUTS.set(`${a1}-${a2}-3d`, {
    factory: (container: any, element: any, viewer: any) => {
      const l = makeLayout(container, element);
      const s1 = makeNamedSliceView(viewer, a1),
        s2 = makeNamedSliceView(viewer, a2);
      withFlex(
        1,
        box("row", [
          withFlex(1, box("column", [withFlex(1, sp(l, viewer, s1, true)), withFlex(1, sp(l, viewer, s2, false))])),
          withFlex(1, (el: any) => {
            const p = l.registerDisposer(new PerspectivePanel(viewer.display, el, pState(container)));
            p.sliceViews.set(s1.addRef(), false);
            p.sliceViews.set(s2.addRef(), false);
          }),
        ]),
      )(element);
      return l;
    },
  });
}
LAYOUTS.set("xy-xz-yz", {
  factory: (container: any, element: any, viewer: any) => {
    const l = makeLayout(container, element);
    const svs = makeOrthogonalSliceViews(viewer);
    box("row", [
      withFlex(1, sp(l, viewer, svs.get("xy")!, true)),
      withFlex(1, sp(l, viewer, svs.get("xz")!, false)),
      withFlex(1, sp(l, viewer, svs.get("yz")!, false)),
    ])(element);
    return l;
  },
});

// ---------------------------------------------------------------------------

const VOLUME_MODE_MAP: Record<VolumeMode, number> = { off: 0, on: 1, max: 2, min: 3 };

const LABELS_3D_SUFFIX = " (3D)";

function labels3dShader(alpha: number): string {
  return `\
void main() {
  int id = int(toRaw(getDataValue()));
  if (id == 0) { emitRGBA(vec4(0.0)); return; }
  vec3 palette[32] = ${PALETTE_GLSL};
  vec3 c = palette[id % 32];
  emitRGBA(vec4(c, ${alpha.toFixed(4)}));
}
`;
}

const PANEL_LAYOUT_MAP: Record<string, string> = {
  xy: "xy",
  xz: "xz",
  yz: "yz",
  "3d": "3d",
  "3d+xy": "xy-3d",
  "3d+xz": "xz-3d",
  "3d+yz": "yz-3d",
  "xy+xz": "xy-xz",
  "xy+yz": "xy-yz",
  "xz+yz": "xz-yz",
  "3d+xy+xz": "xy-xz-3d",
  "3d+xy+yz": "xy-yz-3d",
  "3d+xz+yz": "xz-yz-3d",
  "xy+xz+yz": "xy-xz-yz",
  "3d+xy+xz+yz": "4panel",
};

function panelsToLayout(panels: Set<PanelId>): string {
  const key = [...panels].sort().join("+");
  return PANEL_LAYOUT_MAP[key] ?? "4panel";
}

function initViewer(target: HTMLElement) {
  const viewer = makeMinimalViewer({
    target,
    showTopBar: false,
    showUIControls: false,
    showPanelBorders: false,
    showLayerPanel: false,
    showLayerHoverValues: false,
    showLocation: false,
    showHelpButton: false,
    showSettingsButton: false,
    showEditStateButton: false,
    showScreenshotButton: false,
    showToolPaletteButton: false,
    showLayerListPanelButton: false,
    showSelectionPanelButton: false,
    showLayerSidePanelButton: false,
    showAnnotationToolStatus: false,
  });
  setDefaultInputEventBindings(viewer.inputEventBindings);
  const defaults = getDefaultGlobalBindings();
  defaults.delete("keyn");
  defaults.delete("keyh");
  defaults.set("control+keyh", "help");
  return viewer;
}

export function createNeuroglancerViewer(target: HTMLElement): ViewerHandle {
  const viewer = initViewer(target) as any;
  let currentPanels: Set<PanelId> = new Set(["xy", "3d"]);
  let currentOpacity = 1;
  let currentVolumeMode: VolumeMode = "max";
  let disposed = false;
  let pendingSpatialAxes: string[] | null = null;
  let currentLayerStructure: Array<{ name: string; type: string }> = [];
  let currentLabelsVisible = true;
  let currentLabelOpacity = 0.25;
  let currentNumLabels = 0;

  let positionCallback: ((pos: Record<string, number>) => void) | null = null;
  let rafPending = false;
  let editEventMap: any = null;
  let editActionListener: ((e: Event) => void) | null = null;
  let editContextMenuBlocker: ((e: Event) => void) | null = null;

  function readPosition(): Record<string, number> {
    const cs = viewer.coordinateSpace?.value;
    if (!cs) return {};
    const pos = viewer.position?.value;
    if (!pos) return {};
    const result: Record<string, number> = {};
    for (let i = 0; i < cs.rank; i++) {
      result[cs.names[i]] = Math.round(pos[i]);
    }
    return result;
  }

  function onNgPositionChanged() {
    if (!positionCallback || rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      if (positionCallback && !disposed) positionCallback(readPosition());
    });
  }

  viewer.position.changed.add(onNgPositionChanged);

  function applyPendingSpatialAxes() {
    if (!pendingSpatialAxes) return;
    const cs = viewer.coordinateSpace?.value;
    if (!cs || cs.rank === 0) return;
    const axes = pendingSpatialAxes;
    const hasAll = axes.every((a: string) => cs.names.includes(a));
    if (!hasAll) return;
    const needsDimFix = cs.rank > 3;
    pendingSpatialAxes = null;
    viewer.displayDimensions.restoreState(axes);
    if (needsDimFix) {
      viewer.projectionScale.reset();
      const layer = getImageLayer();
      if (layer?.volumeRenderingMode && currentVolumeMode !== "off") {
        layer.volumeRenderingMode.value = 0;
        layer.volumeRenderingMode.value = VOLUME_MODE_MAP[currentVolumeMode];
      }
    }
  }
  viewer.coordinateSpace.changed.add(applyPendingSpatialAxes);

  function getImageLayer(): any | null {
    const layers = viewer.layerManager?.managedLayers;
    if (!layers) return null;
    for (const m of layers) {
      if (m.name?.endsWith(LABELS_3D_SUFFIX)) continue;
      if (m.layer?.volumeRenderingMode !== undefined) return m.layer;
    }
    return layers[0]?.layer ?? null;
  }

  function getShaderControl(): any | null {
    const layer = getImageLayer();
    return layer?.shaderControlState?.state?.get("normalized") ?? null;
  }

  function getSegmentationManagedLayer(): any | null {
    const layers = viewer.layerManager?.managedLayers;
    if (!layers) return null;
    for (const m of layers) {
      if (m.name?.endsWith(LABELS_3D_SUFFIX)) continue;
      if (m.layer?.displayState?.selectedAlpha) return m;
    }
    return null;
  }

  function applyLabelColors(numLabels: number) {
    const ml = getSegmentationManagedLayer();
    const colorGroupState = ml?.layer?.displayState?.segmentationColorGroupState?.value;
    const colorMap = colorGroupState?.segmentStatedColors;
    if (!colorMap) return;
    for (let id = 1; id <= numLabels; id++) {
      const c = LABEL_PALETTE[id % 32];
      colorMap.set(BigInt(id), packRgba(c.r, c.g, c.b, 0xff));
    }
  }

  function applyLabelOpacity(opacity: number) {
    const ml = getSegmentationManagedLayer();
    const ds = ml?.layer?.displayState;
    if (ds?.selectedAlpha) ds.selectedAlpha.value = opacity;
  }

  const handle: ViewerHandle = {
    setSource(zarrUrl: string, spatialAxes?: string[]) {
      handle.setLayers([{ name: "volume", url: zarrUrl, type: "image" }], spatialAxes);
    },

    setLayers(layers: LayerSpec[], spatialAxes?: string[], numLabels?: number) {
      currentLayerStructure = layers.map((l) => ({ name: l.name, type: l.type }));
      pendingSpatialAxes = spatialAxes?.length ? spatialAxes : null;
      if (numLabels !== undefined) currentNumLabels = numLabels;

      const ngLayers: Record<string, unknown>[] = [];
      for (const l of layers) {
        if (l.type === "labels") {
          ngLayers.push({
            type: "segmentation",
            source: `zarr2://${l.url}`,
            name: l.name,
          });
          ngLayers.push({
            type: "image",
            source: `zarr2://${l.url}`,
            name: `${l.name}${LABELS_3D_SUFFIX}`,
            volumeRendering: "on",
            shader: labels3dShader(currentLabelOpacity),
          });
        } else {
          ngLayers.push({
            type: "image",
            source: `zarr2://${l.url}`,
            name: l.name,
            volumeRendering: currentVolumeMode,
          });
        }
      }

      viewer.state.restoreState({
        showAxisLines: false,
        showScaleBar: true,
        showSlices: true,
        layers: ngLayers,
        layout: panelsToLayout(currentPanels),
      });
      requestAnimationFrame(() => {
        if (!currentLabelsVisible) {
          handle.setLabelsVisible(false);
        }
        applyLabelOpacity(currentLabelOpacity);
        if (currentNumLabels > 0) applyLabelColors(currentNumLabels);
      });
    },

    swapLayerSources(layers: LayerSpec[], numLabels?: number): boolean {
      if (layers.length !== currentLayerStructure.length) return false;
      for (let i = 0; i < layers.length; i++) {
        if (layers[i].type !== currentLayerStructure[i].type) return false;
      }
      const state = viewer.state.toJSON();
      if (!state?.layers) return false;
      if (numLabels !== undefined) currentNumLabels = numLabels;
      for (let i = 0; i < layers.length; i++) {
        const oldName = currentLayerStructure[i].name;
        const newName = layers[i].name;
        const src = `zarr2://${layers[i].url}`;
        const seg = state.layers.find((s: any) => s.name === oldName);
        if (seg) {
          seg.source = src;
          seg.name = newName;
        }
        const vol = state.layers.find((s: any) => s.name === `${oldName}${LABELS_3D_SUFFIX}`);
        if (vol) {
          vol.source = src;
          vol.name = `${newName}${LABELS_3D_SUFFIX}`;
        }
      }
      viewer.state.restoreState(state);
      currentLayerStructure = layers.map((l) => ({ name: l.name, type: l.type }));
      requestAnimationFrame(() => {
        applyLabelOpacity(currentLabelOpacity);
        if (currentNumLabels > 0) applyLabelColors(currentNumLabels);
      });
      return true;
    },

    setDimensionPosition(dim: string, value: number) {
      const cs = viewer.coordinateSpace?.value;
      if (!cs) return;
      const idx = cs.names.indexOf(dim);
      if (idx < 0) return;
      const pos = new Float32Array(viewer.position.value);
      pos[idx] = value;
      viewer.position.value = pos;
    },

    getPosition: readPosition,

    setPlayback(playing: boolean) {
      const cs = viewer.coordinateSpace?.value;
      if (!cs) return;
      const tIdx = cs.names.indexOf("t");
      if (tIdx < 0) return;
      viewer.velocity.togglePlayback(cs.ids[tIdx], playing);
    },

    isPlaying(): boolean {
      const cs = viewer.coordinateSpace?.value;
      if (!cs) return false;
      const tIdx = cs.names.indexOf("t");
      if (tIdx < 0) return false;
      const vel = viewer.velocity.get(cs.ids[tIdx]);
      return vel ? !vel.paused : false;
    },

    setContrast(min: number, max: number) {
      const ctrl = getShaderControl();
      if (!ctrl?.trackable) return;
      ctrl.trackable.value = { ...ctrl.trackable.value, window: [min, max] };
    },

    getContrast(): { min: number; max: number } | null {
      const ctrl = getShaderControl();
      if (!ctrl?.trackable) return null;
      const w = ctrl.trackable.value?.window;
      if (!w || w.length < 2) return null;
      return { min: w[0], max: w[1] };
    },

    setOpacity(opacity: number) {
      currentOpacity = opacity;
      const layer = getImageLayer();
      if (layer && "opacity" in layer) {
        (layer as any).opacity.value = opacity;
      }
    },

    setPanels(panels: Set<PanelId>) {
      if (panels.size === 0) return;
      currentPanels = new Set(panels);
      const layout = panelsToLayout(currentPanels);
      viewer.layout.restoreState(layout);
    },

    setVolumeMode(mode: VolumeMode) {
      currentVolumeMode = mode;
      const layer = getImageLayer();
      if (layer?.volumeRenderingMode) {
        layer.volumeRenderingMode.value = VOLUME_MODE_MAP[mode];
      }
    },

    setLabelsVisible(visible: boolean) {
      currentLabelsVisible = visible;
      const layers = viewer.layerManager?.managedLayers;
      if (!layers) return;
      for (const m of layers) {
        if (m.name?.endsWith(LABELS_3D_SUFFIX)) m.setVisible(visible);
      }
    },

    setLabelOpacity(opacity: number) {
      currentLabelOpacity = opacity;
      applyLabelOpacity(opacity);
    },

    setLabelColors(numLabels: number) {
      currentNumLabels = numLabels;
      applyLabelColors(numLabels);
    },

    selectSegment(segmentId: number | null) {
      const layers = viewer.layerManager?.managedLayers;
      if (!layers) return;
      for (const m of layers) {
        const layer = m.layer;
        if (!layer?.segmentSelectionState) continue;
        if (m.name?.endsWith(LABELS_3D_SUFFIX)) continue;
        if (segmentId !== null) {
          layer.segmentSelectionState.set(BigInt(segmentId));
        } else {
          layer.segmentSelectionState.set(null);
        }
        break;
      }
    },

    refreshLabelLayers() {
      const cm = viewer.chunkManager;
      if (!cm) return;
      const memoizeMap = (cm.memoize as any).map as Map<string, any> | undefined;
      if (!memoizeMap) return;
      for (const source of memoizeMap.values()) {
        if (typeof source?.invalidateCache === "function") {
          source.invalidateCache();
        }
      }
    },

    enableEditMode(
      onSegmentClick: SegmentClickCallback,
      onSegmentSelect?: (segmentId: number) => void,
      onEmptyClick?: EmptyClickCallback,
    ) {
      handle.disableEditMode();
      const map = new EventActionMap();
      map.set("at:mousedown0", { action: "cozy-edit-click" });
      map.set("at:mousedown2", { action: "cozy-edit-click" });
      editEventMap = map;
      viewer.inputEventBindings.sliceView.addParent(map, Number.POSITIVE_INFINITY);

      editActionListener = (e: Event) => {
        const mouseEvt = (e as CustomEvent).detail as MouseEvent | undefined;
        const ml = getSegmentationManagedLayer();
        const displaySegState = ml?.layer?.displayState?.segmentSelectionState;
        if (!displaySegState?.hasSelectedSegment || Number(displaySegState.selectedSegment) === 0) {
          if (mouseEvt?.button === 0) {
            onEmptyClick?.(mouseEvt.clientX, mouseEvt.clientY);
          }
          return;
        }
        const id = Number(displaySegState.selectedSegment);
        if (mouseEvt?.button === 2) {
          onSegmentSelect?.(id);
          onSegmentClick(id, mouseEvt.clientX, mouseEvt.clientY);
        } else {
          onSegmentSelect?.(id);
        }
      };
      target.addEventListener("action:cozy-edit-click", editActionListener);

      editContextMenuBlocker = (e: Event) => e.preventDefault();
      target.addEventListener("contextmenu", editContextMenuBlocker);
    },

    disableEditMode() {
      if (editEventMap) {
        viewer.inputEventBindings.sliceView.removeParent(editEventMap);
        editEventMap = null;
      }
      if (editActionListener) {
        target.removeEventListener("action:cozy-edit-click", editActionListener);
        editActionListener = null;
      }
      if (editContextMenuBlocker) {
        target.removeEventListener("contextmenu", editContextMenuBlocker);
        editContextMenuBlocker = null;
      }
    },

    flashSegment(segmentId: number, r: number, g: number, b: number, ms = 200) {
      const ml = getSegmentationManagedLayer();
      const colorGroupState = ml?.layer?.displayState?.segmentationColorGroupState?.value;
      const colorMap = colorGroupState?.segmentStatedColors;
      if (!colorMap) return;
      const key = BigInt(segmentId);
      const prev = colorMap.get(key);
      colorMap.set(key, packRgba(r, g, b, 0xff));
      setTimeout(() => {
        if (prev !== undefined) {
          colorMap.set(key, prev);
        } else {
          const c = LABEL_PALETTE[segmentId % 32];
          colorMap.set(key, packRgba(c.r, c.g, c.b, 0xff));
        }
      }, ms);
    },

    getMouseVoxelPosition() {
      const position = (viewer as any).mouseState?.position as Float32Array | undefined;
      return position ? Array.from(position) : null;
    },

    getNgContainer() {
      return target;
    },

    showScreenshotDialog() {
      viewer.showScreenshotDialog();
    },

    async captureCanvas(): Promise<Blob | null> {
      const canvas = viewer.display?.canvas as HTMLCanvasElement | undefined;
      if (!canvas) return null;
      return new Promise<Blob | null>((resolve) => {
        canvas.toBlob((blob) => resolve(blob), "image/png");
      });
    },

    getState(): ViewerSnapshot {
      return {
        position: readPosition(),
        panels: [...currentPanels],
        contrast: handle.getContrast(),
        opacity: currentOpacity,
        volumeMode: currentVolumeMode,
      };
    },

    onPositionChange(cb) {
      positionCallback = cb;
      return () => {
        positionCallback = null;
      };
    },

    dispose() {
      disposed = true;
      positionCallback = null;
      pendingSpatialAxes = null;
      handle.disableEditMode();
      viewer.position.changed.remove(onNgPositionChanged);
      viewer.coordinateSpace.changed.remove(applyPendingSpatialAxes);
      viewer.dispose();
    },
  };

  return handle;
}
