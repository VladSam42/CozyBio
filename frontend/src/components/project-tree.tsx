import React, { useCallback, useEffect, useRef, useState } from "react"
import {
  ChevronRight,
  CheckCircle2,
  FileImage,
  Folder,
  FolderOpen,
  Loader2,
  Plus,
  XCircle,
  Workflow,
  Pencil,
  Trash2,
} from "lucide-react"
import { toast } from "sonner"
import { useProjectStore, type PoolSample } from "@/stores/project"
import { useViewerStore } from "@/stores/viewer"
import { useWorkflowStore } from "@/stores/workflow"
import { importPoolFile, openProjectFolder, deleteWorkflow, renameWorkflow } from "@/lib/api"
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

const ACCEPT = ".tif,.tiff,.czi,.nd2,.lif,.zarr"

function StatusIcon({ status }: { status: string }) {
  if (status === "uploading" || status === "converting")
    return <Loader2 className="size-3 animate-spin text-blue-500" />
  if (status === "ready")
    return <CheckCircle2 className="size-3 text-emerald-500" />
  if (status === "error")
    return <XCircle className="size-3 text-red-500" />
  return null
}

// ---------------------------------------------------------------------------
// Tree item components
// ---------------------------------------------------------------------------

function SectionHeader({
  label,
  expanded,
  onToggle,
  children,
}: {
  label: string
  expanded: boolean
  onToggle: () => void
  children?: React.ReactNode
}) {
  return (
    <button
      onClick={onToggle}
      className="flex w-full items-center gap-1 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:bg-muted transition-colors"
    >
      <ChevronRight
        className={`size-3 shrink-0 transition-transform ${expanded ? "rotate-90" : ""}`}
      />
      {label}
      {children}
    </button>
  )
}

function FolderRow({
  name,
  expanded,
  onToggle,
  depth,
}: {
  name: string
  expanded: boolean
  onToggle: () => void
  depth: number
}) {
  return (
    <button
      onClick={onToggle}
      className="flex w-full items-center gap-1.5 py-1 text-[11px] hover:bg-muted transition-colors"
      style={{ paddingLeft: `${depth * 16 + 8}px` }}
    >
      <ChevronRight
        className={`size-3 shrink-0 transition-transform ${expanded ? "rotate-90" : ""}`}
      />
      {expanded ? (
        <FolderOpen className="size-3.5 shrink-0 text-amber-500/80" />
      ) : (
        <Folder className="size-3.5 shrink-0 text-amber-500/80" />
      )}
      <span className="truncate">{name}</span>
    </button>
  )
}

const SampleRow = React.forwardRef<
  HTMLButtonElement,
  {
    sample: PoolSample
    depth: number
    selected?: boolean
    onClick: (e: React.MouseEvent) => void
    onDragStart?: (e: React.DragEvent) => void
  } & React.ButtonHTMLAttributes<HTMLButtonElement>
