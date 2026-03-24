import { useCallback, useEffect, useMemo, useState } from "react"
import { AlertTriangle, ChevronDown, Info, Trash2, X } from "lucide-react"
import { toast } from "sonner"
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useGraphStore, type NodeStatus } from "@/stores/graph"
import { useProjectStore } from "@/stores/project"
import { useWorkflowStore } from "@/stores/workflow"
import { useDiagnosticsStore } from "@/stores/diagnostics"
import { setOverride as apiSetOverride, clearOverride as apiClearOverride, fetchOverrides } from "@/lib/api"

function StatusLabel({ status }: { status?: NodeStatus }) {
  if (!status || status === "idle") return null
  const map: Record<string, { color: string; label: string }> = {
    running: { color: "text-blue-500", label: "Running" },
    complete: { color: "text-emerald-500", label: "Complete" },
    cached: { color: "text-emerald-500/70", label: "Up to date" },
    error: { color: "text-red-500", label: "Error" },
  }
  const info = map[status]
  if (!info) return null
  return <span className={`text-xs font-medium ${info.color}`}>{info.label}</span>
}

function FieldLabel({ label, description }: { label: string; description?: string }) {
  return (
    <div className="flex items-center gap-1">
      <Label className="text-xs">{label}</Label>
      {description && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Info className="size-3 cursor-help text-muted-foreground/60" />
          </TooltipTrigger>
          <TooltipContent side="right">{description}</TooltipContent>
        </Tooltip>
      )}
    </div>
  )
}

function isVisible(
  visibleWhen: Record<string, unknown> | undefined,
  params: Record<string, unknown>,
): boolean {
  if (!visibleWhen || Object.keys(visibleWhen).length === 0) return true
  for (const [key, expected] of Object.entries(visibleWhen)) {
    const actual = params[key]
    if (Array.isArray(expected)) {
      if (!expected.includes(actual)) return false
    } else if (actual !== expected) {
      return false
    }
  }
  return true
}

