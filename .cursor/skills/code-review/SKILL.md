---
name: code-review
description: >
  Architect-level code review and refactoring for CozyBio. Use when the user asks to
  review code, audit implementation quality, find code smells, refactor, or requests
  '/code-review'. Triggers on: "review the code", "code review", "audit", "refactor",
  "find issues", "clean up", or any request to evaluate recently built features.
---

# Code Review

Systematic code review from the perspective of a senior software architect.
Reviews code for architecture violations, bad practices, bloat, repetition,
maintainability risks, and UI/UX issues, then prioritizes and proposes fixes.

## Process

### 1. Gather Context

Before reviewing, read the project knowledge base:

- `docs/architecture.md`, `docs/architecture/*.md` — architectural decisions and patterns
- `docs/features/*.md` — what was built and why (skim for relevant milestones)
- `.cursor/rules/*.mdc` — coding conventions (code-efficiency, frontend, backend)

Ask the user what was implemented if not already clear. Understand the scope
of changes: which files, which features, what the intent was.

### 2. Read the Code

Read all files touched by the implementation. For each file, understand:

- What it does and how it fits the architecture
- Its dependencies and dependents
- Whether it follows established patterns in the codebase

### 3. Review Against Checklist

Evaluate every item below. Only report actual issues found — skip clean categories.

**Architecture Alignment**
- Does the code follow patterns defined in `docs/architecture.md` and `docs/architecture/`?
- Are responsibilities in the right layer (backend vs frontend vs nodes)?
- Does it respect the separation of concerns described in architecture docs?
- Are new abstractions justified or do they fragment existing ones?

**Code Economy**
- Is every line necessary? Can the same be achieved with less code?
- Are there unnecessary abstractions, wrappers, or indirections?
- Is there boilerplate that could be eliminated?
- Are imports, dependencies, and utilities minimal?

**DRY / Repetition**
- Is logic duplicated across files or components?
- Could shared utilities, hooks, or base classes reduce repetition?
- Are similar patterns copy-pasted with minor variations?

**Pattern Consistency**
- Does new code follow the same patterns as existing code?
- Are naming conventions consistent (files, variables, functions, components)?
- Do similar things work the same way throughout?

**Maintainability & Extensibility**
- Will this code be easy to modify when requirements change?
- Are there hardcoded values that should be configurable?
- Is the code coupled in ways that make future changes expensive?
- Are error cases handled gracefully?

**Type Safety & Correctness**
- Are TypeScript types precise (no unnecessary `any`, proper unions)?
- Are Python type hints present and accurate?
- Are edge cases covered (empty states, errors, loading, null)?

**UI/UX Quality** *(frontend only)*
- Is the UI consistent with the rest of the app?
- Are loading, empty, and error states handled?
- Is the component responsive and accessible?
- Are interactions intuitive (hover states, feedback, affordances)?

**Potential Future Problems**
- Are there race conditions, memory leaks, or performance cliffs?
- Will this scale if data grows 10x?
- Are there implicit dependencies that could break silently?

**Convention Adherence**
- Does the code follow `.cursor/rules/` conventions?
- Backend: FastAPI patterns, async, Pydantic, `/api/` prefix?
- Frontend: React + Zustand patterns, shadcn components, Tailwind?

### 4. Prioritize and Report

Group findings by severity. For each issue, provide:

- **What**: concise description of the problem
- **Where**: file path and line range
- **Why it matters**: impact on quality, maintenance, or users
- **Fix**: concrete code change or refactoring approach

#### Severity Levels

| Level | Criteria |
|-------|----------|
| **Critical** | Bugs, data loss risk, security issues, architectural violations that compound |
| **High** | Significant code smell, DRY violations, maintainability blockers |
| **Medium** | Convention violations, minor pattern inconsistencies, missing edge cases |
| **Low** | Style nits, minor naming issues, small optimization opportunities |

### 5. Propose Refactoring Plan

After listing issues, provide a prioritized action plan:

1. Group related fixes that should be done together
2. Order by: critical fixes first, then high-impact/low-effort wins, then the rest
3. For each group, estimate relative effort (small / medium / large)
4. Flag any fixes that require design decisions or trade-offs — present options

## Output Format

```
## Code Review: [Feature/Scope Name]

### Summary
[1-2 sentences: overall assessment and biggest concern]

### Critical
- ...

### High
- ...

### Medium
- ...

### Low
- ...

### Refactoring Plan
1. [Group name] (effort: small/medium/large)
   - Fix A
   - Fix B
2. ...
```

## Guidelines

- Be direct and specific. Cite file paths and line numbers.
- Focus on issues that matter — skip trivial style nits unless there's a pattern.
- When in doubt, lean toward "less code is better" per the code-efficiency rule.
- Propose the simplest fix that solves the problem. Avoid suggesting over-engineering.
- If the architecture docs don't cover a decision, note it as a gap rather than an issue.
- Acknowledge what was done well — a brief note on good patterns reinforces them.
