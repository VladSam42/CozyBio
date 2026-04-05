import type { ViewSpec } from "@/stores/viewer"
import type {
  NodeOutputInfo,
  NodeTypeSchema,
  NodeInstance,
  WorkflowState,
} from "@/lib/api"

/**
 * Convert an absolute zarr_path from output_meta into an API-relative URL.
 */
export function buildZarrUrl(projectId: string, zarrPath: string): string {
  const parts = zarrPath.split("/")
  const poolIdx = parts.indexOf("pool")
  const wfIdx = parts.indexOf("workflows")
  if (poolIdx >= 0) return `/api/zarr/${projectId}/${parts.slice(poolIdx).join("/")}`
  if (wfIdx >= 0) return `/api/zarr/${projectId}/${parts.slice(wfIdx).join("/")}`
  return `/api/zarr/${projectId}/${parts.slice(-5).join("/")}`
}

/**
 * Compare two ViewSpecs structurally (same layer count, names, types).
 * If true, sources can be swapped without rebuilding the viewer.
 */
function metaFromOutput(m: Record<string, unknown> | null): ViewSpec["meta"] {
  if (!m?.axes) return undefined
  return {
    axes: m.axes as string[],
    shape: m.shape as number[],
    dtype: (m.dtype as string) ?? "uint16",
    pixel_sizes: (m.scales ?? m.pixel_sizes ?? (m.axes as string[]).map(() => 1)) as number[],
  }
}

export function canSwapSpec(a: ViewSpec, b: ViewSpec): boolean {
  if (a.layers.length !== b.layers.length) return false
  for (let i = 0; i < a.layers.length; i++) {
    if (a.layers[i].type !== b.layers[i].type) return false
  }
  return true
}

/**
 * Resolve a node's DEFAULT_VIEW template into a concrete ViewSpec by
 * reading output_meta from the workflow state for this item.
 */
export function resolveViewSpec(
  nodeId: string,
  itemId: string,
  state: WorkflowState,
  schemas: Record<string, NodeTypeSchema>,
  instances: Record<string, NodeInstance>,
  projectId: string,
): ViewSpec | null {
  const inst = instances[nodeId]
  if (!inst) return null

  const schema = schemas[inst.type]
  const item = state.items.find((i) => i.id === itemId)
  if (!item) return null

  const template = schema?.default_view
  if (!template) {
    // Backward compat: single-layer from this cell's output_meta
    const cell = item.cells[nodeId]
    const meta = cell?.output_meta
    const zarrPath = meta?.zarr_path as string | undefined
    if (!zarrPath) return null
    return {
      layers: [{ name: `${itemId}/${nodeId}`, url: buildZarrUrl(projectId, zarrPath), type: "image" }],
      meta: metaFromOutput(meta as Record<string, unknown>),
    }
  }

  const layers: ViewSpec["layers"] = []
  let imageMeta: Record<string, unknown> | null = null
  let labelsNumLabels: number | undefined

  for (const tmpl of template.layers) {
    const [kind, key] = tmpl.ref.split(".")

    let zarrPath: string | undefined
    let layerMeta: Record<string, unknown> | null = null

    if (kind === "output") {
      const cell = item.cells[nodeId]
      layerMeta = cell?.output_meta ?? null
      zarrPath = layerMeta?.zarr_path as string | undefined
    } else if (kind === "input") {
      const inputRef = inst.inputs?.[key]
      const upstreamNodeId =
        inputRef && typeof inputRef === "object" && "node" in (inputRef as Record<string, unknown>)
          ? (inputRef as { node: string }).node
          : null
      if (!upstreamNodeId) {
        if (tmpl.optional) continue
        return null
      }
      const upstreamCell = item.cells[upstreamNodeId]
      layerMeta = upstreamCell?.output_meta ?? null
      zarrPath = layerMeta?.zarr_path as string | undefined
    }

    if (!zarrPath) {
      if (tmpl.optional) continue
      return null
    }
    layers.push({ name: tmpl.name, url: buildZarrUrl(projectId, zarrPath), type: tmpl.type })

    if (tmpl.type === "image" && !imageMeta && layerMeta) {
      imageMeta = layerMeta
    }
    if (tmpl.type === "labels" && layerMeta && typeof layerMeta.num_labels === "number") {
      labelsNumLabels = layerMeta.num_labels as number
    }
  }

  if (layers.length === 0) return null

  const meta = metaFromOutput(imageMeta)
  if (meta && labelsNumLabels !== undefined) meta.numLabels = labelsNumLabels
  return { layers, meta }
}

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
    ? buildZarrUrl(projectId, zarrPath)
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
