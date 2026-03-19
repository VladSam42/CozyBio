import { useEffect, useState } from "react"
import { useNavigate } from "react-router"
import { Dna, FolderOpen, Plus, Trash2 } from "lucide-react"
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
import { useBackend } from "@/hooks/use-backend"
import { useConnectionStore } from "@/stores/connection"
import { deleteProject, fetchProjects } from "@/lib/api"
import type { Project } from "@/stores/project"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { CreateWizard } from "@/components/create-wizard"

export function StartScreen() {
  useBackend()
  const httpOk = useConnectionStore((s) => s.httpOk)
  const navigate = useNavigate()
  const [projects, setProjects] = useState<Project[]>([])
  const [showWizard, setShowWizard] = useState(false)
  const [deletingProjectId, setDeletingProjectId] = useState<string | null>(null)

  useEffect(() => {
    if (!httpOk) return
    fetchProjects()
      .then((p) => setProjects(p.sort((a, b) => b.created.localeCompare(a.created))))
      .catch(console.error)
  }, [httpOk])

  if (showWizard) {
    return (
      <div className="flex h-screen items-center justify-center bg-background px-4">
        <CreateWizard onBack={() => setShowWizard(false)} />
      </div>
    )
  }

  return (
    <div className="flex h-screen flex-col items-center justify-center gap-10 bg-background px-4">
      <div className="flex flex-col items-center gap-3">
        <Dna className="size-12 text-foreground" />
        <h1 className="text-2xl font-bold tracking-tight">CozyBio</h1>
        <p className="text-sm text-muted-foreground">
          3D microscopy analysis, made simple.
        </p>
      </div>

      <div className="flex gap-3">
        <Button
          variant="outline"
          size="lg"
          className="gap-2"
          disabled={!httpOk || projects.length === 0}
          onClick={() => {
            if (projects.length) navigate(`/projects/${projects[0].id}`)
          }}
        >
          <FolderOpen className="size-4" />
          Open Recent
        </Button>
        <Button
          size="lg"
          className="gap-2"
          disabled={!httpOk}
          onClick={() => setShowWizard(true)}
        >
          <Plus className="size-4" />
          New Project
        </Button>
      </div>

      {projects.length > 0 && (
        <div className="w-full max-w-sm">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Recent Projects
          </h3>
          <ScrollArea className="max-h-56">
            <div className="flex flex-col gap-1">
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="group flex items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-muted"
                >
                  <button
                    className="flex min-w-0 flex-1 items-center gap-3"
                    onClick={() => navigate(`/projects/${p.id}`)}
                  >
                    <FolderOpen className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{p.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {new Date(p.created).toLocaleDateString()}
                      </p>
                    </div>
                  </button>
                  <button
                    className="shrink-0 rounded p-1 text-muted-foreground opacity-0 transition-all hover:text-red-500 group-hover:opacity-100"
                    onClick={() => setDeletingProjectId(p.id)}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </ScrollArea>
        </div>
      )}

      <AlertDialog
        open={!!deletingProjectId}
        onOpenChange={(open) => { if (!open) setDeletingProjectId(null) }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete project?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete &ldquo;{projects.find((p) => p.id === deletingProjectId)?.name}&rdquo; and all its data. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={async () => {
                if (!deletingProjectId) return
                const name = projects.find((p) => p.id === deletingProjectId)?.name
                try {
                  await deleteProject(deletingProjectId)
                  setProjects((prev) => prev.filter((x) => x.id !== deletingProjectId))
                  toast.success(`Deleted "${name}"`)
                } catch (e) {
                  toast.error("Failed to delete project", {
                    description: e instanceof Error ? e.message : "Unknown error",
                  })
                }
                setDeletingProjectId(null)
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {!httpOk && (
        <p className="text-xs text-muted-foreground animate-pulse">
          Connecting to backend...
        </p>
      )}
    </div>
  )
}
