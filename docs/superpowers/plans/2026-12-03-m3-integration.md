# M3 integration implementation plan

Status: **Archived completed plan; M3 is accepted.** The unchecked boxes preserve the original task plan and are not current work status. See `docs/M3_TEST_PLAN.md` for evidence and accepted gaps.

> **For agentic workers:** Follow the current `docs/M3_TEST_PLAN.md` work-package ownership and use test-first changes. The Codex lead owns integration; independent QA does not edit implementation.

**Goal:** Run the frozen M3 command and monthly contracts through the normal worker and application entry, then verify the approved play loop in a real browser.

**Architecture:** Keep schema-4 M2 execution behavior intact and route schema-5 M3 worlds through the frozen typed reducers. The engine stages character, economy, politics, contract, event, budget, and revision changes together; the worker supplies revision-bound archive facts and persists each committed transaction through `M3SaveStore`.

**Tech Stack:** TypeScript, Zod, fast-check, Vitest, IndexedDB persistence, Vite, Three.js 0.187.0.

**Spec:** `docs/M3_DESIGN.md`, `docs/M3_TEST_PLAN.md`, `DATA_SCHEMA.md`.

## Global constraints

- Preserve M2 schema 4, command fingerprints, event semantics, persistence behavior, and existing tests.
- Use only selected M3 rules; leave every item listed as open in `OPEN_QUESTIONS.md` unresolved.
- Engine is the only cross-slice committer; subsystem reducers return their own slice and typed effects.
- Validate commands and authorization before mutation; any failed direct command or month returns the original state.
- Count events and command executions from validated durable history, not the rolling event window.
- Keep `src/persistence/**` with WP-M3-PER-01 and `src/app/view.ts` plus `src/app/styles.css` with WP-M3-UI-01.
- Every behavior change gets a fast-check property, a useful counterexample when applicable, and a recorded red-green run.

## Review focus

- M2 worlds and old commands still use the schema-4 path with unchanged outcomes.
- A multi-month direct advance is atomic, while worker advances commit one month at a time.
- Monthly ordering retains M2 travel progress before economy, contract responses, mortality, politics, and ordinary NPC decisions.
- Stale archive snapshots, duplicate receipts, exhausted budgets, death, deadline, and persistence failures do not leave partial cross-slice state.
- A successful UI action appears only after the worker has durably saved it; reload restores the same state and archive.

---

### Task 1: Integrate the M3 engine transaction

**Files:**
- Modify: `src/simulation/core/engine.ts`
- Modify: `src/simulation/characters/monthly.ts`
- Modify: `src/simulation/characters/m2Lifecycle.ts`
- Test: `tests/integration/m3Integration.test.ts`

**Interfaces:**
- Consumes: frozen M3 command/state/event schemas; economy and politics reducers; contract reducers from `src/simulation/contracts/index.ts`; revision-bound archive-fact input from the persistence API.
- Produces: one M3 command entry and one M3 month transaction that return the staged M3 state, typed result, and ordered event batch without persistence writes.

- [ ] Write integration properties for authorization denial, atomic rollback, event-class/source assignment, bound travel and legacy-route exclusion, full/partial delivery, expiry/death order, economy summaries, succession and pause precedence, and exact/one-over budget.
- [ ] Run the properties before implementation and confirm each fails at the missing M3 engine seam.
- [ ] Implement the M3 command and monthly coordinator while leaving `executeCommand(WorldState, ...)` behavior intact.
- [ ] Run the focused M3 integration suite, M2 engine regressions, typecheck, and lint.
- [ ] Commit the engine/monthly transaction as one reviewable change.

### Task 2: Wire normal worker and app entry

**Files:**
- Modify: `src/workers/protocol.ts`, `src/workers/engineClient.ts`, `src/workers/engineService.ts`
- Modify: `src/app/diagnosticApp.ts`
- Test: `tests/integration/m3Integration.test.ts`, `tests/app/m3Integration.test.ts`

**Interfaces:**
- Consumes: Task 1 M3 engine entry; `M3SaveStore` migration, load, save, export, import, and batched archive-fact APIs.
- Produces: normal new/load/migrate, command, query, save/reopen, and cancellation paths for M3.

- [ ] Add failing worker and app tests for M3 initialization, one-month advance, durable save/reopen, cancellation, and migration while retaining M2 protocol cases.
- [ ] Verify the tests fail at the absent M3 worker/app route.
- [ ] Route M3 messages by schema version, fetch archive facts once per transaction, commit one month before reporting progress, and persist before reporting success.
- [ ] Run focused worker/app tests, all M2 worker/app regressions, typecheck, and lint.
- [ ] Commit the worker/app integration.

### Task 3: Accessible M3 controls and map presentation

**Files:**
- Owner: WP-M3-UI-01 OpenCode2
- Writable: `src/app/view.ts`, `src/app/styles.css`, `tests/app/m3Ui.test.ts`
- Integration owner only: `src/app/diagnosticApp.ts` and its assigned integration tests.

**Interfaces:**
- Consumes: Task 2 query and command projections; frozen `M3MapProjection` and renderer mount/update/dispose/selection API.
- Produces: keyboard-accessible role, settlement, contract, map-selection, resource, and advance controls without direct world-state writes.

- [ ] Dispatch UI work only after Task 2 stabilizes the query and command shapes.
- [ ] Require DOM tests for keyboard access, role-denial feedback, no premature success, and renderer teardown.
- [ ] Run UI tests, typecheck, lint, build, and the normal-entry browser smoke.
- [ ] Independently review the UI diff before integration.

### Task 4: Full regression and browser playtest

**Files:**
- Modify only if required by a failing acceptance case: `tools/browser-smoke.mjs`, `tests/**` within the owning package paths.
- Evidence: `manual test/M3/`.

**Interfaces:**
- Consumes: integrated M3 build through the normal application entry and a fresh browser storage partition.
- Produces: reproducible browser-smoke output and dated screenshots for the director playtest.

- [ ] Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run smoke:headless`, and `npm run smoke:browser`.
- [ ] Start a fresh M3 world through the UI and exercise role denial, a travel contract, delivery/settlement, resource balances, save, reload, and resumed state.
- [ ] Save screenshots and a step-by-step result log under `manual test/M3/`.
- [ ] Have an independent reviewer verify task boundaries, full regression, build, and browser smoke; keep automated, QA, and manual evidence separate.
