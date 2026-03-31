---
name: context-efficiency
description: >
  Enforce conciseness and token efficiency in project documentation, planning
  artifacts, rules, and AGENTS.md files. Use when writing or editing docs/,
  AGENTS.md, .cursor/rules/, .cursor/skills/, CONTRIBUTING.md, feature plans,
  or any markdown that agents will consume. Triggers on: writing docs, editing
  rules, creating planning docs, updating AGENTS.md, "make this concise",
  "reduce context", or reviewing documentation quality.
---

# Context Efficiency

Agent context windows are finite. Every token in a project document competes with conversation history, code, and tool output. Documentation that agents consume must earn its space.

## Core Rules

1. **Facts over prose.** State what is true. Cut rationale unless the decision is non-obvious and an agent might reverse it.
2. **Minimize tables**
3. **No redundancy across files.** If AGENTS.md states a convention, docs/architecture.md must not repeat it. Reference, don't duplicate.
4. **One canonical location per fact.** If something is defined in two places, delete one and link from the other.
5. **Cut filler words.** "It should be noted that" -> delete. "In order to" -> "To". "At this point in time" -> "Now", etc.
6. **Positive over negative.** "Use async def for endpoints" not "Don't use sync def for endpoints".
7. **Omit what linters enforce.** If ruff/eslint catches it, don't write a rule for it.
8. **Omit what models know.** Don't explain Python syntax, React hooks, or FastAPI basics. Only state project-specific deviations from defaults, specific decisions, or architecture.

## Document Size Targets

| Document | Target | Max |
|----------|--------|-----|
| AGENTS.md (root) | ~50 lines | 80 lines |
| Subsystem AGENTS.md | ~30 lines | 50 lines |
| Cursor rule (.mdc) | ~30 lines | 60 lines |
| Skill (SKILL.md) | ~100 lines | 500 lines |
| Architecture doc | As needed | Reference, not always-loaded |
| Feature planning doc | ~50 lines | 100 lines |

## Review Checklist

When writing or editing any agent-consumed document, verify:

- [ ] Every sentence states a fact, constraint, or command. No filler.
- [ ] No information is duplicated from another file. Use links instead.
- [ ] Tables are used where 3+ items share the same structure.
- [ ] Code examples show only the project-specific pattern, not boilerplate.
- [ ] The document could not be shorter without losing actionable information.

## Anti-Patterns

| Pattern | Fix |
|---------|-----|
| Explaining why a decision was made (3+ sentences) | State the decision. Add a 1-line "why" only if non-obvious. |
| Listing every file in a directory | Show the pattern, not the inventory. Agent can `ls`. |
| Restating the same convention in AGENTS.md + rules + docs | Pick one canonical location. Link from others. |
| "Introduction" or "Overview" sections that summarize what follows | Delete. The content speaks for itself. |
| History/changelog in architecture docs | Keep history in CHANGELOG.md or docs/features/. |
