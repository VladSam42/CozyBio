import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  type NodeProps,
  type Node,
  type Edge,
  type Connection,
  type OnNodesChange,
  type OnEdgesChange,
  type ReactFlowInstance,
  applyNodeChanges,
  applyEdgeChanges,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import {
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Eye,
  Loader2,
  Play,
  Plus,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useGraphStore, type NodeStatus } from "@/stores/graph"
import { useProjectStore } from "@/stores/project"
import { useViewerStore } from "@/stores/viewer"
import { useWorkflowStore } from "@/stores/workflow"
import { useDiagnosticsStore } from "@/stores/diagnostics"
import { fetchNodeOutput } from "@/lib/api"
import { buildNodeViewSpec } from "@/lib/view-spec"

const CONNECTABLE_TYPES = new Set(["IMAGE", "LABELS", "TABLE"])

function StatusBadge({ status }: { status?: NodeStatus }) {
  switch (status) {
    case "complete":
      return <CheckCircle2 className="size-3.5 text-emerald-500" />
    case "cached":
      return <CheckCircle2 className="size-3.5 text-emerald-500/50" />
    case "error":
      return <XCircle className="size-3.5 text-red-500" />
    case "running":
      return <Loader2 className="size-3.5 animate-spin text-blue-500" />
    default:
      return <CircleDot className="size-3.5 text-muted-foreground/50" />
  }
}

