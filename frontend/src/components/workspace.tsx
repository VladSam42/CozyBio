import { useCallback, useEffect, useState } from "react"
import { useParams, useNavigate, Link } from "react-router"
import {
  AlertTriangle,
  Dna,
  Eye,
  FolderTree,
  Info,
  Loader2,
  MessageSquare,
  Play,
  Settings2,
  Square,
  Table2,
  Workflow,
} from "lucide-react"
import { toast } from "sonner"
import {
  Group as PanelGroup,
  Panel,
  Separator as PanelSeparator,
  usePanelRef,
} from "react-resizable-panels"
import { useBackend } from "@/hooks/use-backend"
import { useConnectionStore } from "@/stores/connection"
import { useProjectStore } from "@/stores/project"
import { useGraphStore } from "@/stores/graph"
import { useWorkflowStore } from "@/stores/workflow"
import { useViewerStore } from "@/stores/viewer"
import { useDiagnosticsStore } from "@/stores/diagnostics"
import { useRefineStore } from "@/stores/refine"
import { fetchProject, runWorkflow as apiRunWorkflow, cancelWorkflow } from "@/lib/api"
import { ExplorerView } from "@/components/explorer-view"
import { RefineEditSection } from "@/components/refine-edit-section"
import { GraphView } from "@/components/graph-view"
import { CellInfoPanel } from "@/components/cell-info-panel"
import { ChatPanel } from "@/components/chat-panel"
import { NodeConfigPanel } from "@/components/node-config-panel"
import { MasterTree } from "@/components/project-tree"
import { SamplesPanel } from "@/components/samples-panel"
import { useHandle } from "@/hooks/use-handle"
import { Button } from "@/components/ui/button"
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

// ---------------------------------------------------------------------------
// Toggle button for the header bar
// ---------------------------------------------------------------------------

function ToggleButton({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean
  onClick: () => void
  icon: React.ElementType
  label: string
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          onClick={onClick}
          className={`flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
            active
              ? "bg-muted text-foreground"
              : "text-muted-foreground/60 hover:text-muted-foreground"
          }`}
        >
          <Icon className="size-3.5" />
          {label}
        </button>
      </TooltipTrigger>
      <TooltipContent>{active ? `Hide ${label}` : `Show ${label}`}</TooltipContent>
    </Tooltip>
  )
}

// ---------------------------------------------------------------------------
// Diagnostics badge (also surfaces connection status)
// ---------------------------------------------------------------------------

