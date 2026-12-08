# M1 Character Simulation Implementation Plan

Status: **Archived completed plan; the director accepted M1 on 2026-11-29.** The unchecked boxes preserve the original task plan and are not current work status. See `docs/M1_TEST_PLAN.md` for QA evidence and accepted gaps.

> **For agentic workers:** Use the approved M1 contract and keep the test-first gate. Each task ends with its named tests and a reviewable commit.

**Goal:** Deliver the authorized M1 autonomous character simulation, explicit M0 migration, debug UI, and reproducible evidence before director acceptance and integration.

**Architecture:** Extend the deterministic headless engine and closed world schema, keeping UI, worker, persistence, and content boundaries intact. Codex-authored tests define behavior before implementation; the cloud Codex implements in this environment, and a separate Codex reviewer performs independent review and QA.

**Tech Stack:** TypeScript, Zod, Vitest, IndexedDB, Web Locks, Vite, existing browser smoke tooling. No new runtime dependency or downloaded browser.

**Spec:** `docs/M1_DESIGN.md`, `docs/M1_TEST_PLAN.md`, and the 31 binding decisions in `DECISIONS.md`.

## Global Constraints

- Preserve all 31 decisions in `DECISIONS.md`; numerical values remain versioned proposals.
- Do not touch unrelated projects or agent configuration. Integrate to `main` only after explicit M1 acceptance.
- Keep M0 archives frozen and exportable; migration is explicit, atomic, and preserves the source.
- Preserve deterministic seeded streams, stable ordering, immutable queries, and month-boundary cancellation.
- Keep every M1 test written by Codex and committed before production implementation.
- Do not weaken tests to make implementation pass. M2 requires separate director authorization.
- Record exact commands, environment, seeds, artifacts, independent QA verdict, and remaining gaps.

## Review Focus

- A recurring training goal must use its per-cycle XP baseline and never complete immediately on later cycles.
- Fixed-point mastery and XP arithmetic must remain exact within safe integer bounds.
- Travel goals that currently target the character's location must not stall that character or invalidate the starvation guarantee.
- Legacy and M1 events must remain distinguishable without rewriting M0 event objects.
- Migration failures, locks, and IndexedDB upgrades must leave the M0 source and existing checkpoints unchanged.

---

### Task 1: Reconcile Contract and Test Matrix

**Files:**
- Modify: `docs/M1_DESIGN.md`
- Modify: `docs/M1_TEST_PLAN.md`
- Modify: `tests/integration/m1Simulation.test.ts`
- Modify: `tests/persistence/m1Compatibility.test.ts`
- Modify: `tests/persistence/m1Migration.test.ts`
- Modify: `tests/persistence/m1TestStoreHelpers.ts`
- Modify: `tools/browser-smoke.mjs`
- Create: `tests/unit/m1Training.test.ts`, `tests/unit/m1Pathfinding.test.ts`, `tests/performance/m1Baseline.test.ts`
- Create: `tools/m1-performance-baseline.ts`

**Interfaces:**
- Resolve the review findings before production code: recurring XP completion, exact safe mastery math, feasible travel-goal semantics, event ordering/discriminator, runtime versus content rejection, and migration inspection.
- Update the test plan's status and implementation role: cloud Codex replaces OpenCode2; independent Codex QA remains separate.
- Define exact PERF-01 command, fixture, output JSON fields, raw artifact path, and sampling procedure.

- [x] Add or tighten tests for CORE-03/05/07, ENG-01..08, TRAIN-01/02, TRAVEL-01..03, PER-01..09, UI-01/02, NPC-01/02, and PERF-01.
- [x] Run the M1 name-filtered suite: 43 expected production-red failures, 5 passes, 106 skips on Node v24.22.3 / npm 11.19.1 / Vitest 5.1.2. `typecheck`, `lint`, and `git diff --check` pass; missing production APIs, not fixture compilation/setup errors, account for the red feature cases.
- [x] Obtain GPT-6 Luna independent contract re-review; final verdict passed after removing the impossible >128-event case and proving the 97-event structural maximum.

### Task 2: Versioned M1 Content and World State

**Files:**
- Modify: `src/simulation/core/types.ts`
- Modify: `src/simulation/core/state.ts`
- Modify: `src/simulation/core/invariants.ts`
- Modify: `src/simulation/core/registry.ts`
- Modify: `tests/fixtures/m1Content.ts`
- Modify: `tests/integration/m1Simulation.test.ts`

**Interfaces:**
- Add exact M1 Character, Goal, Activity, DecisionEvidence, and event union schemas from the approved design.
- Create seeded roster and AI streams using the named stream derivation; preserve `world.pulse` on migration.
- Validate content reachability and the minimum goal composition needed to ensure an actor can always act.

