import { useEffect, useRef } from "react"
import { fetchHealth } from "@/lib/api"
import { useConnectionStore } from "@/stores/connection"
import { useGraphStore } from "@/stores/graph"
import { useWorkflowStore } from "@/stores/workflow"
import { useProjectStore } from "@/stores/project"
import { useRefineStore } from "@/stores/refine"

const HEALTH_INTERVAL = 5_000
const WS_RECONNECT_BASE = 1_000
const WS_RECONNECT_MAX = 16_000

export function useBackend() {
  const setHttpOk = useConnectionStore((s) => s.setHttpOk)
  const setWsOk = useConnectionStore((s) => s.setWsOk)
  const wsRef = useRef<WebSocket | null>(null)
  const delayRef = useRef(WS_RECONNECT_BASE)

  useEffect(() => {
    let alive = true
    const poll = async () => {
      if (!alive) return
      setHttpOk(await fetchHealth())
    }
    poll()
    const id = setInterval(poll, HEALTH_INTERVAL)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [setHttpOk])

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout>

    function connect() {
      if (!alive) return
      const proto = location.protocol === "https:" ? "wss:" : "ws:"
      const ws = new WebSocket(`${proto}//${location.host}/ws`)
      wsRef.current = ws

      ws.onopen = () => {
        setWsOk(true)
        delayRef.current = WS_RECONNECT_BASE
      }
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data)

          // Route workflow-scoped events to workflow store, others to graph store
          if (data.type === "refine_correction_applied") {
            useRefineStore.getState().handleWsEvent(data)
          } else if (data.workflow) {
            useWorkflowStore.getState().handleWsEvent(data)
          } else if (
            ["node_queued", "node_executing", "node_cached", "node_executed", "node_progress", "execution_error", "execution_complete", "workflow_cancelled"].includes(data.type)
          ) {
            useGraphStore.getState().handleWsEvent(data)
          }

          const type = data.type as string
          const ps = useProjectStore.getState()
          if (type === "pool_import_progress") {
            const step = data.step as string
            ps.setImportStatus(
              data.sample_id as string,
              step === "converting" || step === "thumbnail" ? "converting" : "uploading",
            )
          } else if (type === "pool_import_complete") {
            const sample = data.sample as { sample_id: string } | undefined
            if (sample) ps.setImportStatus(sample.sample_id, "ready")
            const pid = data.project_id as string | undefined
            if (pid) ps.fetchPool(pid)
          } else if (type === "pool_import_error") {
            const fn = data.filename as string | undefined
            if (fn) ps.setImportStatus(fn, "error")
          }
        } catch {
          // Ignore malformed messages
        }
      }
      ws.onclose = () => {
        setWsOk(false)
        wsRef.current = null

        // Reset running state on disconnect to prevent stuck UI
        const { running } = useGraphStore.getState()
        if (running) {
          useGraphStore.setState({ running: false, nodeProgress: {} })
        }

        if (!alive) return
        timer = setTimeout(connect, delayRef.current)
        delayRef.current = Math.min(delayRef.current * 2, WS_RECONNECT_MAX)
      }
      ws.onerror = () => ws.close()
    }

    connect()
    return () => {
      alive = false
      clearTimeout(timer)
      wsRef.current?.close()
    }
  }, [setWsOk])
}
