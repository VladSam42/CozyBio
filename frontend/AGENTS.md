# Frontend — React + TypeScript + Vite + Zustand + shadcn/ui + Tailwind

Single-page React app. Neuroglancer embedded for 3D volume rendering.

## Layout

```
src/
├── main.tsx              # BrowserRouter wraps App
├── App.tsx               # Route definitions
├── index.css             # Tailwind + shadcn tokens
├── components/
│   ├── ui/               # shadcn primitives (never edit manually)
│   ├── start-screen.tsx  # Landing page with project list
│   ├── workspace.tsx     # 3-column layout: tree | viewer+graph | config
│   ├── project-tree.tsx  # Left panel: pool samples, import
│   ├── explorer-view.tsx # Neuroglancer viewer
│   ├── graph-view.tsx    # Node graph editor (xyflow)
│   ├── node-config-panel.tsx
│   └── chat-panel.tsx
├── hooks/                # Custom hooks (use-backend, use-*)
├── stores/               # Zustand stores (connection, project, viewer, etc.)
├── lib/                  # api.ts, utils.ts, pure helpers (no React imports)
│   └── viewer/           # Neuroglancer abstraction layer
└── assets/
```

## Routing

```
/                → StartScreen (project list + create wizard)
/projects/:id   → Workspace (3-column layout; chat as Sheet drawer)
```

Project state is derived from the URL param, not the other way around.

## Patterns

- **Stores** own all backend communication and shared state. One store per domain.
- **Components** are pure renders. No `fetch` calls, no business logic. Read via selectors, dispatch actions.
- **Hooks** wire stores to side effects (WebSocket, polling) or derive view-ready state. Keep thin.
- **Lib** is pure utilities. No React imports.
- `src/components/ui/` is shadcn — add via `pnpm dlx shadcn@latest add <component>`.

## Zustand

```typescript
// Select only what you need (avoids re-renders)
const nodes = useProjectStore((s) => s.nodes)
// Never select the entire store
```

## Styling

- Tailwind utility classes only. No CSS modules, no inline `style` props.
- Use shadcn semantic tokens: `bg-background`, `text-foreground`, `text-muted-foreground`, `border`.
- Icons: `lucide-react` with `className="size-N"`.

## Naming

| What | Convention | Example |
|------|-----------|---------|
| Files | `kebab-case.tsx` | `explorer-view.tsx` |
| Components | `PascalCase` named exports (no default) | `export const ExplorerView` |
| Hooks | `use-kebab-case.ts` | `use-backend.ts` → `useBackend` |
| Stores | `kebab-case.ts` in `stores/` | `project.ts` → `useProjectStore` |
| Types | Colocate. Move to `src/types/` when shared by 3+ files | |

## Commands

```bash
pnpm dev           # Vite dev server
pnpm build         # tsc + vite build
pnpm lint          # eslint
pnpm tsc --noEmit  # Type check only
```
