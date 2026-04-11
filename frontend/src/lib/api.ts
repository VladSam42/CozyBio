import type { Project, PoolSample } from "@/stores/project"

export async function fetchHealth(): Promise<boolean> {
  try {
    const res = await fetch("/api/health")
    return res.ok
  } catch {
    return false
  }
}

export async function fetchProjects(): Promise<Project[]> {
  const res = await fetch("/api/projects")
  if (!res.ok) throw new Error("Failed to fetch projects")
  return res.json()
}

export async function fetchProject(id: string): Promise<Project> {
  const res = await fetch(`/api/projects/${id}`)
  if (!res.ok) throw new Error(`Failed to fetch project ${id}`)
  return res.json()
}

export async function createProject(
  name: string,
  location?: string,
): Promise<Project> {
  const body: Record<string, string> = { name }
  if (location) body.location = location
  const res = await fetch("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Failed to create project")
  }
  return res.json()
}

// ---------------------------------------------------------------------------
// Project actions
// ---------------------------------------------------------------------------

export async function deleteProject(projectId: string): Promise<void> {
  const res = await fetch(`/api/projects/${projectId}`, { method: "DELETE" })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Failed to delete project")
  }
}

export async function openProjectFolder(projectId: string): Promise<void> {
  await fetch(`/api/projects/${projectId}/open-folder`, { method: "POST" })
}

// ---------------------------------------------------------------------------
// Node types
// ---------------------------------------------------------------------------

export interface NodeTypeSchema {
  type: string
  category: string
  description: string
  inputs: Record<string, Record<string, [string, Record<string, unknown>]>>
  outputs: string[]
  function: string
  resources: Record<string, number>
  default_view?: {
    layers: Array<{
      name: string
      type: "image" | "labels"
      ref: string
      optional?: boolean
    }>
  }
}

export async function fetchNodeTypes(): Promise<Record<string, NodeTypeSchema>> {
  const res = await fetch("/api/node-types")
  if (!res.ok) throw new Error("Failed to fetch node types")
  return res.json()
}

// ---------------------------------------------------------------------------
// Node instances
// ---------------------------------------------------------------------------

export interface NodeInstance {
  id: string
  type: string
  params: Record<string, unknown>
  inputs: Record<string, unknown>
  name?: string | null
  position?: { x: number; y: number } | null
  status?: string
  cache_key?: string | null
  output_meta?: Record<string, unknown> | null
  error?: string | null
}

export interface Diagnostic {
  id: string
  node_id: string
  severity: "error" | "warning" | "info"
  code: string
  message: string
}

export async function fetchNodes(
  projectId: string,
): Promise<{ nodes: NodeInstance[]; diagnostics: Diagnostic[] }> {
  const res = await fetch(`/api/projects/${projectId}/nodes`)
  if (!res.ok) throw new Error("Failed to fetch nodes")
  return res.json()
}

