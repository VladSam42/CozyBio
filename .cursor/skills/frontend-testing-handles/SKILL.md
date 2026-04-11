---
name: frontend-testing-handles
description: Dev-only testing handles for programmatic UI interaction and state inspection. Use when implementing frontend components (to add handles), testing or debugging frontend code, or entering browser-use mode to interact with the running app. Triggers on browser automation, frontend testing, UI debugging, Playwright, data-testid, or window.__cozy usage.
---

# Frontend Testing Handles

Dev-only system exposing UI actions on `window.__cozy` so agents can discover, invoke, and inspect the app programmatically. Handles mirror user interactions exactly (same callbacks). They exist only while the owning component is mounted and visible — if the user can't see/click it, the agent can't either.

Tree-shaken in production via `import.meta.env.DEV`.

## Architecture

```
window.__cozy.handles  — Map<string, Handle>   (actions: buttons, navigation)
window.__cozy.stores   — Record<string, fn>     (state: call fn() for live snapshot)
data-testid="..."      — DOM attribute          (fallback when console unavailable)
```

**Files:**
- `src/lib/handles.ts` — registry (`registerHandle`, `unregisterHandle`, `registerStore`)
- `src/hooks/use-handle.ts` — `useHandle(id, label, fn, enabled?)` hook
- `src/main.tsx` — store registration (all Zustand stores)

## Adding Handles to Components

### Rules

1. **Same callback**: `useHandle` and `onClick` must reference the exact same function
2. **`enabled` mirrors disabled state**: when button is disabled, pass `false` — handle disappears
3. **`data-testid` matches handle ID**: always add `data-testid={id}` on the DOM element
4. **Stable `useCallback`**: the `fn` must be memoized to avoid re-registering every render
5. **Dotted ID convention**: `screen.action` or `screen.action.qualifier` (e.g. `workspace.run`, `start.openProject.example`)

### Pattern: Simple button

```tsx
const handleRun = useCallback(async () => { /* ... */ }, [deps])

useHandle("workspace.run", "Run workflow", handleRun, !running)

<Button data-testid="workspace.run" onClick={handleRun} disabled={running}>
  Run
</Button>
```

### Pattern: Async-awaitable (long workflow)

For actions that start something tracked by WebSocket, create a compound handle that waits for the terminal state change:

```tsx
const runAndWait = useCallback(async () => {
  await handleRun()
  if (!useGraphStore.getState().running) return
  return new Promise<void>((resolve) => {
    const unsub = useGraphStore.subscribe((s, prev) => {
      if (prev.running && !s.running) { unsub(); resolve() }
    })
  })
}, [handleRun])

useHandle("workspace.runAndWait", "Run and wait for completion", runAndWait, !running)
```

### Pattern: Dynamic list items

Extract into a child component so each item gets its own hook call:

```tsx
function ProjectItem({ project, onOpen }: { project: Project; onOpen: (id: string) => void }) {
  const open = useCallback(() => onOpen(project.id), [onOpen, project.id])
  useHandle(`start.openProject.${project.id}`, `Open project "${project.name}"`, open)

  return (
    <button data-testid={`start.openProject.${project.id}`} onClick={open}>
      {project.name}
    </button>
  )
}
```

## Using Handles in the Browser

### Mode 1: Console available (Playwright `browser_evaluate` / `browser_run_code`)

**Discover available actions:**
```js
Array.from(window.__cozy.handles.values()).map(h => ({ id: h.id, label: h.label }))
```

**Invoke an action:**
```js
await window.__cozy.handles.get("workspace.run").call()
```

**Read store state:**
```js
window.__cozy.stores.workflow()   // live snapshot of workflow store
window.__cozy.stores.graph()      // nodes, edges, running, nodeStatuses
window.__cozy.stores.viewer()     // viewSpec, activePanels, position
window.__cozy.stores.connection() // { httpOk, wsOk }
window.__cozy.stores.project()    // currentProject, poolSamples
window.__cozy.stores.diagnostics() // diagnostic items
```

**Typical Playwright flow:**
```js
async (page) => {
  // Navigate and wait for handles to register
  await page.goto("http://localhost:5173/")
  await page.waitForSelector('[data-testid="start.openRecent"]')

  // Use handle to open project
  await page.evaluate(() => window.__cozy.handles.get("start.openProject.example").call())
  await page.waitForURL("**/projects/example")
  await page.waitForSelector('[data-testid="workspace.run"]')

  // Check state
  const state = await page.evaluate(() => window.__cozy.stores.workflow())
  return state.activeWorkflowId
}
```

### Mode 2: No console access (default Cursor browser MCP)

Use `data-testid` attributes with the snapshot/click tools:

- **Find elements:** look for `data-testid` attributes in the accessibility snapshot, or use `browser_search` with the selector `[data-testid="workspace.run"]`
- **Click elements:** use `browser_click` with the `ref` from the snapshot that matches the `data-testid` element
- **Wait for state:** use `browser_wait_for` or `browser_snapshot` to poll for UI changes (button text changes, new elements appearing)

State inspection is limited without console — rely on visible UI indicators (status text, badge counts, button labels).

## Existing Handles

| Handle ID | Label | Component | Element |
|-----------|-------|-----------|---------|
| `start.openRecent` | Open most recent project | `start-screen.tsx` | Open Recent button |
| `start.openProject.{id}` | Open project "{name}" | `start-screen.tsx` | Project list item |
| `workspace.run` | Run workflow | `workspace.tsx` | Run button (disabled during refine) |
| `workspace.runAndWait` | Run and wait for completion | `workspace.tsx` | (no DOM element — programmatic only) |
| `refine.start` | Enter edit mode | `explorer-view.tsx` | Pencil icon button |
| `refine.done` | Exit edit mode | `refine-edit-section.tsx` | Done button |
| `refine.removeSegment` | Remove segment N | `refine-popover.tsx` | Remove button in popover |
| `viewer.refreshLabelLayers` | Refresh label layers | `explorer-view.tsx` | (no DOM element — programmatic only) |

Update this table as you add new handles.

## When Implementing New Features

If a feature adds interactive elements (buttons, toggles, form actions):

1. Wrap the action callback in `useCallback`
2. Add `useHandle(id, label, fn, enabled)` next to where the callback is defined
3. Add `data-testid={id}` on the DOM element
4. For list-rendered items, extract into a sub-component
5. For long-running actions, consider adding a `...AndWait` variant
