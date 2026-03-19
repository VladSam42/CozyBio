import { useCallback, useEffect, useRef, useState } from "react"
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  type NodeProps,
  type Node,
  type OnNodesChange,
  type ReactFlowInstance,
  applyNodeChanges,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import {
  CheckCircle2,
  CircleDot,
  Eye,
  Loader2,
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
import { useExplorerStore } from "@/stores/explorer"

function StatusBadge({ status }: { status?: NodeStatus }) {
  switch (status) {
    case "complete":
      return <CheckCircle2 className="size-3.5 text-emerald-500" />
    case "error":
      return <XCircle className="size-3.5 text-red-500" />
    case "running":
      return <Loader2 className="size-3.5 animate-spin text-blue-500" />
    default:
      return <CircleDot className="size-3.5 text-muted-foreground/50" />
  }
}

function CozyNodeComponent({ data, id }: NodeProps<Node>) {
  const status = useGraphStore((s) => s.nodeStatuses[id])
  const isSelected = useGraphStore((s) => s.selectedNodeId === id)
  const schema = useGraphStore((s) => s.nodeSchemas[data.nodeType as string])
  const projectId = useProjectStore((s) => s.currentProject?.id)
  const removeNode = useGraphStore((s) => s.removeNode)
  const loadNodeOutput = useExplorerStore((s) => s.loadNodeOutput)
  const setActiveTab = useExplorerStore((s) => s.setActiveTab)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const isViewable =
    status === "complete" &&
    schema?.outputs.some((t: string) => t === "IMAGE" || t === "LABELS")

  const handleView = () => {
    if (projectId) {
      loadNodeOutput(projectId, id)
      setActiveTab("explorer")
    }
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={`min-w-[180px] rounded-lg border bg-card px-3 py-2.5 shadow-sm transition-shadow ${
            isSelected ? "ring-2 ring-primary" : ""
          }`}
        >
          <Handle type="target" position={Position.Left} className="size-2.5! border-2! bg-muted-foreground/30!" />
          <div className="flex items-center gap-2">
            <Upload className="size-3.5 text-muted-foreground" />
            <span className="text-xs font-medium">{data.label as string}</span>
            <span className="ml-auto flex items-center gap-1">
              {isViewable && (
                <button
                  onClick={(e) => { e.stopPropagation(); handleView() }}
                  className="rounded p-0.5 text-muted-foreground transition-colors hover:text-primary"
                >
                  <Eye className="size-3" />
                </button>
              )}
              <StatusBadge status={status} />
            </span>
          </div>
          <div className="mt-1 text-[10px] text-muted-foreground">{data.nodeId as string}</div>
          <Handle type="source" position={Position.Right} className="size-2.5! border-2! bg-muted-foreground/30!" />
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {isViewable && (
          <>
            <ContextMenuItem onClick={handleView}>
              <Eye className="size-3.5" />
              View output
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        <ContextMenuItem variant="destructive" onClick={() => setConfirmingDelete(true)}>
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
              onClick={() => { if (projectId) removeNode(projectId, id) }}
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
  const [open, setOpen] = useState(false)

  const grouped = Object.values(schemas).reduce<
    Record<string, typeof schemas[string][]>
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
                  if (projectId) addNode(projectId, t.type)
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
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId)
  const setSelectedNode = useGraphStore((s) => s.setSelectedNode)
  const fetchNodeTypes = useGraphStore((s) => s.fetchNodeTypes)
  const fetchGraphNodes = useGraphStore((s) => s.fetchNodes)
  const projectId = useProjectStore((s) => s.currentProject?.id)
  const rfInstance = useRef<ReactFlowInstance | null>(null)

  useEffect(() => {
    fetchNodeTypes()
  }, [fetchNodeTypes])

  useEffect(() => {
    if (projectId) fetchGraphNodes(projectId)
  }, [projectId, fetchGraphNodes])

  useEffect(() => {
    if (selectedNodeId && rfInstance.current) {
      const rf = rfInstance.current;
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

  const onNodeClick = useCallback(
    (_: React.MouseEvent, node: Node) => setSelectedNode(node.id),
    [setSelectedNode],
  )

  const onPaneClick = useCallback(
    () => setSelectedNode(null),
    [setSelectedNode],
  )

  return (
    <div className="relative min-h-0 flex-1">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={onNodeClick}
        onPaneClick={onPaneClick}
        onInit={(instance) => { rfInstance.current = instance }}
        fitView
        proOptions={{ hideAttribution: true }}
        className="bg-primary/5"
      >
        <Background />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable className="bottom-10!" />
      </ReactFlow>
      <div className="absolute left-3 top-3 z-10">
        <AddNodeMenu />
      </div>
    </div>
  )
}