export async function createNode(
  projectId: string,
  data: NodeInstance,
): Promise<NodeInstance> {
  const res = await fetch(`/api/projects/${projectId}/nodes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Failed to create node")
  }
  return res.json()
}

export async function updateNode(
  projectId: string,
  nodeId: string,
  data: {
    params?: Record<string, unknown>
    inputs?: Record<string, unknown>
    name?: string | null
    position?: { x: number; y: number }
  },
): Promise<NodeInstance> {
  const res = await fetch(`/api/projects/${projectId}/nodes/${nodeId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Failed to update node")
  }
  return res.json()
}

export async function deleteNode(
  projectId: string,
  nodeId: string,
): Promise<void> {
  const res = await fetch(`/api/projects/${projectId}/nodes/${nodeId}`, {
    method: "DELETE",
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Failed to delete node")
  }
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

export interface RunResult {
  started: boolean
  errors?: Diagnostic[]
}

export async function runGraph(projectId: string): Promise<RunResult> {
  const res = await fetch(`/api/projects/${projectId}/run`, { method: "POST" })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Execution failed")
  }
  return res.json()
}

// ---------------------------------------------------------------------------
// Browse (native OS dialog)
// ---------------------------------------------------------------------------

export async function browseForPath(
  mode: "directory" | "file" = "directory",
): Promise<string | null> {
  const res = await fetch("/api/browse", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
  })
  if (!res.ok) return null
  const data = await res.json()
  return data.path ?? null
}

// ---------------------------------------------------------------------------
// Inspect
// ---------------------------------------------------------------------------

export interface InspectResult {
  type: "file" | "directory"
  name?: string
  path?: string
  shape?: number[]
  dims?: string[]
  dtype?: string
  pixel_sizes?: Record<string, number | null>
  channel_names?: string[] | null
  file_count?: number
  files?: string[]
  sample?: InspectResult
}

export async function inspectPath(
  projectId: string,
  path: string,
): Promise<InspectResult> {
  const res = await fetch(`/api/projects/${projectId}/inspect`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Inspect failed")
  }
  return res.json()
}

// ---------------------------------------------------------------------------
// Pool
// ---------------------------------------------------------------------------

export interface PoolFolder {
  id: string
  name: string
}

export interface PoolData {
  samples: PoolSample[]
  folders: PoolFolder[]
  assignments: Record<string, string>
}

export async function fetchPool(projectId: string): Promise<PoolData> {
  const res = await fetch(`/api/projects/${projectId}/pool`)
  if (!res.ok) throw new Error("Failed to fetch pool")
  return res.json()
}

export async function fetchPoolSamples(
  projectId: string,
): Promise<PoolSample[]> {
  const data = await fetchPool(projectId)
  return data.samples
}

export async function importPoolFile(
  projectId: string,
  file: File,
): Promise<PoolSample> {
  const form = new FormData()
  form.append("file", file)
  const res = await fetch(`/api/projects/${projectId}/pool/import`, {
    method: "POST",
    body: form,
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Import failed")
  }
  return res.json()
}

export async function deletePoolSample(
  projectId: string,
  sampleId: string,
): Promise<void> {
  const res = await fetch(`/api/projects/${projectId}/pool/${sampleId}`, {
    method: "DELETE",
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Failed to delete sample")
  }
}

export async function deletePoolSamples(
  projectId: string,
  sampleIds: string[],
): Promise<void> {
  const res = await fetch(`/api/projects/${projectId}/pool/delete-batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sample_ids: sampleIds }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Failed to delete samples")
  }
}

// ---------------------------------------------------------------------------
// Pool folders
// ---------------------------------------------------------------------------

export async function createPoolFolder(
  projectId: string,
  name: string,
): Promise<PoolFolder> {
  const res = await fetch(`/api/projects/${projectId}/pool/folders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  })
  if (!res.ok) throw new Error("Failed to create folder")
  return res.json()
}

export async function renamePoolFolder(
  projectId: string,
  folderId: string,
  name: string,
): Promise<void> {
  const res = await fetch(
    `/api/projects/${projectId}/pool/folders/${folderId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    },
  )
  if (!res.ok) throw new Error("Failed to rename folder")
}

export async function deletePoolFolder(
  projectId: string,
  folderId: string,
): Promise<void> {
  const res = await fetch(
    `/api/projects/${projectId}/pool/folders/${folderId}`,
    { method: "DELETE" },
  )
  if (!res.ok) throw new Error("Failed to delete folder")
}

export async function moveSampleToFolder(
  projectId: string,
  sampleId: string,
  folderId: string | null,
): Promise<void> {
  const res = await fetch(
    `/api/projects/${projectId}/pool/${sampleId}/folder`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder_id: folderId }),
    },
  )
  if (!res.ok) throw new Error("Failed to move sample")
}

// ---------------------------------------------------------------------------
// Node output
// ---------------------------------------------------------------------------

export interface NodeOutputInfo {
  axes: string[]
  shape: number[]
  dtype: string
  pixel_sizes: Record<string, number>
  chunks: number[]
}

export async function fetchNodeOutput(
  projectId: string,
  nodeId: string,
): Promise<NodeOutputInfo> {
  const res = await fetch(`/api/projects/${projectId}/outputs/${nodeId}`)
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "No output found")
  }
  return res.json()
}

// ---------------------------------------------------------------------------
// Workflows
// ---------------------------------------------------------------------------

export interface WorkflowSummary {
  id: string
  name: string
  created: string
}

export interface WorkflowColumn {
  node_id: string
  type: string
  name: string | null
}

export interface CellState {
  status: "idle" | "running" | "complete" | "cached" | "error"
  has_thumb: boolean
  has_overrides: boolean
  output_meta: Record<string, unknown> | null
  error?: string | null
  cache_key?: string | null
}

export interface WorkItem {
  id: string
  sample_id: string
  sub_index: number | null
  cells: Record<string, CellState>
}

export interface WorkflowState {
  id: string
  name: string
  created: string
  sample_ids: string[]
  columns: WorkflowColumn[]
  items: WorkItem[]
}

export interface RunScope {
  scope?: "all" | "item" | "column" | "cell"
  item_id?: string
  node_id?: string
  skip_cache?: boolean
}

export type UpdateNodeData = {
  params?: Record<string, unknown>
  inputs?: Record<string, unknown>
  name?: string | null
  position?: { x: number; y: number }
}

export async function createWorkflow(
  projectId: string,
  sampleIds: string[],
  name?: string,
): Promise<WorkflowState> {
  const body: Record<string, unknown> = { sample_ids: sampleIds }
  if (name) body.name = name
  const res = await fetch(`/api/projects/${projectId}/workflows`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Failed to create workflow")
  }
  return res.json()
}

export async function fetchWorkflows(
  projectId: string,
): Promise<WorkflowSummary[]> {
  const res = await fetch(`/api/projects/${projectId}/workflows`)
  if (!res.ok) throw new Error("Failed to fetch workflows")
  return res.json()
}

export async function fetchWorkflowState(
  projectId: string,
  workflowId: string,
): Promise<WorkflowState> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}`,
  )
  if (!res.ok) throw new Error("Failed to fetch workflow state")
  return res.json()
}

export async function renameWorkflow(
  projectId: string,
  workflowId: string,
  name: string,
): Promise<void> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    },
  )
  if (!res.ok) throw new Error("Failed to rename workflow")
}