>(({ sample, depth, selected, onClick, onDragStart, className, style, ...rest }, ref) => (
  <button
    ref={ref}
    onClick={onClick}
    draggable
    onDragStart={(e) => {
      if (onDragStart) {
        onDragStart(e)
      } else {
        e.dataTransfer.setData("text/sample-id", sample.sample_id)
        e.dataTransfer.effectAllowed = "copy"
      }
    }}
    className={`flex w-full items-center gap-1.5 py-1 text-[11px] transition-colors ${
      selected ? "bg-accent text-accent-foreground" : "hover:bg-muted"
    } ${className ?? ""}`}
    style={{ paddingLeft: `${depth * 16 + 8}px`, ...style }}
    {...rest}
  >
    <FileImage className="size-3.5 shrink-0 text-muted-foreground" />
    <span className="truncate">{sample.original_filename}</span>
  </button>
))

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function MasterTree() {
  const projectId = useProjectStore((s) => s.currentProject?.id)
  const projectName = useProjectStore((s) => s.currentProject?.name)
  const samples = useProjectStore((s) => s.poolSamples)
  const poolFolders = useProjectStore((s) => s.poolFolders)
  const poolAssignments = useProjectStore((s) => s.poolAssignments)
  const importProgress = useProjectStore((s) => s.importProgress)
  const fetchPool = useProjectStore((s) => s.fetchPool)
  const setImportStatus = useProjectStore((s) => s.setImportStatus)
  const createFolder = useProjectStore((s) => s.createFolder)
  const renameFolder = useProjectStore((s) => s.renameFolder)
  const deleteFolder = useProjectStore((s) => s.deleteFolder)
  const moveSample = useProjectStore((s) => s.moveSample)
  const selectedPoolSamples = useProjectStore((s) => s.selectedPoolSamples)
  const selectPoolSample = useProjectStore((s) => s.selectPoolSample)
  const clearPoolSelection = useProjectStore((s) => s.clearPoolSelection)
  const workflowList = useWorkflowStore((s) => s.workflowList)
  const activeWorkflowId = useWorkflowStore((s) => s.activeWorkflowId)
  const wfFetchList = useWorkflowStore((s) => s.fetchWorkflowList)
  const wfSetActive = useWorkflowStore((s) => s.setActiveWorkflow)
  const wfCreate = useWorkflowStore((s) => s.createWorkflow)
  const fileRef = useRef<HTMLInputElement>(null)
  const treeRef = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const [poolExpanded, setPoolExpanded] = useState(true)
  const [wfExpanded, setWfExpanded] = useState(true)
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set())
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState("")
  const [renamingWfId, setRenamingWfId] = useState<string | null>(null)
  const [renameWfValue, setRenameWfValue] = useState("")

  useEffect(() => {
    if (projectId) wfFetchList(projectId)
  }, [projectId, wfFetchList])

  const toggleFolder = useCallback((folderId: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev)
      if (next.has(folderId)) next.delete(folderId)
      else next.add(folderId)
      return next
    })
  }, [])

  const doImport = useCallback(
    async (files: File[]) => {
      if (!projectId) return
      for (const file of files) {
        setImportStatus(file.name, "uploading")
        try {
          await importPoolFile(projectId, file)
          setImportStatus(file.name, "ready")
          fetchPool(projectId)
        } catch (e) {
          setImportStatus(file.name, "error")
          toast.error(`Import failed: ${file.name}`, {
            description: e instanceof Error ? e.message : "Unknown error",
          })
        }
      }
    },
    [projectId, setImportStatus, fetchPool],
  )

  const handleFiles = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? [])
      if (files.length) doImport(files)
      e.target.value = ""
    },
    [doImport],
  )

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setDragging(false)
      const files = Array.from(e.dataTransfer.files)
      if (files.length) doImport(files)
    },
    [doImport],
  )

  const viewSample = useCallback(
    (s: PoolSample) => {
      if (!projectId) return
      useViewerStore.getState().setViewSpec({
        layers: [{
          name: s.original_filename,
          url: `/api/zarr/${projectId}/pool/${s.sample_id}/data.zarr`,
          type: "image",
        }],
        meta: {
          axes: s.axes,
          shape: s.shape,
          dtype: s.dtype,
          pixel_sizes: s.pixel_sizes,
        },
      })
    },
    [projectId],
  )

  const handleNewFolder = useCallback(async () => {
    if (!projectId) return
    const folder = await createFolder(projectId, "New Folder")
    if (folder) {
      setRenamingId(folder.id)
      setRenameValue(folder.name)
      setExpandedFolders((prev) => new Set(prev).add(folder.id))
    }
  }, [projectId, createFolder])

  const handleRenameCommit = useCallback(async () => {
    if (!projectId || !renamingId || !renameValue.trim()) {
      setRenamingId(null)
      return
    }
    await renameFolder(projectId, renamingId, renameValue.trim())
    setRenamingId(null)
  }, [projectId, renamingId, renameValue, renameFolder])

  const handleDeleteFolder = useCallback(
    async (folderId: string) => {
      if (!projectId) return
      await deleteFolder(projectId, folderId)
    },
    [projectId, deleteFolder],
  )

  const handleMoveSample = useCallback(
    async (sampleId: string, folderId: string | null) => {
      if (!projectId) return
      await moveSample(projectId, sampleId, folderId)
    },
    [projectId, moveSample],
  )

  const handleDeleteSample = useCallback(
    async (sampleId: string) => {
      if (!projectId) return
      const { deletePoolSample } = await import("@/lib/api")
      try {
        await deletePoolSample(projectId, sampleId)
        fetchPool(projectId)
      } catch (e) {
        toast.error("Delete failed", {
          description: e instanceof Error ? e.message : "Unknown error",
        })
      }
    },
    [projectId, fetchPool],
  )

  const handleDeleteSelected = useCallback(async () => {
    if (!projectId || selectedPoolSamples.size === 0) return
    const { deletePoolSamples } = await import("@/lib/api")
    try {
      await deletePoolSamples(projectId, [...selectedPoolSamples])
      clearPoolSelection()
      fetchPool(projectId)
    } catch (e) {
      toast.error("Delete failed", {
        description: e instanceof Error ? e.message : "Unknown error",
      })
    }
  }, [projectId, selectedPoolSamples, clearPoolSelection, fetchPool])

  const deleteSelectedRef = useRef(handleDeleteSelected)
  deleteSelectedRef.current = handleDeleteSelected

  useEffect(() => {
    const el = treeRef.current
    if (!el) return
    const onKey = (e: KeyboardEvent) => {
      if (!(e.key === "Backspace" || e.key === "Delete")) return
      if (e.target && (e.target as HTMLElement).tagName === "INPUT") return
      const sel = useProjectStore.getState().selectedPoolSamples
      if (sel.size > 0) {
        e.preventDefault()
        deleteSelectedRef.current()
      }
    }
    el.addEventListener("keydown", onKey)
    return () => el.removeEventListener("keydown", onKey)
  }, [])

  const handleNewWorkflow = useCallback(
    async (sampleIds?: string[]) => {
      if (!projectId) return
      const ids = sampleIds ?? samples.map((s) => s.sample_id)
      if (ids.length === 0) { toast.error("No samples to create a workflow from"); return }
      const wfId = await wfCreate(projectId, ids)
      if (wfId) {
        toast.success("Workflow created")
      }
    },
    [projectId, samples, wfCreate],
  )

  const handleActivateWorkflow = useCallback(
    async (wfId: string) => {
      if (!projectId) return
      await wfSetActive(projectId, wfId)
    },
    [projectId, wfSetActive],
  )

  const handleDeleteWorkflow = useCallback(
    async (wfId: string) => {
      if (!projectId) return
      try {
        await deleteWorkflow(projectId, wfId)
        if (activeWorkflowId === wfId) useWorkflowStore.getState().deactivateWorkflow()
        wfFetchList(projectId)
      } catch (e) {
        toast.error("Delete failed")
      }
    },
    [projectId, activeWorkflowId, wfFetchList],
  )

  const handleRenameWfCommit = useCallback(async () => {
    if (!projectId || !renamingWfId || !renameWfValue.trim()) {
      setRenamingWfId(null)
      return
    }
    try {
      await renameWorkflow(projectId, renamingWfId, renameWfValue.trim())
      wfFetchList(projectId)
    } catch { /* ignore */ }
    setRenamingWfId(null)
  }, [projectId, renamingWfId, renameWfValue, wfFetchList])

  // Group samples by folder
  const folderSamples = new Map<string, PoolSample[]>()
  const rootSamples: PoolSample[] = []
  for (const s of samples) {
    const fId = poolAssignments[s.sample_id]
    if (fId && poolFolders.some((f) => f.id === fId)) {
      const arr = folderSamples.get(fId) ?? []
      arr.push(s)
      folderSamples.set(fId, arr)
    } else {
      rootSamples.push(s)
    }
  }

  // Flat ordered list of all visible sample IDs (for shift-click range)
  const orderedSampleIds: string[] = []
  for (const folder of poolFolders) {
    if (expandedFolders.has(folder.id)) {
      for (const s of folderSamples.get(folder.id) ?? []) orderedSampleIds.push(s.sample_id)
    }
  }
  for (const s of rootSamples) orderedSampleIds.push(s.sample_id)

  const handleSampleClick = useCallback(
    (e: React.MouseEvent, sample: PoolSample) => {
      if (e.metaKey || e.ctrlKey) {
        selectPoolSample(sample.sample_id, "toggle", orderedSampleIds)
      } else if (e.shiftKey) {
        selectPoolSample(sample.sample_id, "range", orderedSampleIds)
      } else {
        selectPoolSample(sample.sample_id, "single", orderedSampleIds)
        viewSample(sample)
      }
    },
    [selectPoolSample, orderedSampleIds, viewSample],
  )

  const handleSampleDrag = useCallback(
    (e: React.DragEvent, sample: PoolSample) => {
      const ids = selectedPoolSamples.has(sample.sample_id)
        ? [...selectedPoolSamples]
        : [sample.sample_id]
      e.dataTransfer.setData("text/sample-ids", ids.join(","))
      e.dataTransfer.setData("text/sample-id", ids[0])
      e.dataTransfer.effectAllowed = "copy"
    },
    [selectedPoolSamples],
  )

  return (
    <div
      ref={treeRef}
      tabIndex={-1}
      className="flex h-full flex-col border-r bg-background outline-none"
      onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      {/* Action bar: Project name + FolderOpen + Plus */}
      <div className="flex h-8 shrink-0 items-center gap-1 border-b px-1.5">
        <span className="min-w-0 flex-1 truncate px-1 text-[11px] font-medium">
          {projectName ?? "Project"}
        </span>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-6"
              onClick={() => projectId && openProjectFolder(projectId)}
            >
              <FolderOpen className="size-3" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">Open in Finder</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-6"
              onClick={() => fileRef.current?.click()}
            >
              <Plus className="size-3" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">Import data</TooltipContent>
        </Tooltip>

        <input
          ref={fileRef}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          onChange={handleFiles}
        />
      </div>

      {/* Tree body */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Empty state / drop zone */}
        {samples.length === 0 && poolFolders.length === 0 && (
          <div
            className={`m-2 flex flex-col items-center gap-1.5 rounded-md border-2 border-dashed p-4 text-center text-[11px] text-muted-foreground transition-colors ${
              dragging ? "border-primary bg-primary/5" : "border-muted"
            }`}
          >
            <Plus className="size-5 opacity-40" />
            <p>Drop files here or click +</p>
          </div>
        )}

        {/* Pool section */}
        {(samples.length > 0 || poolFolders.length > 0) && (
          <>
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <div>
                  <SectionHeader
                    label="Pool"
                    expanded={poolExpanded}
                    onToggle={() => setPoolExpanded(!poolExpanded)}
                  >
                    {selectedPoolSamples.size > 0 && (
                      <span className="ml-auto flex items-center gap-1 text-[10px] font-normal normal-case tracking-normal">
                        {selectedPoolSamples.size} sel
                        <Trash2
                          className="size-3 cursor-pointer text-destructive hover:text-destructive/80"
                          onClick={(e) => { e.stopPropagation(); handleDeleteSelected() }}
                        />
                      </span>
                    )}
                  </SectionHeader>
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItem onClick={handleNewFolder}>
                  <Folder className="size-3.5" />
                  New Folder
                </ContextMenuItem>
                <ContextMenuItem onClick={() => fileRef.current?.click()}>
                  <Plus className="size-3.5" />
                  Import Files
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem onClick={() => handleNewWorkflow()}>
                  <Workflow className="size-3.5" />
                  New Workflow from All Samples
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>

            {poolExpanded && (
              <>
                {/* Folders */}
                {poolFolders.map((folder) => (
                  <ContextMenu key={folder.id}>
                    <ContextMenuTrigger asChild>
                      <div>
                        {renamingId === folder.id ? (
                          <div
                            className="flex items-center gap-1 py-0.5"
                            style={{ paddingLeft: "24px" }}
                          >
                            <Folder className="size-3.5 shrink-0 text-amber-500/80" />
                            <input
                              autoFocus
                              className="h-5 flex-1 rounded border bg-background px-1 text-[11px] outline-none focus:ring-1 focus:ring-primary"
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              onBlur={handleRenameCommit}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") handleRenameCommit()
                                if (e.key === "Escape") setRenamingId(null)
                              }}
                            />
                          </div>
                        ) : (
                          <FolderRow
                            name={folder.name}
                            expanded={expandedFolders.has(folder.id)}
                            onToggle={() => toggleFolder(folder.id)}
                            depth={1}
                          />
                        )}
                      </div>
                    </ContextMenuTrigger>
                    <ContextMenuContent>
                      <ContextMenuItem
                        onClick={() => {
                          setRenamingId(folder.id)
                          setRenameValue(folder.name)
                        }}
                      >
                        Rename
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem
                        variant="destructive"
                        onClick={() => handleDeleteFolder(folder.id)}
                      >
                        Delete Folder
                      </ContextMenuItem>
                    </ContextMenuContent>

                    {/* Folder children */}
                    {expandedFolders.has(folder.id) &&
                      (folderSamples.get(folder.id) ?? []).map((s) => (
                        <SampleContextMenu
                          key={s.sample_id}
                          sample={s}
                          folders={poolFolders}
                          currentFolderId={folder.id}
                          onMove={handleMoveSample}
                          onDelete={handleDeleteSample}
                          onNewWorkflow={handleNewWorkflow}
                        >
                          <SampleRow
                            sample={s}
                            depth={2}
                            selected={selectedPoolSamples.has(s.sample_id)}
                            onClick={(e) => handleSampleClick(e, s)}
                            onDragStart={(e) => handleSampleDrag(e, s)}
                          />
                        </SampleContextMenu>
                      ))}
                  </ContextMenu>
                ))}

                {/* Root-level samples */}
                {rootSamples.map((s) => (
                  <SampleContextMenu
                    key={s.sample_id}
                    sample={s}
                    folders={poolFolders}
                    currentFolderId={null}
                    onMove={handleMoveSample}
                    onDelete={handleDeleteSample}
                    onNewWorkflow={handleNewWorkflow}
                  >
                    <SampleRow
                      sample={s}
                      depth={1}
                      selected={selectedPoolSamples.has(s.sample_id)}
                      onClick={(e) => handleSampleClick(e, s)}
                      onDragStart={(e) => handleSampleDrag(e, s)}
                    />
                  </SampleContextMenu>
                ))}

                {/* Import progress */}
                {Array.from(importProgress).map(([name, status]) =>
                  status !== "ready" ? (
                    <div
                      key={name}
                      className="flex items-center gap-1.5 py-1 text-[11px] text-muted-foreground"
                      style={{ paddingLeft: "24px" }}
                    >
                      <StatusIcon status={status} />
                      <span className="truncate">{name}</span>
                    </div>
                  ) : null,
                )}
              </>
            )}
          </>
        )}

        {/* Workflows section */}
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div>
              <SectionHeader
                label="Workflows"
                expanded={wfExpanded}
                onToggle={() => setWfExpanded(!wfExpanded)}
              >
                <Plus
                  className="ml-auto size-3 cursor-pointer opacity-60 hover:opacity-100"
                  onClick={(e) => { e.stopPropagation(); handleNewWorkflow(selectedPoolSamples.size > 0 ? [...selectedPoolSamples] : undefined) }}
                />
              </SectionHeader>
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            {selectedPoolSamples.size > 0 && (
              <ContextMenuItem onClick={() => handleNewWorkflow([...selectedPoolSamples])}>
                <Workflow className="size-3.5" />
                New Workflow from Selection ({selectedPoolSamples.size})
              </ContextMenuItem>
            )}
            <ContextMenuItem onClick={() => handleNewWorkflow()}>
              <Workflow className="size-3.5" />
              New Workflow from All Samples
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
        {wfExpanded && (
          <>
            {workflowList.length === 0 && (
              <p className="py-1 text-[10px] text-muted-foreground italic" style={{ paddingLeft: "24px" }}>
                No workflows yet
              </p>
            )}
            {workflowList.map((wf) => (
              <ContextMenu key={wf.id}>
                <ContextMenuTrigger asChild>
                  <div>
                    {renamingWfId === wf.id ? (
                      <div className="flex items-center gap-1 py-0.5" style={{ paddingLeft: "24px" }}>
                        <Workflow className="size-3.5 shrink-0 text-primary/70" />
                        <input
                          autoFocus
                          className="h-5 flex-1 rounded border bg-background px-1 text-[11px] outline-none focus:ring-1 focus:ring-primary"
                          value={renameWfValue}
                          onChange={(e) => setRenameWfValue(e.target.value)}
                          onBlur={handleRenameWfCommit}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleRenameWfCommit()
                            if (e.key === "Escape") setRenamingWfId(null)
                          }}
                        />
                      </div>
                    ) : (
                      <button
                        onClick={() => handleActivateWorkflow(wf.id)}
                        className={`flex w-full items-center gap-1.5 py-1 text-[11px] hover:bg-muted transition-colors ${
                          activeWorkflowId === wf.id ? "bg-accent font-medium" : ""
                        }`}
                        style={{ paddingLeft: "24px" }}
                      >
                        <Workflow className="size-3.5 shrink-0 text-primary/70" />
                        <span className="truncate">{wf.name}</span>
                      </button>
                    )}
                  </div>
                </ContextMenuTrigger>
                <ContextMenuContent>
                  <ContextMenuItem
                    onClick={() => {
                      setRenamingWfId(wf.id)
                      setRenameWfValue(wf.name)
                    }}
                  >
                    <Pencil className="size-3.5" />
                    Rename
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    variant="destructive"
                    onClick={() => handleDeleteWorkflow(wf.id)}
                  >
                    <Trash2 className="size-3.5" />
                    Delete Workflow
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            ))}
          </>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Sample context menu wrapper
