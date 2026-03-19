import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  ChevronDown,
  FolderOpen,
  Loader2,
  Trash2,
  X,
} from "lucide-react"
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
import { useGraphStore, type NodeStatus } from "@/stores/graph"
import { useProjectStore } from "@/stores/project"
import { useDiagnosticsStore } from "@/stores/diagnostics"
import { browseForPath, inspectPath, type InspectResult } from "@/lib/api"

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

function Hint({ text }: { text?: string }) {
  if (!text) return null
  return <p className="text-[11px] text-muted-foreground">{text}</p>
}

function InspectSummary({ result }: { result: InspectResult }) {
  if (result.type === "file") {
    return (
      <div className="rounded-md bg-muted px-3 py-2 text-xs">
        <p className="font-medium">{result.name}</p>
        <p className="text-muted-foreground">
          Shape: {result.shape?.join(" x ")} &middot; {result.dtype}
        </p>
        {result.dims && (
          <p className="text-muted-foreground">Dims: {result.dims.join("")}</p>
        )}
      </div>
    )
  }
  const suggestions: string[] = []
  if ((result.file_count ?? 0) > 1) {
    suggestions.push(
      `Time Series (${result.file_count} timepoints, 3D+T)`,
      `Batch (${result.file_count} separate volumes)`,
    )
  }
  return (
    <div className="rounded-md bg-muted px-3 py-2 text-xs">
      <p className="font-medium">
        {result.file_count} file{(result.file_count ?? 0) !== 1 ? "s" : ""}{" "}
        found
      </p>
      {result.sample && (
        <p className="text-muted-foreground">
          Each: {result.sample.shape?.join(" x ")} {result.sample.dtype}
        </p>
      )}
      {result.files && (
        <p className="truncate text-muted-foreground">
          {result.files.slice(0, 3).join(", ")}
          {(result.file_count ?? 0) > 3 && ", ..."}
        </p>
      )}
      {suggestions.length > 0 && (
        <p className="mt-1 text-muted-foreground">
          Suggested: {suggestions.join(" or ")}
        </p>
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
  handleBrowse,
  browsing,
  doInspect,
  inspectResult,
}: {
  fieldKey: string
  typeName: string
  opts: Record<string, unknown>
  value: unknown
  localParams: Record<string, unknown>
  handleChange: (key: string, value: unknown) => void
  handleBrowse: (key: string) => void
  browsing: boolean
  doInspect: (path: string) => void
  inspectResult: InspectResult | null
}) {
  const label = (opts?.label as string) ?? fieldKey
  const description = opts?.description as string | undefined
  const placeholder = opts?.placeholder as string | undefined
  const visibleWhen = opts?.visible_when as Record<string, unknown> | undefined

  if (!isVisible(visibleWhen, localParams)) return null

  if (typeName === "BOOL") {
    return (
      <div className="flex items-center justify-between gap-3">
        <div className="grid gap-0.5">
          <Label className="text-xs">{label}</Label>
          <Hint text={description} />
        </div>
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
        <Label className="text-xs">{label}</Label>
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
        <Hint text={description} />
      </div>
    )
  }

  if (typeName === "PATH") {
    return (
      <div className="grid gap-1.5">
        <Label className="text-xs">{label}</Label>
        <div className="flex gap-1.5">
          <Input
            className="h-8 flex-1 text-xs"
            placeholder={placeholder ?? "/path/to/data"}
            value={(value as string) ?? ""}
            onChange={(e) => handleChange(fieldKey, e.target.value)}
            onBlur={() => {
              if (fieldKey === "source" && value) {
                doInspect(value as string)
              }
            }}
          />
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1 px-2"
            disabled={browsing}
            onClick={() => handleBrowse(fieldKey)}
          >
            {browsing ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <FolderOpen className="size-3" />
            )}
            Browse
          </Button>
        </div>
        <Hint text={description} />
        {fieldKey === "source" && inspectResult && (
          <InspectSummary result={inspectResult} />
        )}
      </div>
    )
  }

  if (typeName === "INT") {
    return (
      <div className="grid gap-1.5">
        <Label className="text-xs">{label}</Label>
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
        <Hint text={description} />
      </div>
    )
  }

  if (typeName === "FLOAT") {
    return (
      <div className="grid gap-1.5">
        <Label className="text-xs">{label}</Label>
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
        <Hint text={description} />
      </div>
    )
  }

  return (
    <div className="grid gap-1.5">
      <Label className="text-xs">{label}</Label>
      <Input
        className="h-8 text-xs"
        value={(value as string) ?? ""}
        placeholder={
          placeholder ?? (opts?.default != null ? String(opts.default) : "")
        }
        onChange={(e) => handleChange(fieldKey, e.target.value || null)}
      />
      <Hint text={description} />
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

  const [localParams, setLocalParams] = useState<Record<string, unknown>>({})
  const [localName, setLocalName] = useState("")
  const [browsing, setBrowsing] = useState(false)
  const [inspectResult, setInspectResult] = useState<InspectResult | null>(null)
  const [dirty, setDirty] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const lastInspected = useRef<string | null>(null)

  useEffect(() => {
    if (instance) {
      setLocalParams({ ...instance.params })
      setLocalName(instance.name ?? "")
      setDirty(false)
      setInspectResult(null)
      lastInspected.current = null
      setShowAdvanced(false)
    }
  }, [instance])

  const handleChange = useCallback(
    (key: string, value: unknown) => {
      setLocalParams((prev) => ({ ...prev, [key]: value }))
      setDirty(true)
    },
    [],
  )

  const doInspect = useCallback(
    async (path: string) => {
      if (!projectId || !path || path === lastInspected.current) return
      lastInspected.current = path
      try {
        const result = await inspectPath(projectId, path)
        setInspectResult(result)
      } catch {
        setInspectResult(null)
      }
    },
    [projectId],
  )

  const handleSave = useCallback(async () => {
    if (!projectId || !selectedId) return
    try {
      if (JSON.stringify(localParams) !== JSON.stringify(instance?.params ?? {})) {
        await updateNodeParams(projectId, selectedId, localParams)
      }
      if (localName !== (instance?.name ?? "")) {
        await updateNodeName(projectId, selectedId, localName)
      }
      setDirty(false)
      toast.success("Node saved")
    } catch (e) {
      toast.error("Failed to save", {
        description: e instanceof Error ? e.message : "Unknown error",
      })
    }
  }, [projectId, selectedId, localParams, localName, instance?.params, instance?.name, updateNodeParams, updateNodeName])

  const handleBrowse = useCallback(
    async (key: string) => {
      setBrowsing(true)
      try {
        const path = await browseForPath("directory")
        if (path) {
          handleChange(key, path)
          if (key === "source") doInspect(path)
        }
      } finally {
        setBrowsing(false)
      }
    },
    [handleChange, doInspect],
  )

  const handleDelete = useCallback(async () => {
    if (!projectId || !selectedId) return
    await removeNode(projectId, selectedId)
  }, [projectId, selectedId, removeNode])

  if (!selectedId || !instance) {
    return null
  }

  const isUnknown = nodeDiags.some((d) => d.code === "unknown_node_type")

  return (
    <div className="flex max-h-[50%] flex-col overflow-hidden border-t bg-background shadow-lg">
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
                        handleBrowse={handleBrowse}
                        browsing={browsing}
                        doInspect={doInspect}
                        inspectResult={inspectResult}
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
                              handleBrowse={handleBrowse}
                              browsing={browsing}
                              doInspect={doInspect}
                              inspectResult={inspectResult}
                            />
                          ))}
                      </>
                    )}
                  </>
                )
              })()}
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
