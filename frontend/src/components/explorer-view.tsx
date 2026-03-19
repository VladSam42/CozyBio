import { useEffect, useRef, useCallback } from "react"
import {
  Box,
  Camera,
  Loader2,
  Microscope,
  Pause,
  Play,
  SunMedium,
} from "lucide-react"
import { useGraphStore, type NodeStatus } from "@/stores/graph"
import { useExplorerStore } from "@/stores/explorer"
import { useProjectStore } from "@/stores/project"
import { createViewer, type ViewerHandle, type PanelId } from "@/lib/viewer"
import type { NodeTypeSchema, NodeInstance, NodeOutputInfo } from "@/lib/api"
import { dtypeRange } from "@/lib/dtype"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

function isNodeViewable(
  nodeId: string,
  nodeInstances: Record<string, NodeInstance>,
  nodeSchemas: Record<string, NodeTypeSchema>,
): boolean {
  const instance = nodeInstances[nodeId]
  if (!instance) return false
  const schema = nodeSchemas[instance.type]
  return schema?.outputs.some((t) => t === "IMAGE" || t === "LABELS") ?? false
}

// ---------------------------------------------------------------------------
// Prefetch adjacent time-frame chunks so they're in browser cache when NG needs them
// ---------------------------------------------------------------------------

function prefetchTimeChunks(zarrUrl: string, info: NodeOutputInfo, targetT: number) {
  const tIdx = info.axes.indexOf("t")
  if (tIdx < 0 || !info.chunks?.length) return
  if (targetT < 0 || targetT >= info.shape[tIdx]) return

  const tChunk = Math.floor(targetT / info.chunks[tIdx])
  const dimCounts = info.shape.map((s, i) => Math.ceil(s / info.chunks[i]))

  const idx = new Array<number>(info.shape.length)
  idx[tIdx] = tChunk

  function walk(d: number) {
    if (d === info.shape.length) {
      fetch(`${zarrUrl}/0/${idx.join(".")}`, { priority: "low" } as RequestInit).catch(() => {})
      return
    }
    if (d === tIdx) { walk(d + 1); return }
    for (let c = 0; c < dimCounts[d]; c++) { idx[d] = c; walk(d + 1) }
  }
  walk(0)
}

// ---------------------------------------------------------------------------
// Panel toggle bar
// ---------------------------------------------------------------------------

const ALL_PANELS: { id: PanelId; label: string; needsZ: boolean }[] = [
  { id: "xy", label: "XY", needsZ: false },
  { id: "xz", label: "XZ", needsZ: true },
  { id: "yz", label: "YZ", needsZ: true },
  { id: "3d", label: "3D", needsZ: true },
]

