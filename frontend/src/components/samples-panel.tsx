import { Grid3X3 } from "lucide-react"

export function SamplesPanel() {
  return (
    <div className="flex h-full flex-col border-r bg-background">
      <div className="flex h-8 shrink-0 items-center border-b px-3">
        <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
          Workflow Table
        </span>
      </div>
      <div className="flex flex-1 items-center justify-center p-4 text-center">
        <div className="flex flex-col items-center gap-2 text-muted-foreground">
          <Grid3X3 className="size-8 opacity-30" />
          <p className="max-w-[140px] text-[11px] leading-relaxed">
            Drag samples from the tree to create a workflow
          </p>
        </div>
      </div>
    </div>
  )
}
