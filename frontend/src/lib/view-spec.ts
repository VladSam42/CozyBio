import type { ViewSpec } from "@/stores/viewer"
import type { NodeOutputInfo } from "@/lib/api"

/**
 * Build a ViewSpec for a node output. Handles both zero-copy nodes
 * (which have a zarr_path in output_meta) and regular write-nodes.
 */
export function buildNodeViewSpec(
  projectId: string,
  nodeId: string,
  info: NodeOutputInfo,
  outputMeta?: Record<string, unknown> | null,
): ViewSpec {
  const zarrPath = outputMeta?.zarr_path as string | undefined
  const url = zarrPath
    ? `/api/zarr/${projectId}/${zarrPath.split("/").slice(-3).join("/")}`
    : `/api/zarr/${projectId}/outputs/${nodeId}/data.zarr`
  return {
    layers: [{ name: nodeId, url, type: "image" }],
    meta: {
      axes: info.axes,
      shape: info.shape,
      dtype: info.dtype,
      pixel_sizes: info.axes.map((a) => info.pixel_sizes[a] ?? 1),
    },
  }
}