function PanelToggleBar({
  activePanels,
  hasZ,
  onToggle,
}: {
  activePanels: Set<PanelId>
  hasZ: boolean
  onToggle: (id: PanelId) => void
}) {
  return (
    <div className="flex gap-0.5">
      {ALL_PANELS.filter((p) => !p.needsZ || hasZ).map((p) => (
        <Tooltip key={p.id}>
          <TooltipTrigger asChild>
            <button
              onClick={() => onToggle(p.id)}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                activePanels.has(p.id)
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {p.label}
            </button>
          </TooltipTrigger>
          <TooltipContent>
            {activePanels.has(p.id) ? `Hide ${p.label} panel` : `Show ${p.label} panel`}
          </TooltipContent>
        </Tooltip>
      ))}
    </div>
  )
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
  contrastMin: number
  contrastMax: number
  dtype: string
  onChange: (min: number, max: number) => void
}) {
  const [rangeMin, rangeMax] = dtypeRange(dtype)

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
  )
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
  label: string
  value: number
  max: number
  onChange: (v: number) => void
  playButton?: React.ReactNode
}) {
  return (
    <div className="flex items-center gap-2 px-3 py-1">
      <span className="w-4 shrink-0 text-[11px] font-medium text-muted-foreground">
        {label}
      </span>
      {playButton}
      <Slider
        className="flex-1"
        min={0}
        max={max}
        step={1}
        value={[value]}
        onValueChange={([v]) => onChange(v)}
      />
      <span className="w-14 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
        {value} / {max}
      </span>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Info bar
// ---------------------------------------------------------------------------

function InfoBar({ outputInfo }: { outputInfo: NodeOutputInfo }) {
  const dims = outputInfo.axes
    .map((a, i) => `${a}: ${outputInfo.shape[i]}`)
    .join(" \u00d7 ")

  const voxel = outputInfo.axes
    .filter((a) => outputInfo.pixel_sizes[a] != null && a !== "t")
    .map((a) => `${a}=${outputInfo.pixel_sizes[a]!.toFixed(2)}\u00b5m`)
    .join(" ")

  return (
    <div className="flex items-center gap-3 border-t bg-background/80 px-3 py-1.5 text-[11px] text-muted-foreground backdrop-blur">
      <span>{dims}</span>
      <span>&middot;</span>
      <span>{outputInfo.dtype}</span>
      {voxel && (
        <>
          <span>&middot;</span>
          <span>voxel {voxel}</span>
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function ExplorerView() {
  const projectId = useProjectStore((s) => s.currentProject?.id)
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId)
  const nodeStatuses = useGraphStore((s) => s.nodeStatuses)
  const nodeInstances = useGraphStore((s) => s.nodeInstances)
  const nodeSchemas = useGraphStore((s) => s.nodeSchemas)

  const activeTab = useExplorerStore((s) => s.activeTab)
  const viewingNodeId = useExplorerStore((s) => s.viewingNodeId)
  const outputInfo = useExplorerStore((s) => s.outputInfo)
  const loading = useExplorerStore((s) => s.loading)
  const error = useExplorerStore((s) => s.error)
  const loadNodeOutput = useExplorerStore((s) => s.loadNodeOutput)
  const activePanels = useExplorerStore((s) => s.activePanels)
  const contrastMin = useExplorerStore((s) => s.contrastMin)
  const contrastMax = useExplorerStore((s) => s.contrastMax)
  const position = useExplorerStore((s) => s.position)
  const playing = useExplorerStore((s) => s.playing)
  const volumeMode = useExplorerStore((s) => s.volumeMode)
  const togglePanel = useExplorerStore((s) => s.togglePanel)
  const setContrast = useExplorerStore((s) => s.setContrast)
  const setVolumeMode = useExplorerStore((s) => s.setVolumeMode)

  const outerRef = useRef<HTMLDivElement>(null)
  const handleRef = useRef<ViewerHandle | null>(null)
  const zarrUrlRef = useRef<string>("")

  // Auto-load output when the selected node changes and is viewable
  useEffect(() => {
    if (activeTab !== "explorer") return
    if (!selectedNodeId || !projectId) return
    if (!isNodeViewable(selectedNodeId, nodeInstances, nodeSchemas)) return
    const status = nodeStatuses[selectedNodeId]
    if (status !== "complete" && status !== "cached") return
    if (selectedNodeId === viewingNodeId) return
    loadNodeOutput(projectId, selectedNodeId)
  }, [activeTab, selectedNodeId, nodeStatuses, nodeInstances, nodeSchemas, projectId, viewingNodeId, loadNodeOutput])

  // Viewer lifecycle — create / tear down when data changes
  useEffect(() => {
    const container = outerRef.current
    if (!container || !viewingNodeId || !projectId) return
    const info = useExplorerStore.getState().outputInfo
    if (!info) return

    const zarrUrl = `${window.location.origin}/api/zarr/${projectId}/${viewingNodeId}/data.zarr`
    zarrUrlRef.current = zarrUrl

    const ngContainer = document.createElement("div")
    ngContainer.style.width = "100%"
    ngContainer.style.height = "100%"
    container.appendChild(ngContainer)

    const handle = createViewer(ngContainer)
    handleRef.current = handle

    const unsub = handle.onPositionChange((pos) => {
      useExplorerStore.getState().setPosition(pos)
    })

    const spatialAxes = info.axes.filter((a) => a === "x" || a === "y" || a === "z")
    handle.setSource(zarrUrl, spatialAxes)

    // Apply initial store state
    const st = useExplorerStore.getState()
    handle.setPanels(st.activePanels)

    return () => {
      clearTimeout(dimDebounceRef.current)
      unsub()
      handleRef.current = null
      handle.dispose()
      while (container.firstChild) container.removeChild(container.firstChild)
    }
  }, [viewingNodeId, projectId])

  // Sync panel changes → viewer
  useEffect(() => {
    handleRef.current?.setPanels(activePanels)
  }, [activePanels])

  // Sync contrast → viewer
  useEffect(() => {
    handleRef.current?.setContrast(contrastMin, contrastMax)
  }, [contrastMin, contrastMax])

  // Sync playback → viewer
  useEffect(() => {
    handleRef.current?.setPlayback(playing)
  }, [playing])

  // Sync volume mode → viewer
  useEffect(() => {
    handleRef.current?.setVolumeMode(volumeMode)
  }, [volumeMode])

  const dimDebounceRef = useRef<ReturnType<typeof setTimeout>>()
  const handleDimChange = useCallback(
    (dim: string, value: number) => {
      useExplorerStore.getState().setDimensionPosition(dim, value)
      clearTimeout(dimDebounceRef.current)
      dimDebounceRef.current = setTimeout(() => {
        handleRef.current?.setDimensionPosition(dim, value)
        if (dim === "t") {
          const info = useExplorerStore.getState().outputInfo
          if (info && zarrUrlRef.current) {
            prefetchTimeChunks(zarrUrlRef.current, info, value + 1)
            prefetchTimeChunks(zarrUrlRef.current, info, value - 1)
          }
        }
      }, 120)
    },
    [],
  )

  const handleScreenshot = useCallback(() => {
    handleRef.current?.showScreenshotDialog()
  }, [])

  const handleTogglePlayback = useCallback(() => {
    useExplorerStore.getState().togglePlayback()
  }, [])

  // Derived view info
  const isActive = !!(outputInfo && viewingNodeId)
  const hasZ = outputInfo?.axes.includes("z") ?? false
  const hasT = outputInfo?.axes.includes("t") ?? false
  const zIdx = outputInfo?.axes.indexOf("z") ?? -1
  const tIdx = outputInfo?.axes.indexOf("t") ?? -1
  const zMax = zIdx >= 0 ? (outputInfo!.shape[zIdx] - 1) : 0
  const tMax = tIdx >= 0 ? (outputInfo!.shape[tIdx] - 1) : 0

  // Empty / loading state
  let emptyMessage: string | null = null
  let showLoading = false

  if (loading) {
    showLoading = true
  } else if (error) {
    emptyMessage = error
  } else if (!selectedNodeId) {
    emptyMessage = "Select a completed node on the Canvas to view its output."
  } else if (!isNodeViewable(selectedNodeId, nodeInstances, nodeSchemas)) {
    emptyMessage = "This node does not produce viewable output."
  } else {
    const status: NodeStatus | undefined = nodeStatuses[selectedNodeId]
    if (!status || status === "idle") {
      emptyMessage = "Run the graph to generate output for this node."
    } else if (status === "running") {
      showLoading = true
    } else if (status === "error") {
      emptyMessage = "Node execution failed — check the Canvas for details."
    }
  }

  return (
    <div className="relative flex flex-1 flex-col">
      {/* Toolbar */}
      {isActive && outputInfo && (
        <div className="flex shrink-0 items-center justify-between border-b px-2 py-1">
          <PanelToggleBar
            activePanels={activePanels}
            hasZ={hasZ}
            onToggle={togglePanel}
          />
          <div className="flex items-center gap-0.5">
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
            <ContrastPopover
              contrastMin={contrastMin}
              contrastMax={contrastMax}
              dtype={outputInfo.dtype}
              onChange={setContrast}
            />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  onClick={handleScreenshot}
                >
                  <Camera className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Screenshot</TooltipContent>
            </Tooltip>
          </div>
        </div>
      )}

      {/* Neuroglancer canvas */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={outerRef}
          className={isActive ? "absolute inset-0 overflow-hidden" : "hidden"}
        />
        {showLoading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="size-8 animate-spin opacity-40" />
            <p className="text-sm">
              {loading ? "Loading output..." : "Processing..."}
            </p>
          </div>
        )}
        {emptyMessage && !showLoading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 text-muted-foreground">
            <Microscope className="size-10 opacity-40" />
            <p className="max-w-xs text-center text-sm">{emptyMessage}</p>
          </div>
        )}
      </div>

      {/* Dimension sliders */}
      {isActive && (hasZ || hasT) && (
        <div className="shrink-0 border-t">
          {hasZ && (
            <DimensionSlider
              label="Z"
              value={position.z ?? 0}
              max={zMax}
              onChange={(v) => handleDimChange("z", v)}
            />
          )}
          {hasT && (
            <DimensionSlider
              label="T"
              value={position.t ?? 0}
              max={tMax}
              onChange={(v) => handleDimChange("t", v)}
              playButton={
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-5"
                  onClick={handleTogglePlayback}
                >
                  {playing ? (
                    <Pause className="size-3" />
                  ) : (
                    <Play className="size-3" />
                  )}
                </Button>
              }
            />
          )}
        </div>
      )}

      {/* Info bar */}
      {isActive && outputInfo && <InfoBar outputInfo={outputInfo} />}
    </div>
  )
}
