import {
  Box,
  Check,
  AlertCircle,
  Clock,
  Loader2,
  Layers,
  Ruler,
  Grid3X3,
} from "lucide-react"
import { useWorkflowStore } from "@/stores/workflow"
import { useGraphStore } from "@/stores/graph"

const STATUS_LABEL: Record<string, { label: string; icon: React.ReactNode }> = {
  idle: { label: "Idle", icon: <Clock className="size-3.5 text-muted-foreground" /> },
  running: { label: "Running", icon: <Loader2 className="size-3.5 animate-spin text-blue-500" /> },
  complete: { label: "Complete", icon: <Check className="size-3.5 text-emerald-500" /> },
  cached: { label: "Cached", icon: <Check className="size-3.5 text-emerald-500/60" /> },
  error: { label: "Error", icon: <AlertCircle className="size-3.5 text-destructive" /> },
}

function MetaRow({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 py-1.5">
      <span className="mt-0.5 text-muted-foreground">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{label}</div>
        <div className="text-xs">{value}</div>
      </div>
    </div>
  )
}

export function CellInfoPanel() {
  const selectedCell = useWorkflowStore((s) => s.selectedCell)
  const state = useWorkflowStore((s) => s.state)
  const nodeSchemas = useGraphStore((s) => s.nodeSchemas)
  const nodeInstances = useGraphStore((s) => s.nodeInstances)

  if (!selectedCell || !state) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-center text-xs text-muted-foreground">
        Select a cell in the workflow table to see details
      </div>
    )
  }

  const { itemId, nodeId } = selectedCell
  const item = state.items.find((i) => i.id === itemId)
  const cell = item?.cells[nodeId]
  const instance = nodeInstances[nodeId]
  const schema = instance ? nodeSchemas[instance.type] : null
  const col = state.columns.find((c) => c.node_id === nodeId)
  const meta = cell?.output_meta
  const isLabels = schema?.outputs?.includes("LABELS")
  const status = STATUS_LABEL[cell?.status ?? "idle"] ?? STATUS_LABEL.idle

  const numLabels = meta?.num_labels as number | undefined
  const shape = meta?.shape as number[] | undefined
  const axes = meta?.axes as string[] | undefined

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="border-b px-3 py-2">
        <div className="text-xs font-medium">{col?.name || instance?.name || nodeId}</div>
        <div className="text-[10px] text-muted-foreground">
          {instance?.type ?? "Unknown"} &middot; {itemId}
        </div>
      </div>

      <div className="space-y-0.5 px-3 py-2">
        <MetaRow icon={status.icon} label="Status" value={status.label} />

        {cell?.error && (
          <div className="rounded bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
            {cell.error}
          </div>
        )}

        {isLabels && numLabels !== undefined && (
          <MetaRow
            icon={<Layers className="size-3.5" />}
            label="Segments Found"
            value={
              <span className="text-sm font-semibold">
                {numLabels === 0 ? "None" : numLabels.toLocaleString()}
              </span>
            }
          />
        )}

        {shape && (
          <MetaRow
            icon={<Box className="size-3.5" />}
            label="Output Shape"
            value={
              axes
                ? axes.map((a, i) => `${a.toUpperCase()}=${shape[i]}`).join(" × ")
                : shape.join(" × ")
            }
          />
        )}

        {meta?.dtype && (
          <MetaRow
            icon={<Grid3X3 className="size-3.5" />}
            label="Data Type"
            value={String(meta.dtype)}
          />
        )}

        {isLabels && numLabels !== undefined && numLabels > 0 && shape && (
          <MetaRow
            icon={<Ruler className="size-3.5" />}
            label="Volume"
            value={`${shape.reduce((a, b) => a * b, 1).toLocaleString()} voxels`}
          />
        )}
      </div>
    </div>
  )
}
