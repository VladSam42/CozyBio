---
name: plan-feature
description: >-
  Architect implementation plans for new features or updates from a PRD.
  Use when the user provides a PRD document and asks to plan, architect,
  break down, or create implementation phases for a feature. Triggers on:
  "plan this feature", "create implementation plan", "break down this PRD",
  "architect this", "plan phases", "implementation strategy", or any request
  to translate a PRD into phased development work. Not for writing code —
  this skill produces architectural planning documents.
---

# Plan Feature

Translate a PRD into a phased implementation plan with architectural decisions, phase documents, and a list of open questions for the team.

**You are a senior software architect.** Be opinionated but flag uncertainty. Prefer concrete decisions over vague guidance.

**These documents are living drafts, not final decrees.** They are the starting point for architectural discussion. Decisions will be challenged, revised, and refined by the team before and during implementation. Mark what's settled vs. what needs debate.

## Decision Classification

Classify every architectural decision by reversibility:

- **Type 1 (one-way door):** Hard to change once implemented. Data models on disk, API contracts consumed by the frontend, node interface signatures, persistence formats. Get these wrong and you're migrating data or breaking compatibility. These deserve the full treatment: alternatives considered, consequences stated, and explicit team sign-off before implementation.
- **Type 2 (two-way door):** Changeable at the cost of a refactor, not a migration. Internal store shape, component hierarchy, choice of utility library. Make a reasonable call and move on. The implementer can adjust these during development.

Focus the team's attention on Type 1 decisions. Don't spend equal time on everything.

## Workflow

### 1. Internalize the PRD

Read the PRD document the user provides.

Extract:
- **UX goal**: What must the user be able to do? What is the mental model?
- **Hard constraints**: What is explicitly out of scope? What must not change?
- **Implied technical requirements**: What does the UX demand from the backend, frontend, and data layer?
- **Ambiguities**: Where does the PRD leave implementation choices open?

### 2. Explore the Codebase

Read these foundational documents (do not skip any):
- `AGENTS.md` (root) — monorepo layout, conventions
- `docs/architecture.md` — system layers, existing patterns
- `docs/prd.md` — product-level context
- `backend/AGENTS.md` — backend module structure
- `frontend/AGENTS.md` — frontend directory structure

Then explore code relevant to the feature:
- Identify existing modules, stores, endpoints, and node definitions that the feature touches.
- Read key files to understand current interfaces, data flow, and patterns.
- Note which parts need extension vs. rewrite vs. creation from scratch.

**Be thorough.** Missed dependencies surface as surprises during implementation. Check the node graph engine, the runner, the WebSocket events, the Zustand stores, the viewer integration, and the API routes as relevant.

### 3. Identify Core Decisions

List the architectural decisions that must be made. For each:
- Classify as **Type 1** or **Type 2**
- State the decision clearly (e.g., "Where do correction labels live on disk?")
- Propose a recommended approach with rationale
- For Type 1 decisions: name alternatives considered and why they were rejected
- Flag dependencies on other decisions (decision X constrains decision Y)

Decisions typically fall into:
- **Data model**: What is stored, where, in what format
- **API surface**: New endpoints, WebSocket events, request/response shapes
- **Frontend state**: New stores, modifications to existing stores, component hierarchy
- **Node system**: Changes to node contracts, runner behavior, or graph topology
- **Viewer integration**: Neuroglancer layer changes, interaction modes, overlay rendering
- **Persistence & recovery**: What survives a page reload, what happens on crash

### 4. Split into Phases

Break the implementation into 2-4 self-contained phases. Each phase:
- Has a clear, demoable, and testable deliverable ("at the end of this phase, a user can...")
- Groups related decisions together (don't scatter one subsystem across many phases)

Read `references/phase-template.md` for the document structure and principles.

**Phase ordering heuristics:**
- Infrastructure before UI (data model, API, stores before components)
- Backend before frontend when there's a dependency
- Core loop before edge cases (happy path first, error handling later)
- Viewer/rendering changes that unblock interaction before the interaction itself

### 5. Write Phase Documents

Write each phase as a separate file in the feature's directory:
- `docs/features/{feature}/phase-{a|b|c|...}-{slug}.md`

Follow the template in `references/phase-template.md` strictly. Keep each document concise. Focus on architecture, decisions, constraints, and testable goals — not implementation steps. Do not write any code.

### 6. Pre-mortem Each Phase

Before finalizing, stress-test each phase: "If this phase fails or takes 3x longer than expected, what's the most likely cause?" Add a brief **Risks** section to each phase document (1-3 bullets). Focus on:
- Assumptions about existing code that might be wrong
- Underestimated complexity in a specific subsystem
- External dependencies or unknowns (library limitations, neuroglancer constraints, GPU behavior)

### 7. Surface Open Questions

After writing phase documents, respond to the user with:

**Critical Architectural Decisions** — Type 1 decisions from the phase docs that need team discussion before implementation begins. For each: what you proposed, why, what the main alternative is, and what changes if the team picks the alternative. Lead with these — they are the call to action.

**Clarifying Questions** — Things the PRD doesn't specify that affect architecture. These block or significantly alter the plan if answered differently.

**Concerns** — Pre-mortem findings, complexity hotspots, or areas where the plan might not survive contact with the existing codebase.

**Key Interface Contracts** — Summarize the critical data boundaries: new API endpoints (method + path + request/response shape), new WebSocket events, new or changed store interfaces, changes to node contracts. These are the seams where independent work must align.

## Output Checklist

Before finishing, verify:
- [ ] Every PRD requirement maps to at least one phase
- [ ] No phase depends on a later phase
- [ ] Phase goals are testable ("a user can..." statements)
- [ ] Type 1 decisions include alternatives considered and consequences
- [ ] Each phase has a Risks section (pre-mortem)
- [ ] Key interface contracts are specified at data boundaries
- [ ] Constraints call out non-obvious rules the implementer might violate
- [ ] Open questions section is substantive, not perfunctory
- [ ] No code was written — only architectural planning documents
