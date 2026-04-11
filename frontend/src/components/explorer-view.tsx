import { useEffect, useRef, useCallback, useState } from "react";
import { Box, Camera, Eye, Layers, Loader2, Microscope, Pause, Pencil, Play, SunMedium } from "lucide-react";
import { useViewerStore, type ViewSpec } from "@/stores/viewer";
import { useRefineStore } from "@/stores/refine";
import { useWorkflowStore } from "@/stores/workflow";
import { useGraphStore } from "@/stores/graph";
import { useProjectStore } from "@/stores/project";
import { createViewer, type ViewerHandle, type PanelId, type LayerSpec } from "@/lib/viewer";
import { canSwapSpec } from "@/lib/view-spec";
import { dtypeRange } from "@/lib/dtype";
import { useHandle } from "@/hooks/use-handle";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { RefinePopover } from "@/components/refine-popover";
import { RefineDrawOverlay, type DrawStart } from "@/components/refine-draw-overlay";

// ---------------------------------------------------------------------------
// Panel toggle bar
// ---------------------------------------------------------------------------

const ALL_PANELS: { id: PanelId; label: string; needsZ: boolean }[] = [
  { id: "xy", label: "XY", needsZ: false },
  { id: "xz", label: "XZ", needsZ: true },
  { id: "yz", label: "YZ", needsZ: true },
  { id: "3d", label: "3D", needsZ: true },
];