export async function deleteWorkflow(
  projectId: string,
  workflowId: string,
): Promise<void> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}`,
    { method: "DELETE" },
  )
  if (!res.ok) throw new Error("Failed to delete workflow")
}

export async function addWorkflowSamples(
  projectId: string,
  workflowId: string,
  sampleIds: string[],
): Promise<void> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}/samples`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sample_ids: sampleIds }),
    },
  )
  if (!res.ok) throw new Error("Failed to add samples to workflow")
}

export async function removeWorkflowSample(
  projectId: string,
  workflowId: string,
  sampleId: string,
): Promise<void> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}/samples/${sampleId}`,
    { method: "DELETE" },
  )
  if (!res.ok) throw new Error("Failed to remove sample from workflow")
}

export async function fetchWorkflowNodes(
  projectId: string,
  workflowId: string,
): Promise<{ nodes: NodeInstance[]; diagnostics: Diagnostic[] }> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}/nodes`,
  )
  if (!res.ok) throw new Error("Failed to fetch workflow nodes")
  return res.json()
}

export async function createWorkflowNode(
  projectId: string,
  workflowId: string,
  data: NodeInstance,
): Promise<NodeInstance> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}/nodes`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    },
  )
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Failed to create workflow node")
  }
  return res.json()
}

export async function updateWorkflowNode(
  projectId: string,
  workflowId: string,
  nodeId: string,
  data: UpdateNodeData,
): Promise<NodeInstance> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}/nodes/${nodeId}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    },
  )
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Failed to update workflow node")
  }
  return res.json()
}

export async function deleteWorkflowNode(
  projectId: string,
  workflowId: string,
  nodeId: string,
): Promise<void> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}/nodes/${nodeId}`,
    { method: "DELETE" },
  )
  if (!res.ok) throw new Error("Failed to delete workflow node")
}

