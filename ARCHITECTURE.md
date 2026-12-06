# Technical architecture
## M1 reference stack

M1 stack remains the base for the integrated M3 application: TypeScript, Vite, DOM presentation, Web Workers, IndexedDB, Zod, Vitest, ESLint, Playwright Core and the pinned Three.js map renderer. The simulation has no DOM, network, wall-clock or LLM dependency. M3 passed automated and production-Chrome checks and was accepted by the director; broader platform/device coverage remains open.

React, Zustand, Dexie, PWA caching and cloud authority are not part of the current runtime.

## Boundaries
UI → typed commands/queries → worker adapter → headless engine → transactional persistence. UI never directly mutates authoritative entities. Engine has no DOM, network, wall-clock or LLM dependency. Content registry validates immutable definitions; runtime entities reference stable IDs. Narrative consumes events, never mutates state. Debug tools use explicit sandbox commands. Optional cloud adapter exchanges validated archives, not authoritative simulation decisions.

## Proposed modules
`src/simulation/{core,scheduler,ai,characters,genetics,health,combat,economy,politics,techniques,institutions,information,history,supernatural}`; `src/{app,ui,workers,persistence,worldgen,narrative,debug}`; `content/`, `tests/`, `tools/`, `docs/`. Avoid building empty abstractions for deferred features.

## Engine contract
Command envelope: commandId, actorId, expectedRevision, kind, payload. Validate authorization, resources and current state; reject without mutation. Accepted command produces ordered domain events and a new revision. Queries return immutable projections. Knowledge filtering is the D16 target contract and is not implemented in M2 or M3; observer/debug projections remain explicitly omniscient. Advance request includes horizon and interruption policy. Worker emits progress, committed revision and pause reason; cancellation occurs at safe transaction boundaries. Duplicate command IDs are idempotent. Use one authoritative writer per world/timeline; other tabs read-only or acquire a lock.

## Determinism
Seeded PRNG with serialized state and stable subsystem streams; stable entity ordering and explicit tie-breakers; integer/fixed-point arithmetic for sensitive calculations where practical. No Math.random, Date.now or locale-dependent ordering in engine. Version engine, content and RNG algorithm. Compare canonical state hashes for identical inputs. Cross-browser equivalence must be tested, not assumed. Historical replay requires compatible engine and content versions.

## Performance
M1 uses bounded rosters, goal lists, candidate arrays and event queues; the
current multi-seed fixed run and the `M1-PERF-01` 32-character baseline are
recorded in `docs/M1_TEST_PLAN.md` and `artifacts/m1/`. These measurements are a
baseline, not a target. The earlier 400-active-NPC / 200 ms proposal remains
unvalidated and is not an M1 acceptance claim. Benchmark mobile separately.

## Failure handling
Atomic commits, previous checkpoint, validation and explicit errors. A failed tick rolls back; no partial mutation. Log seed, revision, command and subsystem on failure. No silent repair of authoritative history. Dependency failures or unavailable independent QA block acceptance, not just reporting.

## M3 integrated checkpoint (2026-12-04)

M3 engine phases, persistence, economy, politics, contracts, worker and application entry are integrated. The director accepted the M3 milestone after integration and Chrome playtest; scope, evidence and remaining non-acceptance device/performance limits are recorded in `docs/M3_TEST_PLAN.md` and `ROADMAP.md`.

## M4 implementation

The director authorized M4 development on 2026-12-05; OpenCode2 independently reviewed and passed the shared contract on 2026-12-05. `src/simulation/combat/` owns pure encounter resolution and `src/simulation/health/` owns vitality, energy, injuries and captivity. Validated content owns techniques, arenas and NPC policies. `src/simulation/core/engine.ts` remains the only cross-slice coordinator and committer; public commands call combat resolution, and the monthly health phase handles recovery and escape attempts. The implementation contract and staged plan are `COMBAT_DESIGN.md`, `DATA_SCHEMA.md`, `docs/M4_TEST_PLAN.md` and `docs/superpowers/plans/2026-12-05-m4-combat.md`. M4 schemas and event formats must remain versioned so M2/M3 validators stay frozen. M4 has not yet passed implementation, independent code QA, full regression or browser playtest gates.
