# Technical architecture
## Proposed stack
TypeScript, React, Vite, Zustand for presentation state, Web Workers, IndexedDB/Dexie, Zod, Vitest, Playwright, SVG map initially, PWA after offline testing. Confirm versions, licenses and browser support in M0; no dependency is yet installed. Static hosting candidates are Cloudflare Pages or GitHub Pages.

## Boundaries
UI → typed commands/queries → worker adapter → headless engine → transactional persistence. UI never directly mutates authoritative entities. Engine has no DOM, network, wall-clock or LLM dependency. Content registry validates immutable definitions; runtime entities reference stable IDs. Narrative consumes events, never mutates state. Debug tools use explicit sandbox commands. Optional cloud adapter exchanges validated archives, not authoritative simulation decisions.

## Proposed modules
`src/simulation/{core,scheduler,ai,characters,genetics,health,combat,economy,politics,techniques,institutions,information,history,supernatural}`; `src/{app,ui,workers,persistence,worldgen,narrative,debug}`; `content/`, `tests/`, `tools/`, `docs/`. Avoid building empty abstractions for deferred features.

## Engine contract
Command envelope: commandId, actorId, expectedRevision, kind, payload. Validate authorization, resources and current state; reject without mutation. Accepted command produces ordered domain events and a new revision. Queries return immutable projections filtered by viewer knowledge. Advance request includes horizon and interruption policy. Worker emits progress, committed revision and pause reason; cancellation occurs at safe transaction boundaries. Duplicate command IDs are idempotent. Use one authoritative writer per world/timeline; other tabs read-only or acquire a lock.

## Determinism
Seeded PRNG with serialized state and stable subsystem streams; stable entity ordering and explicit tie-breakers; integer/fixed-point arithmetic for sensitive calculations where practical. No Math.random, Date.now or locale-dependent ordering in engine. Version engine, content and RNG algorithm. Compare canonical state hashes for identical inputs. Cross-browser equivalence must be tested, not assumed. Historical replay requires compatible engine and content versions.

## Performance
Use indexed relationships, spatial adjacency, sparse memories, scheduled decisions and bounded event queues. Avoid all-pairs NPC evaluation. Worker batches progress and supports safe cancellation. Archive inactive entities outside hot state. Proposed desktop target 400 active NPCs, monthly tick <=200 ms; 100-year prehistory <=30 s requires a faster historical mode. Benchmark mobile separately. These targets are unmeasured; do not sacrifice core causal rules for speed without documenting approximation.

## Failure handling
Atomic commits, previous checkpoint, validation and explicit errors. A failed tick rolls back; no partial mutation. Log seed, revision, command and subsystem on failure. No silent repair of authoritative history. Dependency failures or unavailable independent QA block acceptance, not just reporting.
