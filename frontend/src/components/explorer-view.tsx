import { useEffect, useRef } from "react"
import { Loader2, Microscope } from "lucide-react"
import { useGraphStore, type NodeStatus } from "@/stores/graph"
import { useExplorerStore } from "@/stores/explorer"
import { useProjectStore } from "@/stores/project"
import type { NodeTypeSchema, NodeInstance } from "@/lib/api"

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

function InfoBar({
  outputInfo,
}: {
  outputInfo: { axes: string[]; shape: number[]; dtype: string; pixel_sizes: Record<string, number> }
}) {
  const dims = outputInfo.axes
    .map((a, i) => `${a}: ${outputInfo.shape[i]}`)
    .join(" \u00d7 ")

  const voxel = outputInfo.axes
    .filter((a) => outputInfo.pixel_sizes[a] != null && a !== "t")
    .map((a) => `${a}=${outputInfo.pixel_sizes[a]!.toFixed(2)}\u00b5m`)
    .join(" ")

  return (
    <div className="absolute inset-x-0 bottom-0 z-20 flex items-center gap-3 bg-background/80 px-3 py-1.5 text-[11px] text-muted-foreground backdrop-blur">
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

  // Neuroglancer sets container.style.position = "relative" which would
  // break absolute positioning. Using a nested div avoids the conflict.
  const outerRef = useRef<HTMLDivElement>(null)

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

  // Single effect for neuroglancer lifecycle — tears down old viewer, creates new one
  useEffect(() => {
    const container = outerRef.current
    if (!container || !viewingNodeId || !projectId) return
    const info = useExplorerStore.getState().outputInfo
    if (!info) return

    const zarrUrl = `${window.location.origin}/api/zarr/${projectId}/${viewingNodeId}/data.zarr`

    const ngContainer = document.createElement("div")
    ngContainer.style.width = "100%"
    ngContainer.style.height = "100%"
    container.appendChild(ngContainer)

    let cancelled = false
    import("neuroglancer/unstable/ui/minimal_viewer.js").then(({ makeMinimalViewer }) => {
      import("neuroglancer/unstable/ui/default_input_event_bindings.js").then(({ setDefaultInputEventBindings }) => {
        import("neuroglancer").then(() => {
          if (cancelled) return
          const viewer = makeMinimalViewer({ target: ngContainer })
          setDefaultInputEventBindings(viewer.inputEventBindings)
          viewer.state.restoreState({
            layers: [
              {
                type: "image",
                source: `zarr2://${zarrUrl}`,
                name: "volume",
              },
            ],
            layout: "4panel",
          })
        })
      })
    })

    return () => {
      cancelled = true
      while (container.firstChild) {
        container.removeChild(container.firstChild)
      }
    }
  }, [viewingNodeId, projectId])

  const isActive = !!(outputInfo && viewingNodeId)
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
    <div className="relative flex-1">
      {/* Outer wrapper with explicit sizing via absolute positioning.
          Neuroglancer gets a child div so its position:relative doesn't conflict. */}
      <div
        ref={outerRef}
        className={isActive ? "absolute inset-0 overflow-hidden" : "hidden"}
      />

      {isActive && outputInfo && <InfoBar outputInfo={outputInfo} />}

      {showLoading && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 text-muted-foreground">
          <Loader2 className="size-8 animate-spin opacity-40" />
          <p className="text-sm">{loading ? "Loading output..." : "Processing..."}</p>
        </div>
      )}
      {emptyMessage && !showLoading && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 text-muted-foreground">
          <Microscope className="size-10 opacity-40" />
          <p className="max-w-xs text-center text-sm">{emptyMessage}</p>
        </div>
      )}
    </div>
  )
}
