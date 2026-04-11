import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { BrowserRouter } from "react-router"
import "./index.css"
import App from "./App.tsx"

if (import.meta.env.DEV) {
  import("@/lib/handles").then(({ registerStore }) => {
    import("@/stores/connection").then((m) => registerStore("connection", m.useConnectionStore.getState))
    import("@/stores/project").then((m) => registerStore("project", m.useProjectStore.getState))
    import("@/stores/graph").then((m) => registerStore("graph", m.useGraphStore.getState))
    import("@/stores/workflow").then((m) => registerStore("workflow", m.useWorkflowStore.getState))
    import("@/stores/viewer").then((m) => registerStore("viewer", m.useViewerStore.getState))
    import("@/stores/diagnostics").then((m) => registerStore("diagnostics", m.useDiagnosticsStore.getState))
    import("@/stores/refine").then((m) => registerStore("refine", m.useRefineStore.getState))
  })
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
