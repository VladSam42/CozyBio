import { useEffect } from "react"
import { registerHandle, unregisterHandle } from "@/lib/handles"

/**
 * Register a dev-only agent handle that mirrors a UI action.
 *
 * The handle exists in `window.__cozy.handles` only while the component is
 * mounted (visible). Callers pass the same callback used by the button's
 * `onClick`, guaranteeing a single source of truth.
 *
 * @param id      Stable dotted ID, e.g. "workspace.run"
 * @param label   Human-readable description for agent discovery
 * @param fn      The action — same reference used by the UI element
 * @param enabled When false the handle is unregistered (mirrors disabled state)
 */
export function useHandle(
  id: string,
  label: string,
  fn: (...args: unknown[]) => Promise<unknown> | unknown,
  enabled = true,
) {
  useEffect(() => {
    if (!import.meta.env.DEV || !enabled) return
    registerHandle({ id, label, call: async (...args) => fn(...args) })
    return () => unregisterHandle(id)
  }, [id, label, fn, enabled])
}