function DiagnosticsBadge() {
  const items = useDiagnosticsStore((s) => s.items)
  const setSelectedNode = useGraphStore((s) => s.setSelectedNode)
  const httpOk = useConnectionStore((s) => s.httpOk)
  const wsOk = useConnectionStore((s) => s.wsOk)
  const connected = httpOk && wsOk

  const allItems = connected
    ? items
    : [
        {
          id: "_conn",
          nodeId: "",
          severity: "error" as const,
          code: "disconnected",
          message: `Backend ${!httpOk ? "unreachable" : "WebSocket disconnected"}`,
        },
        ...items,
      ]

  const errorCount = allItems.filter((d) => d.severity === "error").length
  const warningCount = allItems.filter((d) => d.severity === "warning").length
  const total = errorCount + warningCount

  if (total === 0) return null

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="relative gap-1.5 text-amber-600 dark:text-amber-400"
        >
          <AlertTriangle className="size-3.5" />
          <span className="text-xs">{total}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b px-3 py-2 text-xs font-medium">
          {errorCount > 0 && `${errorCount} error${errorCount !== 1 ? "s" : ""}`}
          {errorCount > 0 && warningCount > 0 && ", "}
          {warningCount > 0 && `${warningCount} warning${warningCount !== 1 ? "s" : ""}`}
        </div>
        <div className="max-h-60 overflow-y-auto">
          {allItems.map((d) => (
            <button
              key={d.id}
              className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs hover:bg-muted"
              onClick={() => d.nodeId && setSelectedNode(d.nodeId)}
            >
              <AlertTriangle
                className={`mt-0.5 size-3 shrink-0 ${
                  d.severity === "error" ? "text-red-500" : "text-amber-500"
                }`}
              />
              <span className="text-muted-foreground">{d.message}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

// ---------------------------------------------------------------------------
// Resize handles
// ---------------------------------------------------------------------------

function PanelResizeHandle() {
  return (
    <PanelSeparator className="relative flex w-px items-center justify-center bg-border after:absolute after:inset-y-0 after:left-1/2 after:w-1 after:-translate-x-1/2">
      <div className="z-10 flex h-6 w-1 shrink-0 rounded-lg bg-border" />
    </PanelSeparator>
  )
}

// ---------------------------------------------------------------------------
// Workspace
// ---------------------------------------------------------------------------

type ConfigTab = "config" | "chat" | "info"

export function Workspace() {
  useBackend()
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const setCurrentProject = useProjectStore((s) => s.setCurrentProject)
  const httpOk = useConnectionStore((s) => s.httpOk)
  const running = useGraphStore((s) => s.running)
  const runGraph = useGraphStore((s) => s.runGraph)
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId)
  const activeWorkflowId = useWorkflowStore((s) => s.activeWorkflowId)
  const refineActive = useRefineStore((s) => s.active)
  const refineNodeId = useRefineStore((s) => s.nodeId)

  const blockingErrors = useDiagnosticsStore(
    (s) =>
      s.items.filter(
        (d) => d.severity === "error" && d.code !== "execution_error",
      ).length,
  )

  // Panel refs
  const treeRef = usePanelRef()
  const samplesRef = usePanelRef()
  const viewerRef = usePanelRef()
  const graphRef = usePanelRef()
  const configRef = usePanelRef()

  // Panel visibility (driven by onResize)
  const [treeVisible, setTreeVisible] = useState(true)
  const [samplesVisible, setSamplesVisible] = useState(true)
  const [viewerVisible, setViewerVisible] = useState(true)
  const [graphVisible, setGraphVisible] = useState(true)
  const [configVisible, setConfigVisible] = useState(true)

  const [configTab, setConfigTab] = useState<ConfigTab>("config")

  const selectedCell = useWorkflowStore((s) => s.selectedCell)

  // Auto-switch to config tab when a node is selected
  useEffect(() => {
    if (selectedNodeId) setConfigTab("config")
  }, [selectedNodeId])

  // Auto-switch to info tab when a cell is selected
  useEffect(() => {
    if (selectedCell) setConfigTab("info")
  }, [selectedCell])

  // When refine activates, show its config panel
  useEffect(() => {
    if (refineActive && refineNodeId) {
      useGraphStore.getState().setSelectedNode(refineNodeId)
      setConfigTab("config")
    }
  }, [refineActive, refineNodeId])

  useEffect(() => {
    if (!httpOk || !id) return
    fetchProject(id)
      .then(setCurrentProject)
      .catch(() => navigate("/", { replace: true }))
  }, [httpOk, id, setCurrentProject, navigate])

  useEffect(() => {
    return () => {
      setCurrentProject(null)
      useGraphStore.setState({
        nodes: [],
        edges: [],
        selectedNodeId: null,
        nodeStatuses: {},
        nodeInstances: {},
        nodeProgress: {},
        running: false,
      })
      useWorkflowStore.getState().deactivateWorkflow()
      useWorkflowStore.setState({ workflowList: [] })
      useViewerStore.getState().reset()
      useDiagnosticsStore.getState().clear()
      useRefineStore.getState().reset()
    }
  }, [setCurrentProject])



  const toggle = useCallback(
    (ref: ReturnType<typeof usePanelRef>) => {
      if (ref.current?.isCollapsed()) ref.current.expand()
      else ref.current?.collapse()
    },
    [],
  )

  const handleRun = useCallback(async () => {
    if (!id || running) return
    try {
      if (activeWorkflowId) {
        useGraphStore.setState({ running: true })
        await apiRunWorkflow(id, activeWorkflowId)
      } else {
        await runGraph(id)
      }
    } catch (e) {
      useGraphStore.setState({ running: false })
      toast.error("Execution failed", {
        description: e instanceof Error ? e.message : "Unknown error",
      })
    }
  }, [id, running, activeWorkflowId, runGraph])

  const runAndWait = useCallback(async () => {
    await handleRun()
    if (!useGraphStore.getState().running) return
    return new Promise<void>((resolve) => {
      const unsub = useGraphStore.subscribe((s, prev) => {
        if (prev.running && !s.running) { unsub(); resolve() }
      })
    })
  }, [handleRun])

  const canRun = !running && blockingErrors === 0 && !refineActive
  useHandle("workspace.run", "Run workflow", handleRun, canRun)
  useHandle("workspace.runAndWait", "Run workflow and wait for completion", runAndWait, canRun)

  const [stopping, setStopping] = useState(false)

  const handleStop = async () => {
    if (!id || !activeWorkflowId || !running || stopping) return
    setStopping(true)
    try {
      await cancelWorkflow(id, activeWorkflowId)
    } catch {
      toast.error("Failed to cancel execution")
    } finally {
      setStopping(false)
    }
  }

  const onPanelResize = (
    setter: React.Dispatch<React.SetStateAction<boolean>>,
  ) => {
    return (size: { asPercentage: number }) => {
      setter(size.asPercentage > 0.5)
    }
  }

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      {/* Header = toggle bar */}
      <header className="flex h-9 shrink-0 items-center justify-between border-b px-3">
        <div className="flex items-center gap-1">
          <Link
            to="/"
            className="mr-2 flex items-center gap-1.5 rounded px-1 py-0.5 text-[11px] font-semibold tracking-tight hover:bg-muted transition-colors"
          >
            <Dna className="size-3.5 text-muted-foreground" />
            CozyBio
          </Link>
          <ToggleButton active={treeVisible} onClick={() => toggle(treeRef)} icon={FolderTree} label="Tree" />
          <ToggleButton active={samplesVisible} onClick={() => toggle(samplesRef)} icon={Table2} label="Samples" />
        </div>
        <div className="flex items-center gap-1">
          <ToggleButton active={viewerVisible} onClick={() => toggle(viewerRef)} icon={Eye} label="Viewer" />
          <ToggleButton active={graphVisible} onClick={() => toggle(graphRef)} icon={Workflow} label="Graph" />
          <ToggleButton active={configVisible} onClick={() => toggle(configRef)} icon={Settings2} label="Config" />
        </div>
      </header>

      {/* 4-column layout */}
      <PanelGroup
        orientation="horizontal"
        id="cozybio:layout-v3"
        className="min-h-0 flex-1"
      >
        {/* Master Tree */}
        <Panel
          id="tree"
          defaultSize="10%"
          minSize="6%"
          maxSize="18%"
          collapsible
          collapsedSize="0%"
          panelRef={treeRef}
          onResize={onPanelResize(setTreeVisible)}
        >
          <MasterTree />
        </Panel>

        <PanelResizeHandle />

        {/* Samples / Workflow Table */}
        <Panel
          id="samples"
          defaultSize="15%"
          minSize="8%"
          maxSize="25%"
          collapsible
          collapsedSize="0%"
          panelRef={samplesRef}
          onResize={onPanelResize(setSamplesVisible)}
        >
          <SamplesPanel />
        </Panel>

        <PanelResizeHandle />

        {/* Center: Viewer + Toolbar + Graph */}
        <Panel id="center" defaultSize="53%" minSize="25%">
          <PanelGroup
            orientation="vertical"
            id="cozybio:layout-center-v2"
            className="h-full"
          >
            <Panel
              id="viewer"
              defaultSize="55%"
              minSize="15%"
              collapsible
              collapsedSize="0%"
              panelRef={viewerRef}
              onResize={onPanelResize(setViewerVisible)}
            >
              <ExplorerView />
            </Panel>

            {/* Center toolbar (replaces plain resize handle) */}
            <PanelSeparator className="relative flex h-8 shrink-0 items-center justify-between border-y bg-muted/30 px-2">
              <DiagnosticsBadge />
              {running ? (
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-6 gap-1.5 px-2.5 text-[11px]"
                  data-testid="workspace.stop"
                  disabled={stopping}
                  onClick={handleStop}
                >
                  {stopping ? <Loader2 className="size-3 animate-spin" /> : <Square className="size-3" />}
                  {stopping ? "Stopping\u2026" : "Stop"}
                </Button>
              ) : (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="sm"
                      className={`h-6 gap-1.5 px-2.5 text-[11px] ${!canRun ? "opacity-60" : ""}`}
                      data-testid="workspace.run"
                      disabled={!canRun}
                      onClick={handleRun}
                    >
                      {blockingErrors > 0 ? (
                        <AlertTriangle className="size-3" />
                      ) : (
                        <Play className="size-3" />
                      )}
                      Run
                    </Button>
                  </TooltipTrigger>
                  {!canRun && (
                    <TooltipContent>
                      {refineActive
                        ? "Exit edit mode before running"
                        : `Fix ${blockingErrors} issue${blockingErrors !== 1 ? "s" : ""} before running`}
                    </TooltipContent>
                  )}
                </Tooltip>
              )}
            </PanelSeparator>

            <Panel
              id="graph"
              defaultSize="45%"
              minSize="15%"
              collapsible
              collapsedSize="0%"
              panelRef={graphRef}
              onResize={onPanelResize(setGraphVisible)}
            >
              <GraphView />
            </Panel>
          </PanelGroup>
        </Panel>

        <PanelResizeHandle />

        {/* Right: Config + Chat tabs */}
        <Panel
          id="config"
          defaultSize="22%"
          minSize="12%"
          maxSize="35%"
          collapsible
          collapsedSize="0%"
          panelRef={configRef}
          onResize={onPanelResize(setConfigVisible)}
        >
          <div className="flex h-full flex-col border-l bg-background">
            {/* Tab bar */}
            <div className="flex h-8 shrink-0 border-b">
              {(["config", "info", "chat"] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setConfigTab(tab)}
                  className={`flex items-center gap-1.5 px-3 text-[11px] font-medium transition-colors ${
                    configTab === tab
                      ? "border-b-2 border-primary text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tab === "config" && <Settings2 className="size-3" />}
                  {tab === "info" && <Info className="size-3" />}
                  {tab === "chat" && <MessageSquare className="size-3" />}
                  {tab.charAt(0).toUpperCase() + tab.slice(1)}
                </button>
              ))}
            </div>

            {/* Tab content */}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {configTab === "chat" ? (
                <ChatPanel />
              ) : configTab === "info" ? (
                <CellInfoPanel />
              ) : selectedNodeId ? (
                <>
                  {refineActive && refineNodeId === selectedNodeId && (
                    <RefineEditSection />
                  )}
                  <NodeConfigPanel />
                </>
              ) : (
                <div className="flex h-full items-center justify-center p-4 text-center text-xs text-muted-foreground">
                  Select a node on the graph to configure it
                </div>
              )}
            </div>
          </div>
        </Panel>
      </PanelGroup>
    </div>
  )
}
