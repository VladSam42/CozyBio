/**
 * Dev-only agent handle registry.
 *
 * Exposes UI actions on `window.__cozy.handles` so AI agents can discover
 * and invoke them programmatically via the browser console or CDP.
 *
 * Handles only exist while the component that owns them is mounted AND visible.
 * Production builds tree-shake this entire module away.
 */

export interface Handle {
  id: string
  label: string
  call: (...args: unknown[]) => Promise<unknown>
}

interface CozyDevGlobals {
  handles: Map<string, Handle>
  stores: Record<string, () => unknown>
}

function getGlobals(): CozyDevGlobals | null {
  if (!import.meta.env.DEV) return null
  const w = window as unknown as { __cozy?: CozyDevGlobals }
  w.__cozy ??= { handles: new Map(), stores: {} }
  return w.__cozy
}

export function registerHandle(h: Handle) {
  getGlobals()?.handles.set(h.id, h)
}

export function unregisterHandle(id: string) {
  getGlobals()?.handles.delete(id)
}

export function registerStore(name: string, getSnapshot: () => unknown) {
  const g = getGlobals()
  if (g) g.stores[name] = getSnapshot
}
