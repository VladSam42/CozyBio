import { useState } from "react"
import { useNavigate } from "react-router"
import { ArrowLeft, FolderOpen, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toast } from "sonner"
import { createProject, browseForPath } from "@/lib/api"

export function CreateWizard({ onBack }: { onBack: () => void }) {
  const navigate = useNavigate()
  const [name, setName] = useState("")
  const [location, setLocation] = useState("")
  const [creating, setCreating] = useState(false)
  const [browsing, setBrowsing] = useState(false)

  const slug = name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "")
  const previewPath = location
    ? `${location}/${slug}/`
    : `~/.cozybio/projects/${slug}/`

  const handleBrowse = async () => {
    setBrowsing(true)
    try {
      const path = await browseForPath("directory")
      if (path) setLocation(path)
    } finally {
      setBrowsing(false)
    }
  }

  const handleCreate = async () => {
    if (!name.trim()) return
    setCreating(true)
    try {
      const project = await createProject(
        name.trim(),
        location || undefined,
      )
      navigate(`/projects/${project.id}`)
    } catch (e) {
      toast.error("Failed to create project", {
        description: e instanceof Error ? e.message : "Unknown error",
      })
      setCreating(false)
    }
  }

  return (
    <div className="flex w-full max-w-md flex-col gap-6">
      <div>
        <h2 className="text-lg font-semibold">Create New Project</h2>
        <p className="text-sm text-muted-foreground">
          Give your project a name to get started.
        </p>
      </div>

      <div className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor="wizard-name">Project Name</Label>
          <Input
            id="wizard-name"
            placeholder="e.g. Tumor Organoids Exp 1"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleCreate()}
            autoFocus
          />
        </div>

        <div className="grid gap-2">
          <Label htmlFor="wizard-location">
            Location{" "}
            <span className="font-normal text-muted-foreground">(optional)</span>
          </Label>
          <div className="flex gap-1.5">
            <Input
              id="wizard-location"
              className="flex-1 text-sm"
              placeholder="~/.cozybio/projects/"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
            <Button
              variant="outline"
              size="sm"
              className="h-9 gap-1 px-2"
              disabled={browsing}
              onClick={handleBrowse}
            >
              {browsing ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <FolderOpen className="size-3.5" />
              )}
              Browse
            </Button>
          </div>
          {slug && (
            <p className="truncate text-xs text-muted-foreground">
              Will be created at: {previewPath}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft className="size-4" />
          Back
        </Button>
        <Button disabled={!name.trim() || creating} onClick={handleCreate}>
          {creating && <Loader2 className="size-4 animate-spin" />}
          Create Project
        </Button>
      </div>
    </div>
  )
}
