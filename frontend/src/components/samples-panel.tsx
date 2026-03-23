import { useMemo } from "react"
import {
  Grid3X3,
  Loader2,
  Check,
  AlertCircle,
  Clock,
  Trash2,
} from "lucide-react"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { useWorkflowStore } from "@/stores/workflow"
import { useProjectStore } from "@/stores/project"
import { useGraphStore } from "@/stores/graph"
import { runWorkflow } from "@/lib/api"
import { cn } from "@/lib/utils"

const STATUS_ICON: Record<string, React.ReactNode> = {
  idle: <Clock className="size-3 text-muted-foreground/50" />,
  running: <Loader2 className="size-3 animate-spin text-blue-500" />,
  complete: <Check className="size-3 text-emerald-500" />,
  cached: <Check className="size-3 text-emerald-500/60" />,
  error: <AlertCircle className="size-3 text-destructive" />,
}

export function SamplesPanel() {
  const projectId = useProjectStore((s) => s.currentProject?.id)
  const wfId = useWorkflowStore((s) => s.activeWorkflowId)
  const state = useWorkflowStore((s) => s.state)
  const loading = useWorkflowStore((s) => s.loading)
  const selectedCell = useWorkflowStore((s) => s.selectedCell)
  const selectCell = useWorkflowStore((s) => s.selectCell)
  const removeSample = useWorkflowStore((s) => s.removeSample)
  const addSamples = useWorkflowStore((s) => s.addSamples)

  const grouped = useMemo(() => {
    if (!state) return []
    const groups: Map<string, typeof state.items> = new Map()
    for (const item of state.items) {
      const key = item.sample_id
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(item)
    }
    return Array.from(groups.entries())
  }, [state])

  const createWorkflow = useWorkflowStore((s) => s.createWorkflow)

  async function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    const sampleId = e.dataTransfer.getData("text/sample-id")
    if (!sampleId || !projectId) return
    if (!wfId) {
      const newWfId = await createWorkflow(projectId, [sampleId])
      if (newWfId) useGraphStore.getState().fetchNodes(projectId, newWfId)
    } else {
      await addSamples(projectId, [sampleId])
    }
  }

  if (!wfId) {
    return (
      <div
        className="flex h-full flex-col border-r bg-background"
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
      >
        <div className="flex h-8 shrink-0 items-center border-b px-3">
          <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
            Workflow Table
          </span>
        </div>
        <div className="flex flex-1 items-center justify-center p-4 text-center">
          <div className="flex flex-col items-center gap-2 text-muted-foreground">
            <Grid3X3 className="size-8 opacity-30" />
            <p className="max-w-[140px] text-[11px] leading-relaxed">
              Drag samples from the tree to create a workflow
            </p>
          </div>
        </div>
      </div>
    )
  }

  if (loading || !state) {
    return (
      <div className="flex h-full flex-col border-r bg-background">
        <div className="flex h-8 shrink-0 items-center border-b px-3">
          <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
            Workflow Table
          </span>
        </div>
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      </div>
    )
  }

  return (
    <div
      className="flex h-full flex-col border-r bg-background"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      {/* Header */}
      <div className="flex h-8 shrink-0 items-center justify-between border-b px-3">
        <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
          {state.name}
        </span>
        <span className="text-[10px] text-muted-foreground">
          {state.items.length} items · {state.columns.length} steps
        </span>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto">
        <table className="w-full border-collapse text-[11px]">
          <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
            <tr>
              <th className="h-7 border-b px-2 text-left font-medium text-muted-foreground whitespace-nowrap">
                Sample
              </th>
              {state.columns.map((col) => (
                <ContextMenu key={col.node_id}>
                  <ContextMenuTrigger asChild>
                    <th className="h-7 border-b border-l px-2 text-left font-medium text-muted-foreground whitespace-nowrap">
                      {col.name || col.type}
                    </th>
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <ContextMenuItem
                      onClick={() => {
                        if (projectId && wfId)
                          runWorkflow(projectId, wfId, { scope: "column", node_id: col.node_id })
                      }}
                    >
                      Re-run column
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              ))}
            </tr>
          </thead>
          <tbody>
            {grouped.map(([sampleId, items]) =>
              items.map((item, idx) => (
                <ContextMenu key={item.id}>
                  <ContextMenuTrigger asChild>
                    <tr className="group hover:bg-accent/30">
                      {/* Sample name column */}
                      <td className="h-18 border-b px-2 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          {items.length > 1 && idx > 0 ? (
                            <span className="text-muted-foreground ml-2">_{item.sub_index}</span>
                          ) : (
                            <span className="font-medium">{sampleId}</span>
                          )}
                          {idx === 0 && projectId && (
                            <button
                              className="ml-auto hidden group-hover:block"
                              onClick={() => removeSample(projectId, sampleId)}
                              title="Remove from workflow"
                            >
                              <Trash2 className="size-3 text-muted-foreground hover:text-destructive" />
                            </button>
                          )}
                        </div>
                      </td>

                      {/* Cell columns */}
                      {state.columns.map((col) => {
                        const cell = item.cells[col.node_id]
                        const isSelected = selectedCell?.itemId === item.id && selectedCell?.nodeId === col.node_id
                        return (
                          <td
                            key={col.node_id}
                            className={cn(
                              "h-18 border-b border-l px-2 cursor-pointer transition-colors",
                              isSelected && "ring-2 ring-primary ring-inset bg-primary/5",
                              !isSelected && "hover:bg-accent/50",
                            )}
                            onClick={() => selectCell(item.id, col.node_id)}
                          >
                            <div className="flex items-center gap-1.5">
                              {cell ? STATUS_ICON[cell.status] ?? STATUS_ICON.idle : STATUS_ICON.idle}
                              {cell?.has_thumb && projectId && (
                                <img
                                  src={`/api/zarr/${projectId}/workflows/${wfId}/items/${item.id}/${col.node_id}/thumb.png`}
                                  alt=""
                                  className="size-16 rounded-sm object-cover"
                                  loading="lazy"
                                />
                              )}
                              {cell?.has_overrides && (
                                <span className="size-1.5 rounded-full bg-amber-400" title="Has overrides" />
                              )}
                              {cell?.error && (
                                <span className="truncate text-[10px] text-destructive max-w-[80px]" title={cell.error}>
                                  {cell.error}
                                </span>
                              )}
                            </div>
                          </td>
                        )
                      })}
                    </tr>
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <ContextMenuItem
                      onClick={() => {
                        if (projectId && wfId) {
                          const first = state.items.find((i) => i.sample_id === sampleId)
                          if (first)
                            runWorkflow(projectId, wfId, { scope: "item", item_id: first.id })
                        }
                      }}
                    >
                      Re-run sample
                    </ContextMenuItem>
                    {selectedCell?.itemId === item.id && selectedCell?.nodeId && (
                      <ContextMenuItem
                        onClick={() => {
                          if (projectId && wfId)
                            runWorkflow(projectId, wfId, {
                              scope: "cell",
                              item_id: item.id,
                              node_id: selectedCell.nodeId,
                            })
                        }}
                      >
                        Re-run selected cell
                      </ContextMenuItem>
                    )}
                  </ContextMenuContent>
                </ContextMenu>
              )),
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