function FieldRenderer({
  fieldKey,
  typeName,
  opts,
  value,
  localParams,
  handleChange,
}: {
  fieldKey: string
  typeName: string
  opts: Record<string, unknown>
  value: unknown
  localParams: Record<string, unknown>
  handleChange: (key: string, value: unknown) => void
}) {
  const label = (opts?.label as string) ?? fieldKey
  const description = opts?.description as string | undefined
  const placeholder = opts?.placeholder as string | undefined
  const visibleWhen = opts?.visible_when as Record<string, unknown> | undefined
  const poolSamples = useProjectStore((s) => s.poolSamples)

  if (!isVisible(visibleWhen, localParams)) return null

  const widget = opts?.widget as string | undefined

  if (widget === "pool_sample") {
    return (
      <div className="grid gap-1.5">
        <FieldLabel label={label} description={description} />
        <Select
          value={(value as string) ?? ""}
          onValueChange={(v) => handleChange(fieldKey, v)}
        >
          <SelectTrigger className="h-8 text-xs">
            <SelectValue placeholder="Select a sample..." />
          </SelectTrigger>
          <SelectContent>
            {poolSamples.map((s) => (
              <SelectItem key={s.sample_id} value={s.sample_id}>
                {s.original_filename}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    )
  }

  if (typeName === "BOOL") {
    return (
      <div className="flex items-center justify-between gap-3">
        <FieldLabel label={label} description={description} />
        <Switch
          checked={!!value}
          onCheckedChange={(v) => handleChange(fieldKey, v)}
        />
      </div>
    )
  }

  if (typeName === "ENUM") {
    const options = (opts?.options as string[]) ?? []
    const optionLabels = (opts?.option_labels as Record<string, string>) ?? {}
    return (
      <div className="grid gap-1.5">
        <FieldLabel label={label} description={description} />
        <Select
          value={(value as string) ?? (opts?.default as string) ?? ""}
          onValueChange={(v) => handleChange(fieldKey, v)}
        >
          <SelectTrigger className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o} value={o}>
                {optionLabels[o] ?? o}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    )
  }

  if (typeName === "INT") {
    return (
      <div className="grid gap-1.5">
        <FieldLabel label={label} description={description} />
        <Input
          type="number"
          className="h-8 text-xs"
          value={value != null ? String(value) : ""}
          placeholder={
            placeholder ??
            (opts?.default != null ? String(opts.default) : "")
          }
          onChange={(e) =>
            handleChange(
              fieldKey,
              e.target.value === "" ? null : Number(e.target.value),
            )
          }
        />
      </div>
    )
  }

  if (typeName === "FLOAT") {
    return (
      <div className="grid gap-1.5">
        <FieldLabel label={label} description={description} />
        <Input
          type="number"
          step="0.1"
          className="h-8 text-xs"
          value={value != null ? String(value) : ""}
          placeholder={
            placeholder ??
            (opts?.default != null ? String(opts.default) : "")
          }
          onChange={(e) =>
            handleChange(
              fieldKey,
              e.target.value === "" ? null : Number(e.target.value),
            )
          }
        />
      </div>
    )
  }

  return (
    <div className="grid gap-1.5">
      <FieldLabel label={label} description={description} />
      <Input
        className="h-8 text-xs"
        value={(value as string) ?? ""}
        placeholder={
          placeholder ?? (opts?.default != null ? String(opts.default) : "")
        }
        onChange={(e) => handleChange(fieldKey, e.target.value || null)}
      />
    </div>
  )
}

export function NodeConfigPanel() {
  const selectedId = useGraphStore((s) => s.selectedNodeId)
  const instance = useGraphStore((s) =>
    s.selectedNodeId ? s.nodeInstances[s.selectedNodeId] : null,
  )
  const schema = useGraphStore((s) =>
    instance ? s.nodeSchemas[instance.type] : null,
  )
  const status = useGraphStore((s) =>
    selectedId ? s.nodeStatuses[selectedId] : undefined,
  )
  const updateNodeParams = useGraphStore((s) => s.updateNodeParams)
  const updateNodeName = useGraphStore((s) => s.updateNodeName)
  const removeNode = useGraphStore((s) => s.removeNode)
  const setSelectedNode = useGraphStore((s) => s.setSelectedNode)
  const projectId = useProjectStore((s) => s.currentProject?.id)
  const allDiags = useDiagnosticsStore((s) => s.items)
  const nodeDiags = useMemo(
    () => allDiags.filter((d) => d.nodeId === selectedId),
    [allDiags, selectedId],
  )

  const selectedCell = useWorkflowStore((s) => s.selectedCell)
  const activeWorkflowId = useWorkflowStore((s) => s.activeWorkflowId)
  const isWorkflowContext = !!activeWorkflowId

  const [localParams, setLocalParams] = useState<Record<string, unknown>>({})
  const [localName, setLocalName] = useState("")
  const [dirty, setDirty] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [overrideState, setOverrideState] = useState<{
    params: Record<string, unknown>
    enabled: Set<string>
    dirty: boolean
  }>({ params: {}, enabled: new Set(), dirty: false })
  const overrideParams = overrideState.params
  const overrideEnabled = overrideState.enabled
  const overrideDirty = overrideState.dirty

  const [prevSelectedId, setPrevSelectedId] = useState<string | null>(null)
  if (selectedId !== prevSelectedId) {
    setPrevSelectedId(selectedId)
    if (instance) {
      setLocalParams({ ...instance.params })
      setLocalName(instance.name ?? "")
      setDirty(false)
      setShowAdvanced(false)
    }
  }

  const overrideCellKey = selectedCell
    ? `${activeWorkflowId}:${selectedCell.itemId}:${selectedCell.nodeId}`
    : null
  const [prevOverrideCellKey, setPrevOverrideCellKey] = useState<string | null>(null)

  if (overrideCellKey !== prevOverrideCellKey) {
    setPrevOverrideCellKey(overrideCellKey)
    if (!selectedCell || !activeWorkflowId) {
      setOverrideState({ params: {}, enabled: new Set(), dirty: false })
    }
  }

  useEffect(() => {
    if (!selectedCell || !projectId || !activeWorkflowId) return
    const { itemId, nodeId: cellNodeId } = selectedCell
    let cancelled = false
    fetchOverrides(projectId, activeWorkflowId, itemId).then((data) => {
      if (cancelled) return
      const nodeOvr = data[cellNodeId]
      setOverrideState(
        nodeOvr && Object.keys(nodeOvr).length > 0
          ? { params: nodeOvr, enabled: new Set(Object.keys(nodeOvr)), dirty: false }
          : { params: {}, enabled: new Set(), dirty: false },
      )
    }).catch(() => {})
    return () => { cancelled = true }
  }, [overrideCellKey, selectedCell, projectId, activeWorkflowId])

  const handleChange = useCallback(
    (key: string, value: unknown) => {
      setLocalParams((prev) => ({ ...prev, [key]: value }))
      setDirty(true)
    },
    [],
  )

  const handleSave = useCallback(async () => {
    if (!projectId || !selectedId) return
    try {
      const wfId = activeWorkflowId ?? undefined
      if (JSON.stringify(localParams) !== JSON.stringify(instance?.params ?? {})) {
        await updateNodeParams(projectId, selectedId, localParams, wfId)
      }
      if (localName !== (instance?.name ?? "")) {
        await updateNodeName(projectId, selectedId, localName, wfId)
      }
      setDirty(false)
      toast.success("Node saved")
    } catch (e) {
      toast.error("Failed to save", {
        description: e instanceof Error ? e.message : "Unknown error",
      })
    }
  }, [projectId, selectedId, localParams, localName, instance, updateNodeParams, updateNodeName, activeWorkflowId])

  const handleSaveOverrides = useCallback(async () => {
    if (!projectId || !activeWorkflowId || !selectedCell) return
    const { itemId, nodeId } = selectedCell
    try {
      if (overrideEnabled.size === 0) {
        await apiClearOverride(projectId, activeWorkflowId, itemId, nodeId)
      } else {
        const params: Record<string, unknown> = {}
        for (const key of overrideEnabled) {
          params[key] = overrideParams[key]
        }
        await apiSetOverride(projectId, activeWorkflowId, itemId, nodeId, params)
      }
      setOverrideState((s) => ({ ...s, dirty: false }))
      toast.success("Override saved")
      useWorkflowStore.getState().refreshState(projectId)
    } catch {
      toast.error("Failed to save override")
    }
  }, [projectId, activeWorkflowId, selectedCell, overrideEnabled, overrideParams])

  const handleDelete = useCallback(async () => {
    if (!projectId || !selectedId) return
    await removeNode(projectId, selectedId, activeWorkflowId ?? undefined)
  }, [projectId, selectedId, removeNode, activeWorkflowId])

  if (!selectedId || !instance) {
    return null
  }

  const isUnknown = nodeDiags.some((d) => d.code === "unknown_node_type")

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      <div className="flex h-9 shrink-0 items-center justify-between border-b bg-muted/50 px-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium">
            {instance.name || instance.type}
          </span>
          <StatusLabel status={status} />
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => setConfirmingDelete(true)}
            className="text-muted-foreground hover:text-red-500"
          >
            <Trash2 className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => setSelectedNode(null)}
          >
            <X className="size-3.5" />
          </Button>
          <AlertDialog
            open={confirmingDelete}
            onOpenChange={setConfirmingDelete}
          >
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
                  onClick={handleDelete}
                >
                  Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>

      {/* Diagnostics banner */}
      {nodeDiags.length > 0 && (
        <div className="border-b px-3 py-2 space-y-1">
          {nodeDiags.map((d) => (
            <div
              key={d.id}
              className={`flex items-start gap-2 rounded px-2 py-1.5 text-xs ${
                d.severity === "error"
                  ? "bg-red-500/10 text-red-700"
                  : d.severity === "warning"
                    ? "bg-amber-500/10 text-amber-700"
                    : "bg-blue-500/10 text-blue-700"
              }`}
            >
              <AlertTriangle className="mt-0.5 size-3 shrink-0" />
              <span>{d.message}</span>
            </div>
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {isUnknown ? (
          <p className="text-xs text-muted-foreground">
            This step type is not available. You can delete it or check if a
            plugin needs to be installed.
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {/* Name field */}
            <div className="grid gap-1.5">
              <Label className="text-xs">Name</Label>
              <Input
                className="h-8 text-xs"
                placeholder={instance.type}
                value={localName}
                onChange={(e) => {
                  setLocalName(e.target.value)
                  setDirty(true)
                }}
              />
            </div>

            {/* Basic fields */}
            {schema &&
              (() => {
                const CONNECTABLE = new Set(["IMAGE", "LABELS", "TABLE"])
                const allInputs = {
                  ...schema.inputs.required,
                  ...schema.inputs.optional,
                }
                const basicEntries: [string, [string, Record<string, unknown>]][] = []
                const advancedEntries: [string, [string, Record<string, unknown>]][] = []

                for (const [key, spec] of Object.entries(allInputs)) {
                  const [typeName, opts] = spec as [string, Record<string, unknown>]
                  if (CONNECTABLE.has(typeName)) continue
                  // Hide pool_sample fields in workflow context
                  if (isWorkflowContext && opts?.widget === "pool_sample") continue
                  if (opts?.advanced) {
                    advancedEntries.push([key, [typeName, opts]])
                  } else {
                    basicEntries.push([key, [typeName, opts]])
                  }
                }

                return (
                  <>
                    {basicEntries.map(([key, [typeName, opts]]) => (
                      <FieldRenderer
                        key={key}
                        fieldKey={key}
                        typeName={typeName}
                        opts={opts}
                        value={localParams[key]}
                        localParams={localParams}
                        handleChange={handleChange}
                      />
                    ))}

                    {advancedEntries.length > 0 && (
                      <>
                        <button
                          type="button"
                          className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                          onClick={() => setShowAdvanced(!showAdvanced)}
                        >
                          <ChevronDown
                            className={`size-3 transition-transform ${showAdvanced ? "" : "-rotate-90"}`}
                          />
                          Advanced
                        </button>
                        {showAdvanced &&
                          advancedEntries.map(([key, [typeName, opts]]) => (
                            <FieldRenderer
                              key={key}
                              fieldKey={key}
                              typeName={typeName}
                              opts={opts}
                              value={localParams[key]}
                              localParams={localParams}
                              handleChange={handleChange}
                            />
                          ))}
                      </>
                    )}
                  </>
                )
              })()}
          </div>
        )}

        {/* Override section: visible when a workflow cell is selected */}
        {isWorkflowContext && selectedCell && selectedCell.nodeId === selectedId && schema && !isUnknown && (
          <div className="mt-4 border-t pt-3">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Overrides for {selectedCell.itemId}
            </p>
            <div className="flex flex-col gap-3">
              {(() => {
                const CONNECTABLE = new Set(["IMAGE", "LABELS", "TABLE"])
                const allInputs = { ...schema.inputs.required, ...schema.inputs.optional }
                return Object.entries(allInputs).map(([key, spec]) => {
                  const [typeName, opts] = spec as [string, Record<string, unknown>]
                  if (CONNECTABLE.has(typeName)) return null
                  if (opts?.widget === "pool_sample") return null
                  const isEnabled = overrideEnabled.has(key)
                  const label = (opts?.label as string) ?? key
                  return (
                    <div key={key} className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs">{label}</Label>
                        <Switch
                          checked={isEnabled}
                          onCheckedChange={(checked) => {
                            setOverrideState((s) => {
                              const next = new Set(s.enabled)
                              const params = { ...s.params }
                              if (checked) {
                                next.add(key)
                                params[key] = localParams[key]
                              } else {
                                next.delete(key)
                              }
                              return { params, enabled: next, dirty: true }
                            })
                          }}
                        />
                      </div>
                      {isEnabled && (
                        <FieldRenderer
                          fieldKey={key}
                          typeName={typeName}
                          opts={opts}
                          value={overrideParams[key]}
                          localParams={overrideParams}
                          handleChange={(k, v) => {
                            setOverrideState((s) => ({
                              ...s,
                              params: { ...s.params, [k]: v },
                              dirty: true,
                            }))
                          }}
                        />
                      )}
                    </div>
                  )
                })
              })()}
            </div>
            {overrideDirty && (
              <div className="mt-2 flex justify-end">
                <Button size="sm" onClick={handleSaveOverrides}>
                  Save Override
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {!isUnknown && (
        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-3 py-2">
          <Button size="sm" disabled={!dirty} onClick={handleSave}>
            Save
          </Button>
        </div>
      )}
    </div>
  )
}
