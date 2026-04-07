---
name: tdd-first
description: >-
  Test-driven development workflow for implementing features from a PRD or
  implementation plan. Designs backend tests (pytest) and frontend test handles
  (Playwright + useHandle) before writing any feature code. Use when starting
  feature implementation, when the user says "implement this plan", "TDD",
  "test first", "write tests before code", or when beginning a new phase from
  a phase document. Not for bug fixes or small patches — this is for planned
  feature work with a PRD or architecture document.
---

# TDD-First Feature Implementation

Write all tests before writing any feature code. Then implement iteratively until every test passes.

## Workflow

### Phase 1: Extract Deliverables

Read the PRD and/or phase document. Extract:

1. **Phase Goals** — the "a user can..." statements. These are acceptance criteria.
2. **Interface Contracts** — API endpoints, WebSocket events, store changes. These define integration boundaries.
3. **Constraints** — invariants the implementation must not violate.

Produce a numbered list of **deliverables** — concrete, testable outcomes. Each must map to at least one phase goal.

### Phase 2: Map Deliverables to Tests

For each deliverable, determine which layer it touches and what kind of test covers it.

| Deliverable type | Backend test (pytest) | Frontend test (Playwright handle) |
|---|---|---|
| New API endpoint | Request/response + error cases | Handle that calls the endpoint and checks store state |
| Data mutation | Unit test on the module function | Handle that triggers mutation and verifies via store snapshot |
| WebSocket event | Test that event is broadcast with correct payload | Handle that waits for store reaction to the event |
| UI interaction | — | Handle + `data-testid` that mirrors the button/action |
| State persistence | Unit test for read/write/recovery | Handle that triggers save, reloads page, checks store |
| Constraint / invariant | Negative test (assert error or rejection) | Handle that attempts violation and checks it's blocked |

Produce a **test plan table**: one row per test, columns: `ID | Deliverable | Layer | Test description | File`.

### Phase 3: Implement Tests

**Backend tests** — `backend/tests/test_{feature}.py`:
- Follow existing patterns: `pytest`, `tmp_path` fixtures, `atomic_write_json` for setup.
- Group into test classes by concern.
- Tests must fail (red) since feature code doesn't exist yet. Confirm they fail for the right reason (ImportError or missing function, not a test bug).

**Frontend test handles** — add to components or create a Playwright test script:
- For each UI interaction: add `useHandle` + `data-testid` to the component (following the `frontend-testing-handles` skill).
- For end-to-end acceptance: write a Playwright script in `.playwright-mcp/tests/` that uses `browser_evaluate` to call handles and check store state.
- Handles are permanent infrastructure — they stay after debugging.

### Phase 4: Document in Plan

Add an **Acceptance Tests** section to the phase document (or implementation log). Format:

```markdown
**Acceptance Tests:**
| ID | Deliverable | Test | Status |
|----|-------------|------|--------|
| T1 | Remove correction zeroes voxels | `test_refine.py::TestRemoveCorrection::test_remove_zeros_label` | red |
| T2 | Run button triggers workflow | Playwright: `workspace.runAndWait` handle | red |
```

Update the `Status` column as tests turn green during implementation.

### Phase 5: Iterative Implementation

Loop until all tests pass:

1. Pick the next failing test (prefer backend before frontend, infrastructure before UI)
2. Implement the minimum code to make it pass
3. Run the test suite — confirm the target test passes and no regressions
4. Update the test status in the plan document
5. Repeat

When stuck on a test for more than 2-3 attempts, **stop and ask the human** (see the `test-immutability` rule). Do not modify or delete the test.

## Test Design Guidelines

**Backend:**
- One test class per concern, not per function. A "Remove correction" class tests zeroing, RLE logging, state update, and edge cases together.
- Use fixtures for shared setup (project directory, sample data). Keep fixtures in the test file unless shared across 3+ test files.
- Test both happy path and error/edge cases (missing data, invalid IDs, duplicate calls).

**Frontend handles:**
- Every user-facing action gets a handle. If the user clicks it, the agent must be able to call it.
- `enabled` param must mirror the button's disabled state exactly.
- For async workflows, always provide an `...AndWait` variant that resolves on completion.
- Verify state changes via `window.__cozy.stores`, not by parsing DOM.

## Checklist

Before starting implementation code:

- [ ] All phase goals mapped to at least one test
- [ ] Backend test file created and all tests fail (red) for the right reason
- [ ] Frontend handles planned for every interactive element
- [ ] Test plan documented in the phase document
- [ ] No feature code written yet
