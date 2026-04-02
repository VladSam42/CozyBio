# Phase Document Template

Each phase is a separate markdown file: `phase-{letter}-{slug}.md`. These are living documents — they will be revised during team discussion and updated during implementation when reality diverges from the plan.

## Structure

```markdown
# Phase {X} — {Short Title}

**Depends on:** Phase {previous} ({brief what it provides})

**Goal:** {1-2 sentences. What this phase delivers and why it's a coherent unit.}

---

## Key Decisions

{Series of bold-titled paragraphs. Each names a decision and states the chosen approach with rationale. These are architectural decisions the implementer needs to follow — not tasks or stories.}

**{Decision title} [Type 1|Type 2] [Decided|Proposed].** {What we decided and why. Reference existing code/patterns when relevant.}

For Type 1 (hard to reverse) decisions marked Proposed, include:
- Rejected alternatives and why
- Consequences — what this commits us to

Type 2 decisions need only the chosen approach and brief rationale.

---

## Interface Contracts

{Only for phases that introduce new data boundaries between backend/frontend, between stores, or between nodes. Skip if the phase is purely internal to one layer.}

- `POST /api/...` — {request shape} → {response shape}
- WebSocket event `{name}` — {payload shape}
- Store: `useXxxStore` exposes `{key methods/state}`
- Node contract change: `{what changes in the node interface}`

---

## Constraints

- {Hard rules the implementer must not violate}
- {Performance, compatibility, or consistency requirements}

---

## Risks

- {Pre-mortem: if this phase fails or takes 3x longer, the most likely cause is...}
- {Assumption about existing code that might be wrong}
- {External dependency or unknown}

---

## Phase Goals

At the end of Phase {X}, a user can:

1. {Concrete, testable user-facing outcome}
2. {Another outcome}
...

---
```

## Principles

- **Living documents.** Phase docs are first drafts for discussion. Mark uncertain decisions as `[Proposed]` so reviewers know where input is needed. Update the doc when decisions change — don't let the plan and the code diverge silently.
- **Decisions, not tasks.** Key Decisions describe *what* and *why*, not step-by-step instructions. The implementer decides *how*.
- **Classify by reversibility.** Type 1 decisions (data on disk, API contracts, node interfaces) get full treatment. Type 2 decisions (internal structure, component choices) get a brief rationale and move on.
- **Concise.** Each phase document should be ~50-100 lines. Focus on architectural choices. No code snippets unless they clarify a non-obvious interface contract.
- **Self-contained phases.** Each phase has a clear deliverable. A user could demo the app after any completed phase.
- **Phase Goals are acceptance criteria.** Written as "a user can..." statements that are directly testable.
- **Constraints are guardrails.** Things the implementer might otherwise get wrong.
- **Risks are pre-mortems.** What would cause this phase to fail? Surface it now, not during implementation.
- **Reference existing patterns.** When a decision aligns with or extends existing code, name the file/module. When it deviates, explain why.