function PanelToggleBar({
  activePanels,
  hasZ,
  onToggle,
}: {
  activePanels: Set<PanelId>;
  hasZ: boolean;
  onToggle: (id: PanelId) => void;
}) {
  return (
    <div className="flex gap-0.5">
      {ALL_PANELS.filter((p) => !p.needsZ || hasZ).map((p) => (
        <Tooltip key={p.id}>
          <TooltipTrigger asChild>
            <button
              onClick={() => onToggle(p.id)}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                activePanels.has(p.id) ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {p.label}
            </button>
          </TooltipTrigger>
          <TooltipContent>{activePanels.has(p.id) ? `Hide ${p.label} panel` : `Show ${p.label} panel`}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Contrast popover
// ---------------------------------------------------------------------------

function ContrastPopover({
  contrastMin,
  contrastMax,
  dtype,
  onChange,
}: {
  contrastMin: number;
  contrastMax: number;
  dtype: string;
  onChange: (min: number, max: number) => void;
}) {
  const [rangeMin, rangeMax] = dtypeRange(dtype);

  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon" className="size-7">
              <SunMedium className="size-3.5" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>Adjust contrast</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-64">
        <div className="flex flex-col gap-3">
          <span className="text-xs font-medium">Contrast</span>
          <Slider
            min={rangeMin}
            max={rangeMax}
            step={rangeMax <= 1 ? 0.01 : 1}
            value={[contrastMin, contrastMax]}
            onValueChange={([lo, hi]) => onChange(lo, hi)}
          />
          <div className="flex justify-between text-[10px] text-muted-foreground">
            <span>{rangeMax <= 1 ? contrastMin.toFixed(2) : contrastMin}</span>
            <span>{rangeMax <= 1 ? contrastMax.toFixed(2) : contrastMax}</span>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------
// Dimension slider (Z or T)
// ---------------------------------------------------------------------------

function DimensionSlider({
  label,
  value,
  max,
  onChange,
  playButton,
}: {
  label: string;
  value: number;
  max: number;
  onChange: (v: number) => void;
  playButton?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 px-3 py-1">
      <span className="w-4 shrink-0 text-[11px] font-medium text-muted-foreground">{label}</span>
      {playButton}
      <Slider className="flex-1" min={0} max={max} step={1} value={[value]} onValueChange={([v]) => onChange(v)} />
      <span className="w-14 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
        {value} / {max}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Info bar
// ---------------------------------------------------------------------------

function InfoBar({ meta }: { meta: NonNullable<ViewSpec["meta"]> }) {
  const dims = meta.axes.map((a, i) => `${a}: ${meta.shape[i]}`).join(" \u00d7 ");

  const voxel = meta.axes
    .map((a, i) => ({ a, s: meta.pixel_sizes[i] }))
    .filter(({ a }) => a !== "t" && a !== "c")
    .map(({ a, s }) => `${a}=${s?.toFixed(2)}\u00b5m`)
    .join(" ");

  return (
    <div className="flex items-center gap-3 border-t bg-background/80 px-3 py-1.5 text-[11px] text-muted-foreground backdrop-blur">
      <span>{dims}</span>
      <span>&middot;</span>
      <span>{meta.dtype}</span>
      {voxel && (
        <>
          <span>&middot;</span>
          <span>voxel {voxel}</span>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function ExplorerView() {
  const viewSpec = useViewerStore((s) => s.viewSpec);
  const loading = useViewerStore((s) => s.loading);
  const error = useViewerStore((s) => s.error);
  const activePanels = useViewerStore((s) => s.activePanels);
  const contrastMin = useViewerStore((s) => s.contrastMin);
  const contrastMax = useViewerStore((s) => s.contrastMax);
  const position = useViewerStore((s) => s.position);
  const playing = useViewerStore((s) => s.playing);
  const volumeMode = useViewerStore((s) => s.volumeMode);
  const labelsVolumeVisible = useViewerStore((s) => s.labelsVolumeVisible);
  const labelOpacity = useViewerStore((s) => s.labelOpacity);
  const togglePanel = useViewerStore((s) => s.togglePanel);
  const setContrast = useViewerStore((s) => s.setContrast);
  const setLabelOpacity = useViewerStore((s) => s.setLabelOpacity);
  const setVolumeMode = useViewerStore((s) => s.setVolumeMode);
  const setLabelsVolumeVisible = useViewerStore((s) => s.setLabelsVolumeVisible);

  const outerRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<ViewerHandle | null>(null);
  const viewerCreatedRef = useRef(false);
  const prevSpecRef = useRef<ViewSpec | null>(null);
  const [drawStart, setDrawStart] = useState<DrawStart | null>(null);

  const meta = viewSpec?.meta;
  const isActive = !!(viewSpec && viewSpec.layers.length > 0);

  // Effect 1: mount-only — create the persistent neuroglancer viewer
  useEffect(() => {
    const container = outerRef.current;
    if (!container || viewerCreatedRef.current) return;

    const ngContainer = document.createElement("div");
    ngContainer.style.width = "100%";
    ngContainer.style.height = "100%";
    container.appendChild(ngContainer);

    const handle = createViewer(ngContainer);
    handleRef.current = handle;
    viewerCreatedRef.current = true;

    handle.onPositionChange((pos) => {
      useViewerStore.getState().setPosition(pos);
    });

    const st = useViewerStore.getState();
    handle.setPanels(st.activePanels);

    const spec = st.viewSpec;
    if (spec && spec.layers.length > 0) {
      const origin = window.location.origin;
      const absLayers: LayerSpec[] = spec.layers.map((l) => ({
        name: l.name,
        url: `${origin}${l.url}`,
        type: l.type,
      }));
      const spatialAxes = spec.meta?.axes.filter((a) => a === "x" || a === "y" || a === "z") ?? ["x", "y"];
      handle.setLayers(absLayers, spatialAxes, spec.meta?.numLabels);
      prevSpecRef.current = spec;
    }

    return () => {
      handleRef.current = null;
      viewerCreatedRef.current = false;
      handle.dispose();
      while (container.firstChild) container.removeChild(container.firstChild);
    };
  }, []);

  // Effect 2: sync viewSpec changes — swap sources or full rebuild
  useEffect(() => {
    const handle = handleRef.current;
    if (!handle) return;

    const prev = prevSpecRef.current;
    prevSpecRef.current = viewSpec;

    if (!viewSpec || viewSpec.layers.length === 0) return;

    const origin = window.location.origin;
    const absLayers: LayerSpec[] = viewSpec.layers.map((l) => ({
      name: l.name,
      url: `${origin}${l.url}`,
      type: l.type,
    }));
    const spatialAxes = viewSpec.meta?.axes.filter((a) => a === "x" || a === "y" || a === "z") ?? ["x", "y"];

    const numLabels = viewSpec.meta?.numLabels;
    const isSwap = prev && canSwapSpec(prev, viewSpec);
    if (isSwap) {
      const ok = handle.swapLayerSources(absLayers, numLabels);
      if (!ok) handle.setLayers(absLayers, spatialAxes, numLabels);
    } else {
      handle.setLayers(absLayers, spatialAxes, numLabels);
    }
  }, [viewSpec]);

  // Sync panel changes → viewer
  useEffect(() => {
    handleRef.current?.setPanels(activePanels);
  }, [activePanels]);

  // Sync contrast → viewer
  useEffect(() => {
    handleRef.current?.setContrast(contrastMin, contrastMax);
  }, [contrastMin, contrastMax]);

  // Sync playback → viewer
  useEffect(() => {
    handleRef.current?.setPlayback(playing);
  }, [playing]);

  // Sync volume mode → viewer
  useEffect(() => {
    handleRef.current?.setVolumeMode(volumeMode);
  }, [volumeMode]);

  // Sync labels visibility → viewer (re-apply after layer rebuilds via viewSpec dep)
  useEffect(() => {
    handleRef.current?.setLabelsVisible(labelsVolumeVisible);
  }, [labelsVolumeVisible, viewSpec]);

  // Sync label opacity → viewer
  useEffect(() => {
    handleRef.current?.setLabelOpacity(labelOpacity);
  }, [labelOpacity]);

  // Sync segment selection → viewer
  const selectedSegmentId = useViewerStore((s) => s.selectedSegmentId);
  useEffect(() => {
    handleRef.current?.selectSegment(selectedSegmentId);
  }, [selectedSegmentId]);

  // H-peek: hold H to temporarily hide all label layers
  useEffect(() => {
    const isInput = (el: EventTarget | null) =>
      el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "h" && e.key !== "H") return;
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isInput(e.target)) return;
      handleRef.current?.setLabelsVisible(false);
      handleRef.current?.setLabelOpacity(0);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== "h" && e.key !== "H") return;
      if (e.ctrlKey || e.metaKey || e.altKey || isInput(e.target)) return;
      const s = useViewerStore.getState();
      handleRef.current?.setLabelsVisible(s.labelsVolumeVisible);
      handleRef.current?.setLabelOpacity(s.labelOpacity);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  const dimDebounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const handleDimChange = useCallback((dim: string, value: number) => {
    useViewerStore.getState().setDimensionPosition(dim, value);
    clearTimeout(dimDebounceRef.current);
    dimDebounceRef.current = setTimeout(() => {
      handleRef.current?.setDimensionPosition(dim, value);
    }, 120);
  }, []);

  const handleScreenshot = useCallback(() => {
    handleRef.current?.showScreenshotDialog();
  }, []);

  const handleTogglePlayback = useCallback(() => {
    useViewerStore.getState().togglePlayback();
  }, []);

  // Derived
  const hasZ = meta?.axes.includes("z") ?? false;
  const hasT = meta?.axes.includes("t") ?? false;
  const hasLabels = viewSpec?.layers.some((l) => l.type === "labels") ?? false;
  const tIdx = meta?.axes.indexOf("t") ?? -1;
  const tMax = tIdx >= 0 ? meta!.shape[tIdx] - 1 : 0;

  // ---------------------------------------------------------------------------
  // Refine (Edit mode)
  // ---------------------------------------------------------------------------

  const refineActive = useRefineStore((s) => s.active);
  const refineNodeId = useRefineStore((s) => s.nodeId);
  const popoverTarget = useRefineStore((s) => s.popoverTarget);
  const lastCorrectionSeq = useRefineStore((s) => s.lastCorrectionSeq);

  const selectedCell = useWorkflowStore((s) => s.selectedCell);
  const activeWorkflowId = useWorkflowStore((s) => s.activeWorkflowId);
  const projectId = useProjectStore((s) => s.currentProject?.id);
  const nodeInstances = useGraphStore((s) => s.nodeInstances);

  const selectedNodeType = selectedCell
    ? nodeInstances[selectedCell.nodeId]?.type
    : null;
  const wfState = useWorkflowStore((s) => s.state);
  const selectedCellStatus = selectedCell && wfState
    ? wfState.items.find((i) => i.id === selectedCell.itemId)
        ?.cells[selectedCell.nodeId]?.status
    : null;

  const canEnterEditMode =
    !refineActive &&
    hasLabels &&
    selectedNodeType === "Segment3D" &&
    (selectedCellStatus === "complete" || selectedCellStatus === "cached");

  const handleToggleEdit = useCallback(async () => {
    if (!projectId || !activeWorkflowId) return;
    if (refineActive) {
      setDrawStart(null);
      await useRefineStore.getState().done(projectId, activeWorkflowId);
    } else {
      if (!selectedCell) return;
      await useRefineStore.getState().start(
        projectId, activeWorkflowId, selectedCell.nodeId,
      );
      useRefineStore.getState().setCurrentItemId(selectedCell.itemId);
    }
  }, [projectId, activeWorkflowId, selectedCell, refineActive]);

  useHandle("refine.start", "Enter edit mode", handleToggleEdit, canEnterEditMode || refineActive);

  const handleRefreshLabels = useCallback(() => {
    handleRef.current?.refreshLabelLayers();
  }, []);

  useHandle("viewer.refreshLabelLayers", "Refresh label layers", handleRefreshLabels, hasLabels);

  const commitAddSegment = useCallback(async (sliceIndex: number, polygonVertices: number[][]) => {

    if (!projectId || !activeWorkflowId || !selectedCell) return;
    await useRefineStore.getState().addSegment(
      projectId,
      activeWorkflowId,
      selectedCell.itemId,
      sliceIndex,
      polygonVertices,
    );
  }, [projectId, activeWorkflowId, selectedCell]);

  const handleAddSegment = useCallback(async (
    payload?: { sliceIndex?: number; polygonVertices?: number[][] },
  ) => {
    if (typeof payload?.sliceIndex !== "number" || !Array.isArray(payload.polygonVertices)) {
      throw new Error("refine.addSegment requires { sliceIndex, polygonVertices }");
    }
    await commitAddSegment(payload.sliceIndex, payload.polygonVertices);
  }, [commitAddSegment]);

  useHandle(
    "refine.addSegment",
    "Add segment from polygon vertices",
    handleAddSegment,
    refineActive && !!projectId && !!activeWorkflowId && !!selectedCell,
  );

  const handleGetMouseVoxelPosition = useCallback(() => {
    return handleRef.current?.getMouseVoxelPosition() ?? null;
  }, []);

  useHandle(
    "viewer.getMouseVoxelPosition",
    "Read current mouse voxel position",
    handleGetMouseVoxelPosition,
    isActive,
  );

  const getViewerHandle = useCallback(() => handleRef.current, []);
  const getNgContainer = useCallback(() => handleRef.current?.getNgContainer() ?? null, []);

  // Enable/disable NG edit-mode click handler
  useEffect(() => {
    const h = handleRef.current;
    if (!h) return;
    if (refineActive) {
      h.enableEditMode(
        (segmentId, x, y) => {
          const container = outerRef.current;
          if (!container) return;
          const rect = container.getBoundingClientRect();
          useRefineStore.getState().setPopoverTarget({
            segmentId,
            x: x - rect.left,
            y: y - rect.top,
          });
        },
        (segmentId) => {
          h.selectSegment(segmentId);
          useRefineStore.getState().setSelectedSegmentId(segmentId);
        },
        (x, y) => {
          const container = outerRef.current;
          const voxelPosition = h.getMouseVoxelPosition();
          const itemId = useRefineStore.getState().currentItemId;

          if (!container || !voxelPosition || !itemId) return;
          const rect = container.getBoundingClientRect();
          h.selectSegment(null);
          useRefineStore.getState().clearPopover();
          useRefineStore.getState().setSelectedSegmentId(null);
          setDrawStart({
            itemId,
            x: x - rect.left,
            y: y - rect.top,
            voxelPosition,
          });
        },
      );
    } else {
      h.disableEditMode();
    }
    return () => h.disableEditMode();
  }, [refineActive]);

  // Refresh label layers after each correction
  const prevSeqRef = useRef(0);
  useEffect(() => {
    if (lastCorrectionSeq > prevSeqRef.current) {
      prevSeqRef.current = lastCorrectionSeq;
      handleRef.current?.refreshLabelLayers();
    }
  }, [lastCorrectionSeq]);

  // Track current item for refine store when cell selection changes
  useEffect(() => {
    if (refineActive && selectedCell) {
      useRefineStore.getState().setCurrentItemId(selectedCell.itemId);
    }
  }, [refineActive, selectedCell]);

  const handleDrawCancel = useCallback(() => {
    setDrawStart(null);
  }, []);

  const handleStrokeComplete = useCallback(async (sliceIndex: number, polygonVertices: number[][]) => {

    setDrawStart(null);
    await commitAddSegment(sliceIndex, polygonVertices);
  }, [commitAddSegment]);

  // Keyboard shortcuts for edit mode
  useEffect(() => {
    if (!refineActive) return;
    const isInput = (el: EventTarget | null) =>
      el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
    const onKeyDown = (e: KeyboardEvent) => {
      if (isInput(e.target)) return;
      const rs = useRefineStore.getState();
      if (e.key === "Delete" || e.key === "Backspace") {
        if (rs.popoverTarget && projectId && activeWorkflowId && selectedCell) {
          e.preventDefault();
          handleRef.current?.flashSegment(rs.popoverTarget.segmentId, 255, 60, 60);
          rs.removeSegment(projectId, activeWorkflowId, selectedCell.itemId, rs.popoverTarget.segmentId);
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (drawStart) {
          setDrawStart(null);
        } else if (rs.popoverTarget) {
          rs.clearPopover();
        } else if (projectId && activeWorkflowId) {
          rs.done(projectId, activeWorkflowId);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawStart, refineActive, projectId, activeWorkflowId, selectedCell]);

  return (
    <div className="relative flex h-full flex-col">
      {/* Toolbar */}
      {isActive && meta && (
        <div className="flex shrink-0 items-center justify-between border-b px-2 py-1">
          <PanelToggleBar activePanels={activePanels} hasZ={hasZ} onToggle={togglePanel} />
          <div className="flex items-center gap-0.5">
            {/* Edit mode pencil icon */}
            {hasLabels && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`size-7 ${refineActive && refineNodeId === selectedCell?.nodeId ? "text-amber-500" : ""}`}
                    data-testid="explorer.editMode"
                    disabled={!canEnterEditMode && !refineActive}
                    onClick={handleToggleEdit}
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {refineActive ? "Exit edit mode" : "Enter edit mode"}
                </TooltipContent>
              </Tooltip>
            )}
            {hasZ && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`size-7 ${volumeMode !== "off" ? "text-primary" : ""}`}
                    onClick={() => setVolumeMode(volumeMode === "off" ? "max" : "off")}
                  >
                    <Box className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {volumeMode === "off" ? "Enable volume rendering (MIP)" : "Disable volume rendering"}
                </TooltipContent>
              </Tooltip>
            )}
            {hasLabels && hasZ && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`size-7 ${labelsVolumeVisible ? "text-primary" : ""}`}
                    onClick={() => setLabelsVolumeVisible(!labelsVolumeVisible)}
                  >
                    <Layers className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{labelsVolumeVisible ? "Hide 3D labels" : "Show 3D labels"}</TooltipContent>
              </Tooltip>
            )}
            {hasLabels && (
              <Popover>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <PopoverTrigger asChild>
                      <Button variant="ghost" size="icon" className="size-7">
                        <Eye className="size-3.5" />
                      </Button>
                    </PopoverTrigger>
                  </TooltipTrigger>
                  <TooltipContent>Label opacity (hold H to peek)</TooltipContent>
                </Tooltip>
                <PopoverContent align="end" className="w-56">
                  <div className="flex flex-col gap-3">
                    <span className="text-xs font-medium">Label opacity</span>
                    <Slider min={0} max={1} step={0.01} value={[labelOpacity]} onValueChange={([v]) => setLabelOpacity(v)} />
                    <div className="flex justify-between text-[10px] text-muted-foreground">
                      <span>{Math.round(labelOpacity * 100)}%</span>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
            )}
            <ContrastPopover contrastMin={contrastMin} contrastMax={contrastMax} dtype={meta.dtype} onChange={setContrast} />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon" className="size-7" onClick={handleScreenshot}>
                  <Camera className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Screenshot</TooltipContent>
            </Tooltip>
          </div>
        </div>
      )}

      {/* Neuroglancer canvas + popover overlay */}
      <div className="relative min-h-0 flex-1">
        <div ref={outerRef} className={isActive ? `absolute inset-0 overflow-hidden${drawStart ? " [&_*]:!cursor-crosshair !cursor-crosshair" : ""}` : "hidden"} />
        {refineActive && drawStart && drawStart.itemId === selectedCell?.itemId && (
          <RefineDrawOverlay
            start={drawStart}
            getViewerHandle={getViewerHandle}
            axes={meta?.axes ?? []}
            onStrokeComplete={handleStrokeComplete}
            onCancel={handleDrawCancel}
          />
        )}
        {refineActive && popoverTarget && (
          <RefinePopover
            target={popoverTarget}
            onRemove={async () => {
              if (!projectId || !activeWorkflowId || !selectedCell) return;
              handleRef.current?.flashSegment(popoverTarget.segmentId, 255, 60, 60);
              await useRefineStore.getState().removeSegment(
                projectId, activeWorkflowId, selectedCell.itemId, popoverTarget.segmentId,
              );
            }}
            onDismiss={() => useRefineStore.getState().clearPopover()}
          />
        )}
        {loading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="size-8 animate-spin opacity-40" />
            <p className="text-sm">Loading...</p>
          </div>
        )}
        {!isActive && !loading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 text-muted-foreground">
            <Microscope className="size-10 opacity-40" />
            <p className="max-w-xs text-center text-sm">{error || "Click a sample or view a node output to preview here."}</p>
          </div>
        )}
      </div>

      {/* Dimension sliders */}
      {isActive && hasT && (
        <div className="shrink-0 border-t">
          {hasT && (
            <DimensionSlider
              label="T"
              value={Math.min(position.t ?? 0, tMax)}
              max={tMax}
              onChange={(v) => handleDimChange("t", v)}
              playButton={
                <Button variant="ghost" size="icon" className="size-5" onClick={handleTogglePlayback}>
                  {playing ? <Pause className="size-3" /> : <Play className="size-3" />}
                </Button>
              }
            />
          )}
        </div>
      )}

      {/* Info bar */}
      {isActive && meta && <InfoBar meta={meta} />}
    </div>
  );
}
