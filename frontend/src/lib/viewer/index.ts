export type { ViewerHandle, RenderingParams, ViewerLayout } from "./types"
import { createNeuroglancerViewer } from "./neuroglancer"
import { createFlatViewer } from "./flat"
import type { ViewerHandle } from "./types"

export function createViewer(target: HTMLElement, axes: string[]): ViewerHandle {
  return axes.includes("z")
    ? createNeuroglancerViewer(target)
    : createFlatViewer(target)
}
