import { useProjectStore } from "@/stores/project"

export function ProjectPanel() {
  const project = useProjectStore((s) => s.currentProject)

  if (!project) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-xs text-muted-foreground">
        No project loaded
      </div>
    )
  }

  return (
    <div className="p-3">
      <h3 className="truncate text-sm font-medium">{project.name}</h3>
      <p className="text-xs text-muted-foreground">
        {project.data_files.length} data files
      </p>
    </div>
  )
}
