import { useEffect, useState } from "react"
import { useParams, useNavigate } from "react-router"
import { Dna, FolderOpen, Home, Loader2, PanelRight, Play } from "lucide-react"
import { toast } from "sonner"
import {
  Group as PanelGroup,
  Panel,
  Separator as PanelSeparator,
  useDefaultLayout,
  usePanelRef,
  type PanelSize,
} from "react-resizable-panels"
import { useBackend } from "@/hooks/use-backend"
import { useConnectionStore } from "@/stores/connection"
import { useProjectStore } from "@/stores/project"
import { useGraphStore } from "@/stores/graph"
import { useExplorerStore } from "@/stores/explorer"
import { fetchProject, openProjectFolder } from "@/lib/api"
import { ExplorerView } from "@/components/explorer-view"
import { GraphView } from "@/components/graph-view"
import { ChatPanel } from "@/components/chat-panel"
import { NodeConfigPanel } from "@/components/node-config-panel"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

function ConnectionDot() {
  const http = useConnectionStore((s) => s.httpOk)
  const ws = useConnectionStore((s) => s.wsOk)
  const ok = http && ws
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <span
        className={`inline-block size-2 rounded-full ${ok ? "bg-emerald-500" : "bg-red-500"}`}
      />
      {ok ? "Connected" : "Disconnected"}
    </span>
  )
}

export function Workspace() {
  useBackend()
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const tab = useExplorerStore((s) => s.activeTab)
  const setTab = useExplorerStore((s) => s.setActiveTab)
  const setCurrentProject = useProjectStore((s) => s.setCurrentProject)
  const project = useProjectStore((s) => s.currentProject)
  const projectName = project?.name
  const httpOk = useConnectionStore((s) => s.httpOk)
  const running = useGraphStore((s) => s.running)
  const runGraph = useGraphStore((s) => s.runGraph)
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId)

  const chatRef = usePanelRef()
  const [chatOpen, setChatOpen] = useState(() => {
    const stored = localStorage.getItem("cozybio:chat-open")
    return stored !== null ? stored === "true" : true
  })

  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: "cozybio:layout",
    storage: localStorage,
  })

  const toggleChat = () => {
    if (chatRef.current?.isCollapsed()) {
      chatRef.current.expand()
    } else {
      chatRef.current?.collapse()
    }
  }

  useEffect(() => {
    if (!chatOpen) chatRef.current?.collapse()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!httpOk || !id) return
    fetchProject(id)
      .then(setCurrentProject)
      .catch(() => navigate("/", { replace: true }))
  }, [httpOk, id, setCurrentProject, navigate])

  useEffect(() => {
    return () => {
      setCurrentProject(null)
    }
  }, [setCurrentProject])

  const handleRun = async () => {
    if (!id) return
    try {
      await runGraph(id)
      toast.success("Execution complete")
    } catch (e) {
      toast.error("Execution failed", {
        description: e instanceof Error ? e.message : "Unknown error",
      })
    }
  }

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      {/* Header */}
      <header className="flex h-11 shrink-0 items-center justify-between border-b px-4">
        <span className="flex items-center gap-2 text-sm font-semibold tracking-tight">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                onClick={() => navigate("/")}
              >
                <Home className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Back to Start</TooltipContent>
          </Tooltip>
          <Dna className="size-4" />
          CozyBio
          {projectName && (
            <span className="ml-1 font-normal text-muted-foreground">
              / {projectName}
            </span>
          )}
          {project?.id && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  onClick={() => openProjectFolder(project.id)}
                >
                  <FolderOpen className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Open project folder</TooltipContent>
            </Tooltip>
          )}
        </span>

        <div className="flex items-center gap-3">
          <Button
            size="sm"
            className="gap-1.5"
            disabled={running}
            onClick={handleRun}
          >
            {running ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Play className="size-3.5" />
            )}
            Run
          </Button>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                onClick={toggleChat}
              >
                <PanelRight className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {chatOpen ? "Hide chat" : "Show chat"}
            </TooltipContent>
          </Tooltip>
          <ConnectionDot />
        </div>
      </header>

      {/* Main area */}
      <PanelGroup
        className="min-h-0 flex-1"
        defaultLayout={defaultLayout}
        onLayoutChanged={onLayoutChanged}
      >
        <Panel id="main" defaultSize="75%" minSize="40%">
          <main className="relative flex h-full flex-col">
            <div className="flex h-9 shrink-0 items-center gap-1 border-b px-3">
              {(["canvas", "explorer"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    tab === t
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t === "canvas" ? "Canvas" : "Explorer"}
                </button>
              ))}
            </div>
            <div className="relative flex min-h-0 flex-1">
              {tab === "canvas" ? <GraphView /> : <ExplorerView />}
              {tab === "canvas" && selectedNodeId && <NodeConfigPanel />}
            </div>
          </main>
        </Panel>

        <PanelSeparator className="relative flex w-px items-center justify-center bg-border after:absolute after:inset-y-0 after:left-1/2 after:w-1 after:-translate-x-1/2">
          <div className="z-10 flex h-6 w-1 shrink-0 rounded-lg bg-border" />
        </PanelSeparator>

        <Panel
          id="chat"
          panelRef={chatRef}
          defaultSize="25%"
          minSize="15%"
          maxSize="45%"
          collapsible
          collapsedSize="0%"
          onResize={(panelSize: PanelSize) => {
            const collapsed = panelSize.asPercentage < 1
            if (collapsed !== !chatOpen) return
            setChatOpen(!collapsed)
            localStorage.setItem("cozybio:chat-open", String(!collapsed))
          }}
        >
          <aside className="flex h-full flex-col border-l">
            <div className="flex h-9 shrink-0 items-center border-b px-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Chat
            </div>
            <ChatPanel />
          </aside>
        </Panel>
      </PanelGroup>
    </div>
  )
}
