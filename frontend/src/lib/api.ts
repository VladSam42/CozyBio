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
