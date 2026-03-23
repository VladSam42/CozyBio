import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Box,
  Check,
  AlertCircle,
  Clock,
  Loader2,
  Layers,
  Ruler,
  Grid3X3,
  ChevronUp,
  ChevronDown,
} from "lucide-react"
import { useWorkflowStore } from "@/stores/workflow"
import { useGraphStore } from "@/stores/graph"
import { useProjectStore } from "@/stores/project"
import { useViewerStore } from "@/stores/viewer"
import { fetchTableData, type TableData } from "@/lib/api"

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

function formatValue(v: number | string | null): string {
  if (v === null) return "—"
  if (typeof v === "string") return v
  return Number.isInteger(v) ? v.toLocaleString() : v.toFixed(2)
}

function MeasurementTable({ projectId, workflowId, itemId, nodeId }: {
  projectId: string; workflowId: string; itemId: string; nodeId: string
}) {
  const [data, setData] = useState<TableData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sort, setSort] = useState<{ col: number; dir: "asc" | "desc" } | null>(null)
  const selectedSegmentId = useViewerStore((s) => s.selectedSegmentId)
  const selectSegment = useViewerStore((s) => s.selectSegment)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchTableData(projectId, workflowId, itemId, nodeId)
      .then((d) => { if (!cancelled) setData(d) })
      .catch((e) => { if (!cancelled) setError(e.message) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [projectId, workflowId, itemId, nodeId])

  const toggleSort = useCallback((colIdx: number) => {
    setSort((prev) => {
      if (prev?.col !== colIdx) return { col: colIdx, dir: "asc" }
      if (prev.dir === "asc") return { col: colIdx, dir: "desc" }
      return null
    })
  }, [])

  const sortedRows = useMemo(() => {
    if (!data) return []
    if (!sort) return data.rows
    return [...data.rows].sort((a, b) => {
      const av = a[sort.col] ?? Infinity
      const bv = b[sort.col] ?? Infinity
      const cmp = typeof av === "string" || typeof bv === "string"
        ? String(av).localeCompare(String(bv))
        : (av as number) - (bv as number)
      return sort.dir === "asc" ? cmp : -cmp
    })
  }, [data, sort])

  const labelColIdx = data?.columns.indexOf("label") ?? -1

  if (loading) {
    return (
      <div className="flex items-center justify-center py-6">
        <Loader2 className="size-4 animate-spin text-muted-foreground" />
      </div>
    )
  }
  if (error) {
    return <div className="px-3 py-2 text-xs text-destructive">{error}</div>
  }
  if (!data || data.rows.length === 0) {
    return <div className="px-3 py-2 text-xs text-muted-foreground">No measurements</div>
  }

  return (
    <div className="h-full overflow-auto scrollbar-visible">
      <table className="w-full border-collapse text-[11px]">
        <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
          <tr>
            {data.columns.map((col, ci) => (
              <th
                key={col}
                className="h-6 border-b px-1.5 text-left font-medium text-muted-foreground whitespace-nowrap cursor-pointer select-none hover:bg-muted/50"
                onClick={() => toggleSort(ci)}
              >
                <span className="flex items-center gap-0.5">
                  {col}
                  {sort?.col === ci && (
                    sort.dir === "asc"
                      ? <ChevronUp className="size-2.5" />
                      : <ChevronDown className="size-2.5" />
                  )}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((row, ri) => {
            const labelId = labelColIdx >= 0 ? row[labelColIdx] : null
            const isSelected = labelId !== null && labelId === selectedSegmentId
            return (
              <tr
                key={ri}
                className={`cursor-pointer transition-colors ${
                  isSelected ? "bg-primary/10 ring-1 ring-inset ring-primary/30" : "hover:bg-accent/30"
                }`}
                onClick={() => {
                  if (typeof labelId === "number") {
                    selectSegment(isSelected ? null : labelId)
                  }
                }}
              >
                {row.map((val, ci) => (
                  <td key={ci} className="h-6 border-b px-1.5 tabular-nums whitespace-nowrap">
                    {formatValue(val)}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function CellInfoPanel() {
  const selectedCell = useWorkflowStore((s) => s.selectedCell)
  const state = useWorkflowStore((s) => s.state)
  const activeWorkflowId = useWorkflowStore((s) => s.activeWorkflowId)
  const nodeSchemas = useGraphStore((s) => s.nodeSchemas)
  const nodeInstances = useGraphStore((s) => s.nodeInstances)
  const projectId = useProjectStore((s) => s.currentProject?.id)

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
  const isTable = schema?.outputs?.includes("TABLE")
  const isDone = cell?.status === "complete" || cell?.status === "cached"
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

        {isTable && meta?.num_objects !== undefined && (
          <MetaRow
            icon={<Layers className="size-3.5" />}
            label="Objects Measured"
            value={
              <span className="text-sm font-semibold">
                {(meta.num_objects as number) === 0 ? "None" : (meta.num_objects as number).toLocaleString()}
              </span>
            }
          />
        )}
      </div>

      {isTable && isDone && projectId && activeWorkflowId && (
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
          <MeasurementTable
            projectId={projectId}
            workflowId={activeWorkflowId}
            itemId={itemId}
            nodeId={nodeId}
          />
        </div>
      )}
    </div>
  )
}
