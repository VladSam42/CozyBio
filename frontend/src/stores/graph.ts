import { create } from "zustand"
import type { Node, Edge } from "@xyflow/react"
import {
  fetchNodeTypes,
  fetchNodes,
  createNode as apiCreateNode,
  updateNode as apiUpdateNode,
  deleteNode as apiDeleteNode,
  runGraph as apiRunGraph,
  runWorkflow as apiRunWorkflow,
  fetchWorkflowNodes,
  createWorkflowNode,
  updateWorkflowNode,
  deleteWorkflowNode,
  type NodeTypeSchema,
  type NodeInstance,
} from "@/lib/api"
import { toast } from "sonner"
import { useDiagnosticsStore } from "@/stores/diagnostics"
import { useViewerStore } from "@/stores/viewer"
import { buildNodeViewSpec } from "@/lib/view-spec"
import { useProjectStore } from "@/stores/project"
import { useWorkflowStore } from "@/stores/workflow"

export type NodeStatus = "idle" | "running" | "complete" | "cached" | "error"

interface GraphState {
  nodes: Node[]
  edges: Edge[]
  selectedNodeId: string | null
  nodeStatuses: Record<string, NodeStatus>
  nodeSchemas: Record<string, NodeTypeSchema>
  nodeInstances: Record<string, NodeInstance>
  nodeProgress: Record<string, { step: number; total: number; message?: string }>
  running: boolean

  fetchNodeTypes: () => Promise<void>
  fetchNodes: (projectId: string, workflowId?: string) => Promise<void>
  addNode: (projectId: string, type: string, workflowId?: string) => Promise<void>
  updateNodeParams: (
    projectId: string,
    nodeId: string,
    params: Record<string, unknown>,
    workflowId?: string,
  ) => Promise<void>
  updateNodeName: (
    projectId: string,
    nodeId: string,
    name: string,
    workflowId?: string,
  ) => Promise<void>
  updateNodePosition: (
    projectId: string,
    nodeId: string,
    position: { x: number; y: number },
    workflowId?: string,
  ) => Promise<void>
  updateNodeInputs: (
    projectId: string,
    nodeId: string,
    inputs: Record<string, unknown>,
    workflowId?: string,
  ) => Promise<void>
  removeNode: (projectId: string, nodeId: string, workflowId?: string) => Promise<void>
  setSelectedNode: (nodeId: string | null) => void
  setNodes: (nodes: Node[]) => void
  setEdges: (edges: Edge[]) => void
  rerunNode: (projectId: string, nodeId: string, workflowId?: string) => Promise<void>
  runGraph: (projectId: string) => Promise<void>
  handleWsEvent: (event: Record<string, unknown>) => void
}

let _nodeCounter = 0

function instanceToFlowNode(inst: NodeInstance, index: number): Node {
  return {
    id: inst.id,
    type: "cozyNode",
    position: inst.position ?? {
      x: 80 + (index % 4) * 280,
      y: 80 + Math.floor(index / 4) * 160,
    },
    data: {
      label: inst.type,
      name: inst.name ?? null,
      nodeType: inst.type,
    },
  }
}

function buildEdges(instances: NodeInstance[]): Edge[] {
  const edges: Edge[] = []
  for (const inst of instances) {
    for (const [key, val] of Object.entries(inst.inputs ?? {})) {
      if (val && typeof val === "object" && "node" in (val as Record<string, unknown>)) {
        const ref = val as { node: string }
        edges.push({
          id: `${ref.node}->${inst.id}:${key}`,
          source: ref.node,
          target: inst.id,
          targetHandle: key,
          type: "smoothstep",
        })
      }
    }
  }
  return edges
}

function omit<T extends Record<string, unknown>>(obj: T, key: string): T {
  const copy = { ...obj }
  delete copy[key]
  return copy
}

