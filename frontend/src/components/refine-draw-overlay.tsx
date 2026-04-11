import { useEffect, useMemo, useRef, useState } from "react"
import type { ViewerHandle } from "@/lib/viewer"

export interface DrawStart {
  itemId: string
  x: number
  y: number
  voxelPosition: number[]
}

function getAxisValue(position: number[], axes: string[], axis: string): number | null {
  const index = axes.indexOf(axis)
  if (index < 0 || index >= position.length) return null
  return position[index]
}

function toSliceIndex(position: number[], axes: string[]): number {
  return Math.round(getAxisValue(position, axes, "z") ?? 0)
}

function toPolygonVertex(position: number[], axes: string[]): [number, number] | null {
  const x = getAxisValue(position, axes, "x")
  const y = getAxisValue(position, axes, "y")
  if (x === null || y === null) return null
  return [x, y]
}

function samePoint(a: [number, number], b: [number, number]): boolean {
  return Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01
}

export function RefineDrawOverlay({
  start,
  getViewerHandle,
  axes,
  onStrokeComplete,
  onCancel,
}: {
  start: DrawStart
  getViewerHandle: () => ViewerHandle | null
  axes: string[]
  onStrokeComplete: (sliceIndex: number, vertices: number[][]) => void
  onCancel: () => void
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const initialVertex = toPolygonVertex(start.voxelPosition, axes)
  const verticesRef = useRef<[number, number][]>(initialVertex ? [initialVertex] : [])
  const sliceIndexRef = useRef<number | null>(toSliceIndex(start.voxelPosition, axes))
  const [screenPoints, setScreenPoints] = useState<[number, number][]>([[start.x, start.y]])

  useEffect(() => {
    const viewerHandle = getViewerHandle()
    if (!viewerHandle) return

    const appendPoint = (event: MouseEvent) => {
      const rect = svgRef.current?.getBoundingClientRect()
      if (!rect) return

      const localPoint: [number, number] = [
        event.clientX - rect.left,
        event.clientY - rect.top,
      ]
      setScreenPoints((points) => {
        const last = points[points.length - 1]
        if (last && samePoint(last, localPoint)) return points
        return [...points, localPoint]
      })

      const voxelPosition = viewerHandle.getMouseVoxelPosition()
      const vertex = voxelPosition ? toPolygonVertex(voxelPosition, axes) : null

      if (vertex) {
        const last = verticesRef.current[verticesRef.current.length - 1]
        if (!last || !samePoint(last, vertex)) {
          verticesRef.current = [...verticesRef.current, vertex]
        }
      }
    }

    const handleMouseMove = (event: MouseEvent) => {
      event.preventDefault()
      appendPoint(event)
    }

    const finishStroke = () => {
      const sliceIndex = sliceIndexRef.current
      const vertices = verticesRef.current

      if (sliceIndex === null || vertices.length < 3) {

        onCancel()
        return
      }
      onStrokeComplete(sliceIndex, vertices.map(([x, y]) => [x, y]))
    }

    const handleMouseUp = (event: MouseEvent) => {
      event.preventDefault()
      appendPoint(event)
      finishStroke()
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      onCancel()
    }

    window.addEventListener("mousemove", handleMouseMove)
    window.addEventListener("mouseup", handleMouseUp, { once: true })
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.removeEventListener("mousemove", handleMouseMove)
      window.removeEventListener("mouseup", handleMouseUp)
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [axes, getViewerHandle, onCancel, onStrokeComplete])

  const pathData = useMemo(() => {
    if (screenPoints.length === 0) return ""
    if (screenPoints.length === 1) {
      const [x, y] = screenPoints[0]
      return `M ${x} ${y} L ${x + 0.01} ${y + 0.01}`
    }
    return screenPoints.map(([x, y], index) =>
      `${index === 0 ? "M" : "L"} ${x} ${y}`,
    ).join(" ")
  }, [screenPoints])

  return (
    <svg
      ref={svgRef}
      data-testid="refine.drawOverlay"
      className="absolute inset-0 z-10 h-full w-full pointer-events-none"
    >
      {pathData && (
        <path
          d={pathData}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeDasharray="4 4"
          strokeLinecap="round"
          className="text-amber-500"
        />
      )}
    </svg>
  )
}