export async function runWorkflow(
  projectId: string,
  workflowId: string,
  scope?: RunScope,
): Promise<RunResult> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}/run`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(scope ?? {}),
    },
  )
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Workflow execution failed")
  }
  return res.json()
}

export async function cancelWorkflow(
  projectId: string,
  workflowId: string,
): Promise<void> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}/cancel`,
    { method: "POST" },
  )
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || "Failed to cancel workflow")
  }
}

export async function setOverride(
  projectId: string,
  workflowId: string,
  itemId: string,
  nodeId: string,
  params: Record<string, unknown>,
): Promise<void> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}/items/${itemId}/overrides/${nodeId}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ params }),
    },
  )
  if (!res.ok) throw new Error("Failed to set override")
}

export async function fetchOverrides(
  projectId: string,
  workflowId: string,
  itemId: string,
): Promise<Record<string, Record<string, unknown>>> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}/items/${itemId}/overrides`,
  )
  if (!res.ok) throw new Error("Failed to fetch overrides")
  return res.json()
}

export async function clearOverride(
  projectId: string,
  workflowId: string,
  itemId: string,
  nodeId: string,
): Promise<void> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}/items/${itemId}/overrides/${nodeId}`,
    { method: "DELETE" },
  )
  if (!res.ok) throw new Error("Failed to clear override")
}

// ---------------------------------------------------------------------------
// Measurements
// ---------------------------------------------------------------------------

export interface TableData {
  columns: string[]
  rows: (number | string | null)[][]
}

export async function fetchTableData(
  projectId: string,
  workflowId: string,
  itemId: string,
  nodeId: string,
): Promise<TableData> {
  const res = await fetch(
    `/api/projects/${projectId}/workflows/${workflowId}/items/${itemId}/${nodeId}/table`,
  )
  if (!res.ok) throw new Error("Failed to fetch table data")
  return res.json()
}

export function getExportUrl(
  projectId: string,
  workflowId: string,
  nodeId: string,
): string {
  return `/api/projects/${projectId}/workflows/${workflowId}/export/${nodeId}`
}

export function getItemCsvUrl(
  projectId: string,
  workflowId: string,
  itemId: string,
  nodeId: string,
): string {
  return `/api/projects/${projectId}/workflows/${workflowId}/items/${itemId}/${nodeId}/measurements.csv`
}

// ---------------------------------------------------------------------------
// Refine (Edit mode)
// ---------------------------------------------------------------------------

const refineBase = (projectId: string, wfId: string) =>
  `/api/projects/${projectId}/workflows/${wfId}/refine`

export async function startRefine(
  projectId: string, wfId: string, nodeId: string,
): Promise<Record<string, unknown>> {
  const res = await fetch(`${refineBase(projectId, wfId)}/${nodeId}/start`, { method: "POST" })
  if (!res.ok) throw new Error("Failed to start refine session")
  return res.json()
}

export async function doneRefine(
  projectId: string, wfId: string, nodeId: string,
): Promise<void> {
  const res = await fetch(`${refineBase(projectId, wfId)}/${nodeId}/done`, { method: "POST" })
  if (!res.ok) throw new Error("Failed to end refine session")
}

export async function correctRefine(
  projectId: string, wfId: string, nodeId: string, itemId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = await fetch(
    `${refineBase(projectId, wfId)}/${nodeId}/items/${itemId}/correct`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  )
  if (!res.ok) throw new Error("Correction failed")
  return res.json()
}

export async function getRefineState(
  projectId: string, wfId: string, nodeId: string,
): Promise<Record<string, unknown>> {
  const res = await fetch(`${refineBase(projectId, wfId)}/${nodeId}/state`)
  if (!res.ok) throw new Error("Failed to fetch refine state")
  return res.json()
}