- [ ] Verify schema/identity/invariant tests first.
- [ ] Implement only the schema, content, and world initialization required to pass those tests.
- [ ] Run focused CORE tests and typecheck.

### Task 3: Goal Selection, Activity FSM, Training, Travel, and Month Order

**Files:**
- Create: `src/simulation/ai/decision.ts`
- Create: `src/simulation/characters/activities.ts`
- Modify: `src/simulation/core/engine.ts`
- Modify: `src/simulation/core/queries.ts`
- Modify: `src/simulation/core/invariants.ts`
- Modify: `tests/integration/m1Simulation.test.ts`

**Interfaces:**
- Add pure scoring/selection helpers with exact integer factors, fixed term order, deadband, starvation tie policy, and one named RNG stream.
- Progress only activities active at month start; complete goals and create their next cycle atomically; decide only for characters idle at month start.
- Train with the specified nested-floor XP formula and safe mastery conversion; travel along minimum-duration routes with stable edge-ID ties.
- Persist decision-time evidence and keep queries immutable.

- [ ] Add exact formula, boundary, tie, no-draw, hysteresis, starvation, cycle, and event-order tests before the engine changes.
- [ ] Implement the smallest engine changes that pass those tests.
- [ ] Run simulation, determinism, long-run, cancellation, and distribution tests.

### Task 4: Frozen M0 Compatibility and Atomic Migration

**Files:**
- Modify: `src/persistence/archive.ts`
- Modify: `src/persistence/store.ts`
- Create: `src/persistence/legacyM0.ts`
- Modify: `src/persistence/worldLock.ts`
- Modify: `tests/persistence/m1Compatibility.test.ts`
- Modify: `tests/persistence/m1Migration.test.ts`
- Modify: `tests/persistence/m1TestStoreHelpers.ts`

**Interfaces:**
- Keep a frozen M0 validator independent of M1 schemas; classify version compatibility before parsing current state.
- Upgrade IndexedDB v1 to v2 by adding `legacyBackups` only.
- Expose explicit legacy export, stored-world migration, imported-archive migration, idempotency, and source lineage.
- Commit M1 head plus legacy backup atomically; keep M0 head/checkpoints byte-identical and prevent target overwrite.

- [ ] Test every failure path, blocked upgrade and retry, lock contention, checkpoint preservation, import/export, and reopen behavior before persistence changes.
- [ ] Implement migration and run the full persistence matrix.

### Task 5: Debug Inspector and Saved-World Compatibility UI

**Files:**
- Modify: `src/app/diagnosticApp.ts`
- Modify: `src/app/view.ts`
- Modify: `src/app/styles.css`
- Modify: `src/workers/engineService.ts`
- Modify: `src/workers/protocol.ts`
- Modify: `tests/app/diagnosticApp.test.ts`
- Modify: `tests/workers/service.test.ts`

**Interfaces:**
- Show observer roster, age, location, goals, current activity, and persisted decision evidence with a debug/omniscient label.
- Distinguish current, incompatible, and corrupt saves; enable only the contract-defined controls and show their exact reasons.
- Keep keyboard focus visible, status independent of color, and reduced-motion preference respected.

- [ ] Add UI and worker tests for all valid/corrupt/locked/conflicting/migrated states before implementation.
- [ ] Implement the minimum UI and worker changes, then run keyboard and browser smoke checks.

### Task 6: Performance Baseline, Regression, and Handoff Evidence

**Files:**
- Create: `tools/m1-performance-baseline.ts`
- Modify: `package.json`
- Create: `artifacts/m1/performance-baseline.json`
- Modify: `TESTING.md`, `ARCHITECTURE.md`, `DATA_SCHEMA.md`, `PERSISTENCE.md`, `UI_UX_DESIGN.md`, `ROADMAP.md`, `CHANGELOG.md`

**Interfaces:**
- Measure the 32-character, 16-location, 64-edge fixture and record tick p50/p95, memory, archive bytes, legacy-backup bytes, and the three-checkpoint-plus-backup estimate.
- Emit environment metadata, fixture seed, commit hash, command, and raw samples as JSON; claim only a measured baseline.
- Run full regression, headless smoke, installed-browser smoke, migration tests, multi-seed simulation, and independent QA.

- [ ] Run the exact documented PERF-01 command and retain its raw artifact.
- [ ] Update all affected contracts and release evidence without merging `main` or starting M2.
- [ ] Review the final diff, record local commit/push state, independent QA verdict, known gaps, and director acceptance point.
