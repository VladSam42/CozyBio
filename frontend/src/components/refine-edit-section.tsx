import { useCallback } from "react"
import { useRefineStore } from "@/stores/refine"
import { useProjectStore } from "@/stores/project"
import { useWorkflowStore } from "@/stores/workflow"
import { useHandle } from "@/hooks/use-handle"
import { Button } from "@/components/ui/button"

export function RefineEditSection() {
  const active = useRefineStore((s) => s.active)
  const selectedSegmentId = useRefineStore((s) => s.selectedSegmentId)
  const trainableCount = useRefineStore((s) => s.trainableCount)
  const threshold = useRefineStore((s) => s.threshold)
  const minImages = useRefineStore((s) => s.minImages)
  const correctedItems = useRefineStore((s) => s.correctedItems)
  const round = useRefineStore((s) => s.round)

  const projectId = useProjectStore((s) => s.currentProject?.id)
  const activeWorkflowId = useWorkflowStore((s) => s.activeWorkflowId)

  const handleDone = useCallback(async () => {
    if (!projectId || !activeWorkflowId) return
    await useRefineStore.getState().done(projectId, activeWorkflowId)
  }, [projectId, activeWorkflowId])

  useHandle("refine.done", "Exit edit mode", handleDone, active)

  if (!active) return null

  const progress = Math.min((trainableCount / threshold) * 100, 100)
  const itemEntries = Object.entries(correctedItems)
  const correctedImageCount = itemEntries.filter(([, v]) => v.total > 0).length

  return (
    <div data-testid="refine.editSection" className="border-b bg-amber-500/5 p-3">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-amber-600">
        Edit {round > 0 ? `(round ${round})` : ""}
      </p>

      <div className="mb-2 rounded border bg-background/70 px-2 py-1.5">
        <p className="text-[10px] font-medium text-muted-foreground">
          Selected segment
        </p>
        <p className="text-[12px] tabular-nums">
          {selectedSegmentId ?? "None"}
        </p>
      </div>

      {/* Progress */}
      <div data-testid="refine.progress" className="mb-2">
        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-amber-500 transition-all"
            style={{ width: `${progress}%` }}
          />
        </div>
        <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
          {trainableCount} / {threshold} trainable corrections
        </p>
        <p className="text-[10px] text-muted-foreground">
          Add or edit at least {threshold} objects across {minImages}+ images
          before improving.
        </p>
      </div>

      {/* Session summary */}
      {itemEntries.length > 0 && (
        <div data-testid="refine.sessionSummary" className="mb-2 space-y-0.5">
          <p className="text-[10px] font-medium text-muted-foreground">This session</p>
          {itemEntries.map(([itemId, counts]) => (
            <div key={itemId} className="flex justify-between text-[11px]">
              <span className="truncate text-muted-foreground">{itemId}</span>
              <span className="tabular-nums">
                {counts.total} correction{counts.total !== 1 ? "s" : ""}
              </span>
            </div>
          ))}
          <p className="text-[10px] text-muted-foreground">
            {correctedImageCount} image{correctedImageCount !== 1 ? "s" : ""} corrected
          </p>
        </div>
      )}

      {/* Done */}
      <Button
        size="sm"
        variant="outline"
        className="w-full"
        data-testid="refine.done"
        onClick={handleDone}
      >
        Done
      </Button>
    </div>
  )
}
