import { useEffect, useRef } from "react"
import { fetchHealth } from "@/lib/api"
import { useConnectionStore } from "@/stores/connection"
import { useGraphStore } from "@/stores/graph"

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
          useGraphStore.getState().handleWsEvent(data)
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
