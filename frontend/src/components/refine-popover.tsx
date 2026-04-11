import { useCallback, useEffect, useRef } from "react";
import { Trash2, PenLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useHandle } from "@/hooks/use-handle";
import type { PopoverTarget } from "@/stores/refine";

export function RefinePopover({
  target,
  onRemove,
  onDismiss,
}: {
  target: PopoverTarget;
  onRemove: () => Promise<void> | void;
  onDismiss: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Click-away dismissal
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onDismiss();
      }
    };
    const id = requestAnimationFrame(() => window.addEventListener("mousedown", handler, true));
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("mousedown", handler, true);
    };
  }, [onDismiss]);

  const handleRemove = useCallback(async () => {
    await onRemove();
  }, [onRemove]);

  useHandle("refine.removeSegment", `Remove segment ${target.segmentId}`, handleRemove, true);

  return (
    <div
      ref={ref}
      data-testid="refine.popover"
      className="absolute z-20 flex flex-col gap-0.5 rounded-lg border bg-popover p-1 shadow-md"
      style={{ left: target.x, top: target.y, transform: "translate(-50%, 8px)" }}
    >
      <p className="px-2 py-0.5 text-[10px] text-muted-foreground">Object {target.segmentId}</p>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 justify-start gap-2 px-2 text-xs"
        data-testid="refine.popover.remove"
        onClick={handleRemove}
      >
        <Trash2 className="size-3.5" />
        Remove
      </Button>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 justify-start gap-2 px-2 text-xs"
            data-testid="refine.popover.editBoundary"
            disabled
          >
            <PenLine className="size-3.5" />
            Edit boundary
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">Coming in Stage 4</TooltipContent>
      </Tooltip>
    </div>
  );
}
