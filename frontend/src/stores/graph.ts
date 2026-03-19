import { create } from "zustand"
import type { Node, Edge } from "@xyflow/react"
import {
  fetchNodeTypes,
  fetchNodes,
  createNode as apiCreateNode,
  updateNode as apiUpdateNode,
  deleteNode as apiDeleteNode,
  runGraph as apiRunGraph,
  type NodeTypeSchema,
  type NodeInstance,
} from "@/lib/api"

export type NodeStatus = "idle" | "running" | "complete" | "error"

interface GraphState {
  nodes: Node[]
  edges: Edge[]
  selectedNodeId: string | null
  nodeStatuses: Record<string, NodeStatus>
  nodeSchemas: Record<string, NodeTypeSchema>
  nodeInstances: Record<string, NodeInstance>
  running: boolean

  fetchNodeTypes: () => Promise<void>
  fetchNodes: (projectId: string) => Promise<void>
  addNode: (projectId: string, type: string) => Promise<void>
  updateNodeParams: (
    projectId: string,
    nodeId: string,
    params: Record<string, unknown>,
  ) => Promise<void>
  removeNode: (projectId: string, nodeId: string) => Promise<void>
  setSelectedNode: (nodeId: string | null) => void
  setNodes: (nodes: Node[]) => void
  setEdges: (edges: Edge[]) => void
  runGraph: (projectId: string) => Promise<void>
}

let _nodeCounter = 0

function instanceToFlowNode(inst: NodeInstance, index: number): Node {
  return {
    id: inst.id,
    type: "cozyNode",
    position: { x: 80 + (index % 4) * 280, y: 80 + Math.floor(index / 4) * 160 },
    data: {
      label: inst.type,
      nodeId: inst.id,
      nodeType: inst.type,
    },
  }
}

export const useGraphStore = create<GraphState>((set, get) => ({
  nodes: [],
  edges: [],
  selectedNodeId: null,
  nodeStatuses: {},
  nodeSchemas: {},
  nodeInstances: {},
  running: false,

  async fetchNodeTypes() {
    const schemas = await fetchNodeTypes()
    set({ nodeSchemas: schemas })
  },

  async fetchNodes(projectId: string) {
    const instances = await fetchNodes(projectId)
    const byId: Record<string, NodeInstance> = {}
    const flowNodes: Node[] = []
    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i]
      byId[inst.id] = inst
      flowNodes.push(instanceToFlowNode(inst, i))
    }
    set({ nodes: flowNodes, nodeInstances: byId, edges: [] })
  },

  async addNode(projectId: string, type: string) {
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

    await apiCreateNode(projectId, inst)

    set((s) => ({
      nodeInstances: { ...s.nodeInstances, [id]: inst },
      nodes: [...s.nodes, instanceToFlowNode(inst, s.nodes.length)],
      selectedNodeId: id,
    }))
  },

  async updateNodeParams(projectId, nodeId, params) {
    const updated = await apiUpdateNode(projectId, nodeId, { params })
    set((s) => ({
      nodeInstances: { ...s.nodeInstances, [nodeId]: updated },
    }))
  },

  async removeNode(projectId, nodeId) {
    await apiDeleteNode(projectId, nodeId)
    set((s) => {
      const { [nodeId]: _, ...rest } = s.nodeInstances
      return {
        nodes: s.nodes.filter((n) => n.id !== nodeId),
        nodeInstances: rest,
        selectedNodeId: s.selectedNodeId === nodeId ? null : s.selectedNodeId,
      }
    })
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

  async runGraph(projectId) {
    set({ running: true })
    const instances = get().nodeInstances
    const statuses: Record<string, NodeStatus> = {}
    for (const id of Object.keys(instances)) {
      statuses[id] = "running"
    }
    set({ nodeStatuses: statuses })

    try {
      const result = await apiRunGraph(projectId)
      const newStatuses: Record<string, NodeStatus> = {}
      for (const [id, s] of Object.entries(result.statuses)) {
        newStatuses[id] = s.status as NodeStatus
      }
      set({ nodeStatuses: newStatuses })
    } catch {
      const errStatuses: Record<string, NodeStatus> = {}
      for (const id of Object.keys(instances)) {
        errStatuses[id] = "error"
      }
      set({ nodeStatuses: errStatuses })
    } finally {
      set({ running: false })
    }
  },
}))