function CozyNodeComponent({ data, id }: NodeProps<Node>) {
  const graphStatus = useGraphStore((s) => s.nodeStatuses[id])
  const progress = useGraphStore((s) => s.nodeProgress[id])
  const isSelected = useGraphStore((s) => s.selectedNodeId === id)
  const schema = useGraphStore((s) => s.nodeSchemas[data.nodeType as string])
  const projectId = useProjectStore((s) => s.currentProject?.id)
  const removeNode = useGraphStore((s) => s.removeNode)
  const rerunNode = useGraphStore((s) => s.rerunNode)
  const running = useGraphStore((s) => s.running)
  const setSelectedNode = useGraphStore((s) => s.setSelectedNode)
  const activeWorkflowId = useWorkflowStore((s) => s.activeWorkflowId)
  const wfAggStatus = useWorkflowStore((s) =>
    s.activeWorkflowId ? s.getNodeAggregateStatus(id) : null,
  )
  const status: NodeStatus | undefined =
    wfAggStatus === "running" ? "running"
    : wfAggStatus === "partial" ? "cached"
    : wfAggStatus === "complete" ? "complete"
    : wfAggStatus === "error" ? "error"
    : wfAggStatus === "idle" && activeWorkflowId ? undefined
    : graphStatus
  const allDiags = useDiagnosticsStore((s) => s.items)
  const diags = useMemo(
    () => allDiags.filter((d) => d.nodeId === id),
    [allDiags, id],
  )
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const hasError = diags.some((d) => d.severity === "error")
  const hasWarning = diags.some((d) => d.severity === "warning")
  const isUnknown = diags.some((d) => d.code === "unknown_node_type")

  const isViewable =
    (status === "complete" || status === "cached") &&
    schema?.outputs.some((t: string) => t === "IMAGE" || t === "LABELS")

  const connectableInputs = useMemo(() => {
    if (!schema) return []
    const all = { ...schema.inputs.required, ...schema.inputs.optional }
    return Object.entries(all)
      .filter(([, [type]]) => CONNECTABLE_TYPES.has(type as string))
      .map(([key, [type, opts]]) => ({
        key,
        type: type as string,
        label: (opts as Record<string, unknown> | undefined)?.label as string ?? key,
      }))
  }, [schema])
  const hasOutputs = schema && schema.outputs.length > 0

  const handleView = async () => {
    if (!projectId) return
    setSelectedNode(id)
    try {
      const info = await fetchNodeOutput(projectId, id)
      const meta = useGraphStore.getState().nodeInstances[id]?.output_meta
      useViewerStore.getState().setViewSpec(
        buildNodeViewSpec(projectId, id, info, meta),
      )
    } catch { /* node may not have output yet */ }
  }

  const borderClass = isUnknown
    ? "border-dashed border-red-500/50"
    : hasError
      ? "border-red-500/50"
      : hasWarning
        ? "border-amber-500/50"
        : ""

  const name = data.name as string | null
  const label = data.label as string

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={`relative min-w-[180px] rounded-lg border bg-card py-2.5 pr-3 shadow-sm transition-shadow ${
            connectableInputs.length >= 2 ? "min-h-[64px] pl-12" : "pl-3"
          } ${borderClass} ${
            isSelected ? "ring-2 ring-primary" : ""
          } ${isUnknown ? "opacity-60" : ""}`}
        >
          {connectableInputs.length === 1 && (
            <Handle
              type="target"
              id={connectableInputs[0].key}
              position={Position.Left}
              className="size-2.5! border-2! bg-muted-foreground/30!"
            />
          )}
          {connectableInputs.length >= 2 &&
            connectableInputs.map((inp, i) => {
              const pct = ((i + 1) / (connectableInputs.length + 1)) * 100
              return (
                <div key={inp.key}>
                  <Handle
                    type="target"
                    id={inp.key}
                    position={Position.Left}
                    style={{ top: `${pct}%` }}
                    className="size-2.5! border-2! bg-muted-foreground/30!"
                  />
                  <span
                    className="pointer-events-none absolute text-[9px] text-muted-foreground"
                    style={{ top: `${pct}%`, left: 14, transform: "translateY(-50%)" }}
                  >
                    {inp.label}
                  </span>
                </div>
              )
            })}
          <div className="flex items-center gap-2">
            {isUnknown ? (
              <AlertTriangle className="size-3.5 text-red-500" />
            ) : (
              <Upload className="size-3.5 text-muted-foreground" />
            )}
            <div className="flex flex-col">
              <span className="text-xs font-medium">{name || label}</span>
              {name && (
                <span className="text-[10px] text-muted-foreground">
                  {label}
                </span>
              )}
            </div>
            <span className="ml-auto flex items-center gap-1">
              {hasWarning && !hasError && (
                <AlertTriangle className="size-3 text-amber-500" />
              )}
              {isViewable && (
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    handleView()
                  }}
                  className="rounded p-0.5 text-muted-foreground transition-colors hover:text-primary"
                >
                  <Eye className="size-3" />
                </button>
              )}
              <StatusBadge status={status} />
            </span>
          </div>
          {status === "running" && progress && (
            <div className="mt-1 text-[10px] text-blue-500">
              {progress.message ||
                `${progress.step}/${progress.total}`}
            </div>
          )}
          {hasOutputs && (
            <Handle
              type="source"
              position={Position.Right}
              className="size-2.5! border-2! bg-muted-foreground/30!"
            />
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {isViewable && (
          <ContextMenuItem onClick={handleView}>
            <Eye className="size-3.5" />
            View output
          </ContextMenuItem>
        )}
        {!isUnknown && (
          <ContextMenuItem
            disabled={running}
            onClick={() => { if (projectId) rerunNode(projectId, id, activeWorkflowId ?? undefined) }}
          >
            <Play className="size-3.5" />
            Rerun this node
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem
          variant="destructive"
          onClick={() => setConfirmingDelete(true)}
        >
          <Trash2 className="size-3.5" />
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
      <AlertDialog open={confirmingDelete} onOpenChange={setConfirmingDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete node?</AlertDialogTitle>
            <AlertDialogDescription>
              This will remove the node and its configuration.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (projectId) removeNode(projectId, id, activeWorkflowId ?? undefined)
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ContextMenu>
  )
}

const nodeTypes = { cozyNode: CozyNodeComponent }

function AddNodeMenu() {
  const schemas = useGraphStore((s) => s.nodeSchemas)
  const addNode = useGraphStore((s) => s.addNode)
  const projectId = useProjectStore((s) => s.currentProject?.id)
  const activeWorkflowId = useWorkflowStore((s) => s.activeWorkflowId)
  const [open, setOpen] = useState(false)

  const grouped = Object.values(schemas).reduce<
    Record<string, (typeof schemas)[string][]>
  >((acc, s) => {
    const cat = s.category || "other"
    ;(acc[cat] ??= []).push(s)
    return acc
  }, {})

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1.5">
          <Plus className="size-3.5" />
          Add Node
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-1">
        {Object.entries(grouped).map(([cat, types]) => (
          <div key={cat}>
            <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              {cat}
            </div>
            {types.map((t) => (
              <button
                key={t.type}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                onClick={() => {
                  if (projectId) addNode(projectId, t.type, activeWorkflowId ?? undefined)
                  setOpen(false)
                }}
              >
                <Upload className="size-3.5 text-muted-foreground" />
                {t.type}
              </button>
            ))}
          </div>
        ))}
        {Object.keys(schemas).length === 0 && (
          <div className="px-2 py-3 text-center text-xs text-muted-foreground">
            No node types available
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

export function GraphView() {
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)
  const setNodes = useGraphStore((s) => s.setNodes)
  const setEdges = useGraphStore((s) => s.setEdges)
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId)
  const setSelectedNode = useGraphStore((s) => s.setSelectedNode)
  const fetchNodeTypes = useGraphStore((s) => s.fetchNodeTypes)
  const fetchGraphNodes = useGraphStore((s) => s.fetchNodes)
  const updateNodePosition = useGraphStore((s) => s.updateNodePosition)
  const updateNodeInputs = useGraphStore((s) => s.updateNodeInputs)
  const nodeInstances = useGraphStore((s) => s.nodeInstances)
  const projectId = useProjectStore((s) => s.currentProject?.id)
  const activeWorkflowId = useWorkflowStore((s) => s.activeWorkflowId)
  const rfInstance = useRef<ReactFlowInstance | null>(null)

  useEffect(() => {
    fetchNodeTypes()
  }, [fetchNodeTypes])

  useEffect(() => {
    if (projectId) fetchGraphNodes(projectId, activeWorkflowId ?? undefined)
  }, [projectId, activeWorkflowId, fetchGraphNodes])

  useEffect(() => {
    if (selectedNodeId && rfInstance.current) {
      const rf = rfInstance.current
      requestAnimationFrame(() => {
        rf.fitView({
          nodes: [{ id: selectedNodeId }],
          duration: 200,
          padding: 0.3,
        })
      })
    }
  }, [selectedNodeId])

  const onNodesChange: OnNodesChange = useCallback(
    (changes) => setNodes(applyNodeChanges(changes, nodes)),
    [nodes, setNodes],
  )

  const onEdgesChange: OnEdgesChange = useCallback(
    (changes) => setEdges(applyEdgeChanges(changes, edges)),
    [edges, setEdges],
  )

  const onNodeClick = useCallback(
    (_: React.MouseEvent, node: Node) => setSelectedNode(node.id),
    [setSelectedNode],
  )

  const onPaneClick = useCallback(
    () => setSelectedNode(null),
    [setSelectedNode],
  )

  const onNodeDragStop = useCallback(
    (_: React.MouseEvent, node: Node) => {
      if (projectId) {
        updateNodePosition(projectId, node.id, node.position, activeWorkflowId ?? undefined)
      }
    },
    [projectId, activeWorkflowId, updateNodePosition],
  )

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!projectId || !connection.source || !connection.target) return
      const gState = useGraphStore.getState()
      const targetInst = gState.nodeInstances[connection.target]
      const sourceInst = gState.nodeInstances[connection.source]
      if (!targetInst || !sourceInst) return

      const targetSchema = gState.nodeSchemas[targetInst.type]
      const sourceSchema = gState.nodeSchemas[sourceInst.type]
      if (!targetSchema || !sourceSchema) return

      const sourceType = sourceSchema.outputs[0]
      if (!sourceType) return

      const allInputs = { ...targetSchema.inputs.required, ...targetSchema.inputs.optional }

      let connectableKey: string | undefined
      if (connection.targetHandle) {
        const entry = allInputs[connection.targetHandle]
        if (!entry || entry[0] !== sourceType) return
        connectableKey = connection.targetHandle
      } else {
        const existingInputKeys = new Set(Object.keys(targetInst.inputs ?? {}))
        connectableKey = Object.entries(allInputs).find(
          ([key, [typeName]]) =>
            CONNECTABLE_TYPES.has(typeName as string) &&
            typeName === sourceType &&
            !existingInputKeys.has(key),
        )?.[0]
        if (!connectableKey) return
      }

      const newInputs = {
        ...targetInst.inputs,
        [connectableKey]: { node: connection.source, output: 0 },
      }

      updateNodeInputs(projectId, connection.target, newInputs, activeWorkflowId ?? undefined)

      const newEdge: Edge = {
        id: `${connection.source}->${connection.target}:${connectableKey}`,
        source: connection.source,
        target: connection.target,
        targetHandle: connectableKey,
        type: "smoothstep",
      }
      setEdges([...edges, newEdge])
    },
    [projectId, activeWorkflowId, edges, setEdges, updateNodeInputs],
  )

  const onEdgesDelete = useCallback(
    (deletedEdges: Edge[]) => {
      if (!projectId) return
      for (const edge of deletedEdges) {
        const parts = edge.id.split("->")
        if (parts.length !== 2) continue
        const colonIdx = parts[1].indexOf(":")
        if (colonIdx < 0) continue
        const targetId = parts[1].substring(0, colonIdx)
        const inputKey = parts[1].substring(colonIdx + 1)
        if (!targetId || !inputKey) continue

        const inst = nodeInstances[targetId]
        if (!inst) continue

        const newInputs = { ...inst.inputs }
        delete newInputs[inputKey]
        updateNodeInputs(projectId, targetId, newInputs, activeWorkflowId ?? undefined)
      }
    },
    [projectId, activeWorkflowId, nodeInstances, updateNodeInputs],
  )

  const onReconnect = useCallback(
    (oldEdge: Edge, newConnection: Connection) => {
      if (!projectId || !newConnection.source || !newConnection.target) return
      const gState = useGraphStore.getState()

      const oldInputKey = oldEdge.targetHandle
      if (!oldInputKey) return

      const sourceInst = gState.nodeInstances[newConnection.source]
      const targetInst = gState.nodeInstances[newConnection.target]
      if (!sourceInst || !targetInst) return

      const sourceSchema = gState.nodeSchemas[sourceInst.type]
      const targetSchema = gState.nodeSchemas[targetInst.type]
      if (!sourceSchema || !targetSchema) return

      const sourceType = sourceSchema.outputs[0]
      if (!sourceType) return

      const allInputDefs = { ...targetSchema.inputs.required, ...targetSchema.inputs.optional }
      let newKey: string | undefined
      if (newConnection.targetHandle) {
        const entry = allInputDefs[newConnection.targetHandle]
        if (!entry || entry[0] !== sourceType) return
        newKey = newConnection.targetHandle
      } else {
        const occupied = new Set(Object.keys(targetInst.inputs ?? {}))
        if (oldEdge.target === newConnection.target) occupied.delete(oldInputKey)
        newKey = Object.entries(allInputDefs).find(
          ([key, [typeName]]) =>
            CONNECTABLE_TYPES.has(typeName as string) &&
            typeName === sourceType &&
            !occupied.has(key),
        )?.[0]
      }
      if (!newKey) return

      // Clean up old target if it changed
      if (oldEdge.target !== newConnection.target) {
        const oldInst = gState.nodeInstances[oldEdge.target]
        if (oldInst) {
          const cleaned = { ...oldInst.inputs }
          delete cleaned[oldInputKey]
          updateNodeInputs(projectId, oldEdge.target, cleaned, activeWorkflowId ?? undefined)
        }
      }

      const newInputs = { ...targetInst.inputs }
      if (oldEdge.target === newConnection.target) delete newInputs[oldInputKey]
      newInputs[newKey] = { node: newConnection.source, output: 0 }
      updateNodeInputs(projectId, newConnection.target, newInputs, activeWorkflowId ?? undefined)

      const newEdge: Edge = {
        id: `${newConnection.source}->${newConnection.target}:${newKey}`,
        source: newConnection.source,
        target: newConnection.target,
        targetHandle: newKey,
        type: "smoothstep",
      }
      setEdges(edges.map((e) => e.id === oldEdge.id ? newEdge : e))
    },
    [projectId, activeWorkflowId, edges, setEdges, updateNodeInputs],
  )

  return (
    <div className="relative h-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={onNodeClick}
        onPaneClick={onPaneClick}
        onNodeDragStop={onNodeDragStop}
        onConnect={onConnect}
        onEdgesDelete={onEdgesDelete}
        onReconnect={onReconnect}
        edgesReconnectable
        autoPanOnNodeDrag={false}
        autoPanOnConnect={false}
        onInit={(instance) => {
          rfInstance.current = instance
        }}
        fitView
        proOptions={{ hideAttribution: true }}
        className="bg-primary/5"
      >
        <Background />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable className="bottom-10!" style={{ width: 120, height: 90 }} />
      </ReactFlow>
      <div className="absolute left-3 top-3 z-10">
        <AddNodeMenu />
      </div>
    </div>
  )
}