export const useGraphStore = create<GraphState>((set, get) => ({
  nodes: [],
  edges: [],
  selectedNodeId: null,
  nodeStatuses: {},
  nodeSchemas: {},
  nodeInstances: {},
  nodeProgress: {},
  running: false,

  async fetchNodeTypes() {
    const schemas = await fetchNodeTypes()
    set({ nodeSchemas: schemas })
  },

  async fetchNodes(projectId: string, workflowId?: string) {
    const { nodes: instances, diagnostics } = workflowId
      ? await fetchWorkflowNodes(projectId, workflowId)
      : await fetchNodes(projectId)

    const backendDiags = diagnostics.map(({ node_id, ...rest }) => ({
      ...rest,
      nodeId: node_id,
    }))
    useDiagnosticsStore.getState().setItems(backendDiags)

    const byId: Record<string, NodeInstance> = {}
    const statuses: Record<string, NodeStatus> = {}
    const flowNodes: Node[] = []
    let maxCounter = 0
    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i]
      byId[inst.id] = inst
      flowNodes.push(instanceToFlowNode(inst, i))
      if (inst.status === "complete" || inst.status === "error") {
        statuses[inst.id] = inst.status as NodeStatus
      }
      const m = inst.id.match(/_(\d+)$/)
      if (m) maxCounter = Math.max(maxCounter, Number(m[1]))
    }
    _nodeCounter = maxCounter
    set({
      nodes: flowNodes,
      nodeInstances: byId,
      nodeStatuses: statuses,
      edges: buildEdges(instances),
    })
  },

  async addNode(projectId: string, type: string, workflowId?: string) {
    _nodeCounter++
    const id = `${type.toLowerCase()}_${_nodeCounter}`
    const inst: NodeInstance = { id, type, params: {}, inputs: {} }

    const schema = get().nodeSchemas[type]
    if (schema) {
      for (const [key, [, opts]] of Object.entries(schema.inputs.optional ?? {})) {
        if (opts && "default" in opts) {
          inst.params[key] = opts.default as unknown
        }
      }
    }

    if (workflowId) {
      await createWorkflowNode(projectId, workflowId, inst)
    } else {
      await apiCreateNode(projectId, inst)
    }

    set((s) => ({
      nodeInstances: { ...s.nodeInstances, [id]: inst },
      nodes: [...s.nodes, instanceToFlowNode(inst, s.nodes.length)],
      selectedNodeId: id,
    }))

    if (workflowId) {
      useWorkflowStore.getState().refreshState(projectId)
    }
  },

  async updateNodeParams(projectId, nodeId, params, workflowId?) {
    const updated = workflowId
      ? await updateWorkflowNode(projectId, workflowId, nodeId, { params })
      : await apiUpdateNode(projectId, nodeId, { params })
    set((s) => ({
      nodeInstances: { ...s.nodeInstances, [nodeId]: updated },
      nodeStatuses: { ...s.nodeStatuses, [nodeId]: "idle" },
    }))
  },

  async updateNodeName(projectId, nodeId, name, workflowId?) {
    const updated = workflowId
      ? await updateWorkflowNode(projectId, workflowId, nodeId, { name })
      : await apiUpdateNode(projectId, nodeId, { name })
    set((s) => ({
      nodeInstances: { ...s.nodeInstances, [nodeId]: updated },
      nodes: s.nodes.map((n) =>
        n.id === nodeId
          ? { ...n, data: { ...n.data, name: updated.name ?? null } }
          : n,
      ),
    }))
  },

  async updateNodePosition(projectId, nodeId, position, workflowId?) {
    if (workflowId) {
      await updateWorkflowNode(projectId, workflowId, nodeId, { position })
    } else {
      await apiUpdateNode(projectId, nodeId, { position })
    }
  },

  async updateNodeInputs(projectId, nodeId, inputs, workflowId?) {
    set((s) => ({
      nodeInstances: {
        ...s.nodeInstances,
        [nodeId]: { ...s.nodeInstances[nodeId], inputs },
      },
    }))
    const updated = workflowId
      ? await updateWorkflowNode(projectId, workflowId, nodeId, { inputs })
      : await apiUpdateNode(projectId, nodeId, { inputs })
    set((s) => ({
      nodeInstances: { ...s.nodeInstances, [nodeId]: updated },
    }))
    if (workflowId) {
      useWorkflowStore.getState().refreshState(projectId)
    }
  },

  async removeNode(projectId, nodeId, workflowId?) {
    if (workflowId) {
      await deleteWorkflowNode(projectId, workflowId, nodeId)
    } else {
      await apiDeleteNode(projectId, nodeId)
    }
    set((s) => {
      const remaining = { ...s.nodeInstances }
      delete remaining[nodeId]
      return {
        nodes: s.nodes.filter((n) => n.id !== nodeId),
        edges: s.edges.filter(
          (e) => e.source !== nodeId && e.target !== nodeId,
        ),
        nodeInstances: remaining,
        selectedNodeId: s.selectedNodeId === nodeId ? null : s.selectedNodeId,
      }
    })
    if (workflowId) {
      useWorkflowStore.getState().refreshState(projectId)
    }
  },

  setSelectedNode(nodeId) {
    set({ selectedNodeId: nodeId })
  },

  setNodes(nodes) {
    set({ nodes })
  },

  setEdges(edges) {
    set({ edges })
  },

  async rerunNode(projectId, nodeId, workflowId?) {
    const inst = get().nodeInstances[nodeId]
    if (!inst) return
    if (workflowId) {
      await updateWorkflowNode(projectId, workflowId, nodeId, { params: inst.params })
      await apiRunWorkflow(projectId, workflowId, { scope: "column", node_id: nodeId, skip_cache: true })
    } else {
      await apiUpdateNode(projectId, nodeId, { params: inst.params })
      set((s) => ({
        nodeInstances: { ...s.nodeInstances, [nodeId]: { ...inst, status: "idle", cache_key: null, output_meta: null, error: null } },
        nodeStatuses: { ...s.nodeStatuses, [nodeId]: "idle" },
      }))
      await get().runGraph(projectId)
    }
  },

  async runGraph(projectId) {
    set({ running: true })
    try {
      const result = await apiRunGraph(projectId)
      if (!result.started) {
        set({ running: false })
        if (result.errors) {
          useDiagnosticsStore.getState().setItems(
            result.errors.map((d) => ({ ...d, nodeId: d.node_id })),
          )
        }
      }
    } catch {
      set({ running: false })
    }
  },

  handleWsEvent(event) {
    const currentProjectId = useProjectStore.getState().currentProject?.id
    if (event.project_id && event.project_id !== currentProjectId) return

    const type = event.type as string
    const nodeId = event.node_id as string | undefined

    switch (type) {
      case "node_executing":
        if (nodeId) {
          set((s) => ({
            running: true,
            nodeStatuses: { ...s.nodeStatuses, [nodeId]: "running" },
          }))
        }
        break

      case "node_progress":
        if (nodeId) {
          set((s) => ({
            nodeProgress: {
              ...s.nodeProgress,
              [nodeId]: {
                step: event.step as number,
                total: event.total as number,
                message: event.message as string | undefined,
              },
            },
          }))
        }
        break

      case "node_cached":
        if (nodeId) {
          set((s) => ({
            nodeStatuses: { ...s.nodeStatuses, [nodeId]: "cached" },
            nodeProgress: omit(s.nodeProgress, nodeId),
          }))
        }
        break

      case "node_executed":
        if (nodeId) {
          set((s) => ({
            nodeStatuses: { ...s.nodeStatuses, [nodeId]: "complete" },
            nodeProgress: omit(s.nodeProgress, nodeId),
          }))

          // If this node is currently being viewed, refresh the view spec
          const viewer = useViewerStore.getState()
          const viewingUrl = viewer.viewSpec?.layers[0]?.url
          if (viewingUrl?.includes(nodeId) && event.project_id) {
            const projectId = event.project_id as string
            import("@/lib/api").then(({ fetchNodeOutput }) => {
              fetchNodeOutput(projectId, nodeId).then((info) => {
                const meta = get().nodeInstances[nodeId]?.output_meta
                useViewerStore.getState().setViewSpec(
                  buildNodeViewSpec(projectId, nodeId, info, meta),
                )
              }).catch(() => {})
            })
          }
        }
        break

      case "execution_error":
        if (nodeId) {
          set((s) => ({
            nodeStatuses: { ...s.nodeStatuses, [nodeId]: "error" },
            nodeProgress: omit(s.nodeProgress, nodeId),
          }))
        }
        break

      case "execution_complete":
        set({ running: false, nodeProgress: {} })
        toast.success("Execution complete")
        break

      case "workflow_cancelled":
        set({ running: false, nodeProgress: {} })
        toast("Execution cancelled")
        break
    }
  },
}))
