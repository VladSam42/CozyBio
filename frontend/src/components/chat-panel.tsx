import { MessageSquare } from "lucide-react"

export function ChatPanel() {
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground">
        <MessageSquare className="size-10 opacity-40" />
        <p className="text-sm">Agent conversation will appear here</p>
      </div>
      <div className="border-t p-3">
        <div className="flex items-center gap-2">
          <input
            type="text"
            placeholder="Ask CozyBio..."
            disabled
            className="h-9 flex-1 rounded-lg border bg-muted/50 px-3 text-sm placeholder:text-muted-foreground/60"
          />
        </div>
      </div>
    </div>
  )
}
