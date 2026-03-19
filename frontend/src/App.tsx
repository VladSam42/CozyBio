import { Routes, Route } from "react-router"
import { TooltipProvider } from "@/components/ui/tooltip"
import { Toaster } from "@/components/ui/sonner"
import { StartScreen } from "@/components/start-screen"
import { Workspace } from "@/components/workspace"

export default function App() {
  return (
    <TooltipProvider>
      <Routes>
        <Route path="/" element={<StartScreen />} />
        <Route path="/projects/:id" element={<Workspace />} />
      </Routes>
      <Toaster />
    </TooltipProvider>
  )
}
