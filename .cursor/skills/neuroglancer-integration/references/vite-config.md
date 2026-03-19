# Vite Configuration for Neuroglancer

## Required Settings

### 1. resolve.conditions — Datasource Selection

```typescript
conditions: [
  "neuroglancer/datasource:none_by_default",
  "neuroglancer/datasource/zarr:enabled",
]
```

Neuroglancer bundles multiple datasource drivers (precomputed, zarr, n5, boss, brainmaps, etc.). Each adds significant bundle size. The `none_by_default` condition disables all, then individual sources are enabled. CozyBio only needs Zarr.

Available datasources: `precomputed`, `zarr`, `n5`, `boss`, `brainmaps`, `render`, `dvid`, `graphene`, `nggraph`, `nifti`, `vtk`, `obj`.

### 2. worker.format — ES Modules for Web Workers

```typescript
worker: { format: "es" }
```

Neuroglancer uses dynamic imports inside web workers (for chunk decompression). Vite's default `"iife"` worker format doesn't support dynamic imports. Must be `"es"`.

### 3. optimizeDeps — Pre-bundling Configuration

```typescript
optimizeDeps: {
  entries: [
    "index.html",
    "node_modules/neuroglancer/lib/main.bundle.js",
    "node_modules/neuroglancer/lib/async_computation.bundle.js",
    "node_modules/neuroglancer/lib/chunk_worker.bundle.js",
  ],
  exclude: ["neuroglancer"],
}
```

- **entries**: Vite's dev server pre-bundles dependencies for performance. Neuroglancer has three entry points that must be explicitly listed because Vite doesn't scan `node_modules` for entry points automatically.
- **exclude**: Neuroglancer uses `new URL("...", import.meta.url)` syntax for worker creation which esbuild (used by optimizeDeps) can't handle. Excluding neuroglancer makes Vite serve it as-is.

Note: The official example uses `src/` paths but the published npm package (v2.41.2) uses `lib/`. Always verify with `ls node_modules/neuroglancer/lib/*.bundle.js`.

### 4. build.target — ES2022 for Decorators

```typescript
build: { target: "es2022" }
```

Neuroglancer's TypeScript sources use decorators and other ES2022+ features. Without this, the production build fails.

### 5. chunkSizeWarningLimit (Optional)

```typescript
build: { chunkSizeWarningLimit: 2 * 1024 * 1024 }
```

Neuroglancer produces large chunks (>1MB). This suppresses spurious warnings during build.