// ---------------------------------------------------------------------------

function SampleContextMenu({
  sample,
  folders,
  currentFolderId,
  onMove,
  onDelete,
  onNewWorkflow,
  children,
}: {
  sample: PoolSample
  folders: Array<{ id: string; name: string }>
  currentFolderId: string | null
  onMove: (sampleId: string, folderId: string | null) => void
  onDelete: (sampleId: string) => void
  onNewWorkflow?: (sampleIds: string[]) => void
  children: React.ReactNode
}) {
  const moveTargets = [
    ...(currentFolderId !== null
      ? [{ id: null as string | null, name: "Root" }]
      : []),
    ...folders.filter((f) => f.id !== currentFolderId),
  ]

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        {moveTargets.length > 0 && (
          <>
            <ContextMenuSub>
              <ContextMenuSubTrigger>Move to...</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                {moveTargets.map((t) => (
                  <ContextMenuItem
                    key={t.id ?? "_root"}
                    onClick={() => onMove(sample.sample_id, t.id)}
                  >
                    {t.id ? <Folder className="size-3.5" /> : <FolderOpen className="size-3.5" />}
                    {t.name}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSeparator />
          </>
        )}
        {onNewWorkflow && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={() => onNewWorkflow([sample.sample_id])}>
              <Workflow className="size-3.5" />
              New Workflow
            </ContextMenuItem>
          </>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem
          variant="destructive"
          onClick={() => onDelete(sample.sample_id)}
        >
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
