# Technical architecture
## M1 reference stack

The M1 diagnostic and observer milestone was accepted on 2026-11-29. M1 acceptance does not mean the product has been released.
TypeScript, Vite, a small DOM presentation layer, Web Workers, native IndexedDB,
Zod, Vitest, ESLint and Playwright Core driving an already-installed Chromium.
The simulation package has no DOM, wall-clock, network or LLM dependency.
React, Zustand, Dexie, map rendering and PWA caching are not in the current
runtime. M1 remains a browser diagnostic/observer prototype; this is not a
director-accepted game release.

## Boundaries
UI → typed commands/queries → worker adapter → headless engine → transactional persistence. UI never directly mutates authoritative entities. Engine has no DOM, network, wall-clock or LLM dependency. Content registry validates immutable definitions; runtime entities reference stable IDs. Narrative consumes events, never mutates state. Debug tools use explicit sandbox commands. Optional cloud adapter exchanges validated archives, not authoritative simulation decisions.

## Proposed modules
`src/simulation/{core,scheduler,ai,characters,genetics,health,combat,economy,politics,techniques,institutions,information,history,supernatural}`; `src/{app,ui,workers,persistence,worldgen,narrative,debug}`; `content/`, `tests/`, `tools/`, `docs/`. Avoid building empty abstractions for deferred features.

## Engine contract
Command envelope: commandId, actorId, expectedRevision, kind, payload. Validate authorization, resources and current state; reject without mutation. Accepted command produces ordered domain events and a new revision. Queries return immutable projections. Knowledge filtering is the D16 target contract. M2 debug observer queries are omniscient and do not implement that filtering. Advance request includes horizon and interruption policy. Worker emits progress, committed revision and pause reason; cancellation occurs at safe transaction boundaries. Duplicate command IDs are idempotent. Use one authoritative writer per world/timeline; other tabs read-only or acquire a lock.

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
